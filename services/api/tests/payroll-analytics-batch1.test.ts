import { describe, it, expect, vi, afterEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import {
  calculateOverlappingUnpaidLeaveDays,
  joinPayrollResultsByEmployeeId,
  PayrollEngineItemInput,
  PayrollEngineItemOutput,
} from '../src/modules/payroll/payroll.helpers';
import { requestPayrollBatchCalculation } from '../src/infrastructure/internalClient';
import { prisma } from '../src/infrastructure/prisma';
import { env } from '../src/config/env';
import { createApp } from '../src/app';

const app = createApp();

function makeToken(role: 'EMPLOYEE' | 'HR_OFFICER' | 'PAYROLL_SPECIALIST', permissions: string[]) {
  return jwt.sign(
    {
      sub: 'user-b1',
      tenantId: 'tenant-acme',
      email: `${role.toLowerCase()}@acme.local`,
      role,
      permissions,
      employeeId: 'emp-b1',
      firstName: 'Batch',
      lastName: 'Tester',
    },
    env.JWT_ACCESS_SECRET,
    { expiresIn: '5m' }
  );
}

function makeInput(id: string, code: string): PayrollEngineItemInput {
  return {
    employeeId: id,
    employeeCode: code,
    employeeName: `Emp ${code}`,
    workingDays: 22,
    presentDays: 22,
    unpaidLeaveDays: 0,
    overtimeHours: 0,
    basicSalary: '5000.00',
    hra: '1500.00',
    specialAllowance: '750.00',
    otherAllowances: [],
    bonuses: '0.00',
    overtimeHourlyRate: '40.00',
    taxRatePercent: '15.00',
    otherDeductions: [],
    currency: 'USD',
  };
}

function makeOutput(id: string, code: string, net = '6162.50'): PayrollEngineItemOutput {
  return {
    employeeId: id,
    employeeCode: code,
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
    netSalary: net,
    currency: 'USD',
    roundingRule: 'ROUND_HALF_UP (2dp)',
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Batch 1 — Payroll Employee Mapping (employeeId Map Join)', () => {
  it('joins FastAPI outputs strictly by employeeId even when output ordering differs from input ordering', () => {
    const inputs = [makeInput('emp-2', 'PC-0002'), makeInput('emp-1', 'PC-0001')];
    const reversedOutputs = [makeOutput('emp-1', 'PC-0001', '5100.00'), makeOutput('emp-2', 'PC-0002', '6200.00')];

    const joined = joinPayrollResultsByEmployeeId(inputs, reversedOutputs);
    expect(joined).toHaveLength(2);
    expect(joined[0].input.employeeId).toBe('emp-2');
    expect(joined[0].output.employeeId).toBe('emp-2');
    expect(joined[0].output.netSalary).toBe('6200.00');
    expect(joined[1].input.employeeId).toBe('emp-1');
    expect(joined[1].output.employeeId).toBe('emp-1');
    expect(joined[1].output.netSalary).toBe('5100.00');
  });

  it('rejects missing, duplicate, or unexpected employee results from FastAPI', () => {
    const inputs = [makeInput('emp-1', 'PC-0001'), makeInput('emp-2', 'PC-0002')];

    expect(() => joinPayrollResultsByEmployeeId(inputs, [makeOutput('emp-1', 'PC-0001')])).toThrow(/omitted result/i);
    expect(() =>
      joinPayrollResultsByEmployeeId(inputs, [makeOutput('emp-1', 'PC-0001'), makeOutput('emp-1', 'PC-0001')])
    ).toThrow(/duplicate result/i);
    expect(() =>
      joinPayrollResultsByEmployeeId(inputs, [
        makeOutput('emp-1', 'PC-0001'),
        makeOutput('emp-2', 'PC-0002'),
        makeOutput('emp-999', 'PC-0999'),
      ])
    ).toThrow(/unexpected employeeId/i);
  });
});

describe('Batch 1 — Unpaid Leave Period Intersection & Boundary Clipping', () => {
  it('clips a 2-month spanning leave cleanly across October and November without double-deduction', () => {
    // 2026-10-29 (Thu) to 2026-11-03 (Tue): Oct 29,30 (2d) + Oct 31,Nov 1 weekend + Nov 2,3 (2d) = 4 working days total
    const leave = {
      employeeId: 'emp-1',
      startDate: new Date('2026-10-29T00:00:00Z'),
      endDate: new Date('2026-11-03T00:00:00Z'),
    };
    const oct = calculateOverlappingUnpaidLeaveDays(
      [leave],
      new Date('2026-10-01T00:00:00Z'),
      new Date('2026-10-31T00:00:00Z')
    );
    const nov = calculateOverlappingUnpaidLeaveDays(
      [leave],
      new Date('2026-11-01T00:00:00Z'),
      new Date('2026-11-30T00:00:00Z')
    );
    expect(oct.get('emp-1')).toBe(2);
    expect(nov.get('emp-1')).toBe(2);
  });

  it('handles 3-month spanning leave, leap-year February (2028-02-29), and year boundaries', () => {
    // 2028-01-31 (Mon) to 2028-03-02 (Thu) -> Jan 31 (1d), Feb 1-29 (21 weekdays in leap Feb 2028), Mar 1-2 (2d)
    const threeMonth = {
      employeeId: 'emp-1',
      startDate: new Date('2028-01-31T00:00:00Z'),
      endDate: new Date('2028-03-02T00:00:00Z'),
    };
    expect(
      calculateOverlappingUnpaidLeaveDays([threeMonth], new Date('2028-01-01T00:00:00Z'), new Date('2028-01-31T00:00:00Z')).get('emp-1')
    ).toBe(1);
    expect(
      calculateOverlappingUnpaidLeaveDays([threeMonth], new Date('2028-02-01T00:00:00Z'), new Date('2028-02-29T00:00:00Z')).get('emp-1')
    ).toBe(21);
    expect(
      calculateOverlappingUnpaidLeaveDays([threeMonth], new Date('2028-03-01T00:00:00Z'), new Date('2028-03-31T00:00:00Z')).get('emp-1')
    ).toBe(2);

    // Year boundary: 2026-12-30 (Wed) to 2027-01-04 (Mon) with Jan 1 holiday
    const yearBoundary = {
      employeeId: 'emp-2',
      startDate: new Date('2026-12-30T00:00:00Z'),
      endDate: new Date('2027-01-04T00:00:00Z'),
    };
    expect(
      calculateOverlappingUnpaidLeaveDays([yearBoundary], new Date('2026-12-01T00:00:00Z'), new Date('2026-12-31T00:00:00Z')).get('emp-2')
    ).toBe(2);
    expect(
      calculateOverlappingUnpaidLeaveDays(
        [yearBoundary],
        new Date('2027-01-01T00:00:00Z'),
        new Date('2027-01-31T00:00:00Z'),
        new Set(['2027-01-01'])
      ).get('emp-2')
    ).toBe(1);
  });

  it('deduplicates multiple overlapping leave records on the same dates', () => {
    const overlapping = [
      { employeeId: 'emp-1', startDate: new Date('2026-11-09T00:00:00Z'), endDate: new Date('2026-11-11T00:00:00Z') },
      { employeeId: 'emp-1', startDate: new Date('2026-11-10T00:00:00Z'), endDate: new Date('2026-11-12T00:00:00Z') },
    ];
    const res = calculateOverlappingUnpaidLeaveDays(
      overlapping,
      new Date('2026-11-01T00:00:00Z'),
      new Date('2026-11-30T00:00:00Z')
    );
    expect(res.get('emp-1')).toBe(4); // Mon Nov 9 - Thu Nov 12 = 4 unique days, not 6
  });
});

describe('Batch 1 — Fail-Closed Payroll Engine (No Unsafe JS Fallback)', () => {
  it('returns 503 PAYROLL_ENGINE_UNAVAILABLE instead of silently falling back to JS floats when FastAPI is down', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(
      requestPayrollBatchCalculation({
        periodCode: '2026-11',
        items: [makeInput('emp-1', 'PC-0001')],
        correlationId: 'corr-down',
      })
    ).rejects.toMatchObject({ statusCode: 503, code: 'PAYROLL_ENGINE_UNAVAILABLE' });
  });
});

