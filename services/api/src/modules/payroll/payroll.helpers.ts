import { calculateLeaveDays } from '../attendance/attendance.engine';
import { AppError } from '../../middleware/errorHandler';

export interface UnpaidLeaveInterval {
  employeeId: string;
  startDate: Date;
  endDate: Date;
  isHalfDay?: boolean;
}

export interface PayrollEngineItemInput {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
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

export interface PayrollEngineItemOutput {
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

export interface PayrollEngineBatchOutput {
  periodCode: string;
  calendarDaysInMonth: number;
  isLeapYearPeriod: boolean;
  employeeCount: number;
  totalGross: string;
  totalDeductions: string;
  totalNet: string;
  reproducibilityChecksum: string;
  items: PayrollEngineItemOutput[];
}

function toUtcDayStart(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/**
 * Clips each approved unpaid leave interval strictly to [periodStart, periodEnd]
 * so multi-month / cross-year / leap-year leaves are NEVER double-deducted across periods.
 * Deduplicates overlapping dates per employee using a per-day half/full map.
 */
export function calculateOverlappingUnpaidLeaveDays(
  leaves: UnpaidLeaveInterval[],
  periodStart: Date,
  periodEnd: Date,
  holidayIsoDates: Set<string> = new Set(),
  weeklyOffDays: number[] = [0, 6]
): Map<string, number> {
  const pStart = toUtcDayStart(periodStart);
  const pEnd = toUtcDayStart(periodEnd);
  if (pEnd < pStart) {
    throw new AppError(400, 'INVALID_PAYROLL_PERIOD', 'Payroll period endDate cannot precede startDate');
  }

  // Track chargeable fraction per (employeeId -> Map<YYYY-MM-DD, 0.5 | 1.0>) to prevent overlapping leave double-counting
  const perEmployeeDayFraction = new Map<string, Map<string, number>>();

  for (const leave of leaves) {
    const lStart = toUtcDayStart(leave.startDate);
    const lEnd = toUtcDayStart(leave.endDate);
    const effStart = lStart > pStart ? lStart : pStart;
    const effEnd = lEnd < pEnd ? lEnd : pEnd;

    if (effEnd < effStart) {
      continue;
    }

    let dayMap = perEmployeeDayFraction.get(leave.employeeId);
    if (!dayMap) {
      dayMap = new Map<string, number>();
      perEmployeeDayFraction.set(leave.employeeId, dayMap);
    }

    if (leave.isHalfDay) {
      const days = calculateLeaveDays(effStart, effEnd, true, holidayIsoDates, weeklyOffDays);
      if (days > 0) {
        const iso = effStart.toISOString().slice(0, 10);
        dayMap.set(iso, Math.max(dayMap.get(iso) ?? 0, 0.5));
      }
      continue;
    }

    const cursor = new Date(effStart.getTime());
    while (cursor <= effEnd) {
      const dow = cursor.getUTCDay();
      const iso = cursor.toISOString().slice(0, 10);
      if (!weeklyOffDays.includes(dow) && !holidayIsoDates.has(iso)) {
        dayMap.set(iso, 1.0);
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
  }

  const result = new Map<string, number>();
  for (const [employeeId, dayMap] of perEmployeeDayFraction.entries()) {
    let total = 0;
    for (const frac of dayMap.values()) total += frac;
    result.set(employeeId, Number(total.toFixed(2)));
  }
  return result;
}

/**
 * Joins FastAPI Decimal Payroll Engine outputs to Express inputs strictly by `employeeId`.
 * Rejects missing employees, duplicate employee outputs, or unexpected employee IDs.
 */
export function joinPayrollResultsByEmployeeId(
  inputs: PayrollEngineItemInput[],
  outputs: PayrollEngineItemOutput[]
): Array<{ input: PayrollEngineItemInput; output: PayrollEngineItemOutput }> {
  const inputMap = new Map<string, PayrollEngineItemInput>();
  for (const inp of inputs) {
    if (inputMap.has(inp.employeeId)) {
      throw new AppError(400, 'DUPLICATE_EMPLOYEE_INPUT', `Duplicate employee input detected: ${inp.employeeId}`);
    }
    inputMap.set(inp.employeeId, inp);
  }

  const outputMap = new Map<string, PayrollEngineItemOutput>();
  for (const out of outputs) {
    if (outputMap.has(out.employeeId)) {
      throw new AppError(
        502,
        'PAYROLL_ENGINE_DUPLICATE_RESULT',
        `Payroll engine returned duplicate result for employeeId: ${out.employeeId}`
      );
    }
    if (!inputMap.has(out.employeeId)) {
      throw new AppError(
        502,
        'PAYROLL_ENGINE_UNEXPECTED_RESULT',
        `Payroll engine returned unexpected employeeId: ${out.employeeId}`
      );
    }
    outputMap.set(out.employeeId, out);
  }

  const joined: Array<{ input: PayrollEngineItemInput; output: PayrollEngineItemOutput }> = [];
  for (const inp of inputs) {
    const matched = outputMap.get(inp.employeeId);
    if (!matched) {
      throw new AppError(
        502,
        'PAYROLL_ENGINE_MISSING_RESULT',
        `Payroll engine omitted result for employeeId: ${inp.employeeId}`
      );
    }
    joined.push({ input: inp, output: matched });
  }

  return joined;
}
