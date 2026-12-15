import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../infrastructure/prisma';
import { authenticate, requirePermission } from '../../middleware/auth';
import { AppError, sendSuccess } from '../../middleware/errorHandler';
import { validateBody } from '../../middleware/validate';
import { evaluateAttendance, ShiftRule } from './attendance.engine';
import { recordAudit } from '../audit/audit.service';

export const attendanceRouter = Router();
attendanceRouter.use(authenticate);

const punchSchema = z.object({
  eventType: z.enum(['CHECK_IN', 'CHECK_OUT']),
  occurredAt: z.string().datetime().optional(),
  source: z.string().default('WEB'),
  idempotencyKey: z.string().min(4).max(128).optional(),
});

const correctionSchema = z.object({
  attendanceRecordId: z.string().uuid(),
  requestedCheckIn: z.string().datetime().optional(),
  requestedCheckOut: z.string().datetime().optional(),
  reason: z.string().min(5).max(500),
});

const reviewCorrectionSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  comment: z.string().max(500).optional(),
});

const createShiftSchema = z.object({
  code: z.string().min(2).max(32),
  name: z.string().min(2).max(120),
  shiftType: z.enum(['FIXED', 'FLEXIBLE', 'ROTATIONAL', 'OVERNIGHT']),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
  timezone: z.string().default('UTC'),
  graceMinutes: z.number().int().min(0).max(180).default(15),
  breakMinutes: z.number().int().min(0).max(180).default(30),
  minWorkingMinutes: z.number().int().min(60).max(960).default(480),
  overtimeAfterMins: z.number().int().min(60).max(960).default(480),
  weeklyOffDays: z.array(z.number().int().min(0).max(6)).default([0, 6]),
});

const DEFAULT_SHIFT: ShiftRule = {
  shiftType: 'FIXED',
  startTime: '09:00',
  endTime: '17:30',
  timezone: 'UTC',
  graceMinutes: 15,
  breakMinutes: 30,
  minWorkingMinutes: 480,
  overtimeAfterMins: 480,
  weeklyOffDays: [0, 6],
};

async function getActiveShiftForEmployee(tenantId: string, employeeId: string): Promise<ShiftRule & { id?: string }> {
  const assignment = await prisma.shiftAssignment.findFirst({
    where: { tenantId, employeeId, effectiveFrom: { lte: new Date() } },
    orderBy: { effectiveFrom: 'desc' },
    include: { shift: true },
  });
  if (!assignment) return DEFAULT_SHIFT;
  return {
    id: assignment.shift.id,
    shiftType: assignment.shift.shiftType,
    startTime: assignment.shift.startTime,
    endTime: assignment.shift.endTime,
    timezone: assignment.shift.timezone,
    graceMinutes: assignment.shift.graceMinutes,
    breakMinutes: assignment.shift.breakMinutes,
    minWorkingMinutes: assignment.shift.minWorkingMinutes,
    overtimeAfterMins: assignment.shift.overtimeAfterMins,
    weeklyOffDays: assignment.shift.weeklyOffDays,
  };
}

