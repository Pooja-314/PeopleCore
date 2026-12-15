import { prisma } from '../../infrastructure/prisma';
import { env } from '../../config/env';
import { metrics } from '../../infrastructure/metrics';
import { recordAudit } from '../audit/audit.service';
import { inspectPromptSafety } from './guardrails';
import { AppError } from '../../middleware/errorHandler';
import { evaluateLeaveDecisionTransition } from '../security/authz.helpers';

export type AgentStateName =
  | 'REQUEST_RECEIVED'
  | 'AUTHENTICATION_VERIFIED'
  | 'PERMISSIONS_VERIFIED'
  | 'CONTEXT_RETRIEVED'
  | 'DATA_VALIDATED'
  | 'STAFFING_IMPACT_ANALYZED'
  | 'RECOMMENDATION_GENERATED'
  | 'HUMAN_APPROVAL_REQUIRED'
  | 'ACTION_EXECUTED'
  | 'COMPLETED'
  | 'ESCALATED'
  | 'FAILED';

export interface LeaveAgentWorkflowState {
  departmentId: string;
  departmentName?: string;
  activeHeadcount: number;
  recentAttendanceRatePct: number;
  pendingRequests: Array<{
    id: string;
    employeeId: string;
    employeeCode: string;
    employeeName: string;
    leaveType: string;
    startDate: string;
    endDate: string;
    totalDays: number;
    availableBalance: number;
    balanceSufficient: boolean;
  }>;
  overlappingClusters: Array<{
    date: string;
    requestCount: number;
    coveragePct: number;
    riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  }>;
  recommendation?: {
    summary: string;
    proposedDecision: 'APPROVED' | 'ESCALATED' | 'STAGGER_APPROVAL';
    approveIds: string[];
    escalateIds: string[];
    rationale: string[];
  };
  toolTrace: Array<{
    tool: string;
    mode: 'READ_ONLY' | 'WRITE_REQUIRES_HITL';
    step: number;
    timestamp: string;
    summary: string;
  }>;
}

async function saveCheckpoint(
  executionId: string,
  stepNumber: number,
  stateName: AgentStateName,
  state: LeaveAgentWorkflowState,
  toolCalls?: unknown
) {
  await prisma.$transaction([
    prisma.agentCheckpoint.upsert({
      where: { executionId_stepNumber: { executionId, stepNumber } },
      update: { stateName, stateJson: state as unknown as object, toolCalls: toolCalls as object },
      create: {
        executionId,
        stepNumber,
        stateName,
        stateJson: state as unknown as object,
        toolCalls: toolCalls as object,
      },
    }),
    prisma.agentExecution.update({
      where: { id: executionId },
      data: {
        currentState: stateName,
        iterationCount: stepNumber,
        stateJson: state as unknown as object,
      },
    }),
  ]);
}

/**
 * Starts the bounded stateful HR Leave & Workforce Operations Agent.
 * Executes explicit graph nodes with DB checkpoints and ALWAYS pauses at
 * HUMAN_APPROVAL_REQUIRED before any consequential mutation.
 */
