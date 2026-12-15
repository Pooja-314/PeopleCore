# PeopleCore Enterprise HRMS — Zero-Cost Deployment Compatibility Audit & Architecture Plan

**Date**: 2026-12-15  
**Target Platform**: Oracle Cloud Infrastructure (OCI) Always Free — Ampere A1 ARM64 VM (`VM.Standard.A1.Flex`: 2 OCPUs, 12 GB RAM, up to 200 GB combined block storage)  
**Target Monthly Budget**: **\$0.00 / month** (strictly zero paid services, zero trial-credit dependency)  
**Audit Mode**: Read-Only Compatibility Audit & Architecture Blueprint (no source code, Compose files, or cloud resources modified)

---

## Executive Summary & Final Feasibility Verdict

**Final Feasibility Verdict: `FEASIBLE (WITH MINOR DOCKERFILE/PROXY ADJUSTMENTS)`**

PeopleCore Enterprise HRMS is **exceptionally well-suited** for an OCI Always Free Ampere A1 ARM64 VM (2 OCPUs, 12 GB RAM, 200 GB storage):
1. **Measured Footprint**: Live `docker stats` profiling of all 8 running PeopleCore containers measured **426.4 MiB total RAM** (~0.42 GiB) and **< 1.5% combined idle CPU** — leaving **> 9.5 GB of RAM headroom** even under peak multi-user load and on-VM Next.js builds.
2. **Clean ARM64 Stack**: Neither Python service depends on `numpy`, `pandas`, or `scikit-learn`; all Node.js 22, Next.js 15 SWC, Prisma 5.22 (`linux-musl-arm64-openssl-3.0.x`), PostgreSQL 16 (`pgvector`), Redis 7, and Python 3.13 wheels (`fastapi`, `pydantic`, `uvicorn`, `psycopg[binary]`) natively support `linux/arm64`.
3. **Zero-Cost Stable HTTPS**: Using OCI's Always Free static public IPv4 + a free permanent subdomain (**DuckDNS** `<name>.duckdns.org` or **sslip.io** `<ip-dashed>.sslip.io`) + **Caddy 2** (`caddy:2-alpine`, official ARM64) provides automatic Let's Encrypt TLS 1.2/1.3 HTTPS for **\$0/month** without purchasing a domain.

---

## 1. ARM64 Compatibility Matrix

| Component | Current Image / Package | ARM64 Status | Notes & Required Modifications |
|---|---|---|---|
| **Node.js Runtime** (`api`, `worker`, `web`) | `node:22-alpine` | **Compatible** | Official Docker multi-arch image (`linux/arm64/v8`). |
| **Next.js 15 Standalone** (`web`) | `next@15.5.x` on `node:22-alpine` | **Compatible** | Official `@next/swc-linux-arm64-musl` binary installs automatically on ARM64 Alpine. `HOSTNAME=0.0.0.0` + `127.0.0.1:3000/login` healthcheck already fixed. |
| **Prisma 5.22 ORM** (`api`, `worker`) | `@prisma/client@5.22.0` + `openssl` | **Compatible** | Official `linux-musl-arm64-openssl-3.0.x` engines ship with Prisma 5.22. `apk add --no-cache openssl` is already present in `Dockerfile.api`. Native build on ARM64 auto-selects the ARM64 musl engine. |
| **Express API Healthcheck** (`Dockerfile.api`) | `wget -qO- http://localhost:4000/health` | **Compatible with modifications** | Change `localhost` → `127.0.0.1` to prevent Alpine IPv6 `::1` loopback probe issues (same pattern fixed in `Dockerfile.web`). |
| **PostgreSQL 16 + pgvector** | `pgvector/pgvector:pg16` | **Compatible** | Official multi-arch image (`linux/amd64`, `linux/arm64`). |
| **Redis 7** | `redis:7-alpine` | **Compatible** | Official multi-arch image (`linux/amd64`, `linux/arm64`) with `--appendonly yes`. |
| **Python 3.13 Base** (`payroll-engine`, `workforce-analytics`) | `python:3.13-slim` | **Compatible** | Official Debian Bookworm multi-arch image (`linux/arm64`). |
| **Payroll Engine Deps** | `fastapi==0.115.6`, `uvicorn[standard]==0.34.0`, `pydantic==2.10.4`, `httpx==0.28.1`, `pytest==8.3.4` | **Compatible** | Zero `numpy`/`pandas`/`scikit-learn` deps; native `manylinux_2_17_aarch64` wheels exist for `pydantic-core`, `uvloop`, `httptools`. |
| **Workforce Analytics Deps** | Same 5 + `psycopg[binary]==3.2.3` | **Compatible** | `psycopg-binary==3.2.3` publishes official `manylinux_2_17_aarch64` wheels for Python 3.13. No C compiler needed. |
| **MinIO Object Storage** | `pgsty/minio:latest` | **Not verified / Compatible with modifications** | `pgsty/minio:latest` ARM64 manifest was not verified; `quay.io/minio/minio:latest` is official multi-arch `linux/arm64`. **Recommendation**: Omit MinIO in zero-cost deployment (saves ~99 MiB RAM) because `documents.routes.ts` currently persists uploads to `doc_storage` local volume. |
| **Reverse Proxy & Auto-TLS** | `caddy:2-alpine` (recommended) or `nginx:1.27-alpine` | **Compatible** | Both are official multi-arch `linux/arm64`. Caddy 2 automates Let's Encrypt TLS + SSE streaming out of the box. |
| **x86-only Binaries** | Audited all Dockerfiles & `package.json`/`requirements.txt` | **None found** | Zero x86-only binaries or AMD64-locked dependencies exist in the runtime stack. |

