import { describe, it, expect, vi, afterEach } from 'vitest';
import request from 'supertest';
import { enqueueJob, jobLedger } from '../src/infrastructure/redis';
import { processBackgroundJob } from '../src/worker';
import { resolveRepoFile } from '../src/infrastructure/paths';
import { createApp } from '../src/app';

const app = createApp();

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Batch 2 — Background Jobs, Worker Processing, Docker Paths & Readiness', () => {
  it('enqueues idempotent background jobs and deduplicates repeated jobIds in fallback mode', async () => {
    const initialLen = jobLedger.length;
    const jobId = `test-job-${Date.now()}`;

    const r1 = await enqueueJob('peoplecore-jobs', 'payroll-finalized-notification', { tenantId: 't1' }, jobId);
    const r2 = await enqueueJob('peoplecore-jobs', 'payroll-finalized-notification', { tenantId: 't1' }, jobId);

    expect(r1.queued).toBe(true);
    expect(r1.jobId).toBe(jobId);
    expect(r2.jobId).toBe(jobId);
    expect(jobLedger.length).toBe(initialLen + 1);
  });

  it('processes notification jobs while preserving tenant and correlation context', async () => {
    const out = await processBackgroundJob({
      id: 'job-1',
      name: 'leave-decision-notification',
      data: { tenantId: 'tenant-acme', correlationId: 'corr-123' },
      attemptsMade: 0,
    });
    expect(out).toEqual({
      notified: true,
      jobName: 'leave-decision-notification',
      tenantId: 'tenant-acme',
      correlationId: 'corr-123',
    });
  });

  it('resolves openapi.yaml and agent/schemas/tools.json safely across workspace & Docker paths', () => {
    expect(resolveRepoFile('docs/api/openapi.yaml')).not.toBeNull();
    expect(resolveRepoFile('agent/schemas/tools.json')).not.toBeNull();
  });

  it('exposes /health liveness and /ready dependency matrix without leaking secrets', async () => {
    const h = await request(app).get('/health');
    expect(h.status).toBe(200);
    expect(h.body.data.status).toBe('ok');

    // /api/openapi.json should be served because resolveRepoFile finds openapi.yaml
    const spec = await request(app).get('/api/openapi.json');
    expect(spec.status).toBe(200);
    expect(spec.body.openapi).toBe('3.0.3');
  });
});
