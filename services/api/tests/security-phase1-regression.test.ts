import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import {
  assertConversationAccess,
  assertCanCreatePerformanceGoal,
  assertCanUpdateOnboardingTask,
  evaluateLeaveDecisionTransition,
  AuthActor,
} from '../src/modules/security/authz.helpers';
import { parseEnv, env, DEV_DEFAULT_JWT_ACCESS, DEV_DEFAULT_JWT_REFRESH, DEV_DEFAULT_INTERNAL_TOKEN } from '../src/config/env';
import { prisma } from '../src/infrastructure/prisma';
import { createApp } from '../src/app';
import { decideHumanApproval } from '../src/modules/ai/agent.service';

const app = createApp();

function actor(overrides: Partial<AuthActor> = {}): AuthActor {
  return {
    id: 'user-a',
    tenantId: 'tenant-acme',
    email: 'user@acme.local',
    role: 'EMPLOYEE',
    permissions: ['employees:read', 'ai:query', 'performance:read', 'onboarding:read'],
    employeeId: 'emp-a',
    firstName: 'Alice',
    lastName: 'Employee',
    ...overrides,
  };
}

function tokenFor(a: AuthActor) {
  return jwt.sign(
    {
      sub: a.id,
      tenantId: a.tenantId,
      email: a.email,
      role: a.role,
      permissions: a.permissions,
      employeeId: a.employeeId,
      firstName: a.firstName,
      lastName: a.lastName,
    },
    env.JWT_ACCESS_SECRET,
    { expiresIn: '5m' }
  );
}

describe('H-03: AI Conversation & Message Feedback Ownership', () => {
  it('allows owner to access own conversation and blocks other users (403) and other tenants (404)', () => {
    const userA = actor({ id: 'user-a', tenantId: 'tenant-acme' });
    const userB = actor({ id: 'user-b', tenantId: 'tenant-acme' });
    const tenantB = actor({ id: 'user-a', tenantId: 'tenant-globex' });
    const convA = { tenantId: 'tenant-acme', userId: 'user-a' };

    expect(() => assertConversationAccess(userA, convA)).not.toThrow();
    expect(() => assertConversationAccess(userB, convA)).toThrow(/not authorized/i);
    expect(() => assertConversationAccess(tenantB, convA)).toThrow(/not found/i);
    expect(() => assertConversationAccess(userA, null)).toThrow(/not found/i);
  });

  it('rejects feedback modification by another user (403) or cross-tenant / missing message (404)', async () => {
    const findSpy = vi.spyOn(prisma.aiMessage, 'findUnique');
    const updateSpy = vi.spyOn(prisma.aiMessage, 'update');

    const userA = actor({ id: 'user-a', tenantId: 'tenant-acme', permissions: ['ai:query'] });
    const userB = actor({ id: 'user-b', tenantId: 'tenant-acme', permissions: ['ai:query'] });
    const tenantB = actor({ id: 'user-x', tenantId: 'tenant-globex', permissions: ['ai:query'] });

    // Nonexistent message -> 404
    findSpy.mockResolvedValueOnce(null as any);
    const rMissing = await request(app)
      .post('/api/v1/ai/messages/msg-none/feedback')
      .set('Authorization', `Bearer ${tokenFor(userA)}`)
      .send({ rating: 1 });
    expect(rMissing.status).toBe(404);

    // Cross-tenant message -> 404 (no existence leak)
    findSpy.mockResolvedValueOnce({
      id: 'msg-1',
      conversation: { tenantId: 'tenant-acme', userId: 'user-a' },
    } as any);
    const rCrossTenant = await request(app)
      .post('/api/v1/ai/messages/msg-1/feedback')
      .set('Authorization', `Bearer ${tokenFor(tenantB)}`)
      .send({ rating: -1 });
    expect(rCrossTenant.status).toBe(404);

    // Same-tenant different user -> 403
    findSpy.mockResolvedValueOnce({
      id: 'msg-1',
      conversation: { tenantId: 'tenant-acme', userId: 'user-a' },
    } as any);
    const rOtherUser = await request(app)
      .post('/api/v1/ai/messages/msg-1/feedback')
      .set('Authorization', `Bearer ${tokenFor(userB)}`)
      .send({ rating: -1 });
    expect(rOtherUser.status).toBe(403);

    // Owner -> 200
    findSpy.mockResolvedValueOnce({
      id: 'msg-1',
      conversation: { tenantId: 'tenant-acme', userId: 'user-a' },
    } as any);
    updateSpy.mockResolvedValueOnce({ id: 'msg-1', feedbackRating: 1 } as any);
    const rOwner = await request(app)
      .post('/api/v1/ai/messages/msg-1/feedback')
      .set('Authorization', `Bearer ${tokenFor(userA)}`)
      .send({ rating: 1 });
    expect(rOwner.status).toBe(200);

    findSpy.mockRestore();
    updateSpy.mockRestore();
  });
});

