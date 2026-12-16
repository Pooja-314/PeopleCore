import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../infrastructure/prisma';
import { authenticate, requirePermission } from '../../middleware/auth';
import { sendSuccess } from '../../middleware/errorHandler';
import { validateBody } from '../../middleware/validate';
import { recordAudit } from '../audit/audit.service';
import { metrics } from '../../infrastructure/metrics';
import { getFailedBackgroundJobs, jobLedger, SCHEDULED_JOB_DEFINITIONS } from '../../infrastructure/redis';
import {
  buildAttendanceTrend,
  DASHBOARD_SCOPE_LABELS,
  resolveDashboardScope,
} from '../security/authz.helpers';

export const adminRouter = Router();
adminRouter.use(authenticate);

// Role-Scoped Dashboard API — 100% computed from live PostgreSQL records with server-enforced RBAC
adminRouter.get('/dashboard', async (req, res, next) => {
  try {
    const actor = req.user!;
    const tenantId = actor.tenantId;
    const scope = resolveDashboardScope(actor);
    const scopeLabel = DASHBOARD_SCOPE_LABELS[scope];
    const now = new Date();
    const ninetyDaysAgo = new Date(now.getTime() - 90 * 86400000);
    const thirtyDaysAhead = new Date(now.getTime() + 30 * 86400000);
    const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const todayUtcKey = todayStart.toISOString().slice(0, 10);

    const upcomingHolidays = await prisma.holiday.findMany({
      where: { tenantId, date: { gte: todayStart } },
      orderBy: { date: 'asc' },
      take: 5,
    });

    // =========================================================================
    // 1. EMPLOYEE — SELF SCOPE (No org-wide headcount, attrition, or payroll)
    // =========================================================================
    if (scope === 'SELF') {
      if (!actor.employeeId) {
        return sendSuccess(req, res, {
          scope,
          scopeLabel,
          personal: {
            todayAttendance: null,
            assignedShift: null,
            leaveBalances: [],
            recentLeaveRequests: [],
            latestPayslip: null,
            expiringDocumentsCount: 0,
          },
          upcomingHolidays,
        });
      }

      const canReadOwnPayslip = actor.permissions.includes('payslips:read_own');
      const [todayAttendance, shiftAssignment, leaveBalances, recentLeaveRequests, latestPayslip, expiringDocs] =
        await Promise.all([
          prisma.attendanceRecord.findFirst({
            where: { tenantId, employeeId: actor.employeeId, workDate: todayStart },
            select: { workDate: true, status: true, checkInAt: true, checkOutAt: true, workingMinutes: true, lateMinutes: true },
          }),
          prisma.shiftAssignment.findFirst({
            where: { tenantId, employeeId: actor.employeeId },
            orderBy: { effectiveFrom: 'desc' },
            include: { shift: { select: { name: true, code: true, startTime: true, endTime: true, timezone: true } } },
          }),
          prisma.leaveBalance.findMany({
            where: { tenantId, employeeId: actor.employeeId, year: now.getUTCFullYear() },
            include: { leaveType: { select: { code: true, name: true } } },
            orderBy: { leaveType: { name: 'asc' } },
          }),
          prisma.leaveRequest.findMany({
            where: { tenantId, employeeId: actor.employeeId },
            include: { leaveType: { select: { code: true, name: true } } },
            orderBy: { createdAt: 'desc' },
            take: 5,
          }),
          canReadOwnPayslip
            ? prisma.payslip.findFirst({
                where: { tenantId, employeeId: actor.employeeId },
                orderBy: { issuedAt: 'desc' },
                select: {
                  id: true,
                  payslipNumber: true,
                  grossSalary: true,
                  totalDeductions: true,
                  netSalary: true,
                  currency: true,
                  issuedAt: true,
                  payrollRun: { select: { period: { select: { name: true, code: true } } } },
                },
              })
            : Promise.resolve(null),
          prisma.employeeDocument.count({
            where: {
              tenantId,
              employeeId: actor.employeeId,
              deletedAt: null,
              expiresAt: { gte: todayStart, lte: thirtyDaysAhead },
            },
          }),
        ]);

      return sendSuccess(req, res, {
        scope,
        scopeLabel,
        personal: {
          todayAttendance,
          assignedShift: shiftAssignment?.shift ?? null,
          leaveBalances: leaveBalances.map((b) => ({
            leaveType: b.leaveType.name,
            code: b.leaveType.code,
            allocated: Number(b.allocatedDays),
            used: Number(b.usedDays),
            pending: Number(b.pendingDays),
            available: Math.max(0, Number(b.allocatedDays) + Number(b.carriedForward) - Number(b.usedDays) - Number(b.pendingDays)),
          })),
          recentLeaveRequests: recentLeaveRequests.map((lr) => ({
            id: lr.id,
            leaveType: lr.leaveType.name,
            startDate: lr.startDate,
            endDate: lr.endDate,
            totalDays: Number(lr.totalDays),
            status: lr.status,
          })),
          latestPayslip: latestPayslip
            ? {
                id: latestPayslip.id,
                payslipNumber: latestPayslip.payslipNumber,
                period: latestPayslip.payrollRun.period.name,
                grossSalary: latestPayslip.grossSalary,
                totalDeductions: latestPayslip.totalDeductions,
                netSalary: latestPayslip.netSalary,
                currency: latestPayslip.currency,
              }
            : null,
          expiringDocumentsCount: expiringDocs,
        },
        upcomingHolidays,
      });
    }

    // =========================================================================
    // 2. MANAGER — TEAM SCOPE (Strictly Employee.managerId = actor.employeeId)
    // =========================================================================
    if (scope === 'TEAM') {
      if (!actor.employeeId) {
        return sendSuccess(req, res, {
          scope,
          scopeLabel,
          teamKpis: {
            teamHeadcount: 0,
            teamActive: 0,
            teamPresentToday: 0,
            teamAbsentToday: 0,
            pendingTeamLeaveApprovals: 0,
            teamOnboardingInProgress: 0,
            pendingAgentApprovals: 0,
          },
          attendanceTrend: [],
          todayAttendanceInProgress: null,
          pendingTeamLeaves: [],
          upcomingHolidays,
        });
      }

      const directReports = await prisma.employee.findMany({
        where: { tenantId, deletedAt: null, managerId: actor.employeeId },
        select: { id: true, status: true },
      });
      const teamIds = directReports.map((e) => e.id);
      const teamActive = directReports.filter((e) => e.status === 'ACTIVE' || e.status === 'PROBATION').length;

      if (teamIds.length === 0) {
        return sendSuccess(req, res, {
          scope,
          scopeLabel,
          teamKpis: {
            teamHeadcount: 0,
            teamActive: 0,
            teamPresentToday: 0,
            teamAbsentToday: 0,
            pendingTeamLeaveApprovals: 0,
            teamOnboardingInProgress: 0,
            pendingAgentApprovals: 0,
          },
          attendanceTrend: [],
          todayAttendanceInProgress: null,
          pendingTeamLeaves: [],
          upcomingHolidays,
        });
      }

      const [pendingLeavesCount, pendingTeamLeaves, teamAttendanceRows, teamOnboarding, pendingAgentApprovals] =
        await Promise.all([
          prisma.leaveRequest.count({
            where: { tenantId, employeeId: { in: teamIds }, status: 'PENDING' },
          }),
          prisma.leaveRequest.findMany({
            where: { tenantId, employeeId: { in: teamIds }, status: 'PENDING' },
            include: {
              employee: { select: { firstName: true, lastName: true, employeeCode: true } },
              leaveType: { select: { name: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 5,
          }),
          prisma.attendanceRecord.groupBy({
            by: ['workDate', 'status'],
            where: { tenantId, employeeId: { in: teamIds } },
            _count: true,
            orderBy: { workDate: 'asc' },
          }),
          prisma.onboardingInstance.count({
            where: { tenantId, employeeId: { in: teamIds }, status: 'IN_PROGRESS' },
          }),
          actor.permissions.includes('agent:approve')
            ? prisma.humanApproval.count({
                where: { tenantId, status: 'PENDING', execution: { userId: actor.id } },
              })
            : Promise.resolve(0),
        ]);

      const { attendanceTrend, todayAttendanceInProgress } = buildAttendanceTrend(teamAttendanceRows, todayUtcKey);

      return sendSuccess(req, res, {
        scope,
        scopeLabel,
        teamKpis: {
          teamHeadcount: teamIds.length,
          teamActive,
          teamPresentToday: todayAttendanceInProgress?.present ?? 0,
          teamAbsentToday: todayAttendanceInProgress?.absent ?? 0,
          pendingTeamLeaveApprovals: pendingLeavesCount,
          teamOnboardingInProgress: teamOnboarding,
          pendingAgentApprovals,
        },
        attendanceTrend,
        todayAttendanceInProgress,
        pendingTeamLeaves: pendingTeamLeaves.map((lr) => ({
          id: lr.id,
          employeeName: `${lr.employee.firstName} ${lr.employee.lastName}`,
          employeeCode: lr.employee.employeeCode,
          leaveType: lr.leaveType.name,
          totalDays: Number(lr.totalDays),
          startDate: lr.startDate,
          endDate: lr.endDate,
          status: lr.status,
        })),
        upcomingHolidays,
      });
    }

    // =========================================================================
    // 3. PAYROLL_SPECIALIST — PAYROLL OPERATIONS SCOPE
    // =========================================================================
    if (scope === 'PAYROLL') {
      const canViewPayrollTotals = actor.permissions.includes('payroll:read');
      const [
        activeEmployees,
        activeSalaryStructures,
        openPeriod,
        latestPayroll,
        recentRuns,
        failedOrDraftRunsCount,
        unpaidLeaveAgg,
        overtimeAgg,
      ] = await Promise.all([
        prisma.employee.count({ where: { tenantId, deletedAt: null, status: { in: ['ACTIVE', 'PROBATION'] } } }),
        prisma.employeeSalaryStructure.count({ where: { tenantId, isActive: true } }),
        prisma.payrollPeriod.findFirst({ where: { tenantId, status: 'OPEN' }, orderBy: { startDate: 'desc' } }),
        prisma.payrollRun.findFirst({
          where: { tenantId },
          orderBy: { createdAt: 'desc' },
          include: { period: { select: { code: true, name: true } } },
        }),
        prisma.payrollRun.findMany({
          where: { tenantId },
          orderBy: { createdAt: 'desc' },
          take: 5,
          include: { period: { select: { code: true, name: true } } },
        }),
        prisma.payrollRun.count({ where: { tenantId, status: { in: ['FAILED', 'DRAFT'] } } }),
        prisma.leaveRequest.aggregate({
          where: { tenantId, status: 'APPROVED', leaveType: { isPaid: false } },
          _sum: { totalDays: true },
        }),
        prisma.attendanceRecord.aggregate({
          where: { tenantId },
          _sum: { overtimeMinutes: true },
        }),
      ]);

      const salaryCoveragePct =
        activeEmployees > 0 ? Math.min(100, Number(((activeSalaryStructures / activeEmployees) * 100).toFixed(1))) : 0;

      return sendSuccess(req, res, {
        scope,
        scopeLabel,
        payrollMetrics: {
          currentPeriod: openPeriod ? { code: openPeriod.code, name: openPeriod.name, status: openPeriod.status } : null,
          activeEmployees,
          salaryStructuresActive: activeSalaryStructures,
          salaryCoveragePct,
          openExceptionsCount: failedOrDraftRunsCount,
          unpaidLeaveDaysApproved: Number(unpaidLeaveAgg._sum.totalDays ?? 0),
          overtimeHoursRecorded: Number((((overtimeAgg._sum.overtimeMinutes ?? 0) as number) / 60).toFixed(1)),
          recentRuns: recentRuns.map((r) => ({
            id: r.id,
            period: r.period.name,
            status: r.status,
            totalEmployees: r.totalEmployees,
            ...(canViewPayrollTotals
              ? { totalGross: r.totalGross, totalNet: r.totalNet, currency: r.currency }
              : { redacted: true }),
          })),
        },
        payrollStatus: latestPayroll
          ? {
              period: latestPayroll.period.name,
              status: latestPayroll.status,
              totalEmployees: latestPayroll.totalEmployees,
              ...(canViewPayrollTotals
                ? { totalGross: latestPayroll.totalGross, totalNet: latestPayroll.totalNet, currency: latestPayroll.currency }
                : { redacted: true }),
            }
          : null,
        upcomingHolidays,
      });
    }

    // =========================================================================
    // 4. ADMIN (ORGANIZATION) & HR_OFFICER (ORGANIZATION_HR)
    // =========================================================================
    const isAdminScope = scope === 'ORGANIZATION';
    const canViewPayrollTotals = isAdminScope && actor.permissions.includes('payroll:read');

    const [
      totalEmployees,
      activeEmployees,
      newHires,
      resignedCount,
      pendingLeaves,
      hrEscalatedLeaves,
      expiringDocuments30d,
      latestPayroll,
      departments,
      onboardingInProgress,
      recentAttendance,
      failedJobs,
    ] = await Promise.all([
      prisma.employee.count({ where: { tenantId, deletedAt: null } }),
      prisma.employee.count({ where: { tenantId, deletedAt: null, status: { in: ['ACTIVE', 'PROBATION'] } } }),
      prisma.employee.count({ where: { tenantId, deletedAt: null, joiningDate: { gte: ninetyDaysAgo } } }),
      prisma.employee.count({ where: { tenantId, deletedAt: null, status: { in: ['RESIGNED', 'TERMINATED'] } } }),
      prisma.leaveRequest.count({ where: { tenantId, status: { in: ['PENDING', 'MANAGER_APPROVED'] } } }),
      prisma.leaveRequest.count({ where: { tenantId, status: 'MANAGER_APPROVED' } }),
      prisma.employeeDocument.count({
        where: { tenantId, deletedAt: null, expiresAt: { gte: todayStart, lte: thirtyDaysAhead } },
      }),
      isAdminScope
        ? prisma.payrollRun.findFirst({
            where: { tenantId },
            orderBy: { createdAt: 'desc' },
            include: { period: { select: { code: true, name: true } } },
          })
        : Promise.resolve(null),
      prisma.department.findMany({
        where: { tenantId },
        select: { id: true, code: true, name: true, _count: { select: { employees: true } } },
        orderBy: { name: 'asc' },
      }),
      prisma.onboardingInstance.count({ where: { tenantId, status: 'IN_PROGRESS' } }),
      prisma.attendanceRecord.groupBy({
        by: ['workDate', 'status'],
        where: { tenantId },
        _count: true,
        orderBy: { workDate: 'asc' },
      }),
      isAdminScope
        ? getFailedBackgroundJobs(tenantId).catch(() => ({ durableFailed: [], bullmqFailed: [] }))
        : Promise.resolve({ durableFailed: [], bullmqFailed: [] }),
    ]);

    const attritionRate = totalEmployees > 0 ? Number(((resignedCount / totalEmployees) * 100).toFixed(1)) : 0;
    const { attendanceTrend, todayAttendanceInProgress } = buildAttendanceTrend(recentAttendance, todayUtcKey);

    return sendSuccess(req, res, {
      scope,
      scopeLabel,
      kpis: {
        totalEmployees,
        activeEmployees,
        newHiresLast90Days: newHires,
        attritionRate,
        pendingLeaveApprovals: pendingLeaves,
        hrEscalatedLeaves,
        onboardingInProgress,
        expiringDocuments30d,
      },
      ...(isAdminScope
        ? {
            payrollStatus: latestPayroll
              ? {
                  period: latestPayroll.period.name,
                  status: latestPayroll.status,
                  totalEmployees: latestPayroll.totalEmployees,
                  ...(canViewPayrollTotals
                    ? {
                        totalGross: latestPayroll.totalGross,
                        totalNet: latestPayroll.totalNet,
                        currency: latestPayroll.currency,
                      }
                    : { redacted: true }),
                }
              : null,
            systemHealth: {
              failedJobsCount: failedJobs.durableFailed.length + failedJobs.bullmqFailed.length,
              scheduledJobsCount: SCHEDULED_JOB_DEFINITIONS.length,
            },
          }
        : { payrollStatus: null }),
      departmentDistribution: departments.map((d) => ({
        name: d.name,
        code: d.code,
        count: d._count.employees,
      })),
      attendanceTrend,
      todayAttendanceInProgress,
      upcomingHolidays,
    });
  } catch (err) {
    next(err);
  }
});

// Notifications for current user
adminRouter.get('/notifications', async (req, res, next) => {
  try {
    const notifications = await prisma.notification.findMany({
      where: { tenantId: req.user!.tenantId, userId: req.user!.id },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    return sendSuccess(req, res, notifications);
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/notifications/:id/read', async (req, res, next) => {
  try {
    await prisma.notification.updateMany({
      where: { id: req.params.id, tenantId: req.user!.tenantId, userId: req.user!.id },
      data: { isRead: true, readAt: new Date() },
    });
    return sendSuccess(req, res, { read: true });
  } catch (err) {
    next(err);
  }
});

// Feature flags management
adminRouter.get('/feature-flags', async (req, res, next) => {
  try {
    const flags = await prisma.featureFlag.findMany({
      where: { tenantId: req.user!.tenantId },
      orderBy: { key: 'asc' },
    });
    return sendSuccess(req, res, flags);
  } catch (err) {
    next(err);
  }
});

adminRouter.patch(
  '/feature-flags/:key',
  requirePermission('admin:manage'),
  validateBody(z.object({ enabled: z.boolean() })),
  async (req, res, next) => {
    try {
      const updated = await prisma.featureFlag.upsert({
        where: { tenantId_key: { tenantId: req.user!.tenantId, key: req.params.key } },
        update: { enabled: req.body.enabled },
        create: { tenantId: req.user!.tenantId, key: req.params.key, enabled: req.body.enabled },
      });

      await recordAudit({
        tenantId: req.user!.tenantId,
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: 'FEATURE_FLAG_UPDATED',
        resourceType: 'FeatureFlag',
        resourceId: updated.key,
        correlationId: req.correlationId,
        details: { key: updated.key, enabled: updated.enabled },
      });

      return sendSuccess(req, res, updated);
    } catch (err) {
      next(err);
    }
  }
);

// Users & Roles administration
adminRouter.get('/users', requirePermission('admin:manage'), async (req, res, next) => {
  try {
    const users = await prisma.user.findMany({
      where: { tenantId: req.user!.tenantId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        isActive: true,
        lastLoginAt: true,
        role: { select: { id: true, code: true, name: true } },
      },
      orderBy: { email: 'asc' },
    });
    return sendSuccess(req, res, users);
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/roles', requirePermission('admin:manage'), async (req, res, next) => {
  try {
    const roles = await prisma.role.findMany({
      where: { tenantId: req.user!.tenantId },
      include: {
        permissions: { include: { permission: true } },
        _count: { select: { users: true } },
      },
    });
    return sendSuccess(req, res, roles);
  } catch (err) {
    next(err);
  }
});

// Operational monitoring snapshot (durable failed-job visibility across worker & API processes — F-05)
adminRouter.get('/monitoring', requirePermission('admin:manage'), async (req, res, next) => {
  try {
    const failedJobs = await getFailedBackgroundJobs(req.user!.tenantId);
    return sendSuccess(req, res, {
      metrics: metrics.getSnapshot(),
      failedJobs,
      scheduledJobs: SCHEDULED_JOB_DEFINITIONS,
      recentJobs: jobLedger.slice(0, 20),
    });
  } catch (err) {
    next(err);
  }
});
