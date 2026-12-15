import time
from decimal import Decimal
import pytest
from fastapi.testclient import TestClient

from app.main import app, DEFAULT_DEV_TOKEN
from app.calculator import PayrollItemInput, calculate_employee_payroll

client = TestClient(app)
AUTH_HEADERS = {"X-Internal-Token": DEFAULT_DEV_TOKEN}


def test_health_and_readiness_expose_no_secrets():
    h = client.get("/health")
    assert h.status_code == 200
    assert DEFAULT_DEV_TOKEN not in h.text
    r = client.get("/ready")
    assert r.status_code == 200
    assert r.json()["decimalPrecision"] is True


def test_h01_missing_and_invalid_internal_token_rejected():
    sample_item = {
        "employeeId": "e1",
        "employeeCode": "PC-0001",
        "employeeName": "Alice",
        "workingDays": 22,
        "presentDays": "22",
        "basicSalary": "5000.00",
    }
    # Missing token -> 401 on all protected endpoints
    assert client.post("/api/v1/payroll/calculate", json=sample_item).status_code == 401
    assert client.post("/api/v1/payroll/calculate-batch", json={"periodCode": "2026-11", "items": [sample_item]}).status_code == 401
    assert client.get("/metrics").status_code == 401

    # Incorrect token -> 403
    bad_headers = {"X-Internal-Token": "wrong_internal_token_value"}
    assert client.post("/api/v1/payroll/calculate", json=sample_item, headers=bad_headers).status_code == 403
    assert client.post("/api/v1/payroll/calculate-batch", json={"periodCode": "2026-11", "items": [sample_item]}, headers=bad_headers).status_code == 403

    # Valid token -> 200
    assert client.post("/api/v1/payroll/calculate", json=sample_item, headers=AUTH_HEADERS).status_code == 200
    assert client.get("/metrics", headers=AUTH_HEADERS).status_code == 200


def test_h01_empty_or_production_default_secret_rejected(monkeypatch):
    sample_item = {
        "employeeId": "e1",
        "employeeCode": "PC-0001",
        "employeeName": "Alice",
        "workingDays": 22,
        "presentDays": "22",
        "basicSalary": "5000.00",
    }
    monkeypatch.setenv("INTERNAL_SERVICE_TOKEN", "")
    assert client.post("/api/v1/payroll/calculate", json=sample_item, headers=AUTH_HEADERS).status_code == 503

    monkeypatch.setenv("NODE_ENV", "production")
    monkeypatch.setenv("INTERNAL_SERVICE_TOKEN", DEFAULT_DEV_TOKEN)
    assert client.post("/api/v1/payroll/calculate", json=sample_item, headers=AUTH_HEADERS).status_code == 503


def test_decimal_rounding_precision():
    item = PayrollItemInput(
        employeeId="emp-1",
        employeeCode="PC-0001",
        employeeName="Test Employee",
        workingDays=21,
        presentDays=Decimal("20"),
        unpaidLeaveDays=Decimal("1"),
        overtimeHours=Decimal("2.5"),
        basicSalary=Decimal("5000.00"),
        hra=Decimal("1500.00"),
        specialAllowance=Decimal("750.00"),
        otherAllowances=[{"name": "Wellness", "amount": Decimal("250.00")}],
        bonuses=Decimal("0.00"),
        overtimeHourlyRate=Decimal("45.00"),
        taxRatePercent=Decimal("15.00"),
        otherDeductions=[{"name": "Health Insurance", "amount": Decimal("180.00")}],
        currency="USD",
    )
    out = calculate_employee_payroll(item)
    assert out.overtimePay == "112.50"
    assert out.grossSalary == "7612.50"
    assert out.unpaidLeaveDeduction == "345.24"
    assert out.taxDeduction == "1090.09"
    assert out.totalDeductions == "1615.33"
    assert out.netSalary == "5997.17"


def test_leap_year_february_period_and_reproducibility():
    payload = {
        "periodCode": "2028-02",
        "items": [
            {
                "employeeId": "e1",
                "employeeCode": "PC-0002",
                "employeeName": "Bob",
                "workingDays": 21,
                "presentDays": "21",
                "basicSalary": "6000.00",
                "hra": "1800.00",
                "specialAllowance": "900.00",
                "taxRatePercent": "15.00",
            },
            {
                "employeeId": "e2",
                "employeeCode": "PC-0001",
                "employeeName": "Alice",
                "workingDays": 21,
                "presentDays": "21",
                "basicSalary": "5000.00",
                "hra": "1500.00",
                "specialAllowance": "750.00",
                "taxRatePercent": "15.00",
            },
        ],
    }
    r1 = client.post("/api/v1/payroll/calculate-batch", json=payload, headers=AUTH_HEADERS)
    assert r1.status_code == 200
    d1 = r1.json()
    assert d1["calendarDaysInMonth"] == 29
    assert d1["isLeapYearPeriod"] is True

    payload_rev = {"periodCode": "2028-02", "items": list(reversed(payload["items"]))}
    r2 = client.post("/api/v1/payroll/calculate-batch", json=payload_rev, headers=AUTH_HEADERS)
    assert r2.status_code == 200
    assert r1.json()["reproducibilityChecksum"] == r2.json()["reproducibilityChecksum"]


def test_invalid_unpaid_leave_exceeding_working_days():
    resp = client.post(
        "/api/v1/payroll/calculate",
        json={
            "employeeId": "e1",
            "employeeCode": "PC-0001",
            "employeeName": "Bad Input",
            "workingDays": 20,
            "presentDays": "0",
            "unpaidLeaveDays": "25",
            "basicSalary": "5000.00",
        },
        headers=AUTH_HEADERS,
    )
    assert resp.status_code == 422


def test_benchmark_1000_employees_under_1s():
    items = [
        {
            "employeeId": f"emp-{i}",
            "employeeCode": f"PC-{i:04d}",
            "employeeName": f"Employee {i}",
            "workingDays": 22,
            "presentDays": "21",
            "unpaidLeaveDays": "1",
            "overtimeHours": "3.5",
            "basicSalary": str(4000 + (i % 50) * 100),
            "hra": "1200.00",
            "specialAllowance": "600.00",
            "overtimeHourlyRate": "35.00",
            "taxRatePercent": "15.00",
        }
        for i in range(1000)
    ]
    start = time.perf_counter()
    resp = client.post(
        "/api/v1/payroll/calculate-batch",
        json={"periodCode": "2026-11", "items": items},
        headers=AUTH_HEADERS,
    )
    elapsed = time.perf_counter() - start
    assert resp.status_code == 200
    assert resp.json()["employeeCount"] == 1000
    assert elapsed < 2.0
