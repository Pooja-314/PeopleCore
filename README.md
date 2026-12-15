# PeopleCore — Enterprise HRMS & Agentic Workforce Platform

> **Project 07 — Enterprise HRMS | Employee Lifecycle | Attendance & Leave | Decimal Payroll | AI & Agentic Engineering**

PeopleCore is a full-stack, multi-tenant-ready enterprise Human Resource Management System built with **Next.js 15 (App Router)**, **Express.js + TypeScript**, **Prisma + PostgreSQL (pgvector-ready)**, **Redis + BullMQ**, and two independently deployable **Python 3 FastAPI** microservices (Decimal Payroll Engine & Workforce Analytics / AI Retrieval Service).

---

## 1. Architecture Overview

```mermaid
flowchart LR
    U[Browser / Enterprise Users] --> W[Next.js 15 App Router Web :3000]
    W -->|JWT + REST /api/v1| A[Express TypeScript Core API :4000]
    A --> PG[(PostgreSQL 16 + pgvector)]
    A --> RD[(Redis 7 + BullMQ)]
    RD --> WK[BullMQ Background Worker]
    A -->|Internal Token + Decimal Batch| PE[FastAPI Payroll Engine :8001]
    A -->|Analytics & AI Retrieval| WA[FastAPI Analytics & AI Service :8002]
    A --> ST[(Local / MinIO Document Storage)]
```

---

## 2. Prerequisites

- **Node.js** >= 22.x & **npm** >= 10.x
- **Python** >= 3.11 (verified on 3.13)
- **PostgreSQL** 16 (or `pgvector/pgvector:pg16` via Docker)
- **Redis** 7 (optional for local dev; API degrades gracefully to in-memory fallback when offline)
- **Docker & Docker Compose** (for full containerized stack)

---

## 3. Quick Start (Local Development)

### 3.1 Environment Configuration
```bash
cp .env.example .env
# Review .env — never commit real secrets
```

### 3.2 Install Dependencies
```bash
npm install
python -m pip install -r services/payroll-engine/requirements.txt -r services/workforce-analytics/requirements.txt
```

### 3.3 Database Setup & Synthetic Seed (105 Employees + 5 Roles + 2 Tenants)
```bash
npx prisma generate --schema=prisma/schema.prisma
npx prisma db push --schema=prisma/schema.prisma
npm run prisma:seed
```

### 3.4 Run Services Locally
```bash
# Terminal 1: Express Core API (:4000) + Swagger UI at /api/docs
npm run dev:api

# Terminal 2: FastAPI Decimal Payroll Engine (:8001)
uvicorn app.main:app --app-dir services/payroll-engine --port 8001 --reload

# Terminal 3: FastAPI Workforce Analytics & AI Retrieval (:8002)
uvicorn app.main:app --app-dir services/workforce-analytics --port 8002 --reload

# Terminal 4: Next.js Frontend (:3000)
npm run dev:web
```

### 3.5 Full Docker Compose Stack
```bash
docker compose up -d --build
```

---

## 4. Local Demo Accounts (Development Only)

All local seeded accounts belong to tenant **`ACME`** (`Acme Verdant Technologies`) and share the development-only password **`PeopleCore@2026!`**.

| Role | Email | Capabilities |
| :--- | :--- | :--- |
| **ADMIN** | `admin@peoplecore.local` | Full HRMS, Payroll, RBAC Admin, Audit Logs, Feature Flags, AI & Incident Ops |
| **HR_OFFICER** | `hr@peoplecore.local` | Employee Lifecycle, Org, Onboarding, Attendance/Leave Approvals, AI Knowledge Docs |
| **PAYROLL_SPECIALIST** | `payroll@peoplecore.local` | Salary Structures, Idempotent Decimal Payroll Runs, Payslips, Sandbox Bank CSV Export |
| **MANAGER** | `manager@peoplecore.local` | Team Attendance, Direct Report Leave Approvals, Performance Reviews, Stateful Agent HITL |
| **EMPLOYEE** | `employee@peoplecore.local` | Self-Service Check-In/Out, Leave Applications, Own Payslips, Grounded AI Assistant |

> **Isolation Test Tenant**: Tenant **`GLOBEX`** (`admin@globex.local` / `PeopleCore@2026!`) is seeded exclusively to verify strict cross-tenant isolation in APIs and RAG retrieval.

---

## 5. Automated Testing & Validation Commands

```bash
npm run typecheck             # TypeScript strict check across shared-types, API, and Web
npm run test:api              # Vitest + Supertest (Attendance, Leave, Security, RBAC, Guardrails)
npm run test:web              # Vitest + React Testing Library (UI & Role Preset tests)
npm run test:python:payroll   # Pytest Decimal precision, rounding, leap-year, 1k benchmark
npm run test:python:analytics # Pytest Workforce analytics, AI pipeline & Golden Evaluation Gate
npm run build                 # Production build for shared-types, Express API, and Next.js Web
```

---

## 6. Key Documentation Index

- [Requirements Traceability Matrix](docs/assessment/REQUIREMENTS_TRACEABILITY_MATRIX.md)
- [High-Level & Low-Level Design](docs/architecture/HLD.md) | [LLD](docs/architecture/LLD.md) | [ADRs](docs/architecture/ARCHITECTURE_DECISIONS.md)
- [Service Boundaries](docs/architecture/SERVICE_BOUNDARIES.md) | [Data Flow](docs/architecture/DATA_FLOW.md)
- [Database ERD](docs/database/ERD.md) | [Database Design](docs/database/DATABASE_DESIGN.md)
- [Security Model](docs/security/SECURITY_MODEL.md) | [Threat Model](docs/security/THREAT_MODEL.md)
- [AI Architecture](docs/ai/AI_ARCHITECTURE.md) | [RAG Pipeline](docs/ai/RAG_PIPELINE.md) | [Agent Workflow](docs/ai/AGENT_WORKFLOW.md) | [Prompt Versioning](docs/ai/PROMPT_VERSIONING.md) | [AI Evaluation](docs/ai/AI_EVALUATION.md)
- [API Documentation](docs/api/API_DOCUMENTATION.md) | [OpenAPI 3.0 Spec](docs/api/openapi.yaml) | [Postman Collection](docs/api/PeopleCore.postman_collection.json)
- [Deployment](docs/deployment/DEPLOYMENT.md) | [Docker Guide](docs/deployment/DOCKER_GUIDE.md) | [CI/CD](docs/deployment/CI_CD.md)
- [Backup & Restore](docs/operations/BACKUP_RESTORE.md) | [Incident Response](docs/operations/INCIDENT_RESPONSE.md)
- [Test Strategy](docs/testing/TEST_STRATEGY.md) | [Test Results](docs/testing/TEST_RESULTS.md)
- [Assessment Evidence](docs/assessment/ASSESSMENT_EVIDENCE.md) | [Known Limitations](docs/assessment/KNOWN_LIMITATIONS.md)
