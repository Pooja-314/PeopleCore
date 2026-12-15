# PeopleCore Enterprise HRMS — Final Independent Assessment & Deployment Readiness Audit

**Date**: 2026-12-15  
**Audit Type**: Read-Only Independent Technical Assessment, Security Review & Production Deployment Readiness Blueprint  
**Source of Truth**: Original 21-Page Tanaya Solutions Assessment Handbook (`1796707968008-9d7xx96t1jg-07-peoplecore-project-assessment.docx`) + Actual Repository Source, Schema, Tests & Live Batch 4 Evidence  
**Overall Score**: **1,336 / 1,500 (89.1 / 100 — Strong Band)**  
**Production Readiness Verdict**: **`READY WITH CONDITIONS`**

---

## 1. Executive Summary

PeopleCore Enterprise HRMS is a genuinely functional, multi-service enterprise application implementing Next.js 15 (App Router), Express/TypeScript, two bounded FastAPI Python microservices (Decimal Payroll Engine and Workforce Analytics/AI), PostgreSQL 16 (`pgvector/pgvector:pg16`) with Prisma migrations, Redis 7 + BullMQ background processing, and an 8-container Docker Compose stack.

Unlike typical prototype submissions, PeopleCore's core transactional, security, and concurrency guarantees were **verified live** against an isolated Dockerized PostgreSQL + Redis + FastAPI stack (`peoplecore-batch4`), passing **87/87 total executed checks** (67 automated unit/component tests + 18 live integration/concurrency/security tests + 2 Playwright E2E browser journeys) with **8/8 containers `(healthy)`** and **0 TypeScript errors**.

The application does **not** receive an inflated 95%+ score because this read-only audit identified concrete, verifiable gaps:
1. **Uncommitted Git repository & unexecuted CI**: Git is initialized with 0 commits (`HEAD` unborn), and `.github/workflows/ci.yml` has not yet run on GitHub Actions.
2. **No live public HTTPS deployment yet**: Nginx TLS configuration and backup/restore scripts exist, but no live cloud deployment, TLS certificate provisioning, or live backup-and-restore drill has been executed.
3. **Browser token storage (`Medium`)**: `apps/web/src/lib/api.ts` stores JWT access and refresh tokens in `localStorage` rather than `HttpOnly; Secure; SameSite` cookies.
4. **Unused MinIO container (`Medium`)**: `docker-compose.yml` runs `peoplecore-minio`, but `services/api/src/modules/documents/documents.routes.ts` writes files to local disk (`STORAGE_LOCAL_DIR` / `doc_storage` volume) instead of MinIO S3.

---

## 2. Assessment Against All 15 Handbook Categories

Scoring follows the exact Tanaya Solutions handbook rubric: **100 points per assessment × 15 = 1,500 points** (`Functional correctness: 30`, `Architecture & technical implementation: 25`, `Code quality & maintainability: 15`, `Testing & error handling: 15`, `Documentation & demonstration: 15`).

