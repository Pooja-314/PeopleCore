import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../infrastructure/prisma';
import { authenticate, requirePermission } from '../../middleware/auth';
import { AppError, sendSuccess } from '../../middleware/errorHandler';
import { validateBody } from '../../middleware/validate';

export const organizationRouter = Router();
organizationRouter.use(authenticate);

const deptSchema = z.object({
  code: z.string().min(2).max(20),
  name: z.string().min(2).max(100),
  description: z.string().optional(),
  parentId: z.string().uuid().optional().nullable(),
});

const designationSchema = z.object({
  code: z.string().min(2).max(20),
  title: z.string().min(2).max(100),
  grade: z.string().min(1).max(20),
  description: z.string().optional(),
});

organizationRouter.get('/departments', requirePermission('organization:read'), async (req, res, next) => {
  try {
    const departments = await prisma.department.findMany({
      where: { tenantId: req.user!.tenantId },
      include: {
        _count: { select: { employees: true, teams: true } },
        teams: true,
      },
      orderBy: { name: 'asc' },
    });
    return sendSuccess(req, res, departments);
  } catch (err) {
    next(err);
  }
});

organizationRouter.post('/departments', requirePermission('organization:write'), validateBody(deptSchema), async (req, res, next) => {
  try {
    const dept = await prisma.department.create({
      data: { tenantId: req.user!.tenantId, ...req.body },
    });
    return sendSuccess(req, res, dept, 201);
  } catch (err) {
    next(err);
  }
});

organizationRouter.get('/designations', requirePermission('organization:read'), async (req, res, next) => {
  try {
    const designations = await prisma.designation.findMany({
      where: { tenantId: req.user!.tenantId },
      include: { _count: { select: { employees: true } } },
      orderBy: { grade: 'desc' },
    });
    return sendSuccess(req, res, designations);
  } catch (err) {
    next(err);
  }
});

organizationRouter.post('/designations', requirePermission('organization:write'), validateBody(designationSchema), async (req, res, next) => {
  try {
    const desig = await prisma.designation.create({
      data: { tenantId: req.user!.tenantId, ...req.body },
    });
    return sendSuccess(req, res, desig, 201);
  } catch (err) {
    next(err);
  }
});

// Hierarchical Org Chart tree
organizationRouter.get('/org-chart', requirePermission('organization:read'), async (req, res, next) => {
  try {
    const employees = await prisma.employee.findMany({
      where: { tenantId: req.user!.tenantId, deletedAt: null, status: { notIn: ['TERMINATED', 'RESIGNED'] } },
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        managerId: true,
        department: { select: { name: true, code: true } },
        designation: { select: { title: true, grade: true } },
      },
    });

    interface OrgNode {
      id: string;
      employeeCode: string;
      name: string;
      department: string;
      designation: string;
      directReportsCount: number;
      children: OrgNode[];
    }

    const nodeMap = new Map<string, OrgNode>();
    for (const e of employees) {
      nodeMap.set(e.id, {
        id: e.id,
        employeeCode: e.employeeCode,
        name: `${e.firstName} ${e.lastName}`,
        department: e.department.name,
        designation: e.designation.title,
        directReportsCount: 0,
        children: [],
      });
    }

    const roots: OrgNode[] = [];
    for (const e of employees) {
      const node = nodeMap.get(e.id)!;
      if (e.managerId && nodeMap.has(e.managerId) && e.managerId !== e.id) {
        const parent = nodeMap.get(e.managerId)!;
        parent.children.push(node);
        parent.directReportsCount++;
      } else {
        roots.push(node);
      }
    }

    return sendSuccess(req, res, { totalActive: employees.length, roots });
  } catch (err) {
    next(err);
  }
});
