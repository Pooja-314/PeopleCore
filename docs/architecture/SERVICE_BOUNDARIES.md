# Service Boundaries & Data Ownership

| Service | Runtime | Owned Responsibilities | Authoritative Data Ownership | Communicates With |
| :--- | :--- | :--- | :--- | :--- |
| **apps/web** | Next.js 15 (React/TS) | Presentation, role-aware portals, forms, Recharts dashboards, AI & Agent UI | None (stateless UI; JWT session in browser) | Express API (`/api/v1`) |
| **services/api** | Node.js 22 / Express / TS | Auth/JWT/RBAC, Employee Lifecycle, Org, Onboarding, Attendance, Leaves, Payroll Orchestration, Documents, Integrations, Audit Logs, AI Orchestration & Agent Checkpoints | **All 40+ PostgreSQL tables** via Prisma | PostgreSQL, Redis, FastAPI Payroll, FastAPI Analytics, Storage |
| **services/api (worker)** | Node.js 22 / BullMQ | Retry-safe background jobs (leave accrual checks, document expiry scans, async notifications) | Consumes Redis queues; updates PostgreSQL via Prisma | Redis, PostgreSQL |
| **services/payroll-engine** | Python 3.13 / FastAPI | Pure stateless Decimal payroll computation, rounding (`ROUND_HALF_UP`), leap-year calendar validation, batch reproducibility checksum | None (stateless compute service) | Called by Express API over internal network |
| **services/workforce-analytics** | Python 3.13 / FastAPI | Workforce analytics aggregations, Python AI knowledge ingestion/deduplication pipeline, separately deployable grounded AI retrieval service | In-memory/stateless compute & retrieval index | Called by Express API / Analytics consumers |

> **Anti-Duplication Rule**: Neither FastAPI service maintains a duplicate copy of employee, attendance, or payroll tables. Express passes validated inputs per request and persists authoritative outputs transactionally in PostgreSQL.
