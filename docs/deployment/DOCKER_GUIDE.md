# Docker & Containerization Guide — PeopleCore

## 1. Containerized Services (`docker-compose.yml`)
- `web`: Multi-stage Next.js 15 standalone build running as non-root `peoplecore` user.
- `api` & `worker`: Multi-stage Node 22 Alpine build with Prisma client running as non-root `peoplecore` user.
- `payroll-engine`: Python 3.13-slim FastAPI Decimal service running as non-root UID 10001.
- `workforce-analytics`: Python 3.13-slim FastAPI Analytics & AI service running as non-root UID 10001.
- `postgres`: `pgvector/pgvector:pg16` with healthcheck, persistent volume `pg_data`, and `init-pgvector.sql`.
- `redis`: `redis:7-alpine` with AOF persistence and healthcheck.
- `minio`: S3-compatible object storage on internal network.

## 2. Commands
```bash
# Validate Compose configuration
docker compose config

# Build and start full stack
docker compose up -d --build

# Run migrations and seed inside api container
docker compose exec api npx prisma db push --schema=prisma/schema.prisma
docker compose exec api npx tsx prisma/seed.ts

# Disable AI cleanly without breaking core HRMS
AI_ENABLED=false docker compose up -d api
```