// POST /api/v1/attendance/punch — Idempotent Check-in / Check-out stored in UTC
attendanceRouter.post('/punch', requirePermission('attendance:punch'), validateBody(punchSchema), async (req, res, next) => {
  try {
    const employeeId = req.user!.employeeId;
    if (!employeeId) throw new AppError(400, 'NO_EMPLOYEE_PROFILE', 'User is not linked to an employee record');

    const body = req.body as z.infer<typeof punchSchema>;
    const occurredAt = body.occurredAt ? new Date(body.occurredAt) : new Date();
    const idempotencyKey = body.idempotencyKey || (req.headers['idempotency-key'] as string | undefined);

    if (idempotencyKey) {
      const duplicate = await prisma.attendanceEvent.findUnique({
        where: { tenantId_idempotencyKey: { tenantId: req.user!.tenantId, idempotencyKey } },
      });
      if (duplicate) {
        return sendSuccess(req, res, { event: duplicate, deduplicated: true });
      }
    }

    const shift = await getActiveShiftForEmployee(req.user!.tenantId, employeeId);

    const result = await prisma.$transaction(async (tx) => {
      const event = await tx.attendanceEvent.create({
        data: {
          tenantId: req.user!.tenantId,
          employeeId,
          eventType: body.eventType,
          occurredAt,
          source: body.source,
          idempotencyKey,
        },
      });

      const evalPreview = evaluateAttendance(occurredAt, null, shift);
      const existingRecord = await tx.attendanceRecord.findUnique({
        where: {
          tenantId_employeeId_workDate: {
            tenantId: req.user!.tenantId,
            employeeId,
            workDate: evalPreview.workDate,
          },
        },
      });

      let record;
      if (body.eventType === 'CHECK_IN') {
        if (existingRecord?.checkInAt) {
          throw new AppError(409, 'ALREADY_CHECKED_IN', 'Check-in already recorded for this shift date');
        }
        record = await tx.attendanceRecord.upsert({
          where: {
            tenantId_employeeId_workDate: {
              tenantId: req.user!.tenantId,
              employeeId,
              workDate: evalPreview.workDate,
            },
          },
          update: {
            checkInAt: occurredAt,
            lateMinutes: evalPreview.lateMinutes,
            status: 'MISSING_PUNCH',
          },
          create: {
            tenantId: req.user!.tenantId,
            employeeId,
            shiftId: shift.id,
            workDate: evalPreview.workDate,
            checkInAt: occurredAt,
            lateMinutes: evalPreview.lateMinutes,
            status: 'MISSING_PUNCH',
          },
        });
      } else {
        // CHECK_OUT — find open check-in for today or yesterday (overnight shift support)
        const openRecord =
          existingRecord && existingRecord.checkInAt
            ? existingRecord
            : await tx.attendanceRecord.findFirst({
                where: {
                  tenantId: req.user!.tenantId,
                  employeeId,
                  checkInAt: { not: null },
                  checkOutAt: null,
                },
                orderBy: { checkInAt: 'desc' },
              });

        if (!openRecord || !openRecord.checkInAt) {
          throw new AppError(400, 'NO_OPEN_CHECK_IN', 'Cannot check out without an active check-in');
        }
        if (occurredAt <= openRecord.checkInAt) {
          throw new AppError(400, 'INVALID_CHECKOUT_TIME', 'Check-out timestamp must be after check-in');
        }

        const evaluated = evaluateAttendance(openRecord.checkInAt, occurredAt, shift);
        record = await tx.attendanceRecord.update({
          where: { id: openRecord.id },
          data: {
            checkOutAt: occurredAt,
            breakMinutes: shift.breakMinutes,
            workingMinutes: evaluated.workingMinutes,
            overtimeMinutes: evaluated.overtimeMinutes,
            lateMinutes: evaluated.lateMinutes,
            earlyLeaveMins: evaluated.earlyLeaveMins,
            status: evaluated.status,
          },
        });
      }

      return { event, record };
    });

    return sendSuccess(req, res, result, 201);
  } catch (err) {
    next(err);
  }
});

// GET /api/v1/attendance/records — Personal, Team, or Organization attendance history
attendanceRouter.get('/records', requirePermission('attendance:punch'), async (req, res, next) => {
  try {
    const canManage = req.user!.permissions.includes('attendance:manage');
    const canReadTeam = req.user!.permissions.includes('attendance:read_team');
    const scope = (req.query.scope as string) || 'self';

    let where: Record<string, unknown> = { tenantId: req.user!.tenantId };
    if (scope === 'all' && canManage) {
      // Full tenant visibility
    } else if (scope === 'team' && (canReadTeam || canManage) && req.user!.employeeId) {
      const teamIds = await prisma.employee.findMany({
        where: { tenantId: req.user!.tenantId, managerId: req.user!.employeeId },
        select: { id: true },
      });
      where.employeeId = { in: [req.user!.employeeId, ...teamIds.map((t) => t.id)] };
    } else if (req.user!.employeeId) {
      where.employeeId = req.user!.employeeId;
    }

    const records = await prisma.attendanceRecord.findMany({
      where,
      include: {
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true, department: { select: { name: true } } } },
      },
      orderBy: [{ workDate: 'desc' }, { createdAt: 'desc' }],
      take: Math.min(200, Number(req.query.limit) || 60),
    });

    return sendSuccess(req, res, records);
  } catch (err) {
    next(err);
  }
});