export async function runLeaveOperationsAgent(params: {
  tenantId: string;
  user: NonNullable<Express.Request['user']>;
  prompt: string;
  departmentId?: string;
  idempotencyKey?: string;
  correlationId: string;
}) {
  metrics.inc('agentExecutionsTotal');

  // Idempotency check
  if (params.idempotencyKey) {
    const existing = await prisma.agentExecution.findUnique({
      where: { tenantId_idempotencyKey: { tenantId: params.tenantId, idempotencyKey: params.idempotencyKey } },
      include: { checkpoints: { orderBy: { stepNumber: 'asc' } }, approvals: true },
    });
    if (existing) {
      return { execution: existing, idempotentReplay: true };
    }
  }

  // Resolve target department (defaults to user's department or first department in tenant)
  let departmentId = params.departmentId;
  if (!departmentId && params.user.employeeId) {
    const emp = await prisma.employee.findFirst({
      where: { id: params.user.employeeId, tenantId: params.tenantId },
      select: { departmentId: true },
    });
    departmentId = emp?.departmentId;
  }
  if (!departmentId) {
    const firstDept = await prisma.department.findFirst({ where: { tenantId: params.tenantId } });
    departmentId = firstDept?.id ?? '';
  }

  const state: LeaveAgentWorkflowState = {
    departmentId,
    activeHeadcount: 0,
    recentAttendanceRatePct: 100,
    pendingRequests: [],
    overlappingClusters: [],
    toolTrace: [],
  };

  const execution = await prisma.agentExecution.create({
    data: {
      tenantId: params.tenantId,
      userId: params.user.id,
      workflowName: 'HR_LEAVE_OPERATIONS',
      currentState: 'REQUEST_RECEIVED',
      status: 'RUNNING',
      inputPrompt: params.prompt,
      stateJson: state as unknown as object,
      maxIterations: env.AGENT_MAX_ITERATIONS,
      idempotencyKey: params.idempotencyKey,
      correlationId: params.correlationId,
    },
  });

  // Step 1: REQUEST_RECEIVED + Prompt Safety Check
  await saveCheckpoint(execution.id, 1, 'REQUEST_RECEIVED', state);
  const safety = inspectPromptSafety(params.prompt);
  if (!safety.safe) {
    await prisma.agentExecution.update({
      where: { id: execution.id },
      data: { currentState: 'FAILED', status: 'FAILED', errorMessage: safety.reason },
    });
    const failed = await prisma.agentExecution.findUnique({
      where: { id: execution.id },
      include: { checkpoints: { orderBy: { stepNumber: 'asc' } }, approvals: true },
    });
    return { execution: failed!, idempotentReplay: false };
  }

  // Step 2: AUTHENTICATION_VERIFIED
  await saveCheckpoint(execution.id, 2, 'AUTHENTICATION_VERIFIED', state);

  // Step 3: PERMISSIONS_VERIFIED
  const hasPerms = params.user.permissions.includes('agent:run') && params.user.permissions.includes('leaves:approve_team');
  if (!hasPerms) {
    await prisma.agentExecution.update({
      where: { id: execution.id },
      data: {
        currentState: 'FAILED',
        status: 'FAILED',
        errorMessage: 'Permission denied: agent:run and leaves:approve_team are required',
      },
    });
    const denied = await prisma.agentExecution.findUnique({
      where: { id: execution.id },
      include: { checkpoints: { orderBy: { stepNumber: 'asc' } }, approvals: true },
    });
    return { execution: denied!, idempotentReplay: false };
  }
  await saveCheckpoint(execution.id, 3, 'PERMISSIONS_VERIFIED', state);

  // Step 4: CONTEXT_RETRIEVED — Tool 1: get_department_attendance & Tool 2: get_team_leave_requests
  const dept = await prisma.department.findFirst({ where: { id: departmentId, tenantId: params.tenantId } });
  state.departmentName = dept?.name ?? 'Department';

  const activeEmps = await prisma.employee.findMany({
    where: { tenantId: params.tenantId, departmentId, status: { in: ['ACTIVE', 'PROBATION'] }, deletedAt: null },
    select: { id: true },
  });
  state.activeHeadcount = activeEmps.length;

  const recentAtt = await prisma.attendanceRecord.findMany({
    where: { tenantId: params.tenantId, employeeId: { in: activeEmps.map((e) => e.id) } },
    take: 200,
  });
  const presentCount = recentAtt.filter((a) => a.status === 'PRESENT').length;
  state.recentAttendanceRatePct = recentAtt.length > 0 ? Number(((presentCount / recentAtt.length) * 100).toFixed(1)) : 100;

  metrics.inc('agentToolCallsTotal');
  state.toolTrace.push({
    tool: 'get_department_attendance',
    mode: 'READ_ONLY',
    step: 4,
    timestamp: new Date().toISOString(),
    summary: `Retrieved ${state.activeHeadcount} active employees; attendance rate ${state.recentAttendanceRatePct}%`,
  });

  const canApproveAll = params.user.permissions.includes('leaves:approve_all');
  const pendingReqs = await prisma.leaveRequest.findMany({
    where: {
      tenantId: params.tenantId,
      status: canApproveAll ? { in: ['PENDING', 'MANAGER_APPROVED', 'ESCALATED'] } : 'PENDING',
      employee: {
        departmentId,
        ...(!canApproveAll && params.user.employeeId ? { managerId: params.user.employeeId } : {}),
      },
    },
    include: {
      employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
      leaveType: { select: { id: true, code: true, name: true } },
    },
    orderBy: { startDate: 'asc' },
  });

  metrics.inc('agentToolCallsTotal');
  state.toolTrace.push({
    tool: 'get_team_leave_requests',
    mode: 'READ_ONLY',
    step: 4,
    timestamp: new Date().toISOString(),
    summary: `Found ${pendingReqs.length} pending leave requests in ${state.departmentName}`,
  });

  await saveCheckpoint(execution.id, 4, 'CONTEXT_RETRIEVED', state, state.toolTrace.slice(-2));

  // Step 5: DATA_VALIDATED — Tool 3: get_employee_leave_balance
  for (const r of pendingReqs) {
    const year = r.startDate.getUTCFullYear();
    const bal = await prisma.leaveBalance.findUnique({
      where: {
        tenantId_employeeId_leaveTypeId_year: {
          tenantId: params.tenantId,
          employeeId: r.employeeId,
          leaveTypeId: r.leaveTypeId,
          year,
        },
      },
    });
    const avail = bal
      ? Number(bal.allocatedDays) + Number(bal.carriedForward) - Number(bal.usedDays)
      : 0;
    state.pendingRequests.push({
      id: r.id,
      employeeId: r.employeeId,
      employeeCode: r.employee.employeeCode,
      employeeName: `${r.employee.firstName} ${r.employee.lastName}`,
      leaveType: r.leaveType.name,
      startDate: r.startDate.toISOString().slice(0, 10),
      endDate: r.endDate.toISOString().slice(0, 10),
      totalDays: Number(r.totalDays),
      availableBalance: Number(avail.toFixed(1)),
      balanceSufficient: avail >= Number(r.totalDays),
    });
  }

  metrics.inc('agentToolCallsTotal');
  state.toolTrace.push({
    tool: 'get_employee_leave_balance',
    mode: 'READ_ONLY',
    step: 5,
    timestamp: new Date().toISOString(),
    summary: `Validated balances for ${state.pendingRequests.length} pending requests`,
  });
  await saveCheckpoint(execution.id, 5, 'DATA_VALIDATED', state, state.toolTrace.slice(-1));

  // Step 6: STAFFING_IMPACT_ANALYZED — Tool 4: calculate_leave_impact
  const dateCounts = new Map<string, number>();
  for (const r of state.pendingRequests) {
    const cursor = new Date(`${r.startDate}T00:00:00Z`);
    const end = new Date(`${r.endDate}T00:00:00Z`);
    while (cursor <= end) {
      const iso = cursor.toISOString().slice(0, 10);
      dateCounts.set(iso, (dateCounts.get(iso) ?? 0) + 1);
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
  }

  const headcount = Math.max(1, state.activeHeadcount);
  state.overlappingClusters = Array.from(dateCounts.entries())
    .filter(([, cnt]) => cnt >= 2)
    .map(([date, requestCount]) => {
      const coveragePct = Number((((headcount - requestCount) / headcount) * 100).toFixed(1));
      const riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' =
        coveragePct < 75 ? 'HIGH' : coveragePct < 88 ? 'MEDIUM' : 'LOW';
      return { date, requestCount, coveragePct, riskLevel };
    });

  metrics.inc('agentToolCallsTotal');
  state.toolTrace.push({
    tool: 'calculate_leave_impact',
    mode: 'READ_ONLY',
    step: 6,
    timestamp: new Date().toISOString(),
    summary: `Detected ${state.overlappingClusters.length} overlapping leave dates`,
  });
  await saveCheckpoint(execution.id, 6, 'STAFFING_IMPACT_ANALYZED', state, state.toolTrace.slice(-1));

  // Step 7: RECOMMENDATION_GENERATED — Tool 5: prepare_leave_recommendation
  const hasHighRisk = state.overlappingClusters.some((c) => c.riskLevel === 'HIGH');
  const approveIds: string[] = [];
  const escalateIds: string[] = [];

  for (let i = 0; i < state.pendingRequests.length; i++) {
    const reqItem = state.pendingRequests[i];
    if (!reqItem.balanceSufficient || (hasHighRisk && i >= 2)) {
      escalateIds.push(reqItem.id);
    } else {
      approveIds.push(reqItem.id);
    }
  }

  const proposedDecision =
    state.pendingRequests.length === 0
      ? 'APPROVED'
      : escalateIds.length > 0
        ? 'STAGGER_APPROVAL'
        : 'APPROVED';

  state.recommendation = {
    summary:
      state.pendingRequests.length === 0
        ? `No pending leave requests found in ${state.departmentName}. Staffing coverage is nominal.`
        : `Analyzed ${state.pendingRequests.length} pending leave requests in ${state.departmentName} (headcount: ${state.activeHeadcount}). Recommend approving ${approveIds.length} request(s) and escalating/staggering ${escalateIds.length} request(s) to preserve minimum coverage.`,
    proposedDecision,
    approveIds,
    escalateIds,
    rationale: [
      `Department active headcount: ${state.activeHeadcount} (recent attendance: ${state.recentAttendanceRatePct}%).`,
      `Overlapping peak dates detected: ${state.overlappingClusters.length}.`,
      `Human-in-the-loop confirmation required before executing any leave state transitions.`,
    ],
  };

  metrics.inc('agentToolCallsTotal');
  state.toolTrace.push({
    tool: 'prepare_leave_recommendation',
    mode: 'READ_ONLY',
    step: 7,
    timestamp: new Date().toISOString(),
    summary: state.recommendation.summary,
  });
  await saveCheckpoint(execution.id, 7, 'RECOMMENDATION_GENERATED', state, state.toolTrace.slice(-1));

  // Step 8: Conditional transition -> If no actions to execute, COMPLETED; otherwise HUMAN_APPROVAL_REQUIRED
  if (state.pendingRequests.length === 0) {
    await saveCheckpoint(execution.id, 8, 'COMPLETED', state);
    await prisma.agentExecution.update({
      where: { id: execution.id },
      data: { currentState: 'COMPLETED', status: 'COMPLETED', completedAt: new Date() },
    });
  } else {
    await saveCheckpoint(execution.id, 8, 'HUMAN_APPROVAL_REQUIRED', state);
    await prisma.agentExecution.update({
      where: { id: execution.id },
      data: { currentState: 'HUMAN_APPROVAL_REQUIRED', status: 'AWAITING_APPROVAL' },
    });
    await prisma.humanApproval.create({
      data: {
        tenantId: params.tenantId,
        executionId: execution.id,
        proposedAction: 'execute_leave_decision',
        payloadJson: state.recommendation as unknown as object,
        status: 'PENDING',
      },
    });
    metrics.inc('agentApprovalsPending');
  }

  await recordAudit({
    tenantId: params.tenantId,
    actorUserId: params.user.id,
    actorRole: params.user.role,
    action: 'AGENT_WORKFLOW_EXECUTED',
    resourceType: 'AgentExecution',
    resourceId: execution.id,
    correlationId: params.correlationId,
    details: { departmentId, pendingCount: state.pendingRequests.length, proposedDecision },
  });

  const finalExec = await prisma.agentExecution.findUnique({
    where: { id: execution.id },
    include: { checkpoints: { orderBy: { stepNumber: 'asc' } }, approvals: true },
  });
  return { execution: finalExec!, idempotentReplay: false };
}

/**
 * Resumes a paused AgentExecution from its checkpoint after explicit Human Approval.
 * Executes write tool `execute_leave_decision` transactionally and idempotently.
 */
export async function decideHumanApproval(params: {
  tenantId: string;
  user: NonNullable<Express.Request['user']>;
  approvalId: string;
  decision: 'APPROVED' | 'REJECTED';
  note?: string;
  correlationId: string;
}) {
  if (!params.user.permissions.includes('agent:approve')) {
    throw new AppError(403, 'FORBIDDEN', 'You do not have agent approval permissions');
  }

  const approval = await prisma.humanApproval.findFirst({
    where: { id: params.approvalId, tenantId: params.tenantId },
    include: { execution: true },
  });

  if (!approval || approval.execution.tenantId !== params.tenantId) {
    throw new AppError(404, 'APPROVAL_NOT_FOUND', 'Human approval record not found');
  }
  if (approval.status !== 'PENDING') {
    throw new AppError(409, 'ALREADY_DECIDED', `Human approval has already been ${approval.status}`);
  }

  const canApproveAll = params.user.permissions.includes('leaves:approve_all');
  if (!canApproveAll && approval.execution.userId !== params.user.id) {
    throw new AppError(403, 'FORBIDDEN', 'You are not authorized to decide on this agent execution');
  }

  const state = approval.execution.stateJson as unknown as LeaveAgentWorkflowState;

  if (params.decision === 'REJECTED') {
    await prisma.$transaction(async (tx) => {
      const claimed = await tx.humanApproval.updateMany({
        where: { id: approval.id, tenantId: params.tenantId, status: 'PENDING' },
        data: { status: 'REJECTED', decidedById: params.user.id, decidedAt: new Date(), decisionNote: params.note },
      });
      if (claimed.count === 0) {
        throw new AppError(409, 'CONCURRENT_APPROVAL', 'Approval was already decided concurrently');
      }
      await tx.agentExecution.update({
        where: { id: approval.executionId },
        data: { currentState: 'ESCALATED', status: 'ESCALATED', completedAt: new Date() },
      });
    });
    await saveCheckpoint(approval.executionId, 9, 'ESCALATED', state);
  } else {
    const approveIds = state.recommendation?.approveIds ?? [];
    const escalateIds = state.recommendation?.escalateIds ?? [];

    await prisma.$transaction(async (tx) => {
      // Atomically claim the pending approval to prevent concurrent or replayed execution
      const claimedApproval = await tx.humanApproval.updateMany({
        where: { id: approval.id, tenantId: params.tenantId, status: 'PENDING' },
        data: { status: 'APPROVED', decidedById: params.user.id, decidedAt: new Date(), decisionNote: params.note },
      });
      if (claimedApproval.count === 0) {
        throw new AppError(409, 'CONCURRENT_APPROVAL', 'Approval was already decided concurrently');
      }

      for (const reqId of approveIds) {
        const lr = await tx.leaveRequest.findFirst({
          where: { id: reqId, tenantId: params.tenantId, status: { in: ['PENDING', 'MANAGER_APPROVED', 'ESCALATED'] } },
          include: { employee: { select: { id: true, managerId: true } } },
        });
        if (!lr) continue;

        // Enforce identical leave RBAC, manager-reporting, no-self-approval, and HR escalation rules (H-05/H-06)
        const transition = evaluateLeaveDecisionTransition({
          actor: params.user,
          leaveRequest: {
            employeeId: lr.employeeId,
            totalDays: Number(lr.totalDays),
            status: lr.status,
            employeeManagerId: lr.employee.managerId,
          },
          decision: 'APPROVED',
        });

        const claimedLr = await tx.leaveRequest.updateMany({
          where: { id: lr.id, tenantId: params.tenantId, status: lr.status },
          data: { status: transition.nextStatus },
        });
        if (claimedLr.count === 0) {
          throw new AppError(409, 'CONCURRENT_MODIFICATION', 'Leave request was modified concurrently');
        }

        if (transition.shouldFinalizeBalance) {
          const year = lr.startDate.getUTCFullYear();
          await tx.leaveBalance.updateMany({
            where: { tenantId: params.tenantId, employeeId: lr.employeeId, leaveTypeId: lr.leaveTypeId, year },
            data: {
              pendingDays: { decrement: Number(lr.totalDays) },
              usedDays: { increment: Number(lr.totalDays) },
              version: { increment: 1 },
            },
          });
        }

        await tx.leaveApproval.create({
          data: {
            leaveRequestId: lr.id,
            approverId: params.user.id,
            approverRole: params.user.role,
            stepOrder: transition.stepOrder,
            decision: 'APPROVED',
            comment: `Approved via PeopleCore Agent HITL (${params.note || 'Confirmed by human approver'})`,
          },
        });
      }

      for (const reqId of escalateIds) {
        await tx.leaveRequest.updateMany({
          where: { id: reqId, tenantId: params.tenantId, status: 'PENDING' },
          data: { status: 'ESCALATED' },
        });
      }
    });

    metrics.inc('agentToolCallsTotal');
    state.toolTrace.push({
      tool: 'execute_leave_decision',
      mode: 'WRITE_REQUIRES_HITL',
      step: 9,
      timestamp: new Date().toISOString(),
      summary: `Approved ${approveIds.length} and escalated ${escalateIds.length} leave requests after human confirmation`,
    });

    await saveCheckpoint(approval.executionId, 9, 'ACTION_EXECUTED', state, state.toolTrace.slice(-1));
    await saveCheckpoint(approval.executionId, 10, 'COMPLETED', state);
    await prisma.agentExecution.update({
      where: { id: approval.executionId },
      data: { currentState: 'COMPLETED', status: 'COMPLETED', completedAt: new Date() },
    });
  }

  await recordAudit({
    tenantId: params.tenantId,
    actorUserId: params.user.id,
    actorRole: params.user.role,
    action: `AGENT_HITL_${params.decision}`,
    resourceType: 'HumanApproval',
    resourceId: approval.id,
    correlationId: params.correlationId,
    details: { executionId: approval.executionId, note: params.note },
  });

  const updatedExec = await prisma.agentExecution.findUnique({
    where: { id: approval.executionId },
    include: { checkpoints: { orderBy: { stepNumber: 'asc' } }, approvals: true },
  });
  return { execution: updatedExec!, idempotentReplay: false };
}
