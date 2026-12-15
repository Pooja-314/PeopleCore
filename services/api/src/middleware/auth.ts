import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { AppError } from './errorHandler';
import { metrics } from '../infrastructure/metrics';
import { logger } from '../infrastructure/logger';
import { recordAudit } from '../modules/audit/audit.service';

export interface AccessTokenPayload {
  sub: string;
  tenantId: string;
  email: string;
  role: 'EMPLOYEE' | 'MANAGER' | 'HR_OFFICER' | 'PAYROLL_SPECIALIST' | 'ADMIN';
  permissions: string[];
  employeeId: string | null;
  firstName: string;
  lastName: string;
}

export function authenticate(req: Request, _res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    metrics.inc('authFailuresTotal');
    return next(new AppError(401, 'UNAUTHORIZED', 'Authentication token is required'));
  }

  const token = authHeader.slice(7);
  try {
    const payload = jwt.verify(token, env.JWT_ACCESS_SECRET) as AccessTokenPayload;
    req.user = {
      id: payload.sub,
      tenantId: payload.tenantId,
      email: payload.email,
      role: payload.role,
      permissions: payload.permissions,
      employeeId: payload.employeeId,
      firstName: payload.firstName,
      lastName: payload.lastName,
    };
    return next();
  } catch {
    metrics.inc('authFailuresTotal');
    return next(new AppError(401, 'TOKEN_INVALID', 'Access token is invalid or expired'));
  }
}

export function requirePermission(...requiredPermissions: string[]) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
    }

    const hasAll = requiredPermissions.every((p) => req.user!.permissions.includes(p));
    if (!hasAll) {
      if (requiredPermissions.some((p) => p.startsWith('salary:') || p.startsWith('payroll:'))) {
        metrics.inc('unauthorizedSalaryAttempts');
      }
      // Non-blocking audit persistence with explicit structured fallback logging so DB outages never stall 403s
      void recordAudit({
        tenantId: req.user.tenantId,
        actorUserId: req.user.id,
        actorRole: req.user.role,
        action: 'ACCESS_DENIED',
        resourceType: req.baseUrl || 'API',
        correlationId: req.correlationId,
        ipAddress: req.ip,
        status: 'DENIED',
        details: { requiredPermissions, path: req.originalUrl, method: req.method },
      }).catch((err) => {
        logger.warn('audit_log_write_failed', {
          action: 'ACCESS_DENIED',
          actorUserId: req.user?.id,
          actorRole: req.user?.role,
          tenantId: req.user?.tenantId,
          correlationId: req.correlationId,
          error: err instanceof Error ? err.message : String(err),
        });
      });

      return next(
        new AppError(
          403,
          'FORBIDDEN',
          `Insufficient permissions. Required: ${requiredPermissions.join(', ')}`
        )
      );
    }

    return next();
  };
}

export function requireRole(...roles: Array<'EMPLOYEE' | 'MANAGER' | 'HR_OFFICER' | 'PAYROLL_SPECIALIST' | 'ADMIN'>) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
    }
    if (!roles.includes(req.user.role)) {
      return next(new AppError(403, 'FORBIDDEN', 'Your role is not authorized for this resource'));
    }
    return next();
  };
}
