import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../infrastructure/prisma';
import { env } from '../../config/env';
import { authenticate, requirePermission } from '../../middleware/auth';
import { AppError, sendSuccess } from '../../middleware/errorHandler';
import { validateBody } from '../../middleware/validate';
import { sendEmailNotification, syncCalendarEvent, verifyWebhookSignature } from './integrations.service';

export const integrationsRouter = Router();

// Webhook endpoint with HMAC-SHA256 signature verification (no JWT, verified via shared signature)
integrationsRouter.post('/webhooks/calendar', async (req, res, next) => {
  try {
    const raw = JSON.stringify(req.body || {});
    const sig = req.headers['x-peoplecore-signature'] as string | undefined;
    const valid = verifyWebhookSignature(raw, sig, env.INTERNAL_SERVICE_TOKEN);
    if (!valid) {
      throw new AppError(401, 'INVALID_WEBHOOK_SIGNATURE', 'Webhook HMAC-SHA256 signature verification failed');
    }
    return sendSuccess(req, res, { accepted: true, verified: true });
  } catch (err) {
    next(err);
  }
});

integrationsRouter.use(authenticate);

integrationsRouter.get('/health', requirePermission('integrations:manage'), async (req, res, next) => {
  try {
    const recentFailures = await prisma.integrationRecord.count({
      where: {
        tenantId: req.user!.tenantId,
        status: 'FAILED',
        createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      },
    });

    return sendSuccess(req, res, {
      adapters: {
        email: { mode: env.EMAIL_ADAPTER, status: 'HEALTHY' },
        calendar: { mode: env.CALENDAR_ADAPTER, status: 'HEALTHY' },
        storage: { mode: env.STORAGE_ADAPTER, status: 'HEALTHY' },
        payrollExport: { mode: 'sandbox_csv_json', status: 'HEALTHY', realBankingEnabled: false },
      },
      failuresLast24h: recentFailures,
    });
  } catch (err) {
    next(err);
  }
});

integrationsRouter.get('/records', requirePermission('integrations:manage'), async (req, res, next) => {
  try {
    const records = await prisma.integrationRecord.findMany({
      where: { tenantId: req.user!.tenantId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return sendSuccess(req, res, records);
  } catch (err) {
    next(err);
  }
});

integrationsRouter.post(
  '/test-email',
  requirePermission('integrations:manage'),
  validateBody(z.object({ to: z.string().email(), subject: z.string().min(2), body: z.string().min(2) })),
  async (req, res, next) => {
    try {
      const result = await sendEmailNotification(req.user!.tenantId, {
        ...req.body,
        correlationId: req.correlationId,
      });
      return sendSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  }
);

integrationsRouter.post(
  '/sync-calendar',
  requirePermission('integrations:manage'),
  validateBody(
    z.object({
      title: z.string().min(2),
      startIso: z.string(),
      endIso: z.string(),
      attendees: z.array(z.string().email()).default([]),
      category: z.enum(['HOLIDAY', 'SHIFT', 'LEAVE', 'ONBOARDING']).default('HOLIDAY'),
    })
  ),
  async (req, res, next) => {
    try {
      const result = await syncCalendarEvent(req.user!.tenantId, {
        ...req.body,
        correlationId: req.correlationId,
      });
      return sendSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  }
);
