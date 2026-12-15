import time
from fastapi.testclient import TestClient
from app.main import app, DEFAULT_DEV_TOKEN

client = TestClient(app)

ANALYTICS_HEADERS = {
    "X-Internal-Token": DEFAULT_DEV_TOKEN,
    "X-Actor-Tenant-Id": "ACME",
    "X-Actor-User-Id": "user-hr-1",
    "X-Actor-Role": "HR_OFFICER",
    "X-Actor-Permissions": "analytics:read,ai:query,ai:manage",
}


def test_health_and_ready():
    assert client.get("/health").status_code == 200
    assert client.get("/ready").json()["indexedChunks"] > 0


def test_workforce_analytics_calculations():
    payload = {
        "employees": [
            {"id": "1", "department": "Engineering", "status": "ACTIVE", "employmentType": "FULL_TIME", "joiningMonth": "2026-01"},
            {"id": "2", "department": "Engineering", "status": "ACTIVE", "employmentType": "FULL_TIME", "joiningMonth": "2026-02"},
            {"id": "3", "department": "Engineering", "status": "RESIGNED", "employmentType": "CONTRACT", "joiningMonth": "2025-06", "exitMonth": "2026-10"},
            {"id": "4", "department": "HR", "status": "PROBATION", "employmentType": "FULL_TIME", "joiningMonth": "2026-11"},
        ],
        "attendance": [
            {"workDate": "2026-12-01", "department": "Engineering", "status": "PRESENT", "workingMinutes": 540, "overtimeMinutes": 60, "lateMinutes": 0},
            {"workDate": "2026-12-01", "department": "Engineering", "status": "ABSENT", "workingMinutes": 0, "overtimeMinutes": 0, "lateMinutes": 0},
            {"workDate": "2026-12-01", "department": "HR", "status": "PRESENT", "workingMinutes": 480, "overtimeMinutes": 0, "lateMinutes": 20},
        ],
        "leaves": [
            {"department": "Engineering", "leaveType": "Annual Leave", "totalDays": 3.0, "status": "APPROVED"},
            {"department": "Engineering", "leaveType": "Annual Leave", "totalDays": 2.0, "status": "PENDING"},
        ],
    }

    resp = client.post("/api/v1/analytics/report", json=payload, headers=ANALYTICS_HEADERS)
    assert resp.status_code == 200
    data = resp.json()
    assert data["summary"]["totalEmployees"] == 4
    assert data["summary"]["activeEmployees"] == 3
    assert data["summary"]["exitedEmployees"] == 1
    assert data["summary"]["attritionRatePct"] == 25.0
    assert data["summary"]["totalOvertimeHours"] == 1.0
    assert data["leaveUtilization"] == [{"leaveType": "Annual Leave", "approvedDays": 3.0}]

    payload["departmentFilter"] = "Engineering"
    resp_eng = client.post("/api/v1/analytics/report", json=payload, headers=ANALYTICS_HEADERS)
    assert resp_eng.json()["summary"]["totalEmployees"] == 3


def test_analytics_benchmark_1000_records():
    emps = [
        {"id": str(i), "department": "Engineering" if i % 2 == 0 else "HR", "status": "ACTIVE", "employmentType": "FULL_TIME", "joiningMonth": "2026-01"}
        for i in range(1000)
    ]
    start = time.perf_counter()
    resp = client.post("/api/v1/analytics/report", json={"employees": emps, "attendance": [], "leaves": []}, headers=ANALYTICS_HEADERS)
    elapsed = time.perf_counter() - start
    assert resp.status_code == 200
    assert elapsed < 1.0
