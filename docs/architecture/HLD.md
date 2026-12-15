# High-Level Design (HLD) — PeopleCore Enterprise HRMS

## 1. System Architecture
PeopleCore is structured as a modular monorepo separating presentation, authoritative business orchestration, bounded financial computation, workforce analytics/AI serving, and asynchronous job execution.

```mermaid
flowchart TB
    subgraph ClientLayer["Presentation Layer"]
        WEB["Next.js 15 App Router (Tailwind + TanStack Query + Recharts)"]
    end

    subgraph EdgeLayer["Edge & Security"]
        NGINX["Nginx TLS 1.2/1.3 Reverse Proxy + Rate Limiter"]
    end

    subgraph CoreBackend["Authoritative Business API"]
        API["Express.js + TypeScript REST API (/api/v1)"]
        WORKER["BullMQ Scheduled & Async Worker"]
    end

    subgraph PythonMicroservices["Bounded Python FastAPI Services"]
        PAY["FastAPI Decimal Payroll Engine (:8001)"]
        ANA["FastAPI Workforce Analytics & AI Retrieval (:8002)"]
    end

    subgraph DataLayer["Persistence & Storage (Private Internal Network)"]
        PG[("PostgreSQL 16 + pgvector")]
        REDIS[("Redis 7")]
        MINIO[("MinIO / Local Encrypted Storage")]
    end

    WEB --> NGINX
    NGINX --> API
    API --> PG
    API --> REDIS
    REDIS --> WORKER
    WORKER --> PG
    API --> PAY
    API --> ANA
    API --> MINIO
```

## 2. Design Principles
1. **Single Authoritative System of Record**: PostgreSQL (`prisma/schema.prisma`) owns all persistent HRMS, payroll, audit, and AI checkpoint state.
2. **Server-Side Enforcement**: All RBAC, resource-level salary ownership, tenant isolation, and input validation (Zod / Pydantic) execute strictly on the server.
3. **Graceful Degradation**: If Redis is offline, background jobs fall back cleanly to an in-process ledger; if the AI provider is unavailable or disabled via feature flag, all core HRMS modules remain 100% functional.
4. **Zero Floating-Point Payroll**: Every monetary computation executes in Python `Decimal` with explicit `ROUND_HALF_UP` to 2 decimal places.
