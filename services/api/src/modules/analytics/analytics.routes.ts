import { Router } from 'express';
import { prisma } from '../../infrastructure/prisma';
import { authenticate, requirePermission } from '../../middleware/auth';
import { sendSuccess } from '../../middleware/errorHandler';
import { requestWorkforceAnalyticsReport } from '../../infrastructure/internalClient';

export const analyticsRouter = Router();
analyticsRouter.use(authenticate);

// GET /api/v1/analytics/report — Fetches tenant data from PostgreSQL and delegates calculation to FastAPI (:8002)
analyticsRouter.get('/report', requirePermission('analytics:read'), async (req, res, next) => {
  try {
    const tenantId = req.user!.tenantId;
    const departmentFilter = (req.query.department as string | undefined)?.trim() || undefined;

    const [employees, attendance, leaves] = await Promise.all([
      prisma.employee.findMany({
        where: { tenantId, deletedAt: null },
        select: {
          id: true,
          status: true,
          employmentType: true,
          joiningDate: true,
          exitDate: true,
          department: { select: { name: true } },
        },
      }),
      prisma.attendanceRecord.findMany({
        where: { tenantId },
        select: {
          workDate: true,
          status: true,
          workingMinutes: true,
          overtimeMinutes: true,
          lateMinutes: true,
          employee: { select: { department: { select: { name: true } } } },
        },
        orderBy: { workDate: 'desc' },
        take: 1000,
      }),
      prisma.leaveRequest.findMany({
        where: { tenantId },
        select: {
          totalDays: true,
          status: true,
          leaveType: { select: { name: true } },
          employee: { select: { department: { select: { name: true } } } },
        },
        take: 500,
      }),
    ]);

    const payload = {
      employees: employees.map((e) => ({
        id: e.id,
        department: e.department.name,
        status: e.status,
        employmentType: e.employmentType,
        joiningMonth: e.joiningDate.toISOString().slice(0, 7),
        exitMonth: e.exitDate ? e.exitDate.toISOString().slice(0, 7) : null,
      })),
      attendance: attendance.map((a) => ({
        workDate: a.workDate.toISOString().slice(0, 10),
        department: a.employee.department.name,
        status: a.status,
        workingMinutes: a.workingMinutes,
        overtimeMinutes: a.overtimeMinutes,
        lateMinutes: a.lateMinutes,
      })),
      leaves: leaves.map((l) => ({
        department: l.employee.department.name,
        leaveType: l.leaveType.name,
        totalDays: Number(l.totalDays),
        status: l.status,
      })),
      departmentFilter: departmentFilter ?? null,
    };

    const report = await requestWorkforceAnalyticsReport({
      payload,
      actor: {
        tenantId: req.user!.tenantId,
        userId: req.user!.id,
        role: req.user!.role,
        permissions: req.user!.permissions,
      },
      correlationId: req.correlationId,
    });

    return sendSuccess(req, res, report);
  } catch (err) {
    next(err);
  }
});
