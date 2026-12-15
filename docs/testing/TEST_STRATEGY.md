# Test Strategy — PeopleCore Enterprise HRMS

| Layer | Framework | Scope & Edge Cases Covered |
| :--- | :--- | :--- |
| **Python Payroll Engine** | `pytest` + FastAPI `TestClient` | Decimal rounding (`ROUND_HALF_UP`), repeating decimals (`/21` days), unpaid leave deductions, overtime, leap-year Feb 29 (`2028-02`), batch reproducibility checksum, invalid inputs (`422`), 1,000-employee performance benchmark |
| **Python Analytics & AI** | `pytest` + FastAPI `TestClient` | Headcount, attrition, overtime, leave utilization, department filtering, 1,000-employee benchmark, ingestion deduplication, Golden Dataset AI Evaluation Gate (groundedness, RBAC refusal, prompt injection, cross-tenant isolation) |
| **Express Core API** | `Vitest` + `Supertest` | Overnight shifts, post-midnight check-ins, timezone boundaries (`America/New_York`), weekend & holiday exclusion, half-day leaves, leap-year leaves, JWT expiration, RBAC salary/payroll isolation (`403`), HMAC-SHA256 webhooks, synthetic CSV export, log redaction, prompt injection & XSS guardrails |
| **Next.js Frontend** | `Vitest` + React Testing Library | Login form, all 5 demo role presets, interactive credential updates |
| **End-to-End** | `Playwright` | Multi-role user journeys (Employee self-service, Payroll RBAC restriction, RAG AI citations, Admin/Manager Stateful Agent + HITL gate) |
