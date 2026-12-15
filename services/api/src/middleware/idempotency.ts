import { Request, Response, NextFunction } from 'express';
import { prisma } from '../infrastructure/prisma';

export function idempotencyMiddleware(scope: string) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const key = req.headers['idempotency-key'] as string | undefined;
    if (!key || !req.user) {
      return next();
    }

    const existing = await prisma.idempotencyRecord.findUnique({
      where: {
        tenantId_scope_key: {
          tenantId: req.user.tenantId,
          scope,
          key,
        },
      },
    });

    if (existing && existing.expiresAt > new Date()) {
      res.setHeader('X-Idempotency-Replayed', 'true');
      return res.status(existing.responseCode).json(existing.responseBody);
    }

    const originalJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (res.statusCode >= 200 && res.statusCode < 300 && req.user) {
        prisma.idempotencyRecord
          .upsert({
            where: {
              tenantId_scope_key: {
                tenantId: req.user.tenantId,
                scope,
                key,
              },
            },
            update: {
              responseCode: res.statusCode,
              responseBody: body as object,
              expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
            },
            create: {
              tenantId: req.user.tenantId,
              scope,
              key,
              responseCode: res.statusCode,
              responseBody: body as object,
              expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
            },
          })
          .catch(() => {});
      }
      return originalJson(body);
    }) as Response['json'];

    return next();
  };
}
