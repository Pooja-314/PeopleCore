import { describe, it, expect } from 'vitest';
import { evaluateAttendance, calculateLeaveDays, ShiftRule } from '../src/modules/attendance/attendance.engine';

const DAY_SHIFT: ShiftRule = {
  shiftType: 'FIXED',
  startTime: '09:00',
  endTime: '17:30',
  timezone: 'UTC',
  graceMinutes: 15,
  breakMinutes: 30,
  minWorkingMinutes: 480,
  overtimeAfterMins: 480,
  weeklyOffDays: [0, 6],
};

const OVERNIGHT_SHIFT: ShiftRule = {
  shiftType: 'OVERNIGHT',
  startTime: '22:00',
  endTime: '06:30',
  timezone: 'UTC',
  graceMinutes: 15,
  breakMinutes: 30,
  minWorkingMinutes: 480,
  overtimeAfterMins: 480,
  weeklyOffDays: [0, 6],
};

describe('Attendance & Shift Engine (Assessment 07 & 12)', () => {
  it('calculates regular day shift with zero late minutes within grace period and 60m overtime', () => {
    const checkIn = new Date('2026-12-14T09:10:00Z');
    const checkOut = new Date('2026-12-14T18:40:00Z'); // 9h30m gross - 30m break = 9h (540m) -> 60m OT
    const res = evaluateAttendance(checkIn, checkOut, DAY_SHIFT);
    expect(res.workDate.toISOString().slice(0, 10)).toBe('2026-12-14');
    expect(res.lateMinutes).toBe(0);
    expect(res.workingMinutes).toBe(540);
    expect(res.overtimeMinutes).toBe(60);
    expect(res.status).toBe('PRESENT');
  });

  it('detects late arrival past grace period', () => {
    const checkIn = new Date('2026-12-14T09:25:00Z');
    const checkOut = new Date('2026-12-14T17:55:00Z');
    const res = evaluateAttendance(checkIn, checkOut, DAY_SHIFT);
    expect(res.lateMinutes).toBe(25);
  });

  it('handles overnight shift crossing midnight and anchors workDate to shift start day', () => {
    const checkIn = new Date('2026-12-14T22:05:00Z');
    const checkOut = new Date('2026-12-15T06:35:00Z');
    const res = evaluateAttendance(checkIn, checkOut, OVERNIGHT_SHIFT);
    expect(res.workDate.toISOString().slice(0, 10)).toBe('2026-12-14');
    expect(res.workingMinutes).toBe(480);
    expect(res.lateMinutes).toBe(0);
    expect(res.status).toBe('PRESENT');
  });

  it('anchors late post-midnight overnight check-in (00:10) to previous shift day', () => {
    const checkIn = new Date('2026-12-15T00:10:00Z');
    const res = evaluateAttendance(checkIn, null, OVERNIGHT_SHIFT);
    expect(res.workDate.toISOString().slice(0, 10)).toBe('2026-12-14');
    expect(res.status).toBe('MISSING_PUNCH');
    expect(res.lateMinutes).toBe(130);
  });

  it('handles timezone boundary (America/New_York UTC-5)', () => {
    const nyShift: ShiftRule = { ...DAY_SHIFT, timezone: 'America/New_York' };
    // 14:00 UTC = 09:00 EST
    const checkIn = new Date('2026-12-14T14:00:00Z');
    const checkOut = new Date('2026-12-14T22:30:00Z');
    const res = evaluateAttendance(checkIn, checkOut, nyShift);
    expect(res.workDate.toISOString().slice(0, 10)).toBe('2026-12-14');
    expect(res.lateMinutes).toBe(0);
    expect(res.workingMinutes).toBe(480);
  });
});

describe('Leave Day Calculation Engine (Weekends, Holidays, Half-Day, Leap Year)', () => {
  it('excludes weekends and company holidays from multi-day leave', () => {
    // Dec 24 (Thu) to Dec 28 (Mon) 2026 -> Dec 25 is Christmas (holiday), Dec 26-27 weekend -> 2 working days
    const holidays = new Set(['2026-12-25']);
    const days = calculateLeaveDays(new Date('2026-12-24T00:00:00Z'), new Date('2026-12-28T00:00:00Z'), false, holidays);
    expect(days).toBe(2);
  });

  it('supports half-day leave on working days and returns 0 on weekend', () => {
    expect(calculateLeaveDays(new Date('2026-12-15T00:00:00Z'), new Date('2026-12-15T00:00:00Z'), true, new Set())).toBe(0.5);
    expect(calculateLeaveDays(new Date('2026-12-19T00:00:00Z'), new Date('2026-12-19T00:00:00Z'), true, new Set())).toBe(0);
  });

  it('handles leap-year Feb 29 (2028-02-29 is Tuesday)', () => {
    const days = calculateLeaveDays(new Date('2028-02-28T00:00:00Z'), new Date('2028-03-01T00:00:00Z'), false, new Set());
    expect(days).toBe(3);
  });

  it('rejects end date preceding start date', () => {
    expect(() =>
      calculateLeaveDays(new Date('2026-12-20T00:00:00Z'), new Date('2026-12-18T00:00:00Z'), false, new Set())
    ).toThrow();
  });
});