describe('Batch 1 — Workforce Analytics Express-to-FastAPI Integration', () => {
  it('blocks users without analytics:read (403) and forwards trusted actor headers on authorized requests', async () => {
    const empToken = makeToken('EMPLOYEE', ['employees:read']);
    const rDenied = await request(app).get('/api/v1/analytics/report').set('Authorization', `Bearer ${empToken}`);
    expect(rDenied.status).toBe(403);

    vi.spyOn(prisma.employee, 'findMany').mockResolvedValueOnce([
      {
        id: 'e1',
        status: 'ACTIVE',
        employmentType: 'FULL_TIME',
        joiningDate: new Date('2026-01-15T00:00:00Z'),
        exitDate: null,
        department: { name: 'Engineering' },
      },
    ] as any);
    vi.spyOn(prisma.attendanceRecord, 'findMany').mockResolvedValueOnce([] as any);
    vi.spyOn(prisma.leaveRequest, 'findMany').mockResolvedValueOnce([] as any);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        summary: { totalEmployees: 1, activeEmployees: 1, attendanceRatePct: 100, absenteeismRatePct: 0, totalOvertimeHours: 0 },
        departmentDistribution: [{ department: 'Engineering', count: 1 }],
      }),
    } as Response);

    const hrToken = makeToken('HR_OFFICER', ['analytics:read']);
    const rOk = await request(app)
      .get('/api/v1/analytics/report?department=Engineering')
      .set('Authorization', `Bearer ${hrToken}`)
      .set('X-Actor-Role', 'ADMIN'); // Attempted client spoof must be ignored

    expect(rOk.status).toBe(200);
    expect(rOk.body.data.summary.totalEmployees).toBe(1);

    // Verify Express forwarded authenticated JWT actor headers (HR_OFFICER, NOT spoofed ADMIN)
    const callHeaders = (fetchSpy.mock.calls[0][1] as RequestInit).headers as Record<string, string>;
    expect(callHeaders['X-Internal-Token']).toBe(env.INTERNAL_SERVICE_TOKEN);
    expect(callHeaders['X-Actor-Tenant-Id']).toBe('tenant-acme');
    expect(callHeaders['X-Actor-Role']).toBe('HR_OFFICER');
    expect(callHeaders['X-Actor-Permissions']).toBe('analytics:read');
  });
});
