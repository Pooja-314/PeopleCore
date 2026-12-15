import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../infrastructure/prisma';
import { authenticate, requirePermission } from '../../middleware/auth';
import { AppError, sendSuccess } from '../../middleware/errorHandler';
import { validateBody } from '../../middleware/validate';
import { calculateLeaveDays } from '../attendance/attendance.engine';
import { recordAudit } from '../audit/audit.service';
import { sendEmailNotification } from '../integrations/integrations.service';
import { enqueueJob } from '../../infrastructure/redis';
import { evaluateLeaveDecisionTransition } from '../security/authz.helpers';

export const leavesRouter = Router();
leavesRouter.use(authenticate);

const applyLeaveSchema = z.object({
  leaveTypeId: z.string().uuid(),
  startDate: z.string(),
  endDate: z.string(),
  isHalfDay: z.boolean().default(false),
  halfDaySession: z.enum(['FIRST_HALF', 'SECOND_HALF']).optional(),
  reason: z.string().min(5).max(500),
  idempotencyKey: z.string().min(4).max(128).optional(),
});

const decisionSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED', 'ESCALATED']),
  comment: z.string().max(500).optional(),
});

leavesRouter.get('/types', requirePermission('leaves:apply'), async (req, res, next) => {
  try {
    const types = await prisma.leaveType.findMany({
      where: { tenantId: req.user!.tenantId },
      include: { policies: true },
      orderBy: { code: 'asc' },
    });
    return sendSuccess(req, res, types);
  } catch (err) {
    next(err);
  }
});

leavesRouter.get('/balances', requirePermission('leaves:apply'), async (req, res, next) => {
  try {
    const year = Number(req.query.year) || new Date().getUTCFullYear();
    const targetEmployeeId =
      (req.query.employeeId as string | undefined) && req.user!.permissions.includes('leaves:approve_all')
        ? (req.query.employeeId as string)
        : req.user!.employeeId;

    if (!targetEmployeeId) return sendSuccess(req, res, []);

    const balances = await prisma.leaveBalance.findMany({
      where: { tenantId: req.user!.tenantId, employeeId: targetEmployeeId, year },
      include: { leaveType: true },
      orderBy: { leaveType: { code: 'asc' } },
    });

    const enriched = balances.map((b) => {
      const available =
        Number(b.allocatedDays) + Number(b.carriedForward) - Number(b.usedDays) - Number(b.pendingDays);
      return { ...b, availableDays: Number(available.toFixed(2)) };
    });

    return sendSuccess(req, res, enriched);
  } catch (err) {
    next(err);
  }
});