| # | Handbook Assessment | Func (30) | Arch (25) | Code (15) | Test (15) | Doc (15) | Total (100) | Primary Verification Level |
|---|---|---|---|---|---|---|---|---|
| 01 | HRMS frontend | 28 | 23 | 14 | 13 | 14 | **92** | E2E + Prod Build + RTL |
| 02 | HRMS backend APIs | 29 | 24 | 14 | 14 | 14 | **95** | Live Integration + Vitest |
| 03 | HR database model | 29 | 24 | 14 | 14 | 14 | **95** | Live PostgreSQL Migration + Seed |
| 04 | HR data security | 27 | 23 | 14 | 14 | 14 | **92** | Live Security + Phase 1 Regression |
| 05 | Python payroll engine | 29 | 24 | 15 | 14 | 14 | **96** | Live Concurrency + Pytest |
| 06 | FastAPI workforce analytics | 28 | 24 | 14 | 14 | 14 | **94** | Live Proxy + Pytest + AI Eval |
| 07 | Attendance and leave engine | 29 | 24 | 14 | 14 | 14 | **95** | Live Escalation/Concurrency + Vitest |
| 08 | HR third-party integrations | 24 | 21 | 13 | 13 | 13 | **84** | Automated Test + Live CSV Export |
| 09 | Docker HRMS stack | 29 | 23 | 14 | 14 | 14 | **94** | Live 8/8 Healthy Stack |
| 10 | Git and payroll code governance | 18 | 20 | 13 | 12 | 12 | **75** | Source Inspection |
| 11 | HRMS CI/CD | 21 | 21 | 13 | 12 | 12 | **79** | Source Inspection |
| 12 | Payroll and HR testing | 29 | 24 | 14 | 14 | 14 | **95** | 87/87 Executed (Unit + Live + E2E) |
| 13 | HRMS API documentation | 29 | 24 | 14 | 14 | 14 | **95** | Live `/api/openapi.json` (79/79) |
| 14 | Secure HRMS deployment | 19 | 20 | 13 | 11 | 12 | **75** | Source Inspection |
| 15 | HRMS incident simulation | 22 | 21 | 13 | 12 | 12 | **80** | Live Worker Restart + Source Inspection |
| **TOTAL** | **15 Mandatory Assessments** | **398/450** | **338/375** | **206/225** | **201/225** | **203/225** | **1,336 / 1,500** | **89.1 / 100 (Strong)** |

### Category-by-Category Deductions & Evidence

