import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../infrastructure/prisma';
import { authenticate, requirePermission } from '../../middleware/auth';
import { AppError, sendSuccess } from '../../middleware/errorHandler';
import { validateBody } from '../../middleware/validate';
import { assertCanCreatePerformanceGoal } from '../security/authz.helpers';

export const performanceRouter = Router();
performanceRouter.use(authenticate);

const goalSchema = z.object({
  cycleId: z.string().uuid(),
  employeeId: z.string().uuid().optional(),
  title: z.string().min(3).max(200),
  description: z.string().optional(),
  kpiMetric: z.string().optional(),
  weight: z.number().int().min(5).max(100).default(25),
  progress: z.number().int().min(0).max(100).default(0),
});

const selfAssessmentSchema = z.object({
  selfAssessment: z.string().min(10).max(3000),
  selfRating: z.number().min(1).max(5),
});

const managerAssessmentSchema = z.object({
  managerAssessment: z.string().min(10).max(3000),
  managerRating: z.number().min(1).max(5),
  finalRating: z.number().min(1).max(5).optional(),
  feedback: z.string().max(2000).optional(),
});

performanceRouter.get('/cycles', requirePermission('performance:read'), async (req, res, next) => {
  try {
    const cycles = await prisma.performanceCycle.findMany({
      where: { tenantId: req.user!.tenantId },
      orderBy: { startDate: 'desc' },
    });
    return sendSuccess(req, res, cycles);
  } catch (err) {
    next(err);
  }
});

performanceRouter.get('/goals', requirePermission('performance:read'), async (req, res, next) => {
  try {
    const canManage = req.user!.permissions.includes('performance:manage');
    const employeeId = (req.query.employeeId as string | undefined) || (!canManage ? req.user!.employeeId ?? undefined : undefined);

    const goals = await prisma.performanceGoal.findMany({
      where: {
        tenantId: req.user!.tenantId,
        ...(employeeId ? { employeeId } : {}),
      },
      include: {
        cycle: { select: { id: true, name: true } },
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return sendSuccess(req, res, goals);
  } catch (err) {
    next(err);
  }
});

performanceRouter.post('/goals', requirePermission('performance:read'), validateBody(goalSchema), async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof goalSchema>;
    const targetEmployeeId = body.employeeId || req.user!.employeeId;
    if (!targetEmployeeId) throw new AppError(400, 'EMPLOYEE_REQUIRED', 'Target employee ID is required');

    const [cycle, targetEmployee] = await Promise.all([
      prisma.performanceCycle.findFirst({
        where: { id: body.cycleId, tenantId: req.user!.tenantId },
        select: { id: true },
      }),
      prisma.employee.findFirst({
        where: { id: targetEmployeeId, tenantId: req.user!.tenantId, deletedAt: null },
        select: { id: true, tenantId: true, managerId: true },
      }),
    ]);

    if (!cycle) throw new AppError(404, 'CYCLE_NOT_FOUND', 'Performance cycle not found');
    assertCanCreatePerformanceGoal(req.user!, targetEmployee);

    const goal = await prisma.performanceGoal.create({
      data: {
        tenantId: req.user!.tenantId,
        cycleId: cycle.id,
        employeeId: targetEmployee!.id,
        title: body.title,
        description: body.description,
        kpiMetric: body.kpiMetric,
        weight: body.weight,
        progress: body.progress,
      },
    });
    return sendSuccess(req, res, goal, 201);
  } catch (err) {
    next(err);
  }
});

performanceRouter.get('/reviews', requirePermission('performance:read'), async (req, res, next) => {
  try {
    const canManage = req.user!.permissions.includes('performance:manage');
    const isManager = req.user!.permissions.includes('performance:review_team');

    const where: Record<string, unknown> = { tenantId: req.user!.tenantId };
    if (!canManage && req.user!.employeeId) {
      where.OR = isManager
        ? [{ employeeId: req.user!.employeeId }, { reviewerId: req.user!.employeeId }]
        : [{ employeeId: req.user!.employeeId }];
    }

    const reviews = await prisma.performanceReview.findMany({
      where,
      include: {
        cycle: { select: { id: true, name: true, status: true } },
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
        reviewer: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });
    return sendSuccess(req, res, reviews);
  } catch (err) {
    next(err);
  }
});

performanceRouter.post(
  '/reviews/:id/self-assessment',
  requirePermission('performance:read'),
  validateBody(selfAssessmentSchema),
  async (req, res, next) => {
    try {
      const review = await prisma.performanceReview.findFirst({
        where: { id: req.params.id, tenantId: req.user!.tenantId },
      });
      if (!review) throw new AppError(404, 'REVIEW_NOT_FOUND', 'Performance review not found');
      if (review.employeeId !== req.user!.employeeId && req.user!.role !== 'ADMIN') {
        throw new AppError(403, 'FORBIDDEN', 'You can only submit your own self-assessment');
      }

      const body = req.body as z.infer<typeof selfAssessmentSchema>;
      const updated = await prisma.performanceReview.update({
        where: { id: review.id },
        data: {
          selfAssessment: body.selfAssessment,
          selfRating: body.selfRating,
          status: 'MANAGER_REVIEW',
          submittedAt: new Date(),
        },
      });
      return sendSuccess(req, res, updated);
    } catch (err) {
      next(err);
    }
  }
);

performanceRouter.post(
  '/reviews/:id/manager-assessment',
  requirePermission('performance:review_team'),
  validateBody(managerAssessmentSchema),
  async (req, res, next) => {
    try {
      const review = await prisma.performanceReview.findFirst({
        where: { id: req.params.id, tenantId: req.user!.tenantId },
      });
      if (!review) throw new AppError(404, 'REVIEW_NOT_FOUND', 'Performance review not found');
      if (
        review.reviewerId !== req.user!.employeeId &&
        !req.user!.permissions.includes('performance:manage')
      ) {
        throw new AppError(403, 'FORBIDDEN', 'Only the assigned reviewer or HR can complete this review');
      }

      const body = req.body as z.infer<typeof managerAssessmentSchema>;
      const updated = await prisma.performanceReview.update({
        where: { id: review.id },
        data: {
          managerAssessment: body.managerAssessment,
          managerRating: body.managerRating,
          finalRating: body.finalRating ?? body.managerRating,
          feedback: body.feedback,
          status: 'COMPLETED',
          completedAt: new Date(),
        },
      });
      return sendSuccess(req, res, updated);
    } catch (err) {
      next(err);
    }
  }
);
