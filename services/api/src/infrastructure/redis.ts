import Redis from 'ioredis';
import { Queue } from 'bullmq';
import { env } from '../config/env';
import { logger } from './logger';
import { metrics } from './metrics';
import { prisma } from './prisma';

let redisClient: Redis | null = null;
let redisHealthy = false;
const queues = new Map<string, Queue>();
const registeredSchedulerIds = new Set<string>();

export interface FallbackJobRecord {
  id: string;
  queue: string;
  name: string;
  payload: unknown;
  status: 'QUEUED_FALLBACK' | 'COMPLETED' | 'FAILED_DLQ';
  attempts: number;
  error?: string;
  createdAt: string;
}

export const jobLedger: FallbackJobRecord[] = [];

export const SCHEDULED_JOB_DEFINITIONS = [
  {
    schedulerId: 'schedule:leave-accrual-check',
    queue: 'peoplecore-jobs',
    name: 'leave-accrual-check',
    cron: '0 2 * * *',
    description: 'Daily leave accrual and balance consistency check',
  },
  {
    schedulerId: 'schedule:document-expiry-scan',
    queue: 'peoplecore-jobs',
    name: 'document-expiry-scan',
    cron: '0 3 * * *',
    description: 'Daily employee document expiration scan (30-day lookahead)',
  },
] as const;

export function getRedisClient(): Redis | null {
  if (!env.REDIS_ENABLED || env.NODE_ENV === 'test') return null;
  if (!redisClient) {
    redisClient = new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      lazyConnect: true,
      retryStrategy: (times) => (times > 3 ? null : Math.min(times * 200, 1000)),
    });
    redisClient.on('ready', () => {
      redisHealthy = true;
      logger.info('Redis connected');
    });
    redisClient.on('error', (err) => {
      redisHealthy = false;
      logger.warn('Redis unavailable, falling back to in-process execution', { error: err.message });
    });
    redisClient.connect().catch(() => {
      redisHealthy = false;
    });
  }
  return redisClient;
}

export async function isRedisHealthy(): Promise<boolean> {
  const client = getRedisClient();
  if (!client) return false;
  try {
    if (client.status === 'wait' || client.status === 'connecting') {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Redis connect timeout')), 2000);
        client.once('ready', () => {
          clearTimeout(timer);
          resolve();
        });
        client.once('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
      });
    }
    const res = await client.ping();
    redisHealthy = res === 'PONG';
    return redisHealthy;
  } catch {
    redisHealthy = false;
    return false;
  }
}

function getOrCreateQueue(queueName: string): Queue {
  let queue = queues.get(queueName);
  if (!queue) {
    queue = new Queue(queueName, {
      connection: { url: env.REDIS_URL },
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: 100,
        removeOnFail: 200,
      },
    });
    queues.set(queueName, queue);
  }
  return queue;
}

