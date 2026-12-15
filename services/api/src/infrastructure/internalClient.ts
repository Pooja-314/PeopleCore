import { env } from '../config/env';
import { logger } from './logger';
import { AppError } from '../middleware/errorHandler';
import { PayrollEngineBatchOutput, PayrollEngineItemInput } from '../modules/payroll/payroll.helpers';

export interface TrustedActorHeaders {
  tenantId: string;
  userId: string;
  role: string;
  permissions: string[];
}

export interface InternalRequestOptions {
  baseUrl: string;
  path: string;
  method?: 'GET' | 'POST';
  body?: unknown;
  correlationId: string;
  actor?: TrustedActorHeaders;
  timeoutMs?: number;
  maxRetries?: number;
  serviceName: string;
}

function buildActorHeaders(actor?: TrustedActorHeaders): Record<string, string> {
  if (!actor) return {};
  return {
    'X-Actor-Tenant-Id': actor.tenantId,
    'X-Actor-User-Id': actor.userId,
    'X-Actor-Role': actor.role,
    'X-Actor-Permissions': actor.permissions.join(','),
  };
}

export async function callInternalService<T>(opts: InternalRequestOptions): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? 8000;
  const maxRetries = opts.maxRetries ?? 1;
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const resp = await fetch(`${opts.baseUrl}${opts.path}`, {
        method: opts.method ?? 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Internal-Token': env.INTERNAL_SERVICE_TOKEN,
          'X-Correlation-Id': opts.correlationId,
          ...buildActorHeaders(opts.actor),
        },
        ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
        signal: controller.signal,
      });

      if (resp.status >= 500 && attempt < maxRetries) {
        lastError = new Error(`${opts.serviceName} returned HTTP ${resp.status}`);
        await new Promise((r) => setTimeout(r, 150 * Math.pow(2, attempt)));
        continue;
      }

      if (!resp.ok) {
        const errBody = await resp.json().catch(() => ({}));
        if (resp.status === 401 || resp.status === 403) {
          throw new AppError(resp.status, 'INTERNAL_AUTH_ERROR', `${opts.serviceName} rejected authorization`);
        }
        if (resp.status === 400 || resp.status === 422) {
          throw new AppError(400, 'UPSTREAM_VALIDATION_ERROR', `${opts.serviceName} rejected request payload`, errBody);
        }
        throw new AppError(
          503,
          `${opts.serviceName.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_UNAVAILABLE`,
          `${opts.serviceName} is currently unavailable (HTTP ${resp.status})`
        );
      }

      return (await resp.json()) as T;
    } catch (err) {
      if (err instanceof AppError) throw err;
      lastError = err;
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 150 * Math.pow(2, attempt)));
        continue;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  logger.error('internal_service_unreachable', {
    serviceName: opts.serviceName,
    path: opts.path,
    correlationId: opts.correlationId,
    error: lastError instanceof Error ? lastError.message : String(lastError),
  });

  throw new AppError(
    503,
    `${opts.serviceName.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_UNAVAILABLE`,
    `${opts.serviceName} is currently unavailable. Please retry once the service recovers.`
  );
}

export async function checkInternalServiceHealth(baseUrl: string, timeoutMs = 2000): Promise<'up' | 'down'> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(`${baseUrl}/health`, { signal: controller.signal });
    return resp.ok ? 'up' : 'down';
  } catch {
    return 'down';
  } finally {
    clearTimeout(timer);
  }
}

export async function requestPayrollBatchCalculation(params: {
  periodCode: string;
  items: PayrollEngineItemInput[];
  correlationId: string;
}): Promise<PayrollEngineBatchOutput> {
  return callInternalService<PayrollEngineBatchOutput>({
    baseUrl: env.PAYROLL_ENGINE_URL,
    path: '/api/v1/payroll/calculate-batch',
    method: 'POST',
    body: { periodCode: params.periodCode, items: params.items },
    correlationId: params.correlationId,
    serviceName: 'payroll_engine',
    timeoutMs: 10000,
    maxRetries: 1,
  });
}

export async function requestWorkforceAnalyticsReport(params: {
  payload: unknown;
  actor: TrustedActorHeaders;
  correlationId: string;
}): Promise<unknown> {
  return callInternalService<unknown>({
    baseUrl: env.ANALYTICS_SERVICE_URL,
    path: '/api/v1/analytics/report',
    method: 'POST',
    body: params.payload,
    actor: params.actor,
    correlationId: params.correlationId,
    serviceName: 'workforce_analytics',
    timeoutMs: 8000,
    maxRetries: 1,
  });
}
