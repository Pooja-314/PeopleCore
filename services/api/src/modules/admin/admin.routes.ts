import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../infrastructure/prisma';
import { authenticate, requirePermission } from '../../middleware/auth';
import { sendSuccess } from '../../middleware/errorHandler';
import { validateBody } from '../../middleware/validate';
import { recordAudit } from '../audit/audit.service';
import { metrics } from '../../infrastructure/metrics';
import { getFailedBackgroundJobs, jobLedger, SCHEDULED_JOB_DEFINITIONS } from '../../infrastructure/redis';

export const adminRouter = Router();
adminRouter.use(authenticate);

// Executive Dashboard KPIs — 100% computed from live PostgreSQL records
adminRouter.get('/dashboard', async (req, res, next) => {
  try {
    const tenantId = req.user!.tenantId;
    const now = new Date();
    const ninetyDaysAgo = new Date(now.getTime() - 90 * 86400000);
    const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

    const [
      totalEmployees,
      activeEmployees,
      newHires,
      resignedCount,
      pendingLeaves,
      latestPayroll,
      departments,
      upcomingHolidays,
      todayAttendance,
      onboardingInProgress,
      recentAttendance,
    ] = await Promise.all([
      prisma.employee.count({ where: { tenantId, deletedAt: null } }),
      prisma.employee.count({ where: { tenantId, deletedAt: null, status: { in: ['ACTIVE', 'PROBATION'] } } }),
      prisma.employee.count({ where: { tenantId, deletedAt: null, joiningDate: { gte: ninetyDaysAgo } } }),
      prisma.employee.count({ where: { tenantId, deletedAt: null, status: { in: ['RESIGNED', 'TERMINATED'] } } }),
      prisma.leaveRequest.count({ where: { tenantId, status: { in: ['PENDING', 'MANAGER_APPROVED'] } } }),
      prisma.payrollRun.findFirst({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        include: { period: { select: { code: true, name: true } } },
      }),
      prisma.department.findMany({
        where: { tenantId },
        select: { id: true, code: true, name: true, _count: { select: { employees: true } } },
        orderBy: { name: 'asc' },
      }),
      prisma.holiday.findMany({
        where: { tenantId, date: { gte: todayStart } },
        orderBy: { date: 'asc' },
        take: 5,
      }),
      prisma.attendanceRecord.groupBy({
        by: ['status'],
        where: { tenantId },
        _count: true,
      }),
      prisma.onboardingInstance.count({ where: { tenantId, status: 'IN_PROGRESS' } }),
      prisma.attendanceRecord.groupBy({
        by: ['workDate', 'status'],
        where: { tenantId },
        _count: true,
        orderBy: { workDate: 'asc' },
      }),
    ]);

    const attritionRate = totalEmployees > 0 ? Number(((resignedCount / totalEmployees) * 100).toFixed(1)) : 0;
    const presentTotal = todayAttendance.find((a) => a.status === 'PRESENT')?._count ?? 0;
    const absentTotal = todayAttendance.find((a) => a.status === 'ABSENT')?._count ?? 0;

    // Aggregate daily attendance trend
    const trendMap = new Map<string, { date: string; present: number; absent: number }>();
    for (const row of recentAttendance) {
      const key = row.workDate.toISOString().slice(0, 10);
      if (!trendMap.has(key)) trendMap.set(key, { date: key, present: 0, absent: 0 });
      const item = trendMap.get(key)!;
      if (row.status === 'PRESENT') item.present += row._count;
      if (row.status === 'ABSENT') item.absent += row._count;
    }

    // Only expose payroll financial totals to users with payroll:read permission
    const canViewPayrollTotals = req.user!.permissions.includes('payroll:read');

    return sendSuccess(req, res, {
      kpis: {
        totalEmployees,
        activeEmployees,
        newHiresLast90Days: newHires,
        attritionRate,
        pendingLeaveApprovals: pendingLeaves,
        attendancePresentCount: presentTotal,
        attendanceAbsentCount: absentTotal,
        onboardingInProgress,
      },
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
      departmentDistribution: departments.map((d) => ({
        name: d.name,
        code: d.code,
        count: d._count.employees,
      })),
      attendanceTrend: Array.from(trendMap.values()).slice(-10),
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
