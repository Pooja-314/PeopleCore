import { AppError } from '../../middleware/errorHandler';

export type AuthActor = NonNullable<Express.Request['user']>;

/**
 * H-03: Validates conversation ownership within the authenticated tenant.
 * Returns 404 for cross-tenant resources to prevent tenant resource enumeration,
 * and 403 for same-tenant resources owned by another user.
 */
export function assertConversationAccess(
  actor: AuthActor,
  conversation: { tenantId: string; userId: string } | null
): void {
  if (!conversation || conversation.tenantId !== actor.tenantId) {
    throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found');
  }
  if (conversation.userId !== actor.id) {
    throw new AppError(403, 'FORBIDDEN', 'You are not authorized to access this conversation');
  }
}

/**
 * H-04A: Validates whether the actor may create a performance goal for targetEmployee.
 */
export function assertCanCreatePerformanceGoal(
  actor: AuthActor,
  targetEmployee: { id: string; tenantId: string; managerId: string | null } | null
): void {
  if (!targetEmployee || targetEmployee.tenantId !== actor.tenantId) {
    throw new AppError(404, 'EMPLOYEE_NOT_FOUND', 'Target employee not found');
  }
  if (targetEmployee.id === actor.employeeId) {
    return;
  }
  if (actor.permissions.includes('performance:manage')) {
    return;
  }
  if (actor.permissions.includes('performance:review_team') && targetEmployee.managerId === actor.employeeId) {
    return;
  }
  throw new AppError(403, 'FORBIDDEN', 'You are not authorized to create performance goals for this employee');
}

/**
 * H-04B: Validates whether the actor may update a specific onboarding/offboarding task.
 */
export function assertCanUpdateOnboardingTask(
  actor: AuthActor,
  task: {
    ownerRole: string;
    instance: {
      tenantId: string;
      employeeId: string;
      workflowType: string;
      employee: { id: string; managerId: string | null };
    };
  } | null
): void {
  if (!task || task.instance.tenantId !== actor.tenantId) {
    throw new AppError(404, 'TASK_NOT_FOUND', 'Onboarding task not found');
  }

  // ADMIN and HR with onboarding:write can manage tasks within their tenant
  if (actor.role === 'ADMIN' || actor.permissions.includes('onboarding:write')) {
    return;
  }

  // Offboarding tasks cannot be self-completed or modified by non-HR/non-Admin users
  if (task.instance.workflowType === 'OFFBOARDING') {
    throw new AppError(403, 'FORBIDDEN', 'Only authorized HR or Admin personnel may update offboarding tasks');
  }

  // Direct manager may update MANAGER-owned onboarding tasks for their direct reports
  if (
    actor.role === 'MANAGER' &&
    task.instance.employee.managerId === actor.employeeId &&
    task.ownerRole === 'MANAGER'
  ) {
    return;
  }

  // Employee may only update their own EMPLOYEE-owned self-service onboarding tasks
  if (task.instance.employeeId === actor.employeeId && task.ownerRole === 'EMPLOYEE') {
    return;
  }

  throw new AppError(403, 'FORBIDDEN', 'You are not authorized to modify this onboarding task');
}

export type LeaveDecisionInput = 'APPROVED' | 'REJECTED' | 'ESCALATED';
export type LeaveStatus = 'PENDING' | 'MANAGER_APPROVED' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'ESCALATED';

export interface LeaveTransitionResult {
  nextStatus: 'MANAGER_APPROVED' | 'APPROVED' | 'REJECTED' | 'ESCALATED';
  stepOrder: number;
  shouldFinalizeBalance: boolean;
  shouldReleasePendingBalance: boolean;
}

/**
 * H-05 & H-06: Authoritative state-transition and role-authorization evaluator for leave approvals.
 * Enforces:
 * - No self-approval.
 * - Manager limited to direct reports.
 * - Long leaves (> 3 days) MUST be finalized by HR/Admin (`leaves:approve_all`), never by a Manager's second approval.
 * - Terminal states (`APPROVED`, `REJECTED`, `CANCELLED`) cannot transition.
 */
