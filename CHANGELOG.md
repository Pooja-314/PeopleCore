# Changelog

## [1.0.0] - 2026-12-15
### Added
- Complete PeopleCore Enterprise HRMS monorepo (Next.js App Router, Express TypeScript API, FastAPI Decimal Payroll Engine, FastAPI Workforce Analytics & AI Retrieval Service).
- Multi-tenant PostgreSQL Prisma schema with 40+ relational entities, unique idempotency constraints, optimistic concurrency, and role-scoped RAG tables (`AiDocument`, `AiChunk`).
- RBAC & resource-level authorization across 5 enterprise roles (`EMPLOYEE`, `MANAGER`, `HR_OFFICER`, `PAYROLL_SPECIALIST`, `ADMIN`) with strict salary/payslip isolation.
- Transactional Attendance & Leave engine supporting fixed/flexible/rotational/overnight shifts, UTC storage, grace periods, holiday/weekend exclusions, and Manager -> HR approval chains.
- Grounded RAG HR Assistant (`v1.0.0`) with prompt-injection guardrails, source citations, and deterministic mock/OpenAI-compatible provider abstraction.
- Stateful HR Leave Operations Agent with explicit 10-state graph checkpoints, MCP-compatible tool schemas, and mandatory Human-in-the-Loop approval gate.
- Full Docker Compose stack, Nginx HTTPS reverse proxy, Prometheus alert rules, encrypted backup/restore scripts, GitHub Actions CI/CD, and controlled Incident Simulation console.