---

## 2. Resource Profiling (Empirical Measurements & Safe Limits)

Measured live via `docker stats --no-stream` on the running 8-container `peoplecore-batch4` stack (seeded with 106 employees, 600 attendance records, 30 payslips, post-integration & Playwright E2E tests):

| Service | Measured Idle/Post-Test RAM | Measured CPU | Estimated Peak RAM (Load) | Recommended `mem_limit` | Recommended `cpus` |
|---|---:|---:|---:|---:|---:|
| `peoplecore-postgres` | 54.60 MiB | 0.01% | 512–1,024 MiB | **1.5 GiB** | `0.75` |
| `peoplecore-api` | 77.45 MiB | 0.00% | 300–512 MiB | **768 MiB** | `0.60` |
| `peoplecore-web` | 60.69 MiB | 0.00% | 256–512 MiB | **768 MiB** | `0.50` |
| `peoplecore-payroll-engine` | 51.26 MiB | 0.20% | 150–300 MiB | **512 MiB** | `0.40` |
| `peoplecore-workforce-analytics` | 46.21 MiB | 0.19% | 150–300 MiB | **512 MiB** | `0.40` |
| `peoplecore-worker` | 30.50 MiB | 0.33% | 128–256 MiB | **384 MiB** | `0.25` |
| `peoplecore-redis` | 6.60 MiB | 0.51% | 64–128 MiB | **256 MiB** | `0.20` |
| `caddy` (Auto-TLS Proxy) | ~25 MiB (est.) | <0.1% | 64–128 MiB | **256 MiB** | `0.25` |
| `peoplecore-minio` *(optional)* | 99.05 MiB | 0.09% | 256–512 MiB | **512 MiB** *(omit if unused)* | `0.25` |
| **Total (8 services + Caddy, w/o MinIO)** | **~352 MiB** | **~1.3%** | **~1.6–2.9 GiB** | **4.9 GiB sum of caps** | Fits easily in **2 OCPUs / 12 GB RAM** |
| **Total (All 9 incl. MinIO)** | **~451 MiB** | **~1.4%** | **~1.9–3.4 GiB** | **5.4 GiB sum of caps** | Fits easily in **2 OCPUs / 12 GB RAM** |

**Largest Memory Consumers**:
1. `peoplecore-minio` (99 MiB idle — completely optional until S3 client is wired).
2. `peoplecore-api` (77 MiB idle) and `peoplecore-web` (61 MiB idle).
3. `peoplecore-postgres` (55 MiB idle; scales with `shared_buffers`, recommended `256MB` on 12 GB VM).
4. **Build-time spike**: `next build` peaks at ~1.5–2.2 GB RAM — easily absorbed by 12 GB RAM (+ 2 GB swap file as safety net).

