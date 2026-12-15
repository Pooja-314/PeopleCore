# Low-Level Design (LLD) — PeopleCore Core Engines

## 1. Authentication & Refresh-Token Rotation Flow
```mermaid
sequenceDiagram
    participant C as Client (Next.js)
    participant A as Express Auth API
    participant DB as PostgreSQL
    C->>A: POST /api/v1/auth/login (email, password, tenantCode)
    A->>DB: Verify bcrypt hash + load Role & Permissions
    A->>DB: Insert RefreshToken (tokenHash, familyId, expiresAt)
    A-->>C: 200 OK { accessToken (15m), refreshToken (7d), user }
    C->>A: POST /api/v1/auth/refresh (refreshToken)
    A->>DB: Lookup tokenHash
    alt Token already revoked (Reuse Attack)
        A->>DB: Revoke entire familyId
        A-->>C: 401 TOKEN_REUSE_DETECTED
    else Valid Token
        A->>DB: Transaction: create replacement token & revoke old token
        A-->>C: 200 OK { newAccessToken, newRefreshToken }
    end
```

## 2. Transactional Leave Approval Flow
```mermaid
sequenceDiagram
    participant E as Employee
    participant M as Manager / HR
    participant API as Leaves Router
    participant DB as PostgreSQL
    E->>API: POST /leaves/requests (Idempotency-Key)
    API->>DB: Transaction: Check overlapping dates + Holiday exclusion
    API->>DB: Optimistic lock update LeaveBalance (version = v -> pendingDays += d, version = v+1)
    API-->>E: 201 Created (PENDING)
    M->>API: POST /leaves/requests/:id/decide (APPROVED)
    API->>DB: Transaction: pendingDays -= d, usedDays += d, insert LeaveApproval + AuditLog
    API-->>M: 200 OK (APPROVED or MANAGER_APPROVED if > 3 days)
```

## 3. Idempotent Payroll Execution Flow
```mermaid
sequenceDiagram
    participant P as Payroll Specialist
    participant API as Express Payroll Router
    participant PY as FastAPI Decimal Engine
    participant DB as PostgreSQL
    P->>API: POST /payroll/runs (payrollPeriodId, idempotencyKey)
    API->>DB: Check unique (tenantId, idempotencyKey) & (tenantId, payrollPeriodId)
    alt Already Executed
        API-->>P: 200 OK (idempotentReplay: true) or 409 DUPLICATE_PAYROLL_RUN
    else First Execution
        API->>PY: POST /api/v1/payroll/calculate-batch (X-Internal-Token)
        PY-->>API: Decimal outputs + SHA-256 reproducibilityChecksum
        API->>DB: Transaction: Create PayrollRun + PayrollRunItems + AuditLog
        API-->>P: 201 Created (VALIDATED)
    end
```
