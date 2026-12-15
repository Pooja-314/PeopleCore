# PeopleCore Enterprise HRMS — Render Free-Tier Deployment Guide (\$0/month)

**Target Platform**: Render Free Tier (\$0.00 / month — strictly zero paid services, zero paid workers, zero persistent disks)  
**Blueprint File**: `render.yaml`  
**Consolidated API Dockerfile**: `infrastructure/docker/Dockerfile.render-api`  
**Existing OCI & Local Configs**: Preserved completely untouched (`docker-compose.yml`, `docker-compose.production.yml`, `docs/deployment/OCI_ALWAYS_FREE_DEPLOYMENT.md`).

---

## 1. Architecture Overview (Strictly \$0/month)

```mermaid
flowchart LR
  User["Browser (HTTPS)"] --> Static["peoplecore-web\nRender Free Static Site\n(Next.js static export / CDN\n0 RAM, 0 sleep, $0)"]
  User -->|"HTTPS /api/v1/*"| APIBox

  subgraph APIBox["peoplecore-api — Render Free Web Service (512 MB RAM, 145.5 MiB measured)"]
    Express["Express API\n0.0.0.0:$PORT (10000)"]
    Payroll["FastAPI Payroll Engine\n127.0.0.1:8001 (loopback-only)"]
    Analytics["FastAPI Workforce Analytics\n127.0.0.1:8002 (loopback-only)"]
    Express -->|"X-Internal-Token"| Payroll
    Express -->|"X-Internal-Token + Actor Headers"| Analytics
  end

  Express --> PG["peoplecore-db\nRender Free PostgreSQL 16\n(1 GB, 30-day expiration)"]
```

### Why This Consolidated Architecture Works Best on Render Free Tier
1. **Static Site (`peoplecore-web`)**: All 14 Next.js App Router pages are 100% client-rendered static pages (`16/16` exported cleanly to `apps/web/out/` with `NEXT_OUTPUT_MODE=export`). Deploying as a Render Static Site uses **0 RAM, 0 instance hours, never sleeps**, and serves over Render's global HTTPS CDN for **\$0**.
2. **Single Free Web Service (`peoplecore-api`)**: Consolidating Express (`$PORT`) + FastAPI Payroll Engine (`127.0.0.1:8001`) + FastAPI Workforce Analytics (`127.0.0.1:8002`) into one container:
   - Stays within Render's **750 shared free instance hours/month** (1 month = 744 hours).
   - Keeps both Python microservices **strictly loopback-only** (zero public internet exposure, real `X-Internal-Token` enforcement).
   - Eliminates multi-service cold-start chaining (1 wake cycle instead of 3).
   - Measured live under a hard `--memory=512m` Docker cap at **145.5 MiB / 512 MiB (28.41%)** with all 3 processes healthy!
3. **Free PostgreSQL (`peoplecore-db`)**: Render Free PostgreSQL 16 (1 GB storage). Non-destructive `prisma migrate deploy` runs on boot; optional idempotent first-boot seed (`AUTO_SEED_DEMO=true`) seeds synthetic demo data only when `Tenant` count is `0`.

---

## 2. Features Preserved vs. Demo-Mode Alternatives

### Preserved at Full Production Fidelity
- Login, JWT access + refresh-token rotation & reuse family revocation
- Multi-tenant isolation (`ACME` / `GLOBEX`), 32-permission RBAC, resource-level authorization (H-01..H-06)
- Employee lifecycle, organization chart, onboarding, performance management
- Attendance & leave engine (UTC shifts, Manager→HR escalation, transactional balances)
- **Authoritative Python `Decimal` Payroll Engine** (idempotency, checksums, CSV export)
- **Real FastAPI Workforce Analytics** (live headcount, department distribution, attendance/leave reports)
- AI Assistant, role-scoped RAG retrieval, conversation history, prompt-injection defense, and 10-state Stateful Agent with HITL approval
- Immutable audit logging & `/metrics` blocked (`403`) in production

### Demo-Mode Alternatives Required by Render Free Tier
1. **No Redis / No Background Worker (`REDIS_ENABLED=false`)**: Render Free Tier has no free persistent Redis or free background worker. `services/api` automatically uses its built-in in-process job fallback ledger (`worker: "in_process_fallback"`). Scheduled repeatable cron jobs do not run while the web service is asleep.
2. **Ephemeral Document Storage (`/tmp/peoplecore-documents`)**: Render Free Tier does not include persistent disks. Uploaded document binaries in `/tmp/peoplecore-documents` are lost when the container restarts or sleeps (metadata remains in PostgreSQL). Treat uploads as session/demo-ephemeral on Render Free.
3. **15-Minute Inactivity Sleep**: Free web services spin down after 15 minutes without HTTP traffic; the first request after sleep incurs a ~15–35 second cold start while `prisma migrate deploy`, uvicorn, and Express boot.
4. **30-Day Free PostgreSQL Expiration**: Render Free PostgreSQL databases expire and are deleted **30 days after creation**.

