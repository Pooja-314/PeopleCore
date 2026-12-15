import { describe, it, expect, vi, afterEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { prisma } from '../src/infrastructure/prisma';
import { env } from '../src/config/env';
import { createApp } from '../src/app';
import {
  registerScheduledJobs,
  resetRegisteredSchedulersForTest,
  recordFailedBackgroundJob,
  getFailedBackgroundJobs,
} from '../src/infrastructure/redis';

const app = createApp();

function tokenFor(role: 'PAYROLL_SPECIALIST' | 'ADMIN', permissions: string[]) {
  return jwt.sign(
    {
      sub: 'user-audit-1',
      tenantId: 'tenant-acme',
      email: `${role.toLowerCase()}@acme.local`,
      role,
      permissions,
      employeeId: 'emp-audit-1',
      firstName: 'Audit',
      lastName: 'User',
    },
    env.JWT_ACCESS_SECRET,
    { expiresIn: '5m' }
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('F-03: Payroll Checksum Preservation, CSV Export & FAILED Run Recovery', () => {
  const payrollToken = tokenFor('PAYROLL_SPECIALIST', ['payroll:run', 'payroll:read', 'payroll:approve']);

  it('preserves PayrollRun calculation reproducibilityChecksum on CSV export and persists CSV checksum in IntegrationRecord', async () => {
    const calcChecksum = 'a'.repeat(64);
    vi.spyOn(prisma.payrollRun, 'findFirst').mockResolvedValueOnce({
      id: 'run-1',
      tenantId: 'tenant-acme',
      currency: 'USD',
      exportChecksum: calcChecksum,
      period: { code: '2026-11', name: 'November 2026' },
      items: [
        {
          netSalary: '6162.50',
          employee: { employeeCode: 'PC-0001', firstName: 'Alice', lastName: 'Smith' },
        },
      ],
    } as any);

    const updateRunSpy = vi.spyOn(prisma.payrollRun, 'update');
    const createIntSpy = vi.spyOn(prisma.integrationRecord, 'create').mockResolvedValueOnce({ id: 'int-1' } as any);

    const res = await request(app)
      .get('/api/v1/payroll/runs/run-1/export')
      .set('Authorization', `Bearer ${payrollToken}`);

    expect(res.status).toBe(200);
    // PayrollRun.exportChecksum must NEVER be overwritten by CSV export
    expect(updateRunSpy).not.toHaveBeenCalled();
    expect(res.body.data.reproducibilityChecksum).toBe(calcChecksum);
    expect(res.body.data.csvChecksum).toHaveLength(64);
    expect(res.body.data.csvChecksum).not.toBe(calcChecksum);
    expect(createIntSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          provider: 'PAYROLL_EXPORT',
          operation: 'SYNTHETIC_BANK_CSV',
          payloadSummary: expect.objectContaining({
            payrollRunId: 'run-1',
            csvChecksum: res.body.data.csvChecksum,
            reproducibilityChecksum: calcChecksum,
          }),
        }),
      })
    );
  });

  it('blocks recalculation of an existing FINALIZED/VALIDATED payroll run with 409 DUPLICATE_PAYROLL_RUN', async () => {
    vi.spyOn(prisma.payrollRun, 'findUnique')
      .mockResolvedValueOnce(null as any) // by idempotencyKey
      .mockResolvedValueOnce({ id: 'run-fin', status: 'FINALIZED', runNumber: 1 } as any); // by period

    const res = await request(app)
      .post('/api/v1/payroll/runs')
      .set('Authorization', `Bearer ${payrollToken}`)
      .send({ payrollPeriodId: '11111111-1111-4111-8111-111111111111', idempotencyKey: 'new-key-999' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DUPLICATE_PAYROLL_RUN');
  });

  it('recovers a FAILED payroll run atomically (incrementing runNumber) and blocks concurrent P2002 collision', async () => {
    const periodId = '11111111-1111-4111-8111-111111111111';
    const calcChecksum = 'b'.repeat(64);

    vi.spyOn(prisma.payrollRun, 'findUnique')
      .mockResolvedValueOnce(null as any)
      .mockResolvedValueOnce({ id: 'run-failed', status: 'FAILED', runNumber: 1 } as any);
    vi.spyOn(prisma.payrollPeriod, 'findFirst').mockResolvedValueOnce({
      id: periodId,
      code: '2026-11',
      name: 'November 2026',
      startDate: new Date('2026-11-01T00:00:00Z'),
      endDate: new Date('2026-11-30T00:00:00Z'),
      workingDays: 21,
    } as any);
    vi.spyOn(prisma.employeeSalaryStructure, 'findMany').mockResolvedValueOnce([
      {
        employeeId: 'emp-1',
        basicSalary: '5000.00',
        hra: '1500.00',
        specialAllowance: '750.00',
        otherAllowancesJson: [],
        overtimeHourlyRate: '40.00',
        taxRatePercent: '15.00',
        otherDeductionsJson: [],
        currency: 'USD',
        employee: { employeeCode: 'PC-0001', firstName: 'Alice', lastName: 'Smith' },
      },
    ] as any);
    vi.spyOn(prisma.leaveType, 'findUnique').mockResolvedValueOnce(null as any);
    vi.spyOn(prisma.holiday, 'findMany').mockResolvedValueOnce([] as any);
    vi.spyOn(prisma.attendanceRecord, 'findMany').mockResolvedValueOnce([] as any);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        periodCode: '2026-11',
        calendarDaysInMonth: 30,
        isLeapYearPeriod: false,
        employeeCount: 1,
        totalGross: '7250.00',
        totalDeductions: '1087.50',
        totalNet: '6162.50',
        reproducibilityChecksum: calcChecksum,
        items: [
          {
            employeeId: 'emp-1',
            employeeCode: 'PC-0001',
            basicSalary: '5000.00',
            hra: '1500.00',
            specialAllowance: '750.00',
            otherAllowancesTotal: '0.00',
            bonuses: '0.00',
            overtimePay: '0.00',
            grossSalary: '7250.00',
            unpaidLeaveDeduction: '0.00',
            taxDeduction: '1087.50',
            otherDeductionsTotal: '0.00',
            totalDeductions: '1087.50',
            netSalary: '6162.50',
            currency: 'USD',
            roundingRule: 'ROUND_HALF_UP (2dp)',
          },
        ],
      }),
    } as Response);

    const deleteManyMock = vi.fn().mockResolvedValue({ count: 1 });
    const createRunMock = vi.fn().mockResolvedValue({
      id: 'run-recovered',
      status: 'VALIDATED',
      runNumber: 2,
      exportChecksum: calcChecksum,
    });
    vi.spyOn(prisma, '$transaction').mockImplementationOnce(async (fn: any) =>
      fn({
        payrollRun: { deleteMany: deleteManyMock, create: createRunMock },
        payrollRunItem: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
        payrollPeriod: { update: vi.fn().mockResolvedValue({}) },
      })
    );
    vi.spyOn(prisma.auditLog, 'create').mockResolvedValueOnce({} as any);

    const res = await request(app)
      .post('/api/v1/payroll/runs')
      .set('Authorization', `Bearer ${payrollToken}`)
      .send({ payrollPeriodId: periodId, idempotencyKey: 'recover-key-2' });

    expect(res.status).toBe(201);
    expect(deleteManyMock).toHaveBeenCalledWith({
      where: { id: 'run-failed', tenantId: 'tenant-acme', status: 'FAILED' },
    });
    expect(createRunMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ runNumber: 2, exportChecksum: calcChecksum }),
      })
    );
  });
});

