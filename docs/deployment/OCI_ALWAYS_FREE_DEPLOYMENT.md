# PeopleCore Enterprise HRMS — OCI Always Free ARM64 Deployment Guide

**Target Infrastructure**: Oracle Cloud Infrastructure (OCI) Always Free — Ampere A1 ARM64 (`VM.Standard.A1.Flex`: 2 OCPUs, 12 GB RAM, 150 GB allocated block storage)  
**Target Cost**: **₹0 / month (\$0.00 / month)** — strictly Always Free eligibility (PAYG is **not** part of this strategy)  
**Compose File**: `docker-compose.production.yml` (separate from local `docker-compose.yml`)

---

## 1. Architecture Overview (Two-Network Isolation)

PeopleCore deploys as an 8-container Docker Compose stack behind **Caddy 2** (automatic Let's Encrypt TLS 1.2/1.3).

```mermaid
flowchart LR
  User["Browser (HTTPS 443)"] --> Caddy["Caddy 2 (Auto-TLS)\nEdge: ports 80, 443"]
  LE["Let's Encrypt ACME"] -.->|"Cert Issuance / Renewal\n(peoplecore_edge)"| Caddy

  subgraph EDGE["peoplecore_edge (outbound-enabled)"]
    Caddy
  end

  subgraph INT["peoplecore_internal (internal: true — no direct external access)"]
    Caddy -->|"/api/v1/ai/chat (SSE, flush_interval -1)"| API["Express API (4000)"]
    Caddy -->|"/api/*, /health, /ready"| API
    Caddy -->|"/* (Next.js App Router)"| Web["Next.js Web (3000)"]
    API --> PG["PostgreSQL 16 + pgvector (5432)"]
    API --> Redis["Redis 7 AOF (6379)"]
    API --> Payroll["FastAPI Payroll (8001)"]
    API --> Analytics["FastAPI Analytics (8002)"]
    Worker["BullMQ Worker"] --> PG
    Worker --> Redis
  end

  HostCron["Host VM Cron (backup-oci.sh)\nAEAD v2.0 Encrypted"] -.->|"Offsite Upload Only"| OCI["OCI Object Storage\n(Always Free)"]
```

## 2. Service Topology & Network Membership

- **`peoplecore_internal` (`internal: true`)**: Private bridge network with zero direct external ingress or outbound internet access. Members: `caddy`, `web`, `api`, `worker`, `postgres`, `redis`, `payroll-engine`, `workforce-analytics`.
- **`peoplecore_edge` (`driver: bridge`)**: Outbound-enabled network attached **ONLY** to `caddy`. Caddy publishes ports `80` and `443`, reaches Let's Encrypt ACME servers for TLS issuance/renewal, and proxies traffic to `web:3000` and `api:4000` over `peoplecore_internal`.
- **Zero Public Database/Internal Ports**: `postgres`, `redis`, `payroll-engine`, `workforce-analytics`, `worker`, `api`, and `web` publish zero host ports.
- **MinIO Omission**: Source inspection confirmed zero active MinIO usage in `services/api/src/` and `apps/web/src/`; uploads use the persistent `doc_storage` named volume. (Future MinIO migration: add `quay.io/minio/minio:latest`, wire `STORAGE_ADAPTER=minio`, mirror `/app/storage/documents/<tenantId>/*` into a private bucket, verify SHA-256 against `EmployeeDocument.checksum`, then cut over.)

## 3. External Connectivity Matrix (Source-Verified)

| Dependency | Service / Component | Classification | Outbound Access Needed |
|---|---|---|---|
| Let's Encrypt ACME (`acme-v02.api.letsencrypt.org`) | `caddy` (`peoplecore_edge`) | **Required only during certificate renewal** | HTTPS 443 outbound + HTTP 80 inbound for HTTP-01 challenge |
| OCI Object Storage API | Host VM cron (`backup-oci.sh`) | **Required only during backup** | Host VM HTTPS 443 outbound (containers need none) |
| DuckDNS Update API (if using ephemeral IP) | Host VM cron (optional) | **Optional** | Host VM HTTPS 443 outbound |
| External AI / LLM (`AI_PROVIDER=openai_compatible`) | `api` (defaults to `mock`) | **Optional** | None in default `mock` mode; add `api` to `peoplecore_edge` only if enabled |
| SMTP Email (`EMAIL_ADAPTER=smtp`) | `api` / `worker` (defaults to `mock`) | **Optional** | None in default `mock` mode |
| Inbound Webhooks (`/api/v1/integrations/webhooks/*`) | `caddy` → `api` | **Optional** | Inbound only via Caddy HTTPS 443 |
| Normal Application Operation (`mock` adapters) | `web`, `api`, `worker`, `postgres`, `redis`, `payroll-engine`, `workforce-analytics` | **Required during normal operation** | **None** — 100% self-contained on `peoplecore_internal` |

## 4. Corrected OCI Always Free Quotas & Policy

Per official Oracle Cloud Infrastructure documentation (`docs.oracle.com`):
- **Ampere A1 Monthly Allowance**: Up to **3,000 OCPU-hours** and **18,000 GB-hours** per month free (equivalent to **4 OCPUs and 24 GB RAM** running continuously 24/7 for a full 744-hour month). Note that pure non-upgraded Always Free tenancies may be capped at **1,500 OCPU-hours and 9,000 GB-hours/month** (equivalent to **2 OCPUs and 12 GB RAM** continuously).
- **Our Proposed Instance**: **2 OCPUs and 12 GB RAM** (~1,488 OCPU-hours and ~8,928 GB-hours/month) — fits safely inside **both** the 1,500/9,000 and 3,000/18,000 monthly allowances.
- **No PAYG Strategy**: Upgrading to Pay-As-You-Go (PAYG) is **NOT** part of our zero-cost strategy. OCI Budgets are **alerts only, not hard spending caps**. This deployment must remain strictly within Always Free eligibility.
- **Idle-Instance Reclamation**: Oracle may reclaim idle Always Free compute instances if 95th-percentile CPU, memory, and network utilization all remain below 20% over 7 consecutive days. Under a strict ₹0 Always Free account, **idle-instance reclamation is an accepted operational risk** (mitigated by encrypted offsite backups and reproducible Docker Compose redeployment).

## 5. Cost & Billing Safety Audit (Target: ₹0 / month)

| Resource | Planned Allocation | Billing Classification | Notes & Verification |
|---|---|---|---|
| Compute (Ampere A1 ARM64) | 2 OCPUs, 12 GB RAM | **Confirmed Always Free eligible** | ~1,488 OCPU-hrs / 8,928 GB-hrs monthly; within Always Free monthly allowance |
| Boot Volume | 50 GB | **Confirmed Always Free eligible** | Counts toward 200 GB combined Block Volume allowance |
| Persistent Data Block Volume | 100 GB | **Confirmed Always Free eligible** | 50 + 100 = 150 GB total (<= 200 GB free; overage above 200 GB is billable) |
| Object Storage (Encrypted Backups) | < 1 GB (14-day retention) | **Free within documented limits** | Always Free includes 20 GB Standard + 20 GB Archive and 50,000 API requests/mo |
| Public IPv4 (Ephemeral or Reserved) | 1 IPv4 attached to VM | **Free within documented limits** | OCI provides ephemeral & reserved public IPv4 addresses at \$0 within tenancy quotas; verify on account console |
| Outbound Data Transfer (Egress) | < 100 GB / month | **Free within documented limits** | 10 TB/month outbound egress is Always Free |
| DNS (DuckDNS or `sslip.io`) | 1 free subdomain | **Free within documented limits** | Third-party free service; no paid domain required |
| TLS Certificates (Let's Encrypt via Caddy) | Automatic ACME | **Free within documented limits** | Subject to Let's Encrypt rate limits (mitigated by persistent `caddy_data` volume) |
| Backups (Local + OCI CLI cron) | Nightly AEAD v2.0 | **Free within documented limits** | ~120 PUT requests/month (<< 50,000 free request quota) |
| Monitoring (`/health`, `/ready`, logs) | Self-hosted in stack | **Confirmed Always Free eligible** | No paid APM; OCI basic metrics are free; avoid paid OCI Monitoring/Logging overages |
| Account Verification / Limits | OCI Free Tier tenancy | **Requires account-level verification** | Card verification required at signup; region Ampere A1 host capacity is not guaranteed |

## 6. ARM64 Compatibility

- **Verified Multi-Arch Registry Manifests (`linux/arm64=True`)**: `node:22-alpine`, `python:3.13-slim`, `pgvector/pgvector:pg16`, `redis:7-alpine`, `caddy:2-alpine`.
- **Static Dependency Checks**: Next.js 15 (`@next/swc-linux-arm64-musl`), Prisma 5.22 (`linux-musl-arm64-openssl-3.0.x` + `openssl`), Python wheels (`fastapi`, `uvicorn[standard]`, `pydantic`, `httpx`, `psycopg[binary]==3.2.3`; zero `numpy`/`pandas`/`scikit-learn` or x86-only binaries).
- **Not Yet Verified**: Native ARM64 Docker build and runtime execution on an actual Ampere A1 host.

## 7. Authenticated Backup Encryption Design (Format v2.0)

Why we upgraded from `v1.0` (AES-256-CBC + separate SHA-256) to **Authenticated Encryption (AEAD) `v2.0`**:
- AES-256-CBC alone provides confidentiality, and a separate `.sha256` file detects accidental corruption, but an attacker who compromises backup storage could replace both the ciphertext and `.sha256` file or exploit CBC malleability.
- **Format `v2.0` (Authenticated Encryption)**:
  1. **Primary Recommended (`*.age` — `age` X25519 + ChaCha20-Poly1305 AEAD)**: Set `BACKUP_AGE_RECIPIENT="age1..."` on the OCI VM. The VM holds **only the public key** and never stores the decryption key; keep the private `age` identity key offline in a password manager.
  2. **Built-In Portable AEAD (`*.gcm` — AES-256-GCM + scrypt via `infrastructure/scripts/aead-crypto.mjs`)**: Zero external dependencies; random 16-byte salt, 12-byte IV, AAD header (`PCG2`), and 16-byte GCM authentication tag. Any 1-byte tampering immediately fails decryption before touching PostgreSQL.
  3. **Zero Plaintext Residue**: `backup-oci.sh` and `restore-verify.sh` use `mktemp -d` (`chmod 700`) with `trap cleanup EXIT` so plaintext dumps are wiped on both success and failure.
  4. **Versioned Metadata (`*.meta.json`) & v1 Compatibility**: Every v2.0 backup writes a `.meta.json` sidecar (`formatVersion`, `cipher`, `database`, `timestampUtc`, `sizeBytes`, `sha256`). `restore-verify.sh` auto-detects `*.age` (v2), `*.gcm` (v2), and legacy `*.enc` (v1 AES-256-CBC, with deprecation warning) so older backups remain restorable.
  5. **Key Recovery**: Store the `age` private key file (or `BACKUP_PASSPHRASE`) in at least two offline encrypted locations (e.g., Bitwarden/KeePass + offline USB) — **never** inside OCI Object Storage alongside backups.

## 8. Environment Variables, Secrets & Caddy SSE Routing

- Copy `.env.production.example` → `.env.production` (`chmod 600 .env.production`; gitignored).
- Generate distinct 64-char secrets with `openssl rand -hex 32` for `POSTGRES_PASSWORD`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `INTERNAL_SERVICE_TOKEN`.
- `infrastructure/caddy/Caddyfile` (validated with `0` warnings via `caddy validate`):
  - `/api/v1/ai/chat` → `api:4000` with `flush_interval -1` and `120s` read/write timeouts (verified live: `POST /api/v1/ai/chat` with `stream: true` returns `200`, `Content-Type: text/event-stream`, 36 streamed `data:` events, and `"type":"done"`).
  - `/api/*`, `/health`, `/ready` → `api:4000`; `/metrics` → `403 Forbidden`; `/*` → `web:3000`.

## 9. Deployment, Health, Backup, Restore & Rollback Commands

```bash
# Deploy on OCI VM (after DNS A record + TCP 80/443 firewall open)
docker compose --env-file .env.production -f docker-compose.production.yml up -d postgres redis
docker compose --env-file .env.production -f docker-compose.production.yml build
docker compose --env-file .env.production -f docker-compose.production.yml run --rm api npx prisma migrate deploy --schema=prisma/schema.prisma
docker compose --env-file .env.production -f docker-compose.production.yml up -d

# Verify
curl -fsS https://$APP_DOMAIN/health
curl -fsS https://$APP_DOMAIN/ready
curl -s -o /dev/null -w "%{http_code}\n" https://$APP_DOMAIN/metrics   # expect 403

# Restore drill (always specify explicit TARGET_DB)
TARGET_DB=peoplecore_restore_verify ./infrastructure/scripts/restore-verify.sh /mnt/peoplecore-data/backups/peoplecore_db_<ts>.sql.gz.gcm
```

## 10. Remaining Risks & Provisioning Prerequisites

1. **OCI Provisioning Prerequisites**: OCI Always Free tenancy, Ampere A1 capacity in chosen AD, 150 GB block storage (50 GB boot + 100 GB mounted at `/mnt/peoplecore-data`), free DuckDNS/`sslip.io` DNS record, TCP `80`/`443` opened in OCI VCN Security List + Ubuntu `iptables`.
2. **Native ARM64 Build/Run**: Must be verified directly on the provisioned Ampere A1 VM.
3. **Browser Token Storage (`SEC-01`, Medium)**: `apps/web/src/lib/api.ts` uses `localStorage`; migrate to `HttpOnly; Secure; SameSite` cookies + CSRF protection before broad multi-customer production.