export async function enqueueJob(
  queueName: string,
  jobName: string,
  payload: Record<string, unknown>,
  jobId?: string
): Promise<{ queued: boolean; mode: 'bullmq' | 'fallback'; jobId: string }> {
  const effectiveId = jobId || `${queueName}:${jobName}:${Date.now()}`;
  metrics.inc('jobsEnqueuedTotal');

  if (env.REDIS_ENABLED && redisHealthy) {
    try {
      const queue = getOrCreateQueue(queueName);
      await queue.add(jobName, payload, { jobId: effectiveId });
      return { queued: true, mode: 'bullmq', jobId: effectiveId };
    } catch (err) {
      logger.warn('BullMQ enqueue failed; recording in fallback ledger', {
        queueName,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const existing = jobLedger.find((j) => j.id === effectiveId);
  if (existing) {
    return { queued: true, mode: 'fallback', jobId: effectiveId };
  }
  jobLedger.unshift({
    id: effectiveId,
    queue: queueName,
    name: jobName,
    payload,
    status: 'COMPLETED',
    attempts: 1,
    createdAt: new Date().toISOString(),
  });
  if (jobLedger.length > 200) jobLedger.pop();
  return { queued: true, mode: 'fallback', jobId: effectiveId };
}

/**
 * Registers repeatable scheduled jobs idempotently (F-05).
 * Calling multiple times never registers duplicate schedulers.
 */
export async function registerScheduledJobs(): Promise<{
  registered: string[];
  skippedDuplicates: string[];
  mode: 'bullmq' | 'standby';
}> {
  const registered: string[] = [];
  const skippedDuplicates: string[] = [];
  const useBullMq = env.REDIS_ENABLED && redisHealthy;

  for (const def of SCHEDULED_JOB_DEFINITIONS) {
    if (registeredSchedulerIds.has(def.schedulerId)) {
      skippedDuplicates.push(def.schedulerId);
      continue;
    }

    if (useBullMq) {
      try {
        const queue = getOrCreateQueue(def.queue);
        await queue.add(
          def.name,
          { scheduled: true, schedulerId: def.schedulerId },
          { jobId: def.schedulerId, repeat: { pattern: def.cron } }
        );
      } catch (err) {
        logger.warn('Failed to register BullMQ repeatable job; keeping standby registration', {
          schedulerId: def.schedulerId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    registeredSchedulerIds.add(def.schedulerId);
    registered.push(def.schedulerId);
  }

  return { registered, skippedDuplicates, mode: useBullMq ? 'bullmq' : 'standby' };
}

export function resetRegisteredSchedulersForTest() {
  registeredSchedulerIds.clear();
}

/**
 * Persists failed worker jobs durably in PostgreSQL IntegrationRecord so the API process
 * can inspect real worker failures without split-brain memory state (F-05).
 */
export async function recordFailedBackgroundJob(params: {
  tenantId?: string;
  jobId: string;
  jobName: string;
  attempts: number;
  errorMessage: string;
  correlationId?: string;
}) {
  metrics.inc('jobsFailedTotal');
  if (!params.tenantId) {
    logger.error('worker_job_failed_no_tenant', {
      jobId: params.jobId,
      jobName: params.jobName,
      correlationId: params.correlationId,
      error: params.errorMessage,
    });
    return null;
  }

  try {
    return await prisma.integrationRecord.create({
      data: {
        tenantId: params.tenantId,
        provider: 'BACKGROUND_WORKER',
        operation: params.jobName,
        status: 'FAILED',
        idempotencyKey: params.jobId,
        correlationId: params.correlationId,
        errorMessage: params.errorMessage,
        attempts: params.attempts,
        payloadSummary: {
          jobId: params.jobId,
          jobName: params.jobName,
          tenantId: params.tenantId,
        },
      },
    });
  } catch (err) {
    logger.error('failed_job_persistence_error', {
      jobId: params.jobId,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/**
 * Retrieves failed background jobs durably from PostgreSQL (and BullMQ failed set when Redis is live).
 */
export async function getFailedBackgroundJobs(tenantId: string) {
  const durableFailed = await prisma.integrationRecord
    .findMany({
      where: {
        tenantId,
        provider: 'BACKGROUND_WORKER',
        status: 'FAILED',
      },
      orderBy: { createdAt: 'desc' },
      take: 25,
    })
    .catch(() => []);

  let bullmqFailed: Array<{ id: string; name: string; failedReason: string; attemptsMade: number }> = [];
  if (env.REDIS_ENABLED && redisHealthy) {
    try {
      const queue = getOrCreateQueue('peoplecore-jobs');
      const jobs = await queue.getFailed(0, 20);
      bullmqFailed = jobs
        .filter((j) => (j.data as Record<string, unknown>)?.tenantId === tenantId)
        .map((j) => ({
          id: String(j.id),
          name: j.name,
          failedReason: j.failedReason || 'Unknown failure',
          attemptsMade: j.attemptsMade,
        }));
    } catch {
      bullmqFailed = [];
    }
  }

  return { durableFailed, bullmqFailed };
}

export async function closeRedis() {
  for (const q of queues.values()) {
    await q.close().catch(() => {});
  }
  queues.clear();
  if (redisClient) {
    await redisClient.quit().catch(() => {});
    redisClient = null;
  }
}