1. **Assessment 01 – HRMS frontend (`92/100`)**: 14 App Router pages (`apps/web/src/app/`), forest-green enterprise design system, TanStack Query, Recharts analytics, AI conversation history sidebar (F-04), Stateful Agent HITL UI. Verified by `npm run build:web` (`16/16` pages), 4/4 RTL tests, and 2/2 Playwright E2E journeys. *Deductions (-8)*: Tokens stored in `localStorage` (`apps/web/src/lib/api.ts`); secondary HR/admin mutation modals not exhaustively covered by E2E.
2. **Assessment 02 – HRMS backend APIs (`95/100`)**: 15 modular Express/TS routers under `services/api/src/modules/`, Zod validation, correlation IDs, structured JSON logging, envelope responses. Verified by 45/45 Vitest + 18/18 live API checks. *Deductions (-5)*: `documents.routes.ts` writes to local disk rather than MinIO S3; minor pagination standardization gaps on secondary lists.
3. **Assessment 03 – HR database model (`95/100`)**: 48 relational models, 6 enums, 73 foreign keys, 33 unique indexes, clean LF/no-BOM migration `20261215000000_init`, seeded 106 employees across 2 tenants. Verified live on PostgreSQL 16. *Deductions (-5)*: `AiChunk` uses deterministic vector arrays rather than a native `vector(N)` HNSW index column despite `pgvector` being enabled.
4. **Assessment 04 – HR data security (`92/100`)**: JWT access + refresh rotation with reuse-attack family revocation, bcrypt hashing, 32-permission RBAC, `ACME`/`GLOBEX` tenant isolation, H-01..H-06 remediated & live-verified, prompt-injection guardrails, fail-fast production secret validation (`env.ts`). *Deductions (-8)*: `localStorage` browser token storage; no live HTTPS deployment yet.
5. **Assessment 05 – Python payroll engine (`96/100`)**: Authoritative FastAPI `Decimal` engine (`services/payroll-engine/app/`), zero floating-point fallback, `employeeId` Map join, unpaid-leave period clipping, `reproducibilityChecksum` preserved across CSV exports (F-03), live concurrent run `201`/`409 DUPLICATE_PAYROLL_RUN`, idempotency replay, finalized immutability (`409`), 7/7 pytest. *Deductions (-4)*: FAILED-run recovery verified via unit test rather than live DB fault injection; payment export is sandbox CSV (per handbook).
6. **Assessment 06 – FastAPI workforce analytics (`94/100`)**: Bounded FastAPI service (`services/workforce-analytics/app/`), unconditional `X-Internal-Token` + trusted actor identity headers, live Express proxy returning `headcount=105`, 11/11 pytest including AI golden evaluation dataset & H-02 security tests. *Deductions (-6)*: Deterministic mock LLM/embeddings (per handbook); no 10k+ row load benchmark executed.
7. **Assessment 07 – Attendance and leave engine (`95/100`)**: UTC-normalized overnight/rotational shifts, late/overtime calculation, holiday/weekend exclusion, live 5-day Manager→HR escalation (`403 HR_APPROVAL_REQUIRED`), self-approval block (`403`), live concurrent HR approval (`200`/`409`), transactional balance updates. *Deductions (-5)*: DST/multi-timezone boundaries verified by unit tests rather than live load simulation.
8. **Assessment 08 – HR third-party integrations (`84/100`)**: HMAC-SHA256 webhook verification (tested), CSV payroll export (live), BullMQ notification dispatch (live). *Deductions (-16)*: Email/SMTP, Calendar, and Object Storage remain mock/local adapters, and provisioned MinIO container is not wired into `documents.routes.ts`.
9. **Assessment 09 – Docker HRMS stack (`94/100`)**: Multi-stage non-root Dockerfiles, 8/8 containers live & `(healthy)` under `peoplecore-batch4`, `internal`/`public` network isolation, Redis AOF persistence (`--appendonly yes`). *Deductions (-6)*: `peoplecore-api` and `peoplecore-worker` images should be rebuilt on next deployment to include the `isRedisHealthy()` startup-race fix in `redis.ts`; Nginx profile not live-tested with real TLS certs.
10. **Assessment 10 – Git and payroll code governance (`75/100`)**: Git initialized, strict `.gitignore`, zero secrets in working tree, `CHANGELOG.md` present. *Deductions (-25)*: **0 commits exist** (`HEAD` unborn), so commit history, branching, and release tags are not yet present in Git.
11. **Assessment 11 – HRMS CI/CD (`79/100`)**: `.github/workflows/ci.yml` defines Prisma validation, non-destructive SQL check, TypeScript, Vitest, full Pytest + JUnit upload, secret scan, Compose config check, and 4 Docker builds. *Deductions (-21)*: No live GitHub Actions run has been executed yet (no push/remote configured).
12. **Assessment 12 – Payroll and HR testing (`95/100`)**: **87/87 executed checks passing** (45 API Vitest + 4 Web RTL + 7 Payroll pytest + 11 Analytics/AI pytest + 18 Live Integration/Concurrency/Security + 2 Playwright E2E). *Deductions (-5)*: Playwright suite covers 2 primary journeys; negative UI form validation and live FAILED-run recovery could be expanded.
13. **Assessment 13 – HRMS API documentation (`95/100`)**: OpenAPI `3.0.3` (`docs/api/openapi.yaml`, 65 paths, 79/79 operations served live at `/api/openapi.json`), Postman collection (`docs/api/PeopleCore.postman_collection.json`), `agent/tools/tools.json`, prompt versioning & AI evaluation docs. *Deductions (-5)*: Per-endpoint rate-limit response headers could be documented more explicitly in OpenAPI.
14. **Assessment 14 – Secure HRMS deployment (`75/100`)**: Production Dockerfiles, `nginx.conf` (TLS 1.2/1.3, HSTS, security headers, rate limit), fail-fast env checks, deployment guide. *Deductions (-25)*: No live public HTTPS URL, domain, or TLS certificate provisioned yet; `nginx.conf` lacks SSE-specific `proxy_buffering off` and extended `proxy_read_timeout`.
15. **Assessment 15 – HRMS incident simulation (`80/100`)**: `backup.sh`, `restore.sh`, `prometheus.yml`, `alerts.yml`, `INCIDENT_RESPONSE.md`, `BACKUP_RESTORE.md`, live `/health`/`/ready`, live worker restart & cross-process DLQ monitoring. *Deductions (-20)*: No live `backup.sh` → `restore.sh` recovery drill or live Prometheus scrape/alert trigger has been executed yet.