---

## 3. Docker Optimization Opportunities (Future Implementation)

1. **`Dockerfile.api` Image Size Reduction**: Currently copies the entire `/app` directory (including `devDependencies`: `vitest`, `tsx`, `typescript`, `supertest`, `@types/*`) into `runner`. Running `npm prune --omit=dev` in `builder` or copying only `dist/`, `node_modules` (prod), `prisma/`, `prompts/`, `agent/`, and `docs/api/` reduces final image size by ~40–55%.
2. **Python Dockerfiles (`Dockerfile.payroll`, `Dockerfile.analytics`)**: Split `requirements.txt` from `pytest==8.3.4` (dev-only) and add `--workers 1 --limit-concurrency 50` to `uvicorn` for predictable memory on 2 OCPUs.
3. **Healthcheck IPv4 Consistency**: Update `Dockerfile.api` `HEALTHCHECK` (`localhost` → `127.0.0.1:4000/health`) and Python Dockerfiles (`localhost` → `127.0.0.1:8001/health`, `127.0.0.1:8002/health`).
4. **Startup Ordering**: Change `api.depends_on` for `payroll-engine` and `workforce-analytics` from `service_started` to `service_healthy` so `/ready` is green immediately on first request.
5. **Memory Tuning**: Set `NODE_OPTIONS=--max-old-space-size=512` on `api` and `web`, and `256` on `worker`; configure Redis `--maxmemory 192mb --maxmemory-policy noeviction` (required by BullMQ so job keys are never evicted!).

---

## 4. Storage Architecture (Persistent Across Restarts & Reboots)

OCI Always Free includes **200 GB combined block storage** (Boot Volume + Block Volumes).
- **Boot Volume (Ubuntu 24.04 LTS ARM64)**: `50 GB` (OS, Docker Engine, container images, swap).
- **Attached Persistent Data Block Volume (`/mnt/peoplecore-data`)**: `100 GB` (Total = `150 GB`, safely under the `200 GB` Always Free ceiling with `50 GB` unused margin).
- **Mount Strategy**: Mount via `/etc/fstab` using UUID with `defaults,_netdev,nofail` so data survives VM reboots and OS reinstalls.
- **Directory Layout on `/mnt/peoplecore-data`**:
  - `/mnt/peoplecore-data/postgres` → PostgreSQL 16 data (`/var/lib/postgresql/data`)
  - `/mnt/peoplecore-data/redis` → Redis 7 AOF persistence (`/data`)
  - `/mnt/peoplecore-data/documents` → Uploaded employee documents (`/app/storage/documents`)
  - `/mnt/peoplecore-data/caddy` → Caddy Let's Encrypt TLS certificates (`/data`)
  - `/mnt/peoplecore-data/backups` → Compressed nightly `pg_dump` archives (7-day local retention)
  - `/mnt/peoplecore-data/minio` *(only if MinIO enabled)* → MinIO object store (`/data`)

---

## 5. Zero-Cost Public HTTPS Access Options

| Approach | Cost | URL Stability | HTTPS Quality | Pros & Cons |
|---|---:|---|---|---|
| **Option A (Recommended): OCI Public IPv4 + DuckDNS (`<app>.duckdns.org`) + Caddy 2** | **\$0** | **Permanent & Stable** | Real Let's Encrypt TLS 1.2/1.3 (auto-renewed) | Free forever; clean human-readable URL (`https://peoplecore-hrms.duckdns.org`); automatic HTTP→HTTPS redirect; full SSE support; requires opening ports `80` & `443` in OCI Security List + UFW. |
| **Option B: OCI Public IPv4 + `sslip.io` (`<ip-dashed>.sslip.io`) + Caddy 2** | **\$0** | **Permanent (tied to OCI Reserved IP)** | Real Let's Encrypt TLS 1.2/1.3 | Zero signup / zero third-party account; works immediately with OCI Always Free Reserved IPv4; slightly less pretty hostname (e.g., `https://129-154-xx-yy.sslip.io`). |
| **Option C: Cloudflare Quick Tunnel (`cloudflared tunnel --url ...`)** | **\$0** | **Temporary / Ephemeral** | Cloudflare Edge TLS | Zero inbound firewall ports needed (`80`/`443` closed); **HOWEVER URL changes on every container/VM restart** (`*.trycloudflare.com`), breaking `CORS_ORIGIN` and `NEXT_PUBLIC_API_URL` unless rebuilt. Suitable only for ad-hoc demos. |
| **Option D: Cloudflare Named Tunnel (Permanent)** | **~\$10/yr** | Permanent | Cloudflare Edge TLS | Requires owning a custom domain on Cloudflare DNS — **excluded** under strict \$0 budget unless user already owns a domain. |

