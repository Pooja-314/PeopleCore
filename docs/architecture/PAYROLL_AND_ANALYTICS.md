# Payroll Precision, Idempotency & Workforce Analytics Architecture

## 1. Authoritative Payroll Orchestration Flow
```mermaid
sequenceDiagram
    participant P as Payroll Specialist
    participant API as Express Core API (:4000)
    participant PY as FastAPI Payroll Engine (:8001)
    participant DB as PostgreSQL
    participant Q as BullMQ / Redis
    P->>API: POST /api/v1/payroll/runs (payrollPeriodId, idempotencyKey)
    API->>DB: Verify unique (tenantId, idempotencyKey) & (tenantId, payrollPeriodId)
    API->>DB: Fetch active SalaryStructures, Attendance OT, Holidays & Unpaid Leaves
    API->>API: Clip unpaid leaves strictly to [period.startDate, period.endDate]
    API->>PY: POST /api/v1/payroll/calculate-batch (X-Internal-Token)
    alt FastAPI Unreachable
        API-->>P: 503 PAYROLL_ENGINE_UNAVAILABLE (No unsafe JS fallback)
    else Authoritative Decimal Response
        PY-->>API: Decimal items + totals + SHA-256 reproducibilityChecksum
        API->>API: Join outputs strictly by employeeId Map (reject missing/duplicate)
        API->>DB: Atomic $transaction (PayrollRun + PayrollRunItems + P2002 guard)
        API-->>P: 201 Created
    end
    P->>API: POST /api/v1/payroll/runs/:id/approve
    API->>DB: Atomic finalize + generate immutable Payslips
    API->>Q: Enqueue idempotent payroll-finalized-notification job
```

## 2. Precision & Rounding Policy
- All monetary computations execute in Python `decimal.Decimal` (`services/payroll-engine/app/calculator.py`) using `ROUND_HALF_UP` to `Decimal("0.01")`.
- Express persists FastAPI's exact string Decimal totals (`totalGross`, `totalDeductions`, `totalNet`) and `reproducibilityChecksum` directly to PostgreSQL `DECIMAL(14,2)` columns without JS `Number()` summation.

## 3. Internal Service Authentication & Analytics Integration
- Both FastAPI services (`:8001` and `:8002`) enforce unconditional `X-Internal-Token` verification via `hmac.compare_digest` and reject empty/default production secrets (`503`).
- `GET /api/v1/analytics/report` delegates analytics computation to FastAPI `:8002` via `services/api/src/infrastructure/internalClient.ts`, propagating `X-Internal-Token`, `X-Correlation-Id`, and JWT-derived `X-Actor-Tenant-Id`, `X-Actor-User-Id`, `X-Actor-Role`, and `X-Actor-Permissions` headers.

## 4. Background Job Architecture (BullMQ + Redis)
- Idempotent jobs (`payroll-finalized-notification`, `leave-decision-notification`, `leave-accrual-check`, `document-expiry-scan`) are enqueued via `enqueueJob()` with deterministic `jobId`s, exponential backoff (3 retries), DLQ recording on failure, and graceful fallback when Redis is offline.
