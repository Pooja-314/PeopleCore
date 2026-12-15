import { Router } from 'express';
import { prisma } from '../../infrastructure/prisma';
import { authenticate, requirePermission } from '../../middleware/auth';
import { sendSuccess } from '../../middleware/errorHandler';

export const auditRouter = Router();

auditRouter.use(authenticate);

auditRouter.get('/', requirePermission('audit:read'), async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const action = req.query.action as string | undefined;
    const status = req.query.status as string | undefined;

    const where = {
      tenantId: req.user!.tenantId,
      ...(action ? { action } : {}),
      ...(status ? { status } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          actorUser: { select: { id: true, email: true, firstName: true, lastName: true } },
        },
      }),
      prisma.auditLog.count({ where }),
    ]);

    return sendSuccess(req, res, items, 200, { page, limit, total });
  } catch (err) {
    next(err);
  }
});
