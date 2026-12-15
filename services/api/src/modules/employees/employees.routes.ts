import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../infrastructure/prisma';
import { authenticate, requirePermission } from '../../middleware/auth';
import { AppError, sendSuccess } from '../../middleware/errorHandler';
import { validateBody } from '../../middleware/validate';
import { recordAudit } from '../audit/audit.service';

export const employeesRouter = Router();
employeesRouter.use(authenticate);

const createEmployeeSchema = z.object({
  employeeCode: z.string().min(3).max(32),
  firstName: z.string().min(1).max(80),
  lastName: z.string().min(1).max(80),
  email: z.string().email(),
  phone: z.string().optional(),
  timezone: z.string().default('UTC'),
  departmentId: z.string().uuid(),
  teamId: z.string().uuid().optional().nullable(),
  designationId: z.string().uuid(),
  managerId: z.string().uuid().optional().nullable(),
  employmentType: z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN']).default('FULL_TIME'),
  status: z.enum(['ACTIVE', 'PROBATION', 'ON_LEAVE', 'NOTICE_PERIOD', 'TERMINATED', 'RESIGNED']).default('PROBATION'),
  joiningDate: z.string().datetime().or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
});

const updateEmployeeSchema = createEmployeeSchema.partial().omit({ employeeCode: true });

const lifecycleEventSchema = z.object({
  changeType: z.enum(['CONFIRMED', 'PROMOTED', 'TRANSFERRED', 'RESIGNED', 'OFFBOARDED']),
  effectiveDate: z.string(),
  newDepartmentId: z.string().uuid().optional(),
  newDesignationId: z.string().uuid().optional(),
  newManagerId: z.string().uuid().optional().nullable(),
  reason: z.string().min(3).max(500),
});

async function assertNoCircularManager(tenantId: string, employeeId: string, proposedManagerId: string | null | undefined) {
  if (!proposedManagerId) return;
  if (proposedManagerId === employeeId) {
    throw new AppError(400, 'INVALID_HIERARCHY', 'An employee cannot be their own reporting manager');
  }

  let cursor: string | null = proposedManagerId;
  const visited = new Set<string>([employeeId]);
  let depth = 0;

  while (cursor && depth < 25) {
    if (visited.has(cursor)) {
      throw new AppError(400, 'CIRCULAR_HIERARCHY', 'Circular reporting hierarchy detected');
    }
    visited.add(cursor);
    const mgr: { id: string; managerId: string | null } | null = await prisma.employee.findFirst({
      where: { id: cursor, tenantId },
      select: { id: true, managerId: true },
    });
    if (!mgr) {
      throw new AppError(400, 'MANAGER_NOT_FOUND', 'Specified manager does not exist in this tenant');
    }
    cursor = mgr.managerId;
    depth++;
  }
}

