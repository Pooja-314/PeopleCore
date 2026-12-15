"""
PeopleCore Decimal Payroll Calculation Engine.
Strictly uses Python Decimal arithmetic with explicit ROUND_HALF_UP to 2 decimal places.
Floating-point arithmetic is prohibited for all monetary computations.
"""

from __future__ import annotations

import calendar
import hashlib
import json
from decimal import Decimal, ROUND_HALF_UP
from typing import List, Optional

from pydantic import BaseModel, Field, field_validator

TWO_PLACES = Decimal("0.01")
ZERO = Decimal("0.00")


def round_money(value: Decimal) -> Decimal:
    return value.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)


class NamedAmount(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    amount: Decimal = Field(..., ge=ZERO)


class PayrollItemInput(BaseModel):
    employeeId: str
    employeeCode: str
    employeeName: str
    workingDays: int = Field(..., ge=1, le=31)
    presentDays: Decimal = Field(..., ge=ZERO)
    unpaidLeaveDays: Decimal = Field(default=ZERO, ge=ZERO)
    overtimeHours: Decimal = Field(default=ZERO, ge=ZERO)
    basicSalary: Decimal = Field(..., ge=ZERO)
    hra: Decimal = Field(default=ZERO, ge=ZERO)
    specialAllowance: Decimal = Field(default=ZERO, ge=ZERO)
    otherAllowances: List[NamedAmount] = Field(default_factory=list)
    bonuses: Decimal = Field(default=ZERO, ge=ZERO)
    overtimeHourlyRate: Decimal = Field(default=ZERO, ge=ZERO)
    taxRatePercent: Decimal = Field(default=Decimal("15.00"), ge=ZERO, le=Decimal("60.00"))
    otherDeductions: List[NamedAmount] = Field(default_factory=list)
    currency: str = Field(default="USD", min_length=3, max_length=3)

    @field_validator("unpaidLeaveDays")
    @classmethod
    def validate_unpaid_days(cls, v: Decimal, info):
        working_days = info.data.get("workingDays")
        if working_days is not None and v > Decimal(working_days):
            raise ValueError("unpaidLeaveDays cannot exceed workingDays")
        return v


class PayrollItemOutput(BaseModel):
    employeeId: str
    employeeCode: str
    basicSalary: str
    hra: str
    specialAllowance: str
    otherAllowancesTotal: str
    bonuses: str
    overtimePay: str
    grossSalary: str
    unpaidLeaveDeduction: str
    taxDeduction: str
    otherDeductionsTotal: str
    totalDeductions: str
    netSalary: str
    currency: str
    roundingRule: str = "ROUND_HALF_UP (2dp)"


class PayrollBatchRequest(BaseModel):
    periodCode: str = Field(..., pattern=r"^\d{4}-\d{2}$")
    items: List[PayrollItemInput] = Field(..., min_length=1)


class PayrollBatchResponse(BaseModel):
    periodCode: str
    calendarDaysInMonth: int
    isLeapYearPeriod: bool
    employeeCount: int
    totalGross: str
    totalDeductions: str
    totalNet: str
    reproducibilityChecksum: str
    items: List[PayrollItemOutput]


def calculate_employee_payroll(item: PayrollItemInput) -> PayrollItemOutput:
    basic = round_money(item.basicSalary)
    hra = round_money(item.hra)
    special = round_money(item.specialAllowance)
    other_allow = round_money(sum((a.amount for a in item.otherAllowances), ZERO))
    bonuses = round_money(item.bonuses)
    overtime_pay = round_money(item.overtimeHours * item.overtimeHourlyRate)

    gross = round_money(basic + hra + special + other_allow + bonuses + overtime_pay)

    # Pro-rated daily rate for unpaid leave deductions
    fixed_base = basic + hra + special
    daily_rate = fixed_base / Decimal(item.workingDays)
    unpaid_deduction = round_money(daily_rate * item.unpaidLeaveDays)

    taxable_income = max(ZERO, gross - unpaid_deduction)
    tax_deduction = round_money((taxable_income * item.taxRatePercent) / Decimal("100"))
    other_deductions = round_money(sum((d.amount for d in item.otherDeductions), ZERO))

    total_deductions = round_money(unpaid_deduction + tax_deduction + other_deductions)
    net_salary = round_money(max(ZERO, gross - total_deductions))

    return PayrollItemOutput(
        employeeId=item.employeeId,
        employeeCode=item.employeeCode,
        basicSalary=f"{basic:.2f}",
        hra=f"{hra:.2f}",
        specialAllowance=f"{special:.2f}",
        otherAllowancesTotal=f"{other_allow:.2f}",
        bonuses=f"{bonuses:.2f}",
        overtimePay=f"{overtime_pay:.2f}",
        grossSalary=f"{gross:.2f}",
        unpaidLeaveDeduction=f"{unpaid_deduction:.2f}",
        taxDeduction=f"{tax_deduction:.2f}",
        otherDeductionsTotal=f"{other_deductions:.2f}",
        totalDeductions=f"{total_deductions:.2f}",
        netSalary=f"{net_salary:.2f}",
        currency=item.currency,
    )


def calculate_payroll_batch(req: PayrollBatchRequest) -> PayrollBatchResponse:
    year_str, month_str = req.periodCode.split("-")
    year, month = int(year_str), int(month_str)
    if month < 1 or month > 12:
        raise ValueError("Invalid month in periodCode")

    _, days_in_month = calendar.monthrange(year, month)
    is_leap = calendar.isleap(year) and month == 2

    # Sort deterministically by employeeCode so batch checksum is 100% reproducible
    sorted_inputs = sorted(req.items, key=lambda x: x.employeeCode)
    outputs = [calculate_employee_payroll(item) for item in sorted_inputs]

    total_gross = round_money(sum((Decimal(o.grossSalary) for o in outputs), ZERO))
    total_ded = round_money(sum((Decimal(o.totalDeductions) for o in outputs), ZERO))
    total_net = round_money(sum((Decimal(o.netSalary) for o in outputs), ZERO))

    canonical = json.dumps([o.model_dump() for o in outputs], sort_keys=True)
    checksum = hashlib.sha256(f"{req.periodCode}:{canonical}".encode("utf-8")).hexdigest()

    return PayrollBatchResponse(
        periodCode=req.periodCode,
        calendarDaysInMonth=days_in_month,
        isLeapYearPeriod=is_leap,
        employeeCount=len(outputs),
        totalGross=f"{total_gross:.2f}",
        totalDeductions=f"{total_ded:.2f}",
        totalNet=f"{total_net:.2f}",
        reproducibilityChecksum=checksum,
        items=outputs,
    )
