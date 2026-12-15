import crypto from 'crypto';
import { prisma } from '../../infrastructure/prisma';
import { env } from '../../config/env';
import { logger } from '../../infrastructure/logger';

export interface EmailMessage {
  to: string;
  subject: string;
  body: string;
  correlationId?: string;
  idempotencyKey?: string;
}

export interface CalendarEventInput {
  title: string;
  startIso: string;
  endIso: string;
  attendees: string[];
  category: 'HOLIDAY' | 'SHIFT' | 'LEAVE' | 'ONBOARDING';
  correlationId?: string;
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 3, baseDelayMs = 150): Promise<{ result: T; attempts: number }> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const result = await fn();
      return { result, attempts: attempt };
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, baseDelayMs * Math.pow(2, attempt - 1)));
      }
    }
  }
  throw lastError;
}

export async function sendEmailNotification(tenantId: string, msg: EmailMessage) {
  const { result, attempts } = await withRetry(async () => {
    // Deterministic sandbox email adapter (no real external SMTP required)
    logger.info('integration_email_dispatched', {
      adapter: env.EMAIL_ADAPTER,
      to: msg.to,
      subject: msg.subject,
      correlationId: msg.correlationId,
    });
    return {
      messageId: `mock-email-${crypto.randomUUID()}`,
      adapter: env.EMAIL_ADAPTER,
      accepted: [msg.to],
    };
  });

  await prisma.integrationRecord.create({
    data: {
      tenantId,
      provider: 'EMAIL',
      operation: 'SEND_EMAIL',
      status: 'SUCCESS',
      idempotencyKey: msg.idempotencyKey,
      correlationId: msg.correlationId,
      payloadSummary: { to: msg.to, subject: msg.subject, messageId: result.messageId },
      attempts,
    },
  });

  return result;
}

export async function syncCalendarEvent(tenantId: string, event: CalendarEventInput) {
  const eventId = `mock-cal-${crypto.randomUUID()}`;
  await prisma.integrationRecord.create({
    data: {
      tenantId,
      provider: 'CALENDAR',
      operation: 'UPSERT_EVENT',
      status: 'SUCCESS',
      correlationId: event.correlationId,
      payloadSummary: { eventId, title: event.title, category: event.category, startIso: event.startIso },
      attempts: 1,
    },
  });

  return { eventId, adapter: env.CALENDAR_ADAPTER, synced: true };
}

export function verifyWebhookSignature(rawPayload: string, signatureHeader: string | undefined, secret: string): boolean {
  if (!signatureHeader) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawPayload).digest('hex');
  const provided = signatureHeader.replace(/^sha256=/, '');
  if (expected.length !== provided.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(provided));
}

export function generateSyntheticBankExportCsv(
  periodCode: string,
  items: Array<{
    employeeCode: string;
    employeeName: string;
    netSalary: string;
    currency: string;
  }>
): { csv: string; checksum: string; rowCount: number } {
  const header = 'SANDBOX_WARNING,PERIOD,EMPLOYEE_CODE,EMPLOYEE_NAME,NET_AMOUNT,CURRENCY,REFERENCE';
  const rows = items.map(
    (item, idx) =>
      `SYNTHETIC_NO_REAL_BANKING,${periodCode},${item.employeeCode},"${item.employeeName.replace(/"/g, '""')}",${item.netSalary},${item.currency},PC-${periodCode}-${String(idx + 1).padStart(4, '0')}`
  );
  const csv = [header, ...rows].join('\n');
  const checksum = crypto.createHash('sha256').update(csv).digest('hex');
  return { csv, checksum, rowCount: items.length };
}