leavesRouter.get('/requests', requirePermission('leaves:apply'), async (req, res, next) => {
  try {
    const scope = (req.query.scope as string) || 'self';
    const status = req.query.status as string | undefined;

    const where: Record<string, unknown> = {
      tenantId: req.user!.tenantId,
      ...(status ? { status } : {}),
    };

    if (scope === 'all' && req.user!.permissions.includes('leaves:approve_all')) {
      // HR / Admin view all requests
    } else if (scope === 'team' && req.user!.permissions.includes('leaves:approve_team') && req.user!.employeeId) {
      const reports = await prisma.employee.findMany({
        where: { tenantId: req.user!.tenantId, managerId: req.user!.employeeId },
        select: { id: true },
      });
      where.employeeId = { in: reports.map((r) => r.id) };
    } else if (req.user!.employeeId) {
      where.employeeId = req.user!.employeeId;
    }

    const requests = await prisma.leaveRequest.findMany({
      where,
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            department: { select: { id: true, name: true } },
          },
        },
        leaveType: { select: { id: true, code: true, name: true, isPaid: true } },
        approvals: { orderBy: { stepOrder: 'asc' } },
      },
      orderBy: { createdAt: 'desc' },
    });

    return sendSuccess(req, res, requests);
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/leaves/requests — Transactional overlap check, holiday exclusion, balance check, idempotency
leavesRouter.post('/requests', requirePermission('leaves:apply'), validateBody(applyLeaveSchema), async (req, res, next) => {
  try {
    const employeeId = req.user!.employeeId;
    if (!employeeId) throw new AppError(400, 'NO_EMPLOYEE_PROFILE', 'User is not linked to an employee record');

    const body = req.body as z.infer<typeof applyLeaveSchema>;
    const idempotencyKey = body.idempotencyKey || (req.headers['idempotency-key'] as string | undefined);

    if (idempotencyKey) {
      const existing = await prisma.leaveRequest.findUnique({
        where: { tenantId_idempotencyKey: { tenantId: req.user!.tenantId, idempotencyKey } },
        include: { leaveType: true },
      });
      if (existing) {
        return sendSuccess(req, res, { ...existing, deduplicated: true });
      }
    }

    const startDate = new Date(body.startDate);
    const endDate = new Date(body.endDate);
    if (isNaN(startDate.getTime()) || isNaN(endDate.getTime()) || endDate < startDate) {
      throw new AppError(400, 'INVALID_DATE_RANGE', 'Valid startDate and endDate (endDate >= startDate) are required');
    }

    const holidays = await prisma.holiday.findMany({
      where: { tenantId: req.user!.tenantId, date: { gte: startDate, lte: endDate } },
    });
    const holidaySet = new Set(holidays.map((h) => h.date.toISOString().slice(0, 10)));

    let totalDays: number;
    try {
      totalDays = calculateLeaveDays(startDate, endDate, body.isHalfDay, holidaySet);
    } catch (e) {
      throw new AppError(400, 'INVALID_LEAVE_DATES', e instanceof Error ? e.message : 'Invalid leave dates');
    }

    if (totalDays <= 0) {
      throw new AppError(400, 'ZERO_WORKING_DAYS', 'Selected dates fall entirely on weekends or company holidays');
    }

    const year = startDate.getUTCFullYear();

    const created = await prisma.$transaction(async (tx) => {
      // 1. Check overlapping active leave requests
      const overlap = await tx.leaveRequest.findFirst({
        where: {
          tenantId: req.user!.tenantId,
          employeeId,
          status: { in: ['PENDING', 'MANAGER_APPROVED', 'APPROVED', 'ESCALATED'] },
          startDate: { lte: endDate },
          endDate: { gte: startDate },
        },
      });
      if (overlap) {
        throw new AppError(409, 'OVERLAPPING_LEAVE', 'An active leave request already overlaps these dates');
      }

      // 2. Check & reserve leave balance with optimistic version lock
      const balance = await tx.leaveBalance.findUnique({
        where: {
          tenantId_employeeId_leaveTypeId_year: {
            tenantId: req.user!.tenantId,
            employeeId,
            leaveTypeId: body.leaveTypeId,
            year,
          },
        },
      });
      if (!balance) {
        throw new AppError(400, 'NO_LEAVE_BALANCE', `No leave balance initialized for year ${year}`);
      }

      const available =
        Number(balance.allocatedDays) +
        Number(balance.carriedForward) -
        Number(balance.usedDays) -
        Number(balance.pendingDays);

      if (available < totalDays) {
        throw new AppError(
          400,
          'INSUFFICIENT_LEAVE_BALANCE',
          `Insufficient leave balance. Available: ${available.toFixed(1)} days, Requested: ${totalDays} days`
        );
      }

      const updatedBal = await tx.leaveBalance.updateMany({
        where: { id: balance.id, version: balance.version },
        data: {
          pendingDays: { increment: totalDays },
          version: { increment: 1 },
        },
      });
      if (updatedBal.count === 0) {
        throw new AppError(409, 'CONCURRENT_MODIFICATION', 'Leave balance was modified concurrently; please retry');
      }

      return tx.leaveRequest.create({
        data: {
          tenantId: req.user!.tenantId,
          employeeId,
          leaveTypeId: body.leaveTypeId,
          startDate,
          endDate,
          totalDays,
          isHalfDay: body.isHalfDay,
          halfDaySession: body.halfDaySession,
          reason: body.reason,
          status: 'PENDING',
          idempotencyKey,
        },
        include: { leaveType: true },
      });
    });

    await recordAudit({
      tenantId: req.user!.tenantId,
      actorUserId: req.user!.id,
      actorRole: req.user!.role,
      action: 'LEAVE_APPLIED',
      resourceType: 'LeaveRequest',
      resourceId: created.id,
      correlationId: req.correlationId,
      details: { totalDays, startDate: body.startDate, endDate: body.endDate },
    });

    await sendEmailNotification(req.user!.tenantId, {
      to: req.user!.email,
      subject: `Leave Request Submitted (${totalDays} days)`,
      body: `Your leave request from ${body.startDate} to ${body.endDate} has been submitted for approval.`,
      correlationId: req.correlationId,
    }).catch(() => {});

    return sendSuccess(req, res, created, 201);
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/leaves/requests/:id/decide — Transactional Manager -> HR approval chain (H-05 hardened)
leavesRouter.post('/requests/:id/decide', validateBody(decisionSchema), async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof decisionSchema>;

    const result = await prisma.$transaction(async (tx) => {
      const leaveReq = await tx.leaveRequest.findFirst({
        where: { id: req.params.id, tenantId: req.user!.tenantId },
        include: { employee: true, leaveType: true },
      });
      if (!leaveReq) throw new AppError(404, 'LEAVE_NOT_FOUND', 'Leave request not found');

      const transition = evaluateLeaveDecisionTransition({
        actor: req.user!,
        leaveRequest: {
          employeeId: leaveReq.employeeId,
          totalDays: Number(leaveReq.totalDays),
          status: leaveReq.status,
          employeeManagerId: leaveReq.employee.managerId,
        },
        decision: body.decision,
      });

      // Atomic conditional state update prevents concurrent double-approval race conditions
      const claimed = await tx.leaveRequest.updateMany({
        where: { id: leaveReq.id, tenantId: req.user!.tenantId, status: leaveReq.status },
        data: { status: transition.nextStatus },
      });
      if (claimed.count === 0) {
        throw new AppError(409, 'CONCURRENT_MODIFICATION', 'Leave request was modified concurrently; please retry');
      }

      const year = leaveReq.startDate.getUTCFullYear();
      const days = Number(leaveReq.totalDays);

      if (transition.shouldFinalizeBalance) {
        await tx.leaveBalance.updateMany({
          where: {
            tenantId: req.user!.tenantId,
            employeeId: leaveReq.employeeId,
            leaveTypeId: leaveReq.leaveTypeId,
            year,
          },
          data: {
            pendingDays: { decrement: days },
            usedDays: { increment: days },
            version: { increment: 1 },
          },
        });
      } else if (transition.shouldReleasePendingBalance) {
        await tx.leaveBalance.updateMany({
          where: {
            tenantId: req.user!.tenantId,
            employeeId: leaveReq.employeeId,
            leaveTypeId: leaveReq.leaveTypeId,
            year,
          },
          data: {
            pendingDays: { decrement: days },
            version: { increment: 1 },
          },
        });
      }

      await tx.leaveApproval.create({
        data: {
          leaveRequestId: leaveReq.id,
          approverId: req.user!.id,
          approverRole: req.user!.role,
          stepOrder: transition.stepOrder,
          decision: body.decision,
          comment: body.comment,
        },
      });

      return tx.leaveRequest.findUniqueOrThrow({
        where: { id: leaveReq.id },
        include: { leaveType: true, employee: { select: { firstName: true, lastName: true, email: true } } },
      });
    });

    await recordAudit({
      tenantId: req.user!.tenantId,
      actorUserId: req.user!.id,
      actorRole: req.user!.role,
      action: `LEAVE_${result.status}`,
      resourceType: 'LeaveRequest',
      resourceId: result.id,
      correlationId: req.correlationId,
      details: { comment: body.comment },
    });

    await enqueueJob(
      'peoplecore-jobs',
      'leave-decision-notification',
      {
        tenantId: req.user!.tenantId,
        leaveRequestId: result.id,
        status: result.status,
        employeeEmail: result.employee.email,
        correlationId: req.correlationId,
      },
      `leave-decision:${result.id}:${result.status}`
    ).catch(() => {});

    return sendSuccess(req, res, result);
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/leaves/requests/:id/cancel — Employee cancels pending leave and releases pendingDays
leavesRouter.post('/requests/:id/cancel', requirePermission('leaves:apply'), async (req, res, next) => {
  try {
    const result = await prisma.$transaction(async (tx) => {
      const leaveReq = await tx.leaveRequest.findFirst({
        where: { id: req.params.id, tenantId: req.user!.tenantId },
      });
      if (!leaveReq) throw new AppError(404, 'LEAVE_NOT_FOUND', 'Leave request not found');
      if (leaveReq.employeeId !== req.user!.employeeId && !req.user!.permissions.includes('leaves:approve_all')) {
        throw new AppError(403, 'FORBIDDEN', 'You can only cancel your own leave requests');
      }
      if (!['PENDING', 'MANAGER_APPROVED'].includes(leaveReq.status)) {
        throw new AppError(409, 'CANNOT_CANCEL', `Cannot cancel a leave request in ${leaveReq.status} status`);
      }

      const year = leaveReq.startDate.getUTCFullYear();
      await tx.leaveBalance.updateMany({
        where: {
          tenantId: req.user!.tenantId,
          employeeId: leaveReq.employeeId,
          leaveTypeId: leaveReq.leaveTypeId,
          year,
        },
        data: {
          pendingDays: { decrement: Number(leaveReq.totalDays) },
          version: { increment: 1 },
        },
      });

      return tx.leaveRequest.update({
        where: { id: leaveReq.id },
        data: { status: 'CANCELLED' },
      });
    });

    await enqueueJob(
      'peoplecore-jobs',
      'leave-decision-notification',
      {
        tenantId: req.user!.tenantId,
        leaveRequestId: result.id,
        status: result.status,
        employeeEmail: req.user!.email,
        correlationId: req.correlationId,
      },
      `leave-decision:${result.id}:${result.status}`
    ).catch(() => {});

    return sendSuccess(req, res, result);
  } catch (err) {
    next(err);
  }
});