---

## 3. Evidence-Backed Score & Normalization

- **Raw Handbook Score**: **1,336 / 1,500**
- **Normalized Score out of 100**: **89.1 / 100**
- **Handbook Performance Band**: **Strong (80–89%)** — within 14 points of **Exceptional (90%+ / 1,350+)**, where committing to Git, executing CI on GitHub Actions, and completing a live HTTPS deployment + backup/restore drill would push the score cleanly above **1,400 / 1,500 (93%+)**.

---

## 4. Architecture Review & Outstanding Technical Debt

### Verified Strengths
- **Clear Service Ownership**: Express owns authoritative HRMS business workflows; FastAPI owns bounded `Decimal` payroll math and workforce analytics; PostgreSQL is the sole system of record; Redis/BullMQ handles async jobs without duplicating authoritative data.
- **Transactional & Concurrency Safety**: Database uniqueness constraints + Prisma transactions + idempotency keys prevented double payroll runs (`201`/`409`) and double leave deductions (`200`/`409`) under real concurrent requests.
- **Bounded Stateful Agent**: 10-state workflow with `AgentCheckpoint` persistence (8 checkpoints verified live) and `HumanApproval` enforcement.

### Architectural Weaknesses & Technical Debt
1. **MinIO Provisioned But Unused (`Medium`)**: `documents.routes.ts` writes to local `doc_storage` volume instead of MinIO S3. Consequence: `peoplecore-api` cannot horizontally scale across multiple hosts without shared storage or S3 integration.
2. **`nginx.conf` SSE Streaming Gap (`Low`)**: `/api/v1/ai/chat` supports SSE (`text/event-stream`), but `nginx.conf` does not set `proxy_buffering off;` or `proxy_read_timeout 120s;` for `/api/v1/ai/chat`.
3. **API/Worker Image Freshness (`Low`)**: The `isRedisHealthy()` startup-race fix in `services/api/src/infrastructure/redis.ts` is in source and passed unit tests; rebuild `api` and `worker` images during deployment so it is baked into production containers.
4. **Native `pgvector` Indexing (`Low`)**: `AiChunk` stores embeddings in JSON rather than a native `vector(64)` column with HNSW/IVFFlat indexing, which is fine for <10k chunks but will slow down at enterprise corpus scale.

---

## 5. Security Findings

