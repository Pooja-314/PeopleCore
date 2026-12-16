import { Router } from 'express';
import { prisma } from '../../infrastructure/prisma';
import { authenticate, requirePermission } from '../../middleware/auth';
import { sendSuccess } from '../../middleware/errorHandler';
import { requestWorkforceAnalyticsReport } from '../../infrastructure/internalClient';
import { DASHBOARD_SCOPE_LABELS, resolveDashboardScope } from '../security/authz.helpers';

export const analyticsRouter = Router();
analyticsRouter.use(authenticate);

// GET /api/v1/analytics/report — Fetches server-scoped tenant data from PostgreSQL and delegates calculation to FastAPI (:8002)
analyticsRouter.get('/report', requirePermission('analytics:read'), async (req, res, next) => {
  try {
    const actor = req.user!;
    const tenantId = actor.tenantId;
    const scope = resolveDashboardScope(actor);
    const scopeLabel = DASHBOARD_SCOPE_LABELS[scope];

    // MANAGER is strictly scoped to direct reports (Employee.managerId = actor.employeeId);
    // never allow a manager to widen scope by omitting or manipulating ?department=.
    const isTeamScoped = scope === 'TEAM';
    if (isTeamScoped && !actor.employeeId) {
      return sendSuccess(req, res, {
        scope,
        scopeLabel,
        summary: {
          totalEmployees: 0,
          activeEmployees: 0,
          exitedEmployees: 0,
          attritionRatePct: 0,
          attendanceRatePct: 100,
          absenteeismRatePct: 0,
          totalOvertimeHours: 0,
        },
        departmentDistribution: [],
        workforceComposition: [],
        hiringTrend: [],
        attritionTrend: [],
        attendanceTrend: [],
        leaveUtilization: [],
      });
    }

    const departmentFilter = isTeamScoped
      ? undefined
      : (req.query.department as string | undefined)?.trim() || undefined;

    const employeeWhere = isTeamScoped
      ? { tenantId, deletedAt: null, managerId: actor.employeeId! }
      : { tenantId, deletedAt: null };

    const attendanceWhere = isTeamScoped
      ? { tenantId, employee: { managerId: actor.employeeId!, deletedAt: null } }
      : { tenantId };

    const leaveWhere = isTeamScoped
      ? { tenantId, employee: { managerId: actor.employeeId!, deletedAt: null } }
      : { tenantId };

    const [employees, attendance, leaves] = await Promise.all([
      prisma.employee.findMany({
        where: employeeWhere,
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
        where: attendanceWhere,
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
        where: leaveWhere,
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
        tenantId: actor.tenantId,
        userId: actor.id,
        role: actor.role,
        permissions: actor.permissions,
      },
      correlationId: req.correlationId,
    });

    return sendSuccess(req, res, {
      ...(report as Record<string, unknown>),
      scope,
      scopeLabel,
    });
  } catch (err) {
    next(err);
  }
});