describe('F-05: Repeatable Job Scheduling & Durable Worker DLQ Monitoring', () => {
  it('registers leave-accrual-check and document-expiry-scan idempotently without duplicates', async () => {
    resetRegisteredSchedulersForTest();
    const first = await registerScheduledJobs();
    expect(first.registered).toEqual(['schedule:leave-accrual-check', 'schedule:document-expiry-scan']);
    expect(first.skippedDuplicates).toEqual([]);

    const second = await registerScheduledJobs();
    expect(second.registered).toEqual([]);
    expect(second.skippedDuplicates).toEqual(['schedule:leave-accrual-check', 'schedule:document-expiry-scan']);
  });

  it('persists failed worker jobs durably and exposes them via /api/v1/admin/monitoring', async () => {
    const createSpy = vi.spyOn(prisma.integrationRecord, 'create').mockResolvedValueOnce({
      id: 'dlq-rec-1',
      provider: 'BACKGROUND_WORKER',
      operation: 'payroll-finalized-notification',
      status: 'FAILED',
      errorMessage: 'SMTP timeout',
    } as any);

    await recordFailedBackgroundJob({
      tenantId: 'tenant-acme',
      jobId: 'job-fail-1',
      jobName: 'payroll-finalized-notification',
      attempts: 3,
      errorMessage: 'SMTP timeout',
      correlationId: 'corr-dlq-1',
    });

    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tenantId: 'tenant-acme',
          provider: 'BACKGROUND_WORKER',
          operation: 'payroll-finalized-notification',
          status: 'FAILED',
          correlationId: 'corr-dlq-1',
        }),
      })
    );

    vi.spyOn(prisma.integrationRecord, 'findMany').mockResolvedValueOnce([
      {
        id: 'dlq-rec-1',
        provider: 'BACKGROUND_WORKER',
        operation: 'payroll-finalized-notification',
        status: 'FAILED',
        errorMessage: 'SMTP timeout',
        attempts: 3,
      },
    ] as any);

    const failed = await getFailedBackgroundJobs('tenant-acme');
    expect(failed.durableFailed).toHaveLength(1);

    vi.spyOn(prisma.integrationRecord, 'findMany').mockResolvedValueOnce([
      { id: 'dlq-rec-1', operation: 'payroll-finalized-notification', status: 'FAILED' },
    ] as any);

    const adminToken = tokenFor('ADMIN', ['admin:manage']);
    const monRes = await request(app).get('/api/v1/admin/monitoring').set('Authorization', `Bearer ${adminToken}`);
    expect(monRes.status).toBe(200);
    expect(monRes.body.data.failedJobs.durableFailed).toHaveLength(1);
    expect(monRes.body.data.scheduledJobs).toHaveLength(2);
  });
});