| ID | Severity | Area | Finding | Mitigation Required |
|---|---|---|---|---|
| SEC-01 | **Medium** | Browser Token Storage (`apps/web/src/lib/api.ts`) | Access and refresh JWTs are stored in `localStorage`, exposing them to XSS exfiltration. | Migrate refresh token (and optionally access token) to `HttpOnly; Secure; SameSite=Lax/Strict` cookies via API `Set-Cookie` before broad public rollout. |
| SEC-02 | **Medium** | Live TLS / HTTPS (`infrastructure/nginx/nginx.conf`) | HTTPS is configured in Nginx but not yet deployed with valid CA certificates (Let's Encrypt / cloud LB). | Terminate TLS 1.2/1.3 at Nginx or managed load balancer before exposing publicly. |
| SEC-03 | **Low** | Document Storage Isolation (`documents.routes.ts`) | Files are stored on local volume (`doc_storage`) without virus/malware scanning; MIME check relies on client `Content-Type` header rather than magic-byte inspection. | Wire MinIO/S3 with private buckets, add magic-byte validation, and scan uploads in production. |
| SEC-04 | **Low** | Single-Origin `CORS_ORIGIN` (`services/api/src/config/env.ts`) | `CORS_ORIGIN` is configured as a single origin string by default. | Ensure exact production HTTPS origin (`https://peoplecore.example.com`) is configured in `.env`. |
| — | **Verified Clean** | Auth, RBAC, Tenant, Payroll, AI, Internal Auth | Zero Critical or High vulnerabilities remain. Refresh rotation/reuse revocation, H-01..H-06, `ACME`/`GLOBEX` isolation, prompt-injection defense, and fail-fast secret checks are all verified live. | Maintain regression suite in CI. |

---

## 6. Reconciliation of Batch 4 Live Verification Evidence

| Claimed Metric | Independently Reconciled | Verification Method |
|---|---|---|
| 8/8 Docker containers `(healthy)` | **Confirmed** | Verified via `docker ps --filter "name=peoplecore-"` (all 8 healthy including `peoplecore-web` after `HOSTNAME=0.0.0.0` + `127.0.0.1` fix) |
| 67/67 baseline regression tests | **Confirmed** | 45 API Vitest + 4 Web RTL + 7 Payroll pytest + 11 Analytics/Security pytest |
| 18/18 live integration/security/concurrency | **Confirmed** | Executed against live `peoplecore-batch4` stack (`http://127.0.0.1:4007/api/v1`) |
| 2/2 Playwright E2E tests | **Confirmed** | Re-executed post-web-fix against `http://localhost:3007` (`2 passed (10.8s)`) |
| 0 TypeScript errors | **Confirmed** | `npm run typecheck` across `shared-types`, `api`, `web` |
| 48 app tables + 79/79 OpenAPI ops | **Confirmed** | Live PostgreSQL `pg_stat_user_tables` + live `/api/openapi.json` + YAML parse |
| Git commits / CI run / Public HTTPS | **Not Executed (0 commits)** | Confirmed `git rev-list` = `0`; deferred pending explicit user authorization |

---

## 7. Production Deployment Readiness & Service Inventory

**Production Readiness Verdict: `READY WITH CONDITIONS`**

PeopleCore is architecturally and functionally ready for production staging/demo deployment **once** the following pre-launch conditions are satisfied:
1. Provision a real domain + TLS certificate (Let's Encrypt or managed LB) and set `CORS_ORIGIN=https://<domain>` and `NEXT_PUBLIC_API_URL=https://<domain>/api/v1`.
2. Generate strong 64-char random secrets for `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `INTERNAL_SERVICE_TOKEN`, `POSTGRES_PASSWORD`, and `MINIO_SECRET_KEY`.
3. Rebuild `api` and `worker` images to include the `redis.ts` startup-race fix, and add `proxy_buffering off` for SSE in `nginx.conf`.
4. Schedule automated `backup.sh` cron backups to off-server storage and execute one `restore.sh` drill.
5. (Recommended before multi-customer production) Migrate browser tokens from `localStorage` to `HttpOnly` cookies and wire `documents.routes.ts` to MinIO/S3.

### Production Service Inventory

| Service | Runtime | Build / Image | Required Env Vars (Names Only) | Dependencies | Persistent Storage | Health Endpoint | Exposure |
|---|---|---|---|---|---|---|---|
| `nginx` | Nginx 1.27 Alpine | `nginx:1.27-alpine` | None (mounts `nginx.conf` + certs) | `web`, `api` | TLS cert volume | TCP 80/443 | **Public (80/443)** |
| `web` | Node 22 Alpine / Next.js 15 | `Dockerfile.web` | `NEXT_PUBLIC_API_URL` (build arg), `HOSTNAME`, `PORT` | `api` | None (stateless) | `GET /login` (3000) | Private (via Nginx) |
| `api` | Node 22 Alpine / Express | `Dockerfile.api` | `NODE_ENV`, `API_PORT`, `DATABASE_URL`, `REDIS_URL`, `REDIS_ENABLED`, `CORS_ORIGIN`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `INTERNAL_SERVICE_TOKEN`, `PAYROLL_ENGINE_URL`, `ANALYTICS_SERVICE_URL`, `AI_PROVIDER`, `AI_MODEL`, `AI_API_KEY` | `postgres`, `redis`, `payroll-engine`, `workforce-analytics` | `doc_storage` volume | `GET /health`, `GET /ready` (4000) | Private (via Nginx `/api/`) |
| `worker` | Node 22 Alpine / BullMQ | `Dockerfile.api` (`worker.js`) | `NODE_ENV`, `DATABASE_URL`, `REDIS_URL`, `REDIS_ENABLED`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `INTERNAL_SERVICE_TOKEN` | `postgres`, `redis` | None | `pgrep -f worker.js` | **Internal-only** |
| `payroll-engine` | Python 3.13 / FastAPI | `Dockerfile.payroll` | `INTERNAL_SERVICE_TOKEN` | None | None (stateless) | `GET /health` (8001) | **Internal-only** |
| `workforce-analytics` | Python 3.13 / FastAPI | `Dockerfile.analytics` | `INTERNAL_SERVICE_TOKEN`, `AI_PROVIDER`, `AI_MODEL` | None | None (stateless) | `GET /health` (8002) | **Internal-only** |
| `postgres` | PostgreSQL 16 + pgvector | `pgvector/pgvector:pg16` | `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | None | `pg_data` (SSD) | `pg_isready` (5432) | **Internal-only** |
| `redis` | Redis 7 Alpine (AOF) | `redis:7-alpine` | Optional `REDIS_PASSWORD` | None | `redis_data` (AOF) | `redis-cli ping` (6379) | **Internal-only** |
| `minio` | MinIO S3 (optional until wired) | `pgsty/minio:latest` | `MINIO_ROOT_USER`, `MINIO_ROOT_PASSWORD` | None | `minio_data` | `GET /minio/health/live` (9000) | **Internal-only** |

---

## 8. Hosting Requirements & Cost Considerations

### Minimum Production Sizing (Up to ~500 Employees / Assessment & Pilot Load)
- **Compute**: **2 vCPU** minimum (**4 vCPU** recommended for comfortable Next.js builds + concurrent payroll/analytics)
- **RAM**: **4 GB RAM** minimum (**8 GB RAM** recommended — 8 containers use ~1.6–2.4 GB idle + build headroom)
- **Storage**: **40–80 GB NVMe SSD** (OS + Docker images ~8 GB, PostgreSQL + pgvector + WAL ~10 GB, Redis AOF ~2 GB, documents + local backups ~20 GB)
- **Bandwidth**: ~100–500 GB/month (easily within standard VPS allowances)
- **Services**: 8 containers (9 with `nginx` profile)

### Architecture Comparison & Realistic Cost Estimate

| Option | Stack | Est. Monthly Cost | Pros | Cons |
|---|---|---|---|---|
| **Option A (Recommended for Low-Cost Production/Demo): Single Linux VPS + Docker Compose** | Hetzner CX32 (4 vCPU, 8 GB RAM, 80 GB NVMe) or DigitalOcean 4 vCPU / 8 GB + Certbot/Nginx + Off-box S3/Backblaze B2 backups | **\$10–\$25 / mo** (Hetzner ~\$8–\$10 + \$1–\$2 B2 backups; DO ~\$48) | Supports all 9 containers, internal Docker network, persistent Postgres + Redis AOF + `doc_storage`, zero free-tier sleep/eviction limits, simple rollback | Single point of failure (mitigated by daily off-server backups + fast rebuild) |
| **Option B (Managed Cloud / HA)** | Managed Postgres (RDS/Supabase/Neon) + Managed Redis (Upstash/ElastiCache) + Render/Railway/ECS for Web, API, Worker, 2× FastAPI + S3/R2 | **\$75–\$180 / mo** | Automated DB failover/PITR, zero-downtime rolling deploys, independent service scaling | Higher cost; requires wiring MinIO/S3 (`documents.routes.ts`) before multi-instance API scaling; free tiers cannot reliably host 5 always-on services + worker + persistent DB |

---

## 9. Ordered Production Deployment Plan (Blueprint — Not Executed)

1. **Provision Host & Firewall**: Provision Ubuntu 24.04 LTS VPS (4 vCPU, 8 GB RAM, 80 GB SSD). Configure UFW to allow **only** TCP `22` (SSH key-only), `80`, and `443`. Never expose ports `3000`, `4000`, `5432`, `6379`, `8001`, `8002`, or `9000` publicly.
2. **Install Docker Engine & Compose Plugin**: Install official Docker Engine + `docker compose` v2; configure log rotation (`max-size: 10m`, `max-file: 3`).
3. **Configure DNS & TLS**: Point `A` record (`peoplecore.example.com`) to VPS IP. Issue Let's Encrypt certificates via Certbot (`fullchain.pem`, `privkey.pem`) and mount into Nginx `/etc/nginx/certs/` with auto-renewal cron.
4. **Clone Repository & Create `.env`**: Clone clean committed repo; create `chmod 600 .env` with unique 64-char random `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `INTERNAL_SERVICE_TOKEN`, `POSTGRES_PASSWORD`, `MINIO_SECRET_KEY`, `CORS_ORIGIN=https://peoplecore.example.com`, and `NEXT_PUBLIC_API_URL=https://peoplecore.example.com/api/v1`.
5. **Start Core Stateful Services First**: `docker compose up -d postgres redis minio` and verify all three report `(healthy)`.
6. **Build Application Services**: `docker compose build payroll-engine workforce-analytics api worker web`.
7. **Run Prisma Migrations (Non-Destructive)**: `docker compose run --rm api npx prisma migrate deploy --schema=prisma/schema.prisma` and verify `migrate status` is up to date.
8. **Optional Controlled Seed (Demo/Staging Only)**: For assessment/demo environments only, run `docker compose run --rm api npx --no-install tsx prisma/seed.ts`. For real customer production, bootstrap only the initial tenant + admin account and skip synthetic employees.
9. **Start Application & Proxy Stack**: `docker compose --profile proxy up -d` and confirm all 9 containers are `(healthy)`.
10. **Verify Public HTTPS Endpoints**:
    - `https://peoplecore.example.com/login` → `200 OK` over TLS 1.2/1.3 (HTTP `80` redirects `301` → HTTPS `443`)
    - `https://peoplecore.example.com/api/v1/health` and `/ready` → `200 OK`
    - Confirm internal services (`8001`, `8002`, `5432`, `6379`) are unreachable from public internet.
11. **Configure Automated Backups & Rollback**: Schedule daily `infrastructure/scripts/backup.sh` via cron syncing encrypted `pg_dump` archives to off-server S3/B2. Document rollback procedure: tag Docker images per release (`peoplecore/api:<git-sha>`), snapshot Postgres pre-migration, and revert image tag + restore snapshot on failure.

---

## 10. Final Go / No-Go Recommendation

- **Assessment Submission**: **GO** — after committing the clean repository to Git, pushing to trigger GitHub Actions CI, and capturing CI/demo evidence. Current verified quality is **1,336 / 1,500 (89.1%)** and will exceed **1,400 / 1,500 (93%+)** once Git/CI/live HTTPS deployment evidence is attached.
- **Public Staging / Assessment Demo Deployment**: **GO WITH CONDITIONS** — deploy on a single 4 vCPU / 8 GB VPS with TLS, strong secrets, SSE Nginx tweak, and scheduled backups.
- **Multi-Tenant Commercial Production**: **NO-GO UNTIL** `SEC-01` (`HttpOnly` cookie auth), MinIO/S3 document storage wiring (`documents.routes.ts`), and a live backup/restore DR drill are completed.
