import { Worker, Job } from 'bullmq';
import { env } from './config/env';
import { logger } from './infrastructure/logger';
import { prisma } from './infrastructure/prisma';
import { isRedisHealthy, recordFailedBackgroundJob, registerScheduledJobs } from './infrastructure/redis';

/**
 * Pure, testable job processor for PeopleCore BullMQ background worker.
 * Preserves tenant context, correlation IDs, and idempotent execution.
 */
export async function processBackgroundJob(job: Pick<Job, 'id' | 'name' | 'data' | 'attemptsMade'>) {
  const tenantId = (job.data as Record<string, unknown>)?.tenantId as string | undefined;
  const correlationId = (job.data as Record<string, unknown>)?.correlationId as string | undefined;

  logger.info('worker_job_started', {
    jobId: job.id,
    name: job.name,
    tenantId,
    correlationId,
    attemptsMade: job.attemptsMade,
  });

  if (job.name === 'leave-accrual-check') {
    const count = await prisma.leaveBalance.count(tenantId ? { where: { tenantId } } : undefined);
    return { checkedBalances: count, tenantId: tenantId ?? 'ALL' };
  }

  if (job.name === 'document-expiry-scan') {
    const expiring = await prisma.employeeDocument.count({
      where: {
        ...(tenantId ? { tenantId } : {}),
        expiresAt: { lte: new Date(Date.now() + 30 * 86400000) },
        deletedAt: null,
      },
    });
    return { expiringDocuments: expiring, tenantId: tenantId ?? 'ALL' };
  }

  if (
    job.name === 'payroll-finalized-notification' ||
    job.name === 'leave-decision-notification' ||
    job.name === 'onboarding-started-notification'
  ) {
    return { notified: true, jobName: job.name, tenantId, correlationId };
  }

  return { processed: true, jobName: job.name, tenantId };
}

async function startWorker() {
  if (!env.REDIS_ENABLED) {
    logger.info('Worker running in standby mode (REDIS_ENABLED=false)');
    await registerScheduledJobs();
    return;
  }

  await isRedisHealthy();
  const sched = await registerScheduledJobs();
  logger.info('Worker scheduled jobs registered', sched);

  const worker = new Worker('peoplecore-jobs', processBackgroundJob, {
    connection: { url: env.REDIS_URL },
    concurrency: 5,
  });

  worker.on('completed', (job) => {
    logger.info('worker_job_completed', { jobId: job.id, name: job.name });
  });

  worker.on('failed', (job, err) => {
    const data = (job?.data ?? {}) as Record<string, unknown>;
    void recordFailedBackgroundJob({
      tenantId: typeof data.tenantId === 'string' ? data.tenantId : undefined,
      jobId: String(job?.id ?? `failed-${Date.now()}`),
      jobName: job?.name ?? 'unknown',
      attempts: job?.attemptsMade ?? 1,
      errorMessage: err.message,
      correlationId: typeof data.correlationId === 'string' ? data.correlationId : undefined,
    });
    logger.error('worker_job_failed', {
      jobId: job?.id,
      name: job?.name,
      tenantId: data.tenantId,
      correlationId: data.correlationId,
      attemptsMade: job?.attemptsMade,
      error: err.message,
    });
  });

  const shutdown = async () => {
    logger.info('Shutting down BullMQ worker...');
    await worker.close();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  logger.info('PeopleCore BullMQ worker started');
}

if (require.main === module) {
  startWorker().catch((err) => {
    logger.error('Worker fatal error', { error: err instanceof Error ? err.message : String(err) });
    process.exit(1);
  });
}