// Attendance Corrections
attendanceRouter.get('/corrections', requirePermission('attendance:punch'), async (req, res, next) => {
  try {
    const canManage = req.user!.permissions.includes('attendance:manage') || req.user!.permissions.includes('attendance:read_team');
    const corrections = await prisma.attendanceCorrection.findMany({
      where: {
        tenantId: req.user!.tenantId,
        ...(!canManage && req.user!.employeeId ? { employeeId: req.user!.employeeId } : {}),
      },
      include: {
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
        attendanceRecord: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    return sendSuccess(req, res, corrections);
  } catch (err) {
    next(err);
  }
});

attendanceRouter.post('/corrections', requirePermission('attendance:punch'), validateBody(correctionSchema), async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof correctionSchema>;
    const record = await prisma.attendanceRecord.findFirst({
      where: { id: body.attendanceRecordId, tenantId: req.user!.tenantId },
    });
    if (!record) throw new AppError(404, 'RECORD_NOT_FOUND', 'Attendance record not found');
    if (record.employeeId !== req.user!.employeeId && !req.user!.permissions.includes('attendance:manage')) {
      throw new AppError(403, 'FORBIDDEN', 'You can only request corrections for your own attendance');
    }

    const correction = await prisma.attendanceCorrection.create({
      data: {
        tenantId: req.user!.tenantId,
        attendanceRecordId: record.id,
        employeeId: record.employeeId,
        requestedCheckIn: body.requestedCheckIn ? new Date(body.requestedCheckIn) : null,
        requestedCheckOut: body.requestedCheckOut ? new Date(body.requestedCheckOut) : null,
        reason: body.reason,
      },
    });
    return sendSuccess(req, res, correction, 201);
  } catch (err) {
    next(err);
  }
});

attendanceRouter.post(
  '/corrections/:id/review',
  requirePermission('attendance:manage'),
  validateBody(reviewCorrectionSchema),
  async (req, res, next) => {
    try {
      const correction = await prisma.attendanceCorrection.findFirst({
        where: { id: req.params.id, tenantId: req.user!.tenantId },
        include: { attendanceRecord: true },
      });
      if (!correction) throw new AppError(404, 'CORRECTION_NOT_FOUND', 'Correction request not found');
      if (correction.status !== 'PENDING') {
        throw new AppError(409, 'ALREADY_REVIEWED', 'Correction has already been reviewed');
      }

      const body = req.body as z.infer<typeof reviewCorrectionSchema>;
      const shift = await getActiveShiftForEmployee(req.user!.tenantId, correction.employeeId);

      const updated = await prisma.$transaction(async (tx) => {
        const rev = await tx.attendanceCorrection.update({
          where: { id: correction.id },
          data: {
            status: body.decision,
            reviewedById: req.user!.id,
            reviewedAt: new Date(),
            reviewComment: body.comment,
          },
        });

        if (body.decision === 'APPROVED') {
          const newIn = correction.requestedCheckIn ?? correction.attendanceRecord.checkInAt;
          const newOut = correction.requestedCheckOut ?? correction.attendanceRecord.checkOutAt;
          const evaluated = newIn ? evaluateAttendance(newIn, newOut, shift) : null;

          await tx.attendanceRecord.update({
            where: { id: correction.attendanceRecordId },
            data: {
              checkInAt: newIn,
              checkOutAt: newOut,
              workingMinutes: evaluated?.workingMinutes ?? 0,
              overtimeMinutes: evaluated?.overtimeMinutes ?? 0,
              lateMinutes: evaluated?.lateMinutes ?? 0,
              earlyLeaveMins: evaluated?.earlyLeaveMins ?? 0,
              status: evaluated?.status ?? 'PRESENT',
              isCorrected: true,
              notes: `Corrected: ${correction.reason}`,
            },
          });
        }
        return rev;
      });

      await recordAudit({
        tenantId: req.user!.tenantId,
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: `ATTENDANCE_CORRECTION_${body.decision}`,
        resourceType: 'AttendanceCorrection',
        resourceId: correction.id,
        correlationId: req.correlationId,
      });

      return sendSuccess(req, res, updated);
    } catch (err) {
      next(err);
    }
  }
);

// Shifts & Holidays
attendanceRouter.get('/shifts', requirePermission('attendance:punch'), async (req, res, next) => {
  try {
    const shifts = await prisma.shift.findMany({
      where: { tenantId: req.user!.tenantId },
      include: { _count: { select: { assignments: true } } },
      orderBy: { code: 'asc' },
    });
    return sendSuccess(req, res, shifts);
  } catch (err) {
    next(err);
  }
});

attendanceRouter.post('/shifts', requirePermission('attendance:manage'), validateBody(createShiftSchema), async (req, res, next) => {
  try {
    const shift = await prisma.shift.create({
      data: { tenantId: req.user!.tenantId, ...req.body },
    });
    return sendSuccess(req, res, shift, 201);
  } catch (err) {
    next(err);
  }
});

attendanceRouter.get('/holidays', requirePermission('attendance:punch'), async (req, res, next) => {
  try {
    const holidays = await prisma.holiday.findMany({
      where: { tenantId: req.user!.tenantId },
      orderBy: { date: 'asc' },
    });
    return sendSuccess(req, res, holidays);
  } catch (err) {
    next(err);
  }
});