---

## 3. Empirical Resource Profiling (512 MB Cap Verification)

Measured locally using `docker run --memory=512m ... peoplecore-render-api:local-test` connected to the seeded PostgreSQL 16 database:
- **Measured Container RAM (`docker stats --no-stream`)**: **145.5 MiB / 512 MiB (28.41%)**
- **Measured CPU**: **0.35%**
- **Node.js Heap Cap**: `NODE_OPTIONS=--max-old-space-size=224` (prevents V8 OOM while leaving ~280+ MiB for OS + 2 Python uvicorn processes)
- **Python Processes**: Single-worker uvicorn (`--workers 1 --limit-concurrency 20`) on `127.0.0.1:8001` (~51 MiB) and `127.0.0.1:8002` (~46 MiB)
- **Endpoints Verified**: `GET /health` → `200`, `GET /metrics` → `403`, `GET /ready` → `200` (`postgres: up`, `payrollEngine: up`, `workforceAnalytics: up`, `redis: fallback_in_memory`)
- **Frontend (`peoplecore-web`)**: Static export (`apps/web/out/`) consumes **0 MB runtime RAM** on Render Static Site.

---

## 4. Database Expiration & Regular Export Instructions

**Important**: Render Free PostgreSQL expires **30 days** after creation (1 GB max storage). Before day 30, export your database using the External Database URL from the Render Dashboard:
```bash
# Export compressed SQL backup locally (never commit dumps to Git)
pg_dump "$RENDER_EXTERNAL_DATABASE_URL" --no-owner --no-privileges | gzip -9 > peoplecore_render_$(date -u +%Y%m%d).sql.gz
```
To recreate after 30 days, provision a new Free PostgreSQL instance in Render, update `DATABASE_URL` on `peoplecore-api`, and either let `AUTO_SEED_DEMO=true` re-seed synthetic demo data or restore your `.sql.gz` dump.

---

## 5. Deployment Steps (When Ready to Deploy)

1. Push the committed repository to GitHub (no `.env*` files).
2. In Render Dashboard → **New + → Blueprint** → connect the repository (`render.yaml` is auto-detected).
3. Verify every resource in the Blueprint preview shows **Plan: Free (`$0/month`)**:
   - `peoplecore-db` (Free PostgreSQL 16)
   - `peoplecore-api` (Free Docker Web Service)
   - `peoplecore-web` (Free Static Site)
4. Click **Apply**. Render automatically generates `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, and `INTERNAL_SERVICE_TOKEN` and wires `DATABASE_URL`.
5. After initial deploy, note the exact assigned `.onrender.com` URLs:
   - Set `CORS_ORIGIN` on `peoplecore-api` to `https://<your-web-service>.onrender.com`
   - Set `NEXT_PUBLIC_API_URL` on `peoplecore-web` to `https://<your-api-service>.onrender.com/api/v1` and trigger a manual redeploy of `peoplecore-web` so the static bundle bakes the exact API URL.
6. Verify:
   - `https://<your-api-service>.onrender.com/health` → `200`
   - `https://<your-api-service>.onrender.com/ready` → `200`
   - `https://<your-api-service>.onrender.com/metrics` → `403`
   - `https://<your-web-service>.onrender.com/login` → `200` and log in with demo account `admin@peoplecore.local` / `PeopleCore@2026!` (tenant `ACME`).

---

## 6. Cost Protection Checklist (\$0.00 Guaranteed)

| Item | Render Plan | Monthly Cost | Potential Charge Trigger (Avoid!) |
|---|---|---:|---|
| `peoplecore-web` | Static Site (Free) | **\$0.00** | Exceeding 100 GB/mo free bandwidth |
| `peoplecore-api` | Web Service (`plan: free`) | **\$0.00** | Switching to Starter (\$7/mo) or attaching a Persistent Disk (\$0.25/GB/mo) |
| `peoplecore-db` | PostgreSQL (`plan: free`) | **\$0.00** | Upgrading to Basic-256mb (\$7/mo) after 30-day expiry |
| Background Workers / Redis | None (disabled) | **\$0.00** | Adding any `type: worker` service (paid-only on Render) |
| AI / Email / Calendar | `mock` adapters | **\$0.00** | Adding paid OpenAI/SMTP credentials |
