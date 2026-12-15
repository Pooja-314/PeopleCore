import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { logger } from '../infrastructure/logger';
import { metrics } from '../infrastructure/metrics';

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      correlationId: string;
      user?: {
        id: string;
        tenantId: string;
        email: string;
        role: 'EMPLOYEE' | 'MANAGER' | 'HR_OFFICER' | 'PAYROLL_SPECIALIST' | 'ADMIN';
        permissions: string[];
        employeeId: string | null;
        firstName: string;
        lastName: string;
      };
    }
  }
}

export function requestContextMiddleware(req: Request, res: Response, next: NextFunction) {
  const requestId = (req.headers['x-request-id'] as string) || crypto.randomUUID();
  const correlationId = (req.headers['x-correlation-id'] as string) || requestId;

  req.requestId = requestId;
  req.correlationId = correlationId;

  res.setHeader('X-Request-Id', requestId);
  res.setHeader('X-Correlation-Id', correlationId);

  const start = Date.now();
  metrics.inc('httpRequestsTotal');

  res.on('finish', () => {
    const durationMs = Date.now() - start;
    if (res.statusCode >= 500) {
      metrics.inc('httpErrorsTotal');
    }
    logger.info('http_request', {
      requestId,
      correlationId,
      method: req.method,
      path: req.originalUrl,
      statusCode: res.statusCode,
      durationMs,
      userId: req.user?.id,
      tenantId: req.user?.tenantId,
    });
  });

  next();
}