// GET /api/v1/employees — Paginated directory with search & filters (never leaks salary fields)
employeesRouter.get('/', requirePermission('employees:read'), async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const search = (req.query.search as string | undefined)?.trim();
    const departmentId = req.query.departmentId as string | undefined;
    const status = req.query.status as string | undefined;
    const managerOnly = req.query.teamOnly === 'true';

    const where: Record<string, unknown> = {
      tenantId: req.user!.tenantId,
      deletedAt: null,
      ...(departmentId ? { departmentId } : {}),
      ...(status ? { status } : {}),
      ...(managerOnly && req.user!.employeeId ? { managerId: req.user!.employeeId } : {}),
      ...(search
        ? {
            OR: [
              { firstName: { contains: search, mode: 'insensitive' } },
              { lastName: { contains: search, mode: 'insensitive' } },
              { email: { contains: search, mode: 'insensitive' } },
              { employeeCode: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [employees, total] = await Promise.all([
      prisma.employee.findMany({
        where,
        orderBy: { employeeCode: 'asc' },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          lastName: true,
          email: true,
          phone: true,
          timezone: true,
          employmentType: true,
          status: true,
          joiningDate: true,
          department: { select: { id: true, code: true, name: true } },
          designation: { select: { id: true, code: true, title: true, grade: true } },
          manager: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
        },
      }),
      prisma.employee.count({ where }),
    ]);

    return sendSuccess(req, res, employees, 200, { page, limit, total });
  } catch (err) {
    next(err);
  }
});

// GET /api/v1/employees/:id — Profile detail (salary strictly omitted here; served only via salary:read endpoint)
employeesRouter.get('/:id', requirePermission('employees:read'), async (req, res, next) => {
  try {
    const employee = await prisma.employee.findFirst({
      where: { id: req.params.id, tenantId: req.user!.tenantId, deletedAt: null },
      include: {
        department: true,
        team: true,
        designation: true,
        manager: { select: { id: true, employeeCode: true, firstName: true, lastName: true, email: true } },
        directReports: { select: { id: true, employeeCode: true, firstName: true, lastName: true, status: true } },
        history: { orderBy: { effectiveDate: 'desc' }, take: 20 },
        shiftAssignments: { include: { shift: true }, orderBy: { effectiveFrom: 'desc' }, take: 3 },
      },
    });

    if (!employee) {
      throw new AppError(404, 'EMPLOYEE_NOT_FOUND', 'Employee record not found');
    }

    return sendSuccess(req, res, employee);
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/employees — Create new employee + initial history
employeesRouter.post('/', requirePermission('employees:write'), validateBody(createEmployeeSchema), async (req, res, next) => {
  try {
    const data = req.body as z.infer<typeof createEmployeeSchema>;
    if (data.managerId) {
      const mgr = await prisma.employee.findFirst({ where: { id: data.managerId, tenantId: req.user!.tenantId } });
      if (!mgr) throw new AppError(400, 'MANAGER_NOT_FOUND', 'Invalid manager ID');
    }

    const employee = await prisma.$transaction(async (tx) => {
      const created = await tx.employee.create({
        data: {
          tenantId: req.user!.tenantId,
          employeeCode: data.employeeCode,
          firstName: data.firstName,
          lastName: data.lastName,
          email: data.email.toLowerCase(),
          phone: data.phone,
          timezone: data.timezone,
          departmentId: data.departmentId,
          teamId: data.teamId ?? null,
          designationId: data.designationId,
          managerId: data.managerId ?? null,
          employmentType: data.employmentType,
          status: data.status,
          joiningDate: new Date(data.joiningDate),
        },
        include: { department: true, designation: true },
      });

      await tx.employmentHistory.create({
        data: {
          tenantId: req.user!.tenantId,
          employeeId: created.id,
          changeType: 'HIRED',
          effectiveDate: new Date(data.joiningDate),
          newValue: { status: created.status, departmentId: created.departmentId, designationId: created.designationId },
          reason: 'Initial hire',
          changedById: req.user!.id,
        },
      });

      return created;
    });

    await recordAudit({
      tenantId: req.user!.tenantId,
      actorUserId: req.user!.id,
      actorRole: req.user!.role,
      action: 'EMPLOYEE_CREATED',
      resourceType: 'Employee',
      resourceId: employee.id,
      correlationId: req.correlationId,
      ipAddress: req.ip,
      details: { employeeCode: employee.employeeCode },
    });

    return sendSuccess(req, res, employee, 201);
  } catch (err) {
    next(err);
  }
});

// PATCH /api/v1/employees/:id — Update employee details with hierarchy cycle check
employeesRouter.patch('/:id', requirePermission('employees:write'), validateBody(updateEmployeeSchema), async (req, res, next) => {
  try {
    const existing = await prisma.employee.findFirst({
      where: { id: req.params.id, tenantId: req.user!.tenantId, deletedAt: null },
    });
    if (!existing) throw new AppError(404, 'EMPLOYEE_NOT_FOUND', 'Employee not found');

    const data = req.body as z.infer<typeof updateEmployeeSchema>;
    if (data.managerId !== undefined) {
      await assertNoCircularManager(req.user!.tenantId, existing.id, data.managerId);
    }

    const updated = await prisma.employee.update({
      where: { id: existing.id },
      data: {
        ...data,
        ...(data.joiningDate ? { joiningDate: new Date(data.joiningDate) } : {}),
      },
      include: { department: true, designation: true },
    });

    await recordAudit({
      tenantId: req.user!.tenantId,
      actorUserId: req.user!.id,
      actorRole: req.user!.role,
      action: 'EMPLOYEE_UPDATED',
      resourceType: 'Employee',
      resourceId: updated.id,
      correlationId: req.correlationId,
      ipAddress: req.ip,
      details: { fields: Object.keys(data) },
    });

    return sendSuccess(req, res, updated);
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/employees/:id/lifecycle — Confirmation, Promotion, Transfer, Resignation, Offboarding
employeesRouter.post(
  '/:id/lifecycle',
  requirePermission('employees:write'),
  validateBody(lifecycleEventSchema),
  async (req, res, next) => {
    try {
      const existing = await prisma.employee.findFirst({
        where: { id: req.params.id, tenantId: req.user!.tenantId, deletedAt: null },
      });
      if (!existing) throw new AppError(404, 'EMPLOYEE_NOT_FOUND', 'Employee not found');

      const body = req.body as z.infer<typeof lifecycleEventSchema>;
      if (body.newManagerId !== undefined) {
        await assertNoCircularManager(req.user!.tenantId, existing.id, body.newManagerId);
      }

      const updateData: Record<string, unknown> = {};
      if (body.changeType === 'CONFIRMED') {
        updateData.status = 'ACTIVE';
        updateData.confirmationDate = new Date(body.effectiveDate);
      } else if (body.changeType === 'PROMOTED' && body.newDesignationId) {
        updateData.designationId = body.newDesignationId;
      } else if (body.changeType === 'TRANSFERRED') {
        if (body.newDepartmentId) updateData.departmentId = body.newDepartmentId;
        if (body.newManagerId !== undefined) updateData.managerId = body.newManagerId;
      } else if (body.changeType === 'RESIGNED') {
        updateData.status = 'NOTICE_PERIOD';
        updateData.exitReason = body.reason;
      } else if (body.changeType === 'OFFBOARDED') {
        updateData.status = 'RESIGNED';
        updateData.exitDate = new Date(body.effectiveDate);
        updateData.exitReason = body.reason;
      }

      const result = await prisma.$transaction(async (tx) => {
        const updated = await tx.employee.update({
          where: { id: existing.id },
          data: updateData,
        });
        const history = await tx.employmentHistory.create({
          data: {
            tenantId: req.user!.tenantId,
            employeeId: existing.id,
            changeType: body.changeType,
            effectiveDate: new Date(body.effectiveDate),
            previousValue: {
              status: existing.status,
              departmentId: existing.departmentId,
              designationId: existing.designationId,
              managerId: existing.managerId,
            },
            newValue: updateData as object,
            reason: body.reason,
            changedById: req.user!.id,
          },
        });
        return { employee: updated, history };
      });

      await recordAudit({
        tenantId: req.user!.tenantId,
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: `EMPLOYEE_LIFECYCLE_${body.changeType}`,
        resourceType: 'Employee',
        resourceId: existing.id,
        correlationId: req.correlationId,
        ipAddress: req.ip,
        details: { changeType: body.changeType, reason: body.reason },
      });

      return sendSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  }
);
