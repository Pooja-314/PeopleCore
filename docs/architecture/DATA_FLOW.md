# Data Flow Architecture

```mermaid
flowchart LR
    subgraph Inbound["User & External Inputs"]
        UI[Next.js Web App]
        WH[Signed Webhook Events]
    end

    subgraph SecurityGate["Validation & Authorization"]
        CTX[Request/Correlation ID + Rate Limit]
        JWT[JWT Auth + RBAC + Tenant Isolation]
        ZOD[Zod Schema Validation]
    end

    subgraph Domain["Domain Processing"]
        HR[HR, Attendance & Leave Engines]
        PAY[Payroll Orchestrator]
        AI[RAG + Guardrails + Stateful Agent]
    end

    subgraph Persistence["Authoritative Persistence"]
        PG[(PostgreSQL Transactions)]
        AUD[(Immutable AuditLog)]
    end

    UI --> CTX --> JWT --> ZOD
    WH --> HMAC[HMAC-SHA256 Verifier] --> Domain
    ZOD --> HR --> PG
    ZOD --> PAY --> PY[FastAPI Decimal Engine] --> PG
    ZOD --> AI --> PG
    HR --> AUD
    PAY --> AUD
    AI --> AUD
```

## Sensitive Data Handling
- **In Transit**: TLS 1.2/1.3 terminated at Nginx reverse proxy; internal service calls authenticated via `X-Internal-Token`.
- **At Rest**: Passwords hashed with bcrypt; refresh tokens stored strictly as SHA-256 hashes; database backups encrypted with AES-256-CBC (`backup.sh`).
- **In Logs**: `redactSensitive()` strips `password`, `token`, `authorization`, `secret`, `apiKey`, and salary fields before writing structured JSON logs or `AuditLog.detailsJson`.