**Recommended Choice**: **Option A (DuckDNS + Caddy 2)** with **Option B (`sslip.io` + Caddy 2)** as instant zero-account fallback.

---

## 6. Proposed Zero-Cost ARM64 Deployment Architecture & Compose Blueprint

```mermaid
flowchart LR
  User["Browser (HTTPS 443)"] --> Caddy["Caddy 2 (Auto-TLS)\nPublic: 80, 443"]
  Caddy -->|"/"| Web["Next.js Web (3000)\npeoplecore_public"]
  Caddy -->|"/api/*"| API["Express API (4000)\npublic + internal"]
  API --> PG["PostgreSQL 16 + pgvector (5432)\ninternal"]
  API --> Redis["Redis 7 AOF (6379)\ninternal"]
  API --> Payroll["FastAPI Payroll (8001)\ninternal"]
  API --> Analytics["FastAPI Analytics (8002)\ninternal"]
  Worker["BullMQ Worker\ninternal"] --> PG
  Worker --> Redis
```

### Proposed `docker-compose.oci-arm64.yml` (Blueprint Only — Existing `docker-compose.yml` Unchanged)

```yaml
services:
  caddy:
    image: caddy:2-alpine
    container_name: peoplecore-caddy
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    environment:
      APP_DOMAIN: ${APP_DOMAIN}
    volumes:
      - ./infrastructure/caddy/Caddyfile:/etc/caddy/Caddyfile:ro
      - /mnt/peoplecore-data/caddy:/data
    depends_on:
      web: { condition: service_healthy }
      api: { condition: service_healthy }
    networks: [public]
    deploy:
      resources:
        limits: { cpus: "0.25", memory: 256M }

  postgres:
    image: pgvector/pgvector:pg16
    container_name: peoplecore-postgres
    restart: unless-stopped
    command: ["postgres", "-c", "shared_buffers=256MB", "-c", "max_connections=100"]
    environment:
      POSTGRES_USER: ${POSTGRES_USER}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
      POSTGRES_DB: ${POSTGRES_DB}
    volumes:
      - /mnt/peoplecore-data/postgres:/var/lib/postgresql/data
      - ./infrastructure/docker/init-pgvector.sql:/docker-entrypoint-initdb.d/01-pgvector.sql:ro
    networks: [internal]
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ${POSTGRES_USER} -d ${POSTGRES_DB}"]
      interval: 10s
      timeout: 5s
      retries: 5
    deploy:
      resources:
        limits: { cpus: "0.75", memory: 1536M }

  redis:
    image: redis:7-alpine
    container_name: peoplecore-redis
    restart: unless-stopped
    command: ["redis-server", "--appendonly", "yes", "--maxmemory", "192mb", "--maxmemory-policy", "noeviction"]
    volumes:
      - /mnt/peoplecore-data/redis:/data
    networks: [internal]
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      timeout: 5s
      retries: 5
    deploy:
      resources:
        limits: { cpus: "0.20", memory: 256M }

  payroll-engine:
    build: { context: ., dockerfile: infrastructure/docker/Dockerfile.payroll }
    container_name: peoplecore-payroll-engine
    restart: unless-stopped
    environment:
      INTERNAL_SERVICE_TOKEN: ${INTERNAL_SERVICE_TOKEN}
    networks: [internal]
    healthcheck:
      test: ["CMD", "python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8001/health')"]
      interval: 15s
      timeout: 5s
      retries: 3
    deploy:
      resources:
        limits: { cpus: "0.40", memory: 512M }

  workforce-analytics:
    build: { context: ., dockerfile: infrastructure/docker/Dockerfile.analytics }
    container_name: peoplecore-workforce-analytics
    restart: unless-stopped
    environment:
      INTERNAL_SERVICE_TOKEN: ${INTERNAL_SERVICE_TOKEN}
      AI_PROVIDER: ${AI_PROVIDER:-mock}
      AI_MODEL: ${AI_MODEL:-peoplecore-mock-v1}
    networks: [internal]
    healthcheck:
      test: ["CMD", "python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8002/health')"]
      interval: 15s
      timeout: 5s
      retries: 3
    deploy:
      resources:
        limits: { cpus: "0.40", memory: 512M }

  api:
    build: { context: ., dockerfile: infrastructure/docker/Dockerfile.api }
    container_name: peoplecore-api
    restart: unless-stopped
    depends_on:
      postgres: { condition: service_healthy }
      redis: { condition: service_healthy }
      payroll-engine: { condition: service_healthy }
      workforce-analytics: { condition: service_healthy }
    environment:
      NODE_ENV: production
      NODE_OPTIONS: "--max-old-space-size=512"
      API_PORT: 4000
      DATABASE_URL: postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB}?schema=public
      REDIS_URL: redis://redis:6379
      REDIS_ENABLED: "true"
      CORS_ORIGIN: https://${APP_DOMAIN}
      JWT_ACCESS_SECRET: ${JWT_ACCESS_SECRET}
      JWT_REFRESH_SECRET: ${JWT_REFRESH_SECRET}
      INTERNAL_SERVICE_TOKEN: ${INTERNAL_SERVICE_TOKEN}
      PAYROLL_ENGINE_URL: http://payroll-engine:8001
      ANALYTICS_SERVICE_URL: http://workforce-analytics:8002
      AI_ENABLED: "true"
      AI_PROVIDER: ${AI_PROVIDER:-mock}
      AI_MODEL: ${AI_MODEL:-peoplecore-mock-v1}
    volumes:
      - /mnt/peoplecore-data/documents:/app/storage/documents
    networks: [internal, public]
    healthcheck:
      test: ["CMD-SHELL", "wget -qO- http://127.0.0.1:4000/health > /dev/null || exit 1"]
      interval: 15s
      timeout: 5s
      retries: 3
    deploy:
      resources:
        limits: { cpus: "0.60", memory: 768M }

  worker:
    build: { context: ., dockerfile: infrastructure/docker/Dockerfile.api }
    container_name: peoplecore-worker
    restart: unless-stopped
    command: ["node", "services/api/dist/worker.js"]
    depends_on:
      postgres: { condition: service_healthy }
      redis: { condition: service_healthy }
    environment:
      NODE_ENV: production
      NODE_OPTIONS: "--max-old-space-size=256"
      DATABASE_URL: postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB}?schema=public
      REDIS_URL: redis://redis:6379
      REDIS_ENABLED: "true"
      JWT_ACCESS_SECRET: ${JWT_ACCESS_SECRET}
      JWT_REFRESH_SECRET: ${JWT_REFRESH_SECRET}
      INTERNAL_SERVICE_TOKEN: ${INTERNAL_SERVICE_TOKEN}
    networks: [internal]
    healthcheck:
      test: ["CMD-SHELL", "pgrep -f 'worker.js' > /dev/null || exit 1"]
      interval: 15s
      timeout: 5s
      retries: 3
    deploy:
      resources:
        limits: { cpus: "0.25", memory: 384M }

  web:
    build:
      context: .
      dockerfile: infrastructure/docker/Dockerfile.web
      args:
        NEXT_PUBLIC_API_URL: https://${APP_DOMAIN}/api/v1
    container_name: peoplecore-web
    restart: unless-stopped
    depends_on:
      api: { condition: service_healthy }
    environment:
      HOSTNAME: "0.0.0.0"
      PORT: "3000"
      NODE_OPTIONS: "--max-old-space-size=512"
    networks: [public]
    healthcheck:
      test: ["CMD-SHELL", "wget -qO- http://127.0.0.1:3000/login > /dev/null || exit 1"]
      interval: 15s
      timeout: 5s
      retries: 3
    deploy:
      resources:
        limits: { cpus: "0.50", memory: 768M }

networks:
  internal:
    internal: true
  public:
```

