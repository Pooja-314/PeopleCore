# Known Limitations & Sandbox Boundaries

In accordance with Orion LMS assessment integrity guidelines, all mocked, sandboxed, or externally dependent components are explicitly documented below:

1. **No Real Banking or Payment Transmission**: Payroll bank exports (`GET /api/v1/payroll/runs/:id/export`) generate clearly labeled synthetic CSV files (`SYNTHETIC_NO_REAL_BANKING`) with SHA-256 checksums. No live ACH/SWIFT/bank integration is enabled.
2. **Deterministic Mock AI Provider by Default**: `AI_PROVIDER=mock` is configured by default so all RAG and agent workflows run deterministically with zero paid API keys. Live OpenAI-compatible inference is implemented in `OpenAiCompatibleProvider` and activates when `AI_PROVIDER=openai_compatible` and `AI_API_KEY` are supplied.
3. **Deterministic Local Embeddings**: Embeddings use a deterministic 64-dimensional normalized hash-projection vector combined with lexical overlap scoring rather than a paid external embedding API. PostgreSQL `pgvector` initialization is included in `infrastructure/docker/init-pgvector.sql`.
4. **Sandbox Email & Calendar Adapters**: Email (`EMAIL_ADAPTER=mock`) and Calendar (`CALENDAR_ADAPTER=mock`) record delivery payloads in `IntegrationRecord` and structured logs without sending external emails.
5. **Cloud Hosting / DNS / TLS Certificates**: Production Nginx TLS configuration (`infrastructure/nginx/nginx.conf`), Docker Compose, Prometheus alerts, and encrypted backup/restore scripts are complete; live cloud VM provisioning and domain DNS/Let's Encrypt certificates require external cloud credentials.
6. **Local Environment Execution Note**: Live PostgreSQL, Redis, Docker daemon startup, and Playwright browser E2E execution require Docker Engine / PostgreSQL running with host permissions outside the restricted sandbox; all unit, API, security, frontend, Python payroll, analytics, and AI golden evaluation tests were executed directly in this environment.