export function evaluateLeaveDecisionTransition(params: {
  actor: AuthActor;
  leaveRequest: {
    employeeId: string;
    totalDays: number;
    status: LeaveStatus;
    employeeManagerId: string | null;
  };
  decision: LeaveDecisionInput;
}): LeaveTransitionResult {
  const { actor, leaveRequest, decision } = params;
  const canApproveAll = actor.permissions.includes('leaves:approve_all');
  const canApproveTeam = actor.permissions.includes('leaves:approve_team');

  if (!canApproveAll && !canApproveTeam) {
    throw new AppError(403, 'FORBIDDEN', 'You do not have leave approval permissions');
  }

  // Employees and Managers must never approve their own leave request
  if (actor.employeeId && leaveRequest.employeeId === actor.employeeId && actor.role !== 'ADMIN') {
    throw new AppError(403, 'SELF_APPROVAL_FORBIDDEN', 'You cannot approve or decide on your own leave request');
  }

  // Only active pending states may transition
  if (!['PENDING', 'MANAGER_APPROVED', 'ESCALATED'].includes(leaveRequest.status)) {
    throw new AppError(409, 'INVALID_STATE', `Leave request is already ${leaveRequest.status}`);
  }

  // Managers without HR/Admin approval scope may only act on direct reports
  if (!canApproveAll && leaveRequest.employeeManagerId !== actor.employeeId) {
    throw new AppError(403, 'FORBIDDEN', 'Managers can only approve leave for their direct reports');
  }

  const requiresHrFinalApproval = leaveRequest.totalDays > 3;

  // Critical H-05 guard: Once MANAGER_APPROVED or ESCALATED, only HR/Admin (leaves:approve_all) may finalize
  if ((leaveRequest.status === 'MANAGER_APPROVED' || leaveRequest.status === 'ESCALATED') && !canApproveAll) {
    throw new AppError(
      403,
      'HR_APPROVAL_REQUIRED',
      'This leave request is awaiting final HR approval and cannot be decided again by a manager'
    );
  }

  let nextStatus: LeaveTransitionResult['nextStatus'] = decision;
  if (decision === 'APPROVED' && requiresHrFinalApproval && !canApproveAll) {
    nextStatus = 'MANAGER_APPROVED';
  }

  return {
    nextStatus,
    stepOrder: leaveRequest.status === 'MANAGER_APPROVED' || leaveRequest.status === 'ESCALATED' ? 2 : 1,
    shouldFinalizeBalance: nextStatus === 'APPROVED',
    shouldReleasePendingBalance: nextStatus === 'REJECTED',
  };
}

export type DashboardScope = 'ORGANIZATION' | 'ORGANIZATION_HR' | 'PAYROLL' | 'TEAM' | 'SELF';

export const DASHBOARD_SCOPE_LABELS: Record<DashboardScope, string> = {
  ORGANIZATION: 'Organization View',
  ORGANIZATION_HR: 'HR Operations',
  PAYROLL: 'Payroll Operations',
  TEAM: 'Team View',
  SELF: 'My Workspace',
};

/**
 * Derives the authoritative dashboard/analytics data scope strictly from the
 * authenticated server-side principal and RBAC permissions. Never trusts client input.
 */
export function resolveDashboardScope(actor: AuthActor): DashboardScope {
  if (actor.role === 'ADMIN' || actor.permissions.includes('admin:manage')) {
    return 'ORGANIZATION';
  }
  if (actor.role === 'HR_OFFICER' || (actor.permissions.includes('leaves:approve_all') && !actor.permissions.includes('payroll:read'))) {
    return 'ORGANIZATION_HR';
  }
  if (actor.role === 'PAYROLL_SPECIALIST' || actor.permissions.includes('payroll:read')) {
    return 'PAYROLL';
  }
  if (actor.role === 'MANAGER' || actor.permissions.includes('leaves:approve_team')) {
    return 'TEAM';
  }
  return 'SELF';
}

export interface AttendanceTrendPoint {
  date: string;
  present: number;
  absent: number;
}

export interface TodayAttendanceInProgress extends AttendanceTrendPoint {
  inProgress: true;
}

/**
 * Aggregates attendance records by UTC date while excluding the incomplete
 * current UTC day from the historical trend line so partial check-ins never
 * render as a misleading cliff drop.
 */
export function buildAttendanceTrend(
  rows: Array<{ workDate: Date; status: string; _count: number }>,
  todayUtcKey: string,
  maxHistoryDays = 10
): {
  attendanceTrend: AttendanceTrendPoint[];
  todayAttendanceInProgress: TodayAttendanceInProgress | null;
} {
  const trendMap = new Map<string, AttendanceTrendPoint>();
  for (const row of rows) {
    const key = row.workDate.toISOString().slice(0, 10);
    if (!trendMap.has(key)) trendMap.set(key, { date: key, present: 0, absent: 0 });
    const item = trendMap.get(key)!;
    if (row.status === 'PRESENT') item.present += row._count;
    if (row.status === 'ABSENT') item.absent += row._count;
  }

  const todayEntry = trendMap.get(todayUtcKey) ?? null;
  const historical = Array.from(trendMap.values())
    .filter((entry) => entry.date < todayUtcKey)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-maxHistoryDays);

  return {
    attendanceTrend: historical,
    todayAttendanceInProgress: todayEntry ? { ...todayEntry, inProgress: true } : null,
  };
}