describe('H-04: Performance Goals & Onboarding Tasks Resource Authorization', () => {
  it('enforces performance goal ownership, manager reporting scope, HR permissions, and tenant isolation', () => {
    const emp = actor({ role: 'EMPLOYEE', employeeId: 'emp-1', permissions: ['performance:read'] });
    const mgr = actor({ role: 'MANAGER', employeeId: 'mgr-1', permissions: ['performance:read', 'performance:review_team'] });
    const hr = actor({ role: 'HR_OFFICER', employeeId: 'hr-1', permissions: ['performance:read', 'performance:manage'] });

    const ownEmp = { id: 'emp-1', tenantId: 'tenant-acme', managerId: 'mgr-1' };
    const otherEmp = { id: 'emp-2', tenantId: 'tenant-acme', managerId: 'mgr-2' };
    const foreignEmp = { id: 'emp-9', tenantId: 'tenant-globex', managerId: null };

    expect(() => assertCanCreatePerformanceGoal(emp, ownEmp)).not.toThrow();
    expect(() => assertCanCreatePerformanceGoal(emp, otherEmp)).toThrow(/not authorized/i);
    expect(() => assertCanCreatePerformanceGoal(mgr, ownEmp)).not.toThrow();
    expect(() => assertCanCreatePerformanceGoal(mgr, otherEmp)).toThrow(/not authorized/i);
    expect(() => assertCanCreatePerformanceGoal(hr, otherEmp)).not.toThrow();
    expect(() => assertCanCreatePerformanceGoal(hr, foreignEmp)).toThrow(/not found/i);
  });

  it('enforces onboarding task ownerRole, reporting scope, offboarding restriction, and tenant isolation', () => {
    const emp = actor({ role: 'EMPLOYEE', employeeId: 'emp-1', permissions: ['onboarding:read'] });
    const mgr = actor({ role: 'MANAGER', employeeId: 'mgr-1', permissions: ['onboarding:read'] });
    const hr = actor({ role: 'HR_OFFICER', employeeId: 'hr-1', permissions: ['onboarding:read', 'onboarding:write'] });

    const makeTask = (ownerRole: string, employeeId = 'emp-1', managerId = 'mgr-1', workflowType = 'ONBOARDING', tenantId = 'tenant-acme') => ({
      ownerRole,
      instance: { tenantId, employeeId, workflowType, employee: { id: employeeId, managerId } },
    });

    // Employee own EMPLOYEE task -> allowed
    expect(() => assertCanUpdateOnboardingTask(emp, makeTask('EMPLOYEE', 'emp-1'))).not.toThrow();
    // Employee another employee's task -> 403
    expect(() => assertCanUpdateOnboardingTask(emp, makeTask('EMPLOYEE', 'emp-2'))).toThrow(/not authorized/i);
    // Employee HR-only or IT-only task -> 403
    expect(() => assertCanUpdateOnboardingTask(emp, makeTask('HR_OFFICER', 'emp-1'))).toThrow(/not authorized/i);
    expect(() => assertCanUpdateOnboardingTask(emp, makeTask('ADMIN', 'emp-1'))).toThrow(/not authorized/i);
    // Employee offboarding task -> 403
    expect(() => assertCanUpdateOnboardingTask(emp, makeTask('EMPLOYEE', 'emp-1', 'mgr-1', 'OFFBOARDING'))).toThrow(/offboarding/i);
    // Manager direct report MANAGER task -> allowed; unrelated employee -> 403
    expect(() => assertCanUpdateOnboardingTask(mgr, makeTask('MANAGER', 'emp-1', 'mgr-1'))).not.toThrow();
    expect(() => assertCanUpdateOnboardingTask(mgr, makeTask('MANAGER', 'emp-2', 'mgr-2'))).toThrow(/not authorized/i);
    // HR with onboarding:write -> allowed for same tenant, 404 for cross-tenant
    expect(() => assertCanUpdateOnboardingTask(hr, makeTask('HR_OFFICER', 'emp-2', 'mgr-2', 'OFFBOARDING'))).not.toThrow();
    expect(() => assertCanUpdateOnboardingTask(hr, makeTask('HR_OFFICER', 'emp-9', 'mgr-9', 'ONBOARDING', 'tenant-globex'))).toThrow(/not found/i);
  });
});

