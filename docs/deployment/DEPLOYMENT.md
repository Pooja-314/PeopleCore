# Secure Production Deployment Guide — PeopleCore

## 1. Deployment Topology
```mermaid
flowchart TB
    DNS[HTTPS / TLS 1.3 Domain] --> NGINX[Nginx Reverse Proxy :443]
    NGINX --> WEB[Next.js Web Container :3000]
    NGINX --> API[Express Core API :4000]
    subgraph PrivateNetwork["Isolated Internal Docker Network (No Public Exposure)"]
        API --> PG[(PostgreSQL 16 + pgvector)]
        API --> RD[(Redis 7)]
        API --> PE[FastAPI Payroll Engine :8001]
        API --> WA[FastAPI Analytics & AI :8002]
        API --> MINIO[(MinIO Object Storage)]
        WK[BullMQ Worker] --> RD
        WK --> PG
    end
```

## 2. Security Hardening Checklist
1. **HTTPS & HSTS**: Configured in `infrastructure/nginx/nginx.conf` (redirects HTTP -> HTTPS, TLSv1.2/1.3, HSTS, `X-Frame-Options: DENY`, `nosniff`).
2. **Private Database**: `postgres`, `redis`, `minio`, `payroll-engine`, and `workforce-analytics` attach exclusively to the `internal: true` Docker network with zero host port bindings.
3. **Secrets Isolation**: Inject `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `DATABASE_URL`, `INTERNAL_SERVICE_TOKEN`, and `AI_API_KEY` via host secrets manager or CI environment secrets—never baked into Docker images.
4. **Observability**: Prometheus scrapes `/metrics` from API, Payroll Engine, and Analytics services (`infrastructure/monitoring/prometheus.yml` + `alerts.yml`).
