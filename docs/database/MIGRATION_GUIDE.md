# Database Migration & Git Governance Guide

## 1. Initial Prisma Migration
- Generated non-destructively from `prisma/schema.prisma` using `npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script`.
- Stored in [prisma/migrations/20261215000000_init/migration.sql](file:///c:/Users/LENOVO/OneDrive/Desktop/Tanaya%20solutions/PeopleCore/prisma/migrations/20261215000000_init/migration.sql) with [migration_lock.toml](file:///c:/Users/LENOVO/OneDrive/Desktop/Tanaya%20solutions/PeopleCore/prisma/migrations/migration_lock.toml).
- Verified to contain **zero destructive statements** (`DROP TABLE`, `TRUNCATE`, `DELETE FROM`).

## 2. Safe Local / Staging Application Workflow
```bash
# 1. Verify target DATABASE_URL points strictly to a local/staging database
# 2. Apply migrations (non-destructive)
npx prisma migrate deploy --schema=prisma/schema.prisma
# 3. Seed deterministic synthetic dataset (105 employees, 5 roles, 2 tenants)
npm run prisma:seed
```

## 3. Git Repository Governance
- Local Git repository initialized (`git init`) with `.gitignore` excluding `.env*`, `*.pem`, `*.key`, `node_modules/`, `.next/`, `dist/`, `storage/`, `logs/`, and coverage reports.
- `.github/CODEOWNERS` enforces peer review on payroll, security, database migrations, and AI prompts/agents.
- No automatic commits or remote pushes are performed by automation.