describe('H-05: Leave Approval Chain Bypass & State-Transition Integrity', () => {
  const manager = actor({ id: 'u-mgr', role: 'MANAGER', employeeId: 'mgr-1', permissions: ['leaves:approve_team'] });
  const otherManager = actor({ id: 'u-mgr2', role: 'MANAGER', employeeId: 'mgr-2', permissions: ['leaves:approve_team'] });
  const hr = actor({ id: 'u-hr', role: 'HR_OFFICER', employeeId: 'hr-1', permissions: ['leaves:approve_team', 'leaves:approve_all'] });
  const employee = actor({ id: 'u-emp', role: 'EMPLOYEE', employeeId: 'emp-1', permissions: ['leaves:apply'] });

  it('allows manager to approve short leave (<=3d) directly and finalize balance', () => {
    const res = evaluateLeaveDecisionTransition({
      actor: manager,
      leaveRequest: { employeeId: 'emp-1', totalDays: 2, status: 'PENDING', employeeManagerId: 'mgr-1' },
      decision: 'APPROVED',
    });
    expect(res.nextStatus).toBe('APPROVED');
    expect(res.shouldFinalizeBalance).toBe(true);
  });

  it('transitions long leave (>3d) to MANAGER_APPROVED and BLOCKS manager second approval bypass', () => {
    const step1 = evaluateLeaveDecisionTransition({
      actor: manager,
      leaveRequest: { employeeId: 'emp-1', totalDays: 5, status: 'PENDING', employeeManagerId: 'mgr-1' },
      decision: 'APPROVED',
    });
    expect(step1.nextStatus).toBe('MANAGER_APPROVED');
    expect(step1.shouldFinalizeBalance).toBe(false);

    // Second approval attempt by same manager MUST fail with HR_APPROVAL_REQUIRED
    expect(() =>
      evaluateLeaveDecisionTransition({
        actor: manager,
        leaveRequest: { employeeId: 'emp-1', totalDays: 5, status: 'MANAGER_APPROVED', employeeManagerId: 'mgr-1' },
        decision: 'APPROVED',
      })
    ).toThrow(/awaiting final HR approval/i);

    // HR final approval succeeds and finalizes balance
    const step2 = evaluateLeaveDecisionTransition({
      actor: hr,
      leaveRequest: { employeeId: 'emp-1', totalDays: 5, status: 'MANAGER_APPROVED', employeeManagerId: 'mgr-1' },
      decision: 'APPROVED',
    });
    expect(step2.nextStatus).toBe('APPROVED');
    expect(step2.stepOrder).toBe(2);
    expect(step2.shouldFinalizeBalance).toBe(true);
  });

  it('blocks self-approval, unauthorized manager, and transitions on rejected/approved leaves', () => {
    expect(() =>
      evaluateLeaveDecisionTransition({
        actor: manager,
        leaveRequest: { employeeId: 'mgr-1', totalDays: 1, status: 'PENDING', employeeManagerId: 'mgr-1' },
        decision: 'APPROVED',
      })
    ).toThrow(/own leave request/i);

    expect(() =>
      evaluateLeaveDecisionTransition({
        actor: otherManager,
        leaveRequest: { employeeId: 'emp-1', totalDays: 2, status: 'PENDING', employeeManagerId: 'mgr-1' },
        decision: 'APPROVED',
      })
    ).toThrow(/direct reports/i);

    expect(() =>
      evaluateLeaveDecisionTransition({
        actor: employee,
        leaveRequest: { employeeId: 'emp-1', totalDays: 1, status: 'PENDING', employeeManagerId: 'mgr-1' },
        decision: 'APPROVED',
      })
    ).toThrow(/approval permissions/i);

    expect(() =>
      evaluateLeaveDecisionTransition({
        actor: hr,
        leaveRequest: { employeeId: 'emp-1', totalDays: 2, status: 'REJECTED', employeeManagerId: 'mgr-1' },
        decision: 'APPROVED',
      })
    ).toThrow(/already REJECTED/i);
  });
});