### Companion `Caddyfile` (Auto-TLS + SSE Streaming Support)
```caddyfile
{$APP_DOMAIN} {
  encode zstd gzip
  header {
    Strict-Transport-Security "max-age=31536000; includeSubDomains"
    X-Frame-Options "DENY"
    X-Content-Type-Options "nosniff"
    Referrer-Policy "strict-origin-when-cross-origin"
  }
  handle /api/* {
    reverse_proxy api:4000 {
      flush_interval -1
    }
  }
  handle {
    reverse_proxy web:3000
  }
}
```
*(Note: `flush_interval -1` ensures zero-buffering SSE streaming for `/api/v1/ai/chat`.)*

---

## 7. Security Considerations & Zero-Cost Backup Approach

- **Network Isolation**: `internal: true` on Docker network prevents `postgres`, `redis`, `payroll-engine`, `workforce-analytics`, and `worker` from ever being reached from outside. OCI VCN Security List + VM `iptables`/`ufw` allow **only** TCP `22` (SSH key-only), `80`, and `443`.
- **Secrets**: Generate unique 64-char hex secrets (`openssl rand -hex 32`) in `chmod 600 .env`; never use default dev secrets (`env.ts` enforces fail-fast in `NODE_ENV=production`).
- **Zero-Cost Backups**:
  - Daily cron job running `infrastructure/scripts/backup.sh` writing gzipped `pg_dump` to `/mnt/peoplecore-data/backups/` (7-day rolling retention).
  - Off-VM zero-cost copy: Sync encrypted backups (`age` or `gpg`) to **OCI Always Free Object Storage (20 GB free)** via OCI CLI (`oci os object put`) — keeping total storage strictly under 20 GB = **\$0.00/mo**.

