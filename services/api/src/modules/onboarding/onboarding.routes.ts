import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../infrastructure/prisma';
import { authenticate, requirePermission } from '../../middleware/auth';
import { AppError, sendSuccess } from '../../middleware/errorHandler';
import { validateBody } from '../../middleware/validate';
import { recordAudit } from '../audit/audit.service';
import { assertCanUpdateOnboardingTask } from '../security/authz.helpers';

export const onboardingRouter = Router();
onboardingRouter.use(authenticate);

const startOnboardingSchema = z.object({
  employeeId: z.string().uuid(),
  templateId: z.string().uuid().optional(),
  workflowType: z.enum(['ONBOARDING', 'OFFBOARDING']).default('ONBOARDING'),
});

const updateTaskSchema = z.object({
  status: z.enum(['PENDING', 'IN_PROGRESS', 'COMPLETED', 'SKIPPED']),
  notes: z.string().max(500).optional(),
});

onboardingRouter.get('/templates', requirePermission('onboarding:read'), async (req, res, next) => {
  try {
    const templates = await prisma.onboardingTemplate.findMany({
      where: { tenantId: req.user!.tenantId },
      orderBy: { createdAt: 'desc' },
    });
    return sendSuccess(req, res, templates);
  } catch (err) {
    next(err);
  }
});

onboardingRouter.get('/instances', requirePermission('onboarding:read'), async (req, res, next) => {
  try {
    const canSeeAll = req.user!.permissions.includes('onboarding:write');
    const instances = await prisma.onboardingInstance.findMany({
      where: {
        tenantId: req.user!.tenantId,
        ...(!canSeeAll && req.user!.employeeId ? { employeeId: req.user!.employeeId } : {}),
      },
      include: {
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true, status: true } },
        tasks: { orderBy: { createdAt: 'asc' } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return sendSuccess(req, res, instances);
  } catch (err) {
    next(err);
  }
});

onboardingRouter.post(
  '/instances',
  requirePermission('onboarding:write'),
  validateBody(startOnboardingSchema),
  async (req, res, next) => {
    try {
      const { employeeId, templateId, workflowType } = req.body as z.infer<typeof startOnboardingSchema>;
      const employee = await prisma.employee.findFirst({
        where: { id: employeeId, tenantId: req.user!.tenantId },
      });
      if (!employee) throw new AppError(404, 'EMPLOYEE_NOT_FOUND', 'Employee not found');

      let taskDefs: Array<{ title: string; category: string; dueOffsetDays: number; ownerRole: string }> = [
        { title: 'Complete HR Documentation', category: 'HR', dueOffsetDays: 3, ownerRole: 'EMPLOYEE' },
        { title: 'IT Access & Hardware Provisioning', category: 'IT', dueOffsetDays: 2, ownerRole: 'ADMIN' },
      ];

      if (templateId) {
        const tmpl = await prisma.onboardingTemplate.findFirst({
          where: { id: templateId, tenantId: req.user!.tenantId },
        });
        if (tmpl && Array.isArray(tmpl.tasksJson)) {
          taskDefs = tmpl.tasksJson as typeof taskDefs;
        }
      } else if (workflowType === 'OFFBOARDING') {
        taskDefs = [
          { title: 'Conduct Exit Interview', category: 'HR', dueOffsetDays: 5, ownerRole: 'HR_OFFICER' },
          { title: 'Revoke SSO, VPN & Repository Access', category: 'IT', dueOffsetDays: 1, ownerRole: 'ADMIN' },
          { title: 'Retrieve Company Hardware', category: 'IT', dueOffsetDays: 2, ownerRole: 'ADMIN' },
          { title: 'Final Settlement & Leave Encashment Review', category: 'PAYROLL', dueOffsetDays: 7, ownerRole: 'PAYROLL_SPECIALIST' },
        ];
      }

      const now = Date.now();
      const instance = await prisma.onboardingInstance.create({
        data: {
          tenantId: req.user!.tenantId,
          employeeId,
          templateId,
          workflowType,
          status: 'IN_PROGRESS',
          tasks: {
            create: taskDefs.map((t) => ({
              title: t.title,
              category: t.category,
              ownerRole: t.ownerRole,
              dueDate: new Date(now + (t.dueOffsetDays || 5) * 86400000),
              status: 'PENDING',
            })),
          },
        },
        include: { tasks: true },
      });

      await recordAudit({
        tenantId: req.user!.tenantId,
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: `${workflowType}_STARTED`,
        resourceType: 'OnboardingInstance',
        resourceId: instance.id,
        correlationId: req.correlationId,
        details: { employeeId },
      });

      return sendSuccess(req, res, instance, 201);
    } catch (err) {
      next(err);
    }
  }
);

onboardingRouter.patch(
  '/tasks/:taskId',
  requirePermission('onboarding:read'),
  validateBody(updateTaskSchema),
  async (req, res, next) => {
    try {
      const task = await prisma.onboardingTask.findUnique({
        where: { id: req.params.taskId },
        include: {
          instance: {
            include: {
              employee: { select: { id: true, managerId: true } },
            },
          },
        },
      });
      assertCanUpdateOnboardingTask(req.user!, task);

      const { status, notes } = req.body as z.infer<typeof updateTaskSchema>;
      const updated = await prisma.onboardingTask.update({
        where: { id: task!.id },
        data: {
          status,
          notes,
          completedAt: status === 'COMPLETED' ? new Date() : null,
          completedBy: status === 'COMPLETED' ? req.user!.id : null,
        },
      });

      // Check if all tasks are done -> mark instance completed
      const remaining = await prisma.onboardingTask.count({
        where: { instanceId: task!.instanceId, status: { notIn: ['COMPLETED', 'SKIPPED'] } },
      });
      if (remaining === 0) {
        await prisma.onboardingInstance.update({
          where: { id: task!.instanceId },
          data: { status: 'COMPLETED', completedAt: new Date() },
        });
      }

      return sendSuccess(req, res, updated);
    } catch (err) {
      next(err);
    }
  }
);
