# Architecture Decision Records (ADRs)

## ADR-001: Prisma ORM + PostgreSQL as Authoritative System of Record
- **Decision**: Use PostgreSQL 16 (`pgvector/pgvector:pg16` in Docker) accessed via Prisma ORM in Express.
- **Rationale**: Strong relational integrity (foreign keys, unique composite constraints for payroll idempotency), atomic `$transaction` support, optimistic concurrency (`version`), and end-to-end TypeScript type safety.
- **Trade-off**: `AiChunk.embedding` is stored as `Float[]` in Prisma with optional `pgvector` SQL initialization so the application runs seamlessly on both pgvector-enabled and vanilla PostgreSQL instances.

## ADR-002: Separate FastAPI Services for Payroll & Analytics/AI
- **Decision**: Isolate monetary payroll calculations in `services/payroll-engine` (:8001) and analytics/AI retrieval in `services/workforce-analytics` (:8002).
- **Rationale**: Python's `decimal.Decimal` with `ROUND_HALF_UP` avoids IEEE-754 floating-point drift completely, while FastAPI + Pydantic gives typed contracts, async concurrency limits, and independent scaling without duplicating authoritative HRMS tables.

## ADR-003: Provider-Agnostic AI Layer with Deterministic Mock Default
- **Decision**: Abstract all LLM and embedding calls behind `LlmProvider` supporting `mock` and `openai_compatible`.
- **Rationale**: Guarantees 100% deterministic CI/CD quality gates and zero-cost local demonstrability while supporting drop-in OpenAI, Azure OpenAI, or local Ollama endpoints via environment variables.

## ADR-004: Explicit Stateful Agentic Graph with Database Checkpoints
- **Decision**: Implement the HR Leave Operations Agent as a bounded 10-state machine (`REQUEST_RECEIVED` -> `COMPLETED`) persisting every transition to `AgentCheckpoint` and pausing at `HUMAN_APPROVAL_REQUIRED` via `HumanApproval`.
- **Rationale**: Ensures auditability, safe resumption after restarts, idempotent execution, and strict prevention of autonomous HR/payroll mutations without human confirmation.