---

## 8. Zero-Cost Audit — Hidden Charges, Limits & Reclamation Risks

| Item | Monthly Cost | Hidden Charge / Risk Assessment |
|---|---:|---|
| OCI Ampere A1 VM (2 OCPUs, 12 GB RAM) | **\$0.00** | Always Free allows up to **4 OCPUs / 24 GB RAM** total across A1 instances; 2 OCPUs / 12 GB is 50% of allowance. |
| OCI Block Storage (50 GB boot + 100 GB data) | **\$0.00** | Always Free allows **200 GB combined**; staying at 150 GB avoids overage charges (~\$0.0255/GB above 200 GB). |
| OCI Reserved Public IPv4 + 10 TB Egress | **\$0.00** | Always Free includes 10 TB/month outbound transfer and ephemeral/reserved public IP on free VMs. |
| OCI Object Storage (encrypted DB backups) | **\$0.00** | Always Free includes **20 GB Standard + 20 GB Archive**; lifecycle rule deletes backups >14 days to stay <1 GB. |
| DuckDNS / `sslip.io` + Let's Encrypt (Caddy) | **\$0.00** | Permanently free; no credit card required. |
| AI Provider (`mock`) & Email/Calendar (`mock`) | **\$0.00** | Deterministic mock providers require zero paid API keys. |
| **Credit Card Requirement** | **\$0.00** | OCI requires a valid credit/debit card for signup identity verification (temporary ~\$1 auth hold refunded automatically). |
| **Risk 1: "Out of Host Capacity"** | Blocker Risk | Free-tier A1 shapes are frequently out of capacity in popular OCI regions. **Mitigation**: Try all Availability Domains, choose a less-congested home region at signup, or upgrade account to **Pay-As-You-Go (PAYG)** while keeping usage strictly within Always Free limits + setting a **\$1 OCI Budget Alert**. |
| **Risk 2: Idle Instance Reclamation** | Availability Risk | OCI Free Tier reclaims VMs if 95th-percentile CPU, RAM, and network are all <20% for 7 consecutive days (does NOT apply to PAYG accounts staying in Always Free). |
| **Risk 3: Accidental Paid Services** | Billing Risk | Never provision an OCI Managed Load Balancer (beyond 10 Mbps free), Autonomous DB beyond 2 free instances, or >200 GB block storage. |

