import { Router } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt, { SignOptions } from 'jsonwebtoken';
import { z } from 'zod';
import { prisma } from '../../infrastructure/prisma';
import { env } from '../../config/env';
import { AppError, sendSuccess } from '../../middleware/errorHandler';
import { validateBody } from '../../middleware/validate';
import { authenticate, AccessTokenPayload } from '../../middleware/auth';
import { recordAudit } from '../audit/audit.service';

export const authRouter = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  tenantCode: z.string().default('ACME'),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(10),
});

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function signAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    expiresIn: env.JWT_ACCESS_EXPIRES_IN as SignOptions['expiresIn'],
  });
}

async function buildUserPayload(userId: string): Promise<AccessTokenPayload> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      role: {
        include: {
          permissions: { include: { permission: true } },
        },
      },
      employee: { select: { id: true } },
    },
  });
  if (!user || !user.isActive) {
    throw new AppError(401, 'USER_INACTIVE', 'User account is inactive or not found');
  }
  return {
    sub: user.id,
    tenantId: user.tenantId,
    email: user.email,
    role: user.role.code,
    permissions: user.role.permissions.map((rp) => rp.permission.code),
    employeeId: user.employee?.id ?? null,
    firstName: user.firstName,
    lastName: user.lastName,
  };
}

authRouter.post('/login', validateBody(loginSchema), async (req, res, next) => {
  try {
    const { email, password, tenantCode } = req.body as z.infer<typeof loginSchema>;
    const tenant = await prisma.tenant.findUnique({ where: { code: tenantCode.toUpperCase() } });
    if (!tenant || !tenant.isActive) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email, password, or tenant');
    }

    const user = await prisma.user.findUnique({
      where: { tenantId_email: { tenantId: tenant.id, email: email.toLowerCase() } },
      include: { role: true },
    });

    if (!user || !user.isActive) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      await recordAudit({
        tenantId: tenant.id,
        actorUserId: user.id,
        actorRole: user.role.code,
        action: 'AUTH_LOGIN_FAILED',
        resourceType: 'User',
        resourceId: user.id,
        correlationId: req.correlationId,
        ipAddress: req.ip,
        status: 'FAILURE',
      });
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }

    const payload = await buildUserPayload(user.id);
    const accessToken = signAccessToken(payload);

    const rawRefresh = crypto.randomBytes(48).toString('hex');
    const familyId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    await prisma.$transaction([
      prisma.refreshToken.create({
        data: {
          userId: user.id,
          tokenHash: hashToken(rawRefresh),
          familyId,
          expiresAt,
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        },
      }),
      prisma.user.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() },
      }),
    ]);

    await recordAudit({
      tenantId: tenant.id,
      actorUserId: user.id,
      actorRole: payload.role,
      action: 'AUTH_LOGIN',
      resourceType: 'User',
      resourceId: user.id,
      correlationId: req.correlationId,
      ipAddress: req.ip,
      status: 'SUCCESS',
    });

    return sendSuccess(req, res, {
      accessToken,
      refreshToken: rawRefresh,
      expiresIn: env.JWT_ACCESS_EXPIRES_IN,
      user: {
        id: payload.sub,
        tenantId: payload.tenantId,
        email: payload.email,
        role: payload.role,
        permissions: payload.permissions,
        employeeId: payload.employeeId,
        firstName: payload.firstName,
        lastName: payload.lastName,
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/refresh', validateBody(refreshSchema), async (req, res, next) => {
  try {
    const { refreshToken } = req.body as z.infer<typeof refreshSchema>;
    const tokenHash = hashToken(refreshToken);

    const existing = await prisma.refreshToken.findUnique({ where: { tokenHash } });
    if (!existing) {
      throw new AppError(401, 'REFRESH_INVALID', 'Invalid refresh token');
    }

    // Reuse detection: if already revoked, revoke entire family immediately
    if (existing.revokedAt) {
      await prisma.refreshToken.updateMany({
        where: { familyId: existing.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new AppError(401, 'TOKEN_REUSE_DETECTED', 'Refresh token reuse detected; session family revoked');
    }

    if (existing.expiresAt < new Date()) {
      throw new AppError(401, 'REFRESH_EXPIRED', 'Refresh token has expired');
    }

    const payload = await buildUserPayload(existing.userId);
    const newAccessToken = signAccessToken(payload);
    const newRawRefresh = crypto.randomBytes(48).toString('hex');

    await prisma.$transaction(async (tx) => {
      const replacement = await tx.refreshToken.create({
        data: {
          userId: existing.userId,
          tokenHash: hashToken(newRawRefresh),
          familyId: existing.familyId,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        },
      });
      await tx.refreshToken.update({
        where: { id: existing.id },
        data: { revokedAt: new Date(), replacedById: replacement.id },
      });
    });

    return sendSuccess(req, res, {
      accessToken: newAccessToken,
      refreshToken: newRawRefresh,
      expiresIn: env.JWT_ACCESS_EXPIRES_IN,
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', authenticate, async (req, res, next) => {
  try {
    const refreshToken = req.body?.refreshToken as string | undefined;
    if (refreshToken) {
      const tokenHash = hashToken(refreshToken);
      await prisma.refreshToken.updateMany({
        where: { tokenHash, userId: req.user!.id },
        data: { revokedAt: new Date() },
      });
    } else {
      // Revoke all active refresh tokens for the user
      await prisma.refreshToken.updateMany({
        where: { userId: req.user!.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    await recordAudit({
      tenantId: req.user!.tenantId,
      actorUserId: req.user!.id,
      actorRole: req.user!.role,
      action: 'AUTH_LOGOUT',
      resourceType: 'User',
      resourceId: req.user!.id,
      correlationId: req.correlationId,
      ipAddress: req.ip,
    });

    return sendSuccess(req, res, { revoked: true });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', authenticate, async (req, res, next) => {
  try {
    const employee = req.user!.employeeId
      ? await prisma.employee.findFirst({
          where: { id: req.user!.employeeId, tenantId: req.user!.tenantId },
          include: {
            department: { select: { id: true, code: true, name: true } },
            designation: { select: { id: true, code: true, title: true, grade: true } },
            manager: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
          },
        })
      : null;

    return sendSuccess(req, res, {
      user: req.user,
      employee,
    });
  } catch (err) {
    next(err);
  }
});
