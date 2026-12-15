# Automated Test & Validation Results — PeopleCore

> **Execution Date**: 2026-12-15
> **Environment**: Windows (Node.js v22.13.0, npm 10.9.2, Python 3.13.1, Prisma 5.22.0)

## 1. Executed Validation Suites

| Suite | Command | Result |
| :--- | :--- | :--- |
| **Prisma Schema Validation & Client Generation** | `npx prisma validate && npx prisma generate` | **PASSED** (`schema.prisma is valid`) |
| **TypeScript Typecheck (Monorepo)** | `npm run typecheck` (`shared-types`, `api`, `web`) | **PASSED** (0 errors) |
| **Backend & Shared-Types Build** | `tsc` on `@peoplecore/shared-types` & `@peoplecore/api` | **PASSED** (0 errors) |
| **Express API & Security Suite** | `npm run test:api` (`Vitest` + `Supertest`) | **17 / 17 PASSED** (2 files) |
| **Next.js Frontend Suite** | `npm run test:web` (`Vitest` + RTL) | **2 / 2 PASSED** (1 file) |
| **FastAPI Decimal Payroll Engine** | `pytest services/payroll-engine/tests -v` | **5 / 5 PASSED** (0.81s) |
| **FastAPI Workforce Analytics, Pipeline & AI Golden Eval** | `pytest services/workforce-analytics/tests -v` | **6 / 6 PASSED** (0.70s) |
| **Total Executed Automated Tests** | All local unit, API, security, payroll, analytics & AI eval suites | **30 / 30 PASSED** |

## 2. Environment Constraints Encountered
- **Host Disk Space**: Host drive `C:` had ~2 MB free after dependency installation, preventing `next build` from writing `.next/` bundle artifacts to disk (TypeScript typecheck for `apps/web` passed with 0 errors). Freeing ~500 MB on `C:` allows `npm run build:web` to complete.
- **Docker / Live DB / Playwright E2E**: Docker named pipe is restricted inside the sandbox; `docker compose up -d --build`, `prisma db push`, `npm run prisma:seed`, and `npm run test:e2e` are ready to execute on the host once Docker Desktop is active and disk space is available.