---

## 9. Exact Deployment Steps (When Approved)

1. Provision OCI Always Free Ubuntu 24.04 LTS **ARM64** (`VM.Standard.A1.Flex`, 2 OCPUs, 12 GB RAM, 50 GB boot) + attach 100 GB Block Volume; assign static public IPv4; open VCN ingress for TCP `22`, `80`, `443` only.
2. SSH into VM, format & mount the 100 GB volume at `/mnt/peoplecore-data` via `/etc/fstab` UUID, create 2 GB swap file, install Docker Engine + Compose v2, and configure `ufw` (`22`, `80`, `443`).
3. Register `<your-name>.duckdns.org` pointing to the VM's public IPv4 (or use `<ip-dashed>.sslip.io`).
4. Clone PeopleCore repository, create `chmod 600 .env` with generated 64-char secrets and `APP_DOMAIN=<your-name>.duckdns.org`.
5. Start stateful services first (`postgres`, `redis`), build ARM64 images natively (`docker compose -f docker-compose.oci-arm64.yml build`), run `prisma migrate deploy`, optionally run `prisma/seed.ts` for demo data, and bring up the full stack (`up -d`).
6. Verify `https://<APP_DOMAIN>/login` (`200 OK`, valid Let's Encrypt cert), `https://<APP_DOMAIN>/api/v1/ready` (`200 OK`), all containers `(healthy)`, and schedule nightly `backup.sh` + OCI Object Storage sync.

---

## 10. Potential Blockers

1. **OCI Home-Region Ampere A1 Capacity** (most common real-world blocker on OCI Free Tier).
2. **OCI Signup Card Verification** (some prepaid/virtual cards are rejected by Oracle's fraud check).
3. **Port 80/443 Blocked by Default Ubuntu `iptables` on OCI**: OCI Ubuntu images ship with restrictive default `iptables` rules even after opening VCN Security Lists — must explicitly allow `80`/`443` in host firewall before Caddy ACME HTTP-01 challenge succeeds.
4. **If MinIO is later enabled**: Switch image from `pgsty/minio:latest` to official multi-arch `quay.io/minio/minio:latest` and wire S3 SDK in `documents.routes.ts`.


---

## 11. Implementation & Local Validation Addendum (2026-12-15)

### Configuration Artifacts Implemented
- Created dedicated production Compose file: `docker-compose.production.yml` (8 services: `caddy`, `web`, `api`, `worker`, `postgres`, `redis`, `payroll-engine`, `workforce-analytics`; unused MinIO omitted; `internal: true` network; explicit named volumes; fail-fast `${VAR:?...}` secrets; `127.0.0.1` healthchecks; resource limits within 2 OCPUs / 12 GB RAM). Existing local `docker-compose.yml` was preserved untouched.
- Created `infrastructure/caddy/Caddyfile` with placeholder `peoplecore.example.duckdns.org`, automatic Let's Encrypt TLS, SSE `flush_interval -1` + `120s` timeouts for `/api/v1/ai/chat`, `/metrics` blocked (`403`), and security headers.
- Created `.env.production.example` and added `.env.production` + `backups/` to `.gitignore`.
- Hardened `HEALTHCHECK` probes to `127.0.0.1` in `Dockerfile.api`, `Dockerfile.payroll`, and `Dockerfile.analytics`.
- Created encrypted backup & restore scripts: `infrastructure/scripts/backup-oci.sh` and `infrastructure/scripts/restore-verify.sh`.
- Created complete deployment runbook: `docs/deployment/OCI_ALWAYS_FREE_DEPLOYMENT.md`.

### Local Validation Evidence
1. **Production Compose Config**: `docker compose --env-file .env.production.example -f docker-compose.production.yml config -q` → **PASS (exit 0)**.
2. **Fail-Fast Secret Enforcement**: `docker compose -f docker-compose.production.yml config -q` without env vars → **PASS (exit 1, rejects missing `CORS_ORIGIN`, `POSTGRES_USER`, `INTERNAL_SERVICE_TOKEN`, etc.)**.
3. **Caddyfile Validation**: `caddy:2-alpine caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile` → **PASS (`Valid configuration`, zero cert issuance)**.
4. **ARM64 Multi-Arch Manifest Checks**: Verified `linux/arm64` manifest support for `node:22-alpine`, `python:3.13-slim`, `pgvector/pgvector:pg16`, `redis:7-alpine`, and `caddy:2-alpine` (static manifest check; native ARM64 execution pending OCI VM provisioning).
5. **Isolated Encrypted Backup & Restore Drill**: Dumped live `peoplecore_batch4` → `gzip -9` → `openssl enc -aes-256-cbc -salt -pbkdf2 -iter 100000` → `sha256sum -c` (`OK`) → decrypted & restored into disposable `peoplecore_restore_drill` → verified `48` app tables, `2` tenants, `106` employees, `2` payroll runs, `127` payslips → dropped only `peoplecore_restore_drill` (`peoplecore_batch4` untouched).
6. **Secret Scan**: `0` hits across all new production deployment files.
7. **Regression Suite & Existing Local Stack**: **67/67** baseline tests passing (`45` API Vitest + `4` Web RTL + `7` Payroll pytest + `11` Analytics/AI pytest), **0** TypeScript errors, and all **8/8** existing `peoplecore-*` containers remain `(healthy)`.

### Remaining Risks & Readiness Verdict
- **Remaining Risks**: Native ARM64 image build/run not yet executed on ARM64 hardware; remote OCI Object Storage upload not yet tested (no OCI account/credentials configured); browser token storage remains `localStorage` until the documented `HttpOnly` cookie migration is executed.
- **Final Readiness Verdict**: **`READY WITH CONDITIONS`** (ready for OCI VM provisioning and staging/demo deployment once OCI account, DNS `A` record, and `.env.production` secrets are provisioned on the VM).


---

## 12. Final Corrective Audit & Validation Addendum (2026-12-15)

### Corrections Applied
1. **OCI Always Free Quotas & Zero-PAYG Policy**: Corrected monthly compute quota to **3,000 OCPU-hours / 18,000 GB-hours** (4 OCPUs / 24 GB full-month equivalent; pure Always Free tenancies may cap at 1,500 OCPU-hours / 9,000 GB-hours = 2 OCPUs / 12 GB, which our 2 OCPUs / 12 GB VM fits cleanly). Removed PAYG as a recommendation; explicitly documented that budgets are alerts (not hard spending caps) and idle-instance reclamation is an accepted Always Free risk.
2. **Two-Network Topology (`docker-compose.production.yml`)**: Replaced `internal`/`public` with `peoplecore_internal` (`internal: true`, all 8 services) and `peoplecore_edge` (`bridge`, attached **only** to `caddy` for ports 80/443 and Let's Encrypt ACME). Verified via `docker compose config --format json`.
3. **Authenticated Backup Encryption (AEAD v2.0)**: Added `infrastructure/scripts/aead-crypto.mjs` (AES-256-GCM + scrypt) and upgraded `backup-oci.sh` / `restore-verify.sh` to support `age` X25519 ChaCha20-Poly1305 (`*.age`), AES-256-GCM (`*.gcm`), `.meta.json` versioned sidecars, `mktemp -d` (`chmod 700`) + `EXIT` cleanup, and legacy `*.enc` v1 backward compatibility.
4. **Caddyfile Formatting & SSE Verification**: Formatted `infrastructure/caddy/Caddyfile` (`caddy validate` → `Valid configuration`, **0 warnings**); verified live SSE streaming on `POST /api/v1/ai/chat` (`status: 200`, `text/event-stream`, 36 `data:` events, `"type":"done"`).
5. **Live AEAD v2.0 Tamper-Rejection & Restore Drill**: Verified 1-byte ciphertext tampering was rejected (`tamperRejected: true`) and valid `.gcm` decrypted and restored into disposable `peoplecore_aead_drill` (`48` app tables, `2` tenants, `106` employees, `2` payroll runs, `127` payslips) with zero residue on `peoplecore_batch4`.
6. **Final Verdict**: **`READY WITH CONDITIONS`** (ready for OCI Ampere A1 provisioning; native ARM64 execution and remote OCI Object Storage upload will be verified once the VM is provisioned).
