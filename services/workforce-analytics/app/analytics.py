"""
PeopleCore Workforce Analytics Calculation Engine.
Provides transparent, deterministic calculations for headcount, department distribution,
attendance trends, absenteeism, overtime, leave utilization, hiring, and attrition.
"""

from __future__ import annotations

from collections import defaultdict
from typing import Dict, List, Optional
from pydantic import BaseModel


class EmployeeMetricRow(BaseModel):
    id: str
    department: str
    status: str  # ACTIVE, PROBATION, NOTICE_PERIOD, RESIGNED, TERMINATED
    employmentType: str
    joiningMonth: str  # YYYY-MM
    exitMonth: Optional[str] = None


class AttendanceMetricRow(BaseModel):
    workDate: str  # YYYY-MM-DD
    department: str
    status: str  # PRESENT, ABSENT, HALF_DAY, ON_LEAVE
    workingMinutes: int = 0
    overtimeMinutes: int = 0
    lateMinutes: int = 0


class LeaveMetricRow(BaseModel):
    department: str
    leaveType: str
    totalDays: float
    status: str


class AnalyticsInput(BaseModel):
    employees: List[EmployeeMetricRow]
    attendance: List[AttendanceMetricRow] = []
    leaves: List[LeaveMetricRow] = []
    departmentFilter: Optional[str] = None


def compute_workforce_analytics(data: AnalyticsInput) -> Dict:
    emps = data.employees
    atts = data.attendance
    leaves = data.leaves

    if data.departmentFilter:
        emps = [e for e in emps if e.department.lower() == data.departmentFilter.lower()]
        atts = [a for a in atts if a.department.lower() == data.departmentFilter.lower()]
        leaves = [l for l in leaves if l.department.lower() == data.departmentFilter.lower()]

    total_employees = len(emps)
    active_employees = sum(1 for e in emps if e.status in ("ACTIVE", "PROBATION", "NOTICE_PERIOD"))
    exited_employees = sum(1 for e in emps if e.status in ("RESIGNED", "TERMINATED"))
    attrition_rate_pct = round((exited_employees / total_employees) * 100, 2) if total_employees > 0 else 0.0

    # Department distribution & composition
    dept_counts: Dict[str, int] = defaultdict(int)
    type_counts: Dict[str, int] = defaultdict(int)
    hiring_by_month: Dict[str, int] = defaultdict(int)
    attrition_by_month: Dict[str, int] = defaultdict(int)

    for e in emps:
        dept_counts[e.department] += 1
        type_counts[e.employmentType] += 1
        hiring_by_month[e.joiningMonth] += 1
        if e.exitMonth:
            attrition_by_month[e.exitMonth] += 1

    # Attendance & Overtime trends
    att_by_date: Dict[str, Dict[str, int]] = defaultdict(lambda: {"present": 0, "absent": 0, "late": 0, "overtimeMinutes": 0})
    total_att = len(atts)
    present_att = 0
    absent_att = 0
    total_overtime_mins = 0

    for a in atts:
        bucket = att_by_date[a.workDate]
        if a.status == "PRESENT":
            bucket["present"] += 1
            present_att += 1
        elif a.status == "ABSENT":
            bucket["absent"] += 1
            absent_att += 1
        if a.lateMinutes > 0:
            bucket["late"] += 1
        bucket["overtimeMinutes"] += a.overtimeMinutes
        total_overtime_mins += a.overtimeMinutes

    attendance_rate_pct = round((present_att / total_att) * 100, 2) if total_att > 0 else 100.0
    absenteeism_rate_pct = round((absent_att / total_att) * 100, 2) if total_att > 0 else 0.0

    # Leave utilization
    leave_by_type: Dict[str, float] = defaultdict(float)
    for l in leaves:
        if l.status == "APPROVED":
            leave_by_type[l.leaveType] += l.totalDays

    return {
        "summary": {
            "totalEmployees": total_employees,
            "activeEmployees": active_employees,
            "exitedEmployees": exited_employees,
            "attritionRatePct": attrition_rate_pct,
            "attendanceRatePct": attendance_rate_pct,
            "absenteeismRatePct": absenteeism_rate_pct,
            "totalOvertimeHours": round(total_overtime_mins / 60.0, 2),
        },
        "departmentDistribution": [
            {"department": k, "count": v} for k, v in sorted(dept_counts.items())
        ],
        "workforceComposition": [
            {"employmentType": k, "count": v} for k, v in sorted(type_counts.items())
        ],
        "hiringTrend": [
            {"month": k, "hires": v} for k, v in sorted(hiring_by_month.items())
        ],
        "attritionTrend": [
            {"month": k, "exits": v} for k, v in sorted(attrition_by_month.items())
        ],
        "attendanceTrend": [
            {"date": k, **v} for k, v in sorted(att_by_date.items())
        ],
        "leaveUtilization": [
            {"leaveType": k, "approvedDays": round(v, 2)} for k, v in sorted(leave_by_type.items())
        ],
    }