describe('H-06: Agent Execution Visibility & HITL Authorization', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('scopes GET /api/v1/ai/agent/executions to own userId for MANAGER and allows tenant scope for HR/ADMIN', async () => {
    const findManySpy = vi.spyOn(prisma.agentExecution, 'findMany').mockResolvedValue([] as any);

    const mgr = actor({ id: 'mgr-u1', role: 'MANAGER', permissions: ['agent:run'] });
    const rMgr = await request(app)
      .get('/api/v1/ai/agent/executions')
      .set('Authorization', `Bearer ${tokenFor(mgr)}`);
    expect(rMgr.status).toBe(200);
    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-acme', userId: 'mgr-u1' },
      })
    );

    const hr = actor({ id: 'hr-u1', role: 'HR_OFFICER', permissions: ['agent:run', 'leaves:approve_all'] });
    const rHr = await request(app)
      .get('/api/v1/ai/agent/executions')
      .set('Authorization', `Bearer ${tokenFor(hr)}`);
    expect(rHr.status).toBe(200);
    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-acme' },
      })
    );
  });

  it('blocks replayed approval, cross-tenant approval, and unauthorized manager in decideHumanApproval', async () => {
    const mgr = actor({ id: 'mgr-u1', role: 'MANAGER', employeeId: 'mgr-1', permissions: ['agent:approve', 'leaves:approve_team'] });
    const otherMgr = actor({ id: 'mgr-u2', role: 'MANAGER', employeeId: 'mgr-2', permissions: ['agent:approve', 'leaves:approve_team'] });

    const findSpy = vi.spyOn(prisma.humanApproval, 'findFirst');

    // Cross-tenant / missing -> 404
    findSpy.mockResolvedValueOnce(null as any);
    await expect(
      decideHumanApproval({ tenantId: 'tenant-globex', user: mgr, approvalId: 'ap-1', decision: 'APPROVED', correlationId: 'c1' })
    ).rejects.toThrow(/not found/i);

    // Already decided (replay) -> 409
    findSpy.mockResolvedValueOnce({
      id: 'ap-1',
      tenantId: 'tenant-acme',
      status: 'APPROVED',
      executionId: 'ex-1',
      execution: { id: 'ex-1', tenantId: 'tenant-acme', userId: 'mgr-u1', stateJson: {} },
    } as any);
    await expect(
      decideHumanApproval({ tenantId: 'tenant-acme', user: mgr, approvalId: 'ap-1', decision: 'APPROVED', correlationId: 'c2' })
    ).rejects.toThrow(/already been APPROVED/i);

    // Unrelated manager attempting to decide another manager's execution -> 403
    findSpy.mockResolvedValueOnce({
      id: 'ap-2',
      tenantId: 'tenant-acme',
      status: 'PENDING',
      executionId: 'ex-1',
      execution: { id: 'ex-1', tenantId: 'tenant-acme', userId: 'mgr-u1', stateJson: {} },
    } as any);
    await expect(
      decideHumanApproval({ tenantId: 'tenant-acme', user: otherMgr, approvalId: 'ap-2', decision: 'APPROVED', correlationId: 'c3' })
    ).rejects.toThrow(/not authorized/i);
  });

  it('rejects concurrent approval when atomic updateMany claims 0 rows', async () => {
    const mgr = actor({ id: 'mgr-u1', role: 'MANAGER', employeeId: 'mgr-1', permissions: ['agent:approve', 'leaves:approve_team'] });
    vi.spyOn(prisma.humanApproval, 'findFirst').mockResolvedValueOnce({
      id: 'ap-conc',
      tenantId: 'tenant-acme',
      status: 'PENDING',
      executionId: 'ex-1',
      execution: {
        id: 'ex-1',
        tenantId: 'tenant-acme',
        userId: 'mgr-u1',
        stateJson: { recommendation: { approveIds: [], escalateIds: [] }, toolTrace: [] },
      },
    } as any);
    vi.spyOn(prisma, '$transaction').mockImplementationOnce(async (fn: any) =>
      fn({
        humanApproval: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      })
    );

    await expect(
      decideHumanApproval({ tenantId: 'tenant-acme', user: mgr, approvalId: 'ap-conc', decision: 'APPROVED', correlationId: 'c4' })
    ).rejects.toThrow(/already decided concurrently/i);
  });
});

describe('Additional Hardening: Production Secrets & Non-Blocking 403 Audit', () => {
  it('fails fast in NODE_ENV=production when dev default or weak JWT/internal secrets are configured', () => {
    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: DEV_DEFAULT_JWT_ACCESS,
        JWT_REFRESH_SECRET: DEV_DEFAULT_JWT_REFRESH,
        INTERNAL_SERVICE_TOKEN: DEV_DEFAULT_INTERNAL_TOKEN,
      })
    ).toThrow(/Production JWT_ACCESS_SECRET/i);

    // Distinct strong secrets in production pass
    const prod = parseEnv({
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: 'a_very_strong_prod_access_secret_key_0123456789',
      JWT_REFRESH_SECRET: 'b_very_strong_prod_refresh_secret_key_9876543210',
      INTERNAL_SERVICE_TOKEN: 'c_very_strong_prod_internal_token_abcdef012345',
    });
    expect(prod.NODE_ENV).toBe('production');

    // Local development defaults continue to work
    const dev = parseEnv({ NODE_ENV: 'development' });
    expect(dev.NODE_ENV).toBe('development');
  });

  it('returns 403 immediately without hanging when audit DB is unavailable', async () => {
    const emp = actor({ role: 'EMPLOYEE', permissions: ['employees:read'] });
    const start = Date.now();
    const res = await request(app)
      .get('/api/v1/payroll/runs')
      .set('Authorization', `Bearer ${tokenFor(emp)}`);
    const elapsedMs = Date.now() - start;
    expect(res.status).toBe(403);
    expect(elapsedMs).toBeLessThan(500);
  });
});
