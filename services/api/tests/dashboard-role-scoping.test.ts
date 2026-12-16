import { describe, it, expect, vi, afterEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app';
import { env } from '../src/config/env';
import { prisma } from '../src/infrastructure/prisma';
import * as internalClient from '../src/infrastructure/internalClient';
import * as redisInfra from '../src/infrastructure/redis';
import { buildAttendanceTrend, resolveDashboardScope } from '../src/modules/security/authz.helpers';

const app = createApp();

function signToken(claims: {
  id: string;
  tenantId: string;
  email: string;
  role: 'EMPLOYEE' | 'MANAGER' | 'HR_OFFICER' | 'PAYROLL_SPECIALIST' | 'ADMIN';
  permissions: string[];
  employeeId?: string | null;
}) {
  return jwt.sign(
    {
      sub: claims.id,
      tenantId: claims.tenantId,
      email: claims.email,
      role: claims.role,
      permissions: claims.permissions,
      employeeId: claims.employeeId ?? null,
    },
    env.JWT_ACCESS_SECRET,
    { expiresIn: '15m' }
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Dashboard Scope & Attendance Trend Helpers', () => {
  it('resolves exact server-derived scope for all 5 roles', () => {
    expect(resolveDashboardScope({ id: '1', tenantId: 't1', email: 'a@x', role: 'ADMIN', permissions: ['admin:manage'], employeeId: 'e1' })).toBe('ORGANIZATION');
    expect(resolveDashboardScope({ id: '2', tenantId: 't1', email: 'h@x', role: 'HR_OFFICER', permissions: ['leaves:approve_all'], employeeId: 'e2' })).toBe('ORGANIZATION_HR');
    expect(resolveDashboardScope({ id: '3', tenantId: 't1', email: 'p@x', role: 'PAYROLL_SPECIALIST', permissions: ['payroll:read'], employeeId: 'e3' })).toBe('PAYROLL');
    expect(resolveDashboardScope({ id: '4', tenantId: 't1', email: 'm@x', role: 'MANAGER', permissions: ['leaves:approve_team'], employeeId: 'e4' })).toBe('TEAM');
    expect(resolveDashboardScope({ id: '5', tenantId: 't1', email: 'e@x', role: 'EMPLOYEE', permissions: ['payslips:read_own'], employeeId: 'e5' })).toBe('SELF');
  });

  it('excludes incomplete current UTC day from historical trend and flags todayAttendanceInProgress', () => {
    const rows = [
      { workDate: new Date('2026-12-13T00:00:00Z'), status: 'PRESENT', _count: 58 },
      { workDate: new Date('2026-12-13T00:00:00Z'), status: 'ABSENT', _count: 2 },
      { workDate: new Date('2026-12-14T00:00:00Z'), status: 'PRESENT', _count: 57 },
      { workDate: new Date('2026-12-15T00:00:00Z'), status: 'PRESENT', _count: 1 },
    ];
    const { attendanceTrend, todayAttendanceInProgress } = buildAttendanceTrend(rows, '2026-12-15');
    expect(attendanceTrend.map((r) => r.date)).toEqual(['2026-12-13', '2026-12-14']);
    expect(todayAttendanceInProgress).toEqual({
      date: '2026-12-15',
      present: 1,
      absent: 0,
      inProgress: true,
    });
  });
});

describe('GET /api/v1/admin/dashboard — Server-Enforced Role Scoping', () => {
  it('EMPLOYEE receives SELF scope only (no org headcount, attrition, dept distribution, or payroll)', async () => {
    vi.spyOn(prisma.holiday, 'findMany').mockResolvedValueOnce([] as any);
    vi.spyOn(prisma.attendanceRecord, 'findFirst').mockResolvedValueOnce({
      workDate: new Date('2026-12-15T00:00:00Z'),
      status: 'PRESENT',
      checkInAt: new Date('2026-12-15T09:00:00Z'),
      checkOutAt: null,
      workingMinutes: 0,
      lateMinutes: 0,
    } as any);
    vi.spyOn(prisma.shiftAssignment, 'findFirst').mockResolvedValueOnce({
      shift: { name: 'Day Shift', code: 'DAY', startTime: '09:00', endTime: '17:30', timezone: 'UTC' },
    } as any);
    vi.spyOn(prisma.leaveBalance, 'findMany').mockResolvedValueOnce([
      { allocatedDays: 20, carriedForward: 2, usedDays: 5, pendingDays: 0, leaveType: { code: 'ANNUAL', name: 'Annual Leave' } },
    ] as any);
    vi.spyOn(prisma.leaveRequest, 'findMany').mockResolvedValueOnce([] as any);
    vi.spyOn(prisma.payslip, 'findFirst').mockResolvedValueOnce({
      id: 'ps-1',
      payslipNumber: 'PS-2026-10-001',
      grossSalary: '6500.00',
      totalDeductions: '1155.00',
      netSalary: '5345.00',
      currency: 'USD',
      issuedAt: new Date(),
      payrollRun: { period: { name: 'October 2026', code: '2026-10' } },
    } as any);
    vi.spyOn(prisma.employeeDocument, 'count').mockResolvedValueOnce(1);

    const token = signToken({
      id: 'u-emp',
      tenantId: 't-acme',
      email: 'employee@peoplecore.local',
      role: 'EMPLOYEE',
      permissions: ['attendance:punch', 'leaves:apply', 'payslips:read_own', 'ai:query'],
      employeeId: 'emp-self',
    });

    const res = await request(app).get('/api/v1/admin/dashboard').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.data.scope).toBe('SELF');
    expect(res.body.data.scopeLabel).toBe('My Workspace');
    expect(res.body.data.personal.leaveBalances[0].available).toBe(17);
    expect(res.body.data.personal.latestPayslip.netSalary).toBe('5345.00');
    expect(res.body.data.kpis).toBeUndefined();
    expect(res.body.data.departmentDistribution).toBeUndefined();
    expect(res.body.data.payrollStatus).toBeUndefined();
  });

  it('MANAGER receives TEAM scope filtered strictly by managerId and fails closed when employeeId is missing', async () => {
    vi.spyOn(prisma.holiday, 'findMany').mockResolvedValue([] as any);
    const empSpy = vi.spyOn(prisma.employee, 'findMany').mockResolvedValueOnce(
      Array.from({ length: 15 }, (_, idx) => ({ id: `rep-${idx}`, status: 'ACTIVE' })) as any
    );
    vi.spyOn(prisma.leaveRequest, 'count').mockResolvedValueOnce(2);
    vi.spyOn(prisma.leaveRequest, 'findMany').mockResolvedValueOnce([] as any);
    vi.spyOn(prisma.attendanceRecord, 'groupBy').mockResolvedValueOnce([] as any);
    vi.spyOn(prisma.onboardingInstance, 'count').mockResolvedValueOnce(1);
    vi.spyOn(prisma.humanApproval, 'count').mockResolvedValueOnce(1);

    const mgrToken = signToken({
      id: 'u-mgr',
      tenantId: 't-acme',
      email: 'manager@peoplecore.local',
      role: 'MANAGER',
      permissions: ['leaves:approve_team', 'attendance:read_team', 'analytics:read', 'agent:run', 'agent:approve'],
      employeeId: 'emp-aarav',
    });

    const res = await request(app).get('/api/v1/admin/dashboard').set('Authorization', `Bearer ${mgrToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.scope).toBe('TEAM');
    expect(res.body.data.teamKpis.teamHeadcount).toBe(15);
    expect(res.body.data.teamKpis.pendingTeamLeaveApprovals).toBe(2);
    expect(res.body.data.payrollStatus).toBeUndefined();
    expect(res.body.data.departmentDistribution).toBeUndefined();
    expect(empSpy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId: 't-acme', deletedAt: null, managerId: 'emp-aarav' } })
    );

    // Fail closed when manager has no linked employeeId
    const orphanMgrToken = signToken({
      id: 'u-mgr-orphan',
      tenantId: 't-acme',
      email: 'orphan@peoplecore.local',
      role: 'MANAGER',
      permissions: ['leaves:approve_team'],
      employeeId: null,
    });
    const resOrphan = await request(app).get('/api/v1/admin/dashboard').set('Authorization', `Bearer ${orphanMgrToken}`);
    expect(resOrphan.status).toBe(200);
    expect(resOrphan.body.data.scope).toBe('TEAM');
    expect(resOrphan.body.data.teamKpis.teamHeadcount).toBe(0);
  });

  it('HR_OFFICER receives ORGANIZATION_HR scope with zero payroll financials', async () => {
    vi.spyOn(prisma.holiday, 'findMany').mockResolvedValueOnce([] as any);
    vi.spyOn(prisma.employee, 'count')
      .mockResolvedValueOnce(105)
      .mockResolvedValueOnce(98)
      .mockResolvedValueOnce(12)
      .mockResolvedValueOnce(7);
    vi.spyOn(prisma.leaveRequest, 'count').mockResolvedValueOnce(5).mockResolvedValueOnce(2);
    vi.spyOn(prisma.employeeDocument, 'count').mockResolvedValueOnce(4);
    vi.spyOn(prisma.department, 'findMany').mockResolvedValueOnce([] as any);
    vi.spyOn(prisma.onboardingInstance, 'count').mockResolvedValueOnce(3);
    vi.spyOn(prisma.attendanceRecord, 'groupBy').mockResolvedValueOnce([] as any);

    const hrToken = signToken({
      id: 'u-hr',
      tenantId: 't-acme',
      email: 'hr@peoplecore.local',
      role: 'HR_OFFICER',
      permissions: ['employees:read', 'leaves:approve_all', 'onboarding:write', 'analytics:read'],
      employeeId: 'emp-hr',
    });

    const res = await request(app).get('/api/v1/admin/dashboard').set('Authorization', `Bearer ${hrToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.scope).toBe('ORGANIZATION_HR');
    expect(res.body.data.kpis.expiringDocuments30d).toBe(4);
    expect(res.body.data.kpis.hrEscalatedLeaves).toBe(2);
    expect(res.body.data.payrollStatus).toBeNull();
  });

  it('PAYROLL_SPECIALIST receives PAYROLL scope with authorized gross/net totals and no HR attrition noise', async () => {
    vi.spyOn(prisma.holiday, 'findMany').mockResolvedValueOnce([] as any);
    vi.spyOn(prisma.employee, 'count').mockResolvedValueOnce(100);
    vi.spyOn(prisma.employeeSalaryStructure, 'count').mockResolvedValueOnce(95);
    vi.spyOn(prisma.payrollPeriod, 'findFirst').mockResolvedValueOnce({ code: '2026-11', name: 'November 2026', status: 'OPEN' } as any);
    vi.spyOn(prisma.payrollRun, 'findFirst').mockResolvedValueOnce({
      id: 'run-1',
      status: 'FINALIZED',
      totalEmployees: 30,
      totalGross: '240000.00',
      totalNet: '192000.00',
      currency: 'USD',
      period: { code: '2026-10', name: 'October 2026' },
    } as any);
    vi.spyOn(prisma.payrollRun, 'findMany').mockResolvedValueOnce([] as any);
    vi.spyOn(prisma.payrollRun, 'count').mockResolvedValueOnce(1);
    vi.spyOn(prisma.leaveRequest, 'aggregate').mockResolvedValueOnce({ _sum: { totalDays: 4 } } as any);
    vi.spyOn(prisma.attendanceRecord, 'aggregate').mockResolvedValueOnce({ _sum: { overtimeMinutes: 360 } } as any);

    const payToken = signToken({
      id: 'u-pay',
      tenantId: 't-acme',
      email: 'payroll@peoplecore.local',
      role: 'PAYROLL_SPECIALIST',
      permissions: ['payroll:read', 'payroll:run', 'salary:read', 'analytics:read'],
      employeeId: 'emp-pay',
    });

    const res = await request(app).get('/api/v1/admin/dashboard').set('Authorization', `Bearer ${payToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.scope).toBe('PAYROLL');
    expect(res.body.data.payrollMetrics.salaryCoveragePct).toBe(95);
    expect(res.body.data.payrollStatus.totalNet).toBe('192000.00');
    expect(res.body.data.kpis).toBeUndefined();
  });

  it('ADMIN receives ORGANIZATION scope with payroll totals and systemHealth', async () => {
    vi.spyOn(prisma.holiday, 'findMany').mockResolvedValueOnce([] as any);
    vi.spyOn(prisma.employee, 'count')
      .mockResolvedValueOnce(105)
      .mockResolvedValueOnce(98)
      .mockResolvedValueOnce(12)
      .mockResolvedValueOnce(7);
    vi.spyOn(prisma.leaveRequest, 'count').mockResolvedValueOnce(5).mockResolvedValueOnce(2);
    vi.spyOn(prisma.employeeDocument, 'count').mockResolvedValueOnce(0);
    vi.spyOn(prisma.payrollRun, 'findFirst').mockResolvedValueOnce({
      status: 'FINALIZED',
      totalEmployees: 30,
      totalGross: '240000.00',
      totalNet: '192000.00',
      currency: 'USD',
      period: { code: '2026-10', name: 'October 2026' },
    } as any);
    vi.spyOn(prisma.department, 'findMany').mockResolvedValueOnce([] as any);
    vi.spyOn(prisma.onboardingInstance, 'count').mockResolvedValueOnce(3);
    vi.spyOn(prisma.attendanceRecord, 'groupBy').mockResolvedValueOnce([] as any);
    vi.spyOn(redisInfra, 'getFailedBackgroundJobs').mockResolvedValueOnce({ durableFailed: [], bullmqFailed: [] } as any);

    const adminToken = signToken({
      id: 'u-admin',
      tenantId: 't-acme',
      email: 'admin@peoplecore.local',
      role: 'ADMIN',
      permissions: ['admin:manage', 'payroll:read', 'analytics:read', 'agent:run'],
      employeeId: 'emp-admin',
    });

    const res = await request(app).get('/api/v1/admin/dashboard').set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.scope).toBe('ORGANIZATION');
    expect(res.body.data.payrollStatus.totalNet).toBe('192000.00');
    expect(res.body.data.systemHealth.failedJobsCount).toBe(0);
  });
});

describe('GET /api/v1/analytics/report — Server-Side Manager Team Scoping', () => {
  it('automatically filters MANAGER queries to managerId and ignores manipulated ?department= bypass', async () => {
    const empSpy = vi.spyOn(prisma.employee, 'findMany').mockResolvedValueOnce([] as any);
    const attSpy = vi.spyOn(prisma.attendanceRecord, 'findMany').mockResolvedValueOnce([] as any);
    const leaveSpy = vi.spyOn(prisma.leaveRequest, 'findMany').mockResolvedValueOnce([] as any);
    const analyticsSpy = vi.spyOn(internalClient, 'requestWorkforceAnalyticsReport').mockResolvedValueOnce({
      summary: { totalEmployees: 15, attendanceRatePct: 96, absenteeismRatePct: 4, totalOvertimeHours: 12 },
      leaveUtilization: [],
    } as any);

    const mgrToken = signToken({
      id: 'u-mgr',
      tenantId: 't-acme',
      email: 'manager@peoplecore.local',
      role: 'MANAGER',
      permissions: ['analytics:read', 'leaves:approve_team'],
      employeeId: 'emp-aarav',
    });

    const res = await request(app)
      .get('/api/v1/analytics/report?department=Finance')
      .set('Authorization', `Bearer ${mgrToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.scope).toBe('TEAM');
    expect(empSpy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId: 't-acme', deletedAt: null, managerId: 'emp-aarav' } })
    );
    expect(attSpy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId: 't-acme', employee: { managerId: 'emp-aarav', deletedAt: null } } })
    );
    expect(leaveSpy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId: 't-acme', employee: { managerId: 'emp-aarav', deletedAt: null } } })
    );
    expect(analyticsSpy).toHaveBeenCalledWith(
      expect.objectContaining({ payload: expect.objectContaining({ departmentFilter: null }) })
    );
  });

  it('blocks EMPLOYEE from /api/v1/analytics/report with 403 FORBIDDEN', async () => {
    const empToken = signToken({
      id: 'u-emp',
      tenantId: 't-acme',
      email: 'employee@peoplecore.local',
      role: 'EMPLOYEE',
      permissions: ['payslips:read_own'],
      employeeId: 'emp-self',
    });
    const res = await request(app).get('/api/v1/analytics/report').set('Authorization', `Bearer ${empToken}`);
    expect(res.status).toBe(403);
  });
});
