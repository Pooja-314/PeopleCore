export type RoleName =
  | 'EMPLOYEE'
  | 'MANAGER'
  | 'HR_OFFICER'
  | 'PAYROLL_SPECIALIST'
  | 'ADMIN';

export type EmploymentStatus =
  | 'ACTIVE'
  | 'PROBATION'
  | 'ON_LEAVE'
  | 'NOTICE_PERIOD'
  | 'TERMINATED'
  | 'RESIGNED';

export type EmploymentType =
  | 'FULL_TIME'
  | 'PART_TIME'
  | 'CONTRACT'
  | 'INTERN';

export type ShiftType =
  | 'FIXED'
  | 'FLEXIBLE'
  | 'ROTATIONAL'
  | 'OVERNIGHT';

export type LeaveRequestStatus =
  | 'PENDING'
  | 'MANAGER_APPROVED'
  | 'APPROVED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'ESCALATED';

export type PayrollRunStatus =
  | 'DRAFT'
  | 'CALCULATED'
  | 'VALIDATED'
  | 'APPROVED'
  | 'FINALIZED'
  | 'FAILED';

export type AgentState =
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

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
  meta?: {
    requestId: string;
    timestamp: string;
    page?: number;
    limit?: number;
    total?: number;
    totalPages?: number;
  };
}

export interface AuthUser {
  id: string;
  tenantId: string;
  email: string;
  role: RoleName;
  permissions: string[];
  employeeId?: string | null;
  firstName: string;
  lastName: string;
}

export interface PayrollCalculationInput {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  payPeriodStart: string;
  payPeriodEnd: string;
  workingDays: number;
  presentDays: number;
  unpaidLeaveDays: number;
  overtimeHours: number;
  basicSalary: string;
  hra: string;
  specialAllowance: string;
  otherAllowances: Array<{ name: string; amount: string }>;
  bonuses: string;
  overtimeHourlyRate: string;
  taxRatePercent: string;
  otherDeductions: Array<{ name: string; amount: string }>;
  currency: string;
}

export interface PayrollCalculationOutput {
  employeeId: string;
  employeeCode: string;
  basicSalary: string;
  hra: string;
  specialAllowance: string;
  otherAllowancesTotal: string;
  bonuses: string;
  overtimePay: string;
  grossSalary: string;
  unpaidLeaveDeduction: string;
  taxDeduction: string;
  otherDeductionsTotal: string;
  totalDeductions: string;
  netSalary: string;
  currency: string;
  roundingRule: string;
}
