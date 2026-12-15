/**
 * Pure Attendance & Leave Domain Engine
 * Handles UTC timestamps, shift timezones, overnight shifts, grace periods,
 * overtime, holidays, weekends, half-day leaves, and leap-year boundaries.
 */

export interface ShiftRule {
  shiftType: 'FIXED' | 'FLEXIBLE' | 'ROTATIONAL' | 'OVERNIGHT';
  startTime: string; // HH:mm
  endTime: string;   // HH:mm
  timezone: string;
  graceMinutes: number;
  breakMinutes: number;
  minWorkingMinutes: number;
  overtimeAfterMins: number;
  weeklyOffDays: number[];
}

export interface AttendanceEvaluation {
  workDate: Date;
  workingMinutes: number;
  overtimeMinutes: number;
  lateMinutes: number;
  earlyLeaveMins: number;
  status: 'PRESENT' | 'HALF_DAY' | 'MISSING_PUNCH';
}

function parseTimeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/**
 * Extracts local wall-clock date/time components in the specified IANA timezone from a UTC Date.
 */
export function getLocalParts(utcDate: Date, timeZone: string) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = fmt.formatToParts(utcDate);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const year = get('year');
  const month = get('month');
  const day = get('day');
  const hour = get('hour') === 24 ? 0 : get('hour');
  const minute = get('minute');
  return { year, month, day, hour, minute, minutesOfDay: hour * 60 + minute };
}

/**
 * Evaluates a check-in / check-out pair against a shift rule.
 * Properly anchors overnight shifts (e.g., 22:00 -> 06:30) to the shift start date.
 */
export function evaluateAttendance(
  checkInUtc: Date,
  checkOutUtc: Date | null,
  shift: ShiftRule
): AttendanceEvaluation {
  const tz = shift.timezone || 'UTC';
  const startMins = parseTimeToMinutes(shift.startTime);
  const endMins = parseTimeToMinutes(shift.endTime);
  const isOvernight = shift.shiftType === 'OVERNIGHT' || endMins < startMins;

  const inParts = getLocalParts(checkInUtc, tz);
  let anchorDate = new Date(Date.UTC(inParts.year, inParts.month - 1, inParts.day));

  // For overnight shifts, if employee punches in shortly after midnight (e.g. 00:15 for a 22:00 shift),
  // anchor the workDate to the previous calendar day.
  if (isOvernight && inParts.minutesOfDay < endMins) {
    anchorDate = new Date(anchorDate.getTime() - 86400000);
  }

  // Calculate late arrival relative to shift start + grace period
  let actualInRel = inParts.minutesOfDay;
  if (isOvernight && inParts.minutesOfDay < endMins) {
    actualInRel += 1440;
  }
  const lateThreshold = startMins + shift.graceMinutes;
  const lateMinutes = actualInRel > lateThreshold ? actualInRel - startMins : 0;

  if (!checkOutUtc) {
    return {
      workDate: anchorDate,
      workingMinutes: 0,
      overtimeMinutes: 0,
      lateMinutes,
      earlyLeaveMins: 0,
      status: 'MISSING_PUNCH',
    };
  }

  const grossDurationMins = Math.max(0, Math.round((checkOutUtc.getTime() - checkInUtc.getTime()) / 60000));
  const netWorkingMins = Math.max(0, grossDurationMins - (grossDurationMins > shift.breakMinutes * 2 ? shift.breakMinutes : 0));
  const overtimeMinutes = Math.max(0, netWorkingMins - shift.overtimeAfterMins);

  const scheduledDuration = isOvernight ? 1440 - startMins + endMins : endMins - startMins;
  const expectedNet = Math.max(0, scheduledDuration - shift.breakMinutes);
  const earlyLeaveMins = netWorkingMins < expectedNet ? expectedNet - netWorkingMins : 0;

  const status: AttendanceEvaluation['status'] =
    netWorkingMins < shift.minWorkingMinutes / 2 ? 'HALF_DAY' : 'PRESENT';

  return {
    workDate: anchorDate,
    workingMinutes: netWorkingMins,
    overtimeMinutes,
    lateMinutes,
    earlyLeaveMins,
    status,
  };
}

/**
 * Calculates chargeable leave days between startDate and endDate (inclusive),
 * excluding weekly off days and company holidays. Supports half-day leaves and leap years.
 */
export function calculateLeaveDays(
  startDate: Date,
  endDate: Date,
  isHalfDay: boolean,
  holidayIsoDates: Set<string>,
  weeklyOffDays: number[] = [0, 6]
): number {
  const start = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), startDate.getUTCDate()));
  const end = new Date(Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth(), endDate.getUTCDate()));

  if (end < start) {
    throw new Error('End date cannot precede start date');
  }

  if (isHalfDay) {
    if (start.getTime() !== end.getTime()) {
      throw new Error('Half-day leave must start and end on the same date');
    }
    const iso = start.toISOString().slice(0, 10);
    if (weeklyOffDays.includes(start.getUTCDay()) || holidayIsoDates.has(iso)) {
      return 0;
    }
    return 0.5;
  }

  let days = 0;
  const cursor = new Date(start.getTime());
  while (cursor <= end) {
    const dow = cursor.getUTCDay();
    const iso = cursor.toISOString().slice(0, 10);
    if (!weeklyOffDays.includes(dow) && !holidayIsoDates.has(iso)) {
      days += 1;
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}
