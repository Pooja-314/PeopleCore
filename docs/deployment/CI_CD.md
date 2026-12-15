# CI/CD Pipeline & Code Governance — PeopleCore

```mermaid
flowchart LR
    PR[Pull Request / Push] --> NODE[Node Typecheck + Prisma + API & Web Tests + Build]
    PR --> PY[FastAPI Payroll Tests + Analytics Tests + AI Golden Eval Gate]
    NODE --> SEC[Secret Scan + Docker Compose Config + 4x Docker Builds]
    PY --> SEC
    SEC --> GATE{Protected Branch & CODEOWNERS Approval}
    GATE --> DEPLOY[Manual Approval-Controlled Deployment workflow_dispatch]
```

## Governance Controls
- **CODEOWNERS** (`.github/CODEOWNERS`): Mandatory Payroll + Security peer review on `/services/payroll-engine/` and `/services/api/src/modules/payroll/`; AI Platform + Security review on `/prompts/` and `/agent/`.
- **Blocking Quality Gates**: TypeScript errors, RBAC/security test failures, Decimal payroll rounding regressions, or AI Golden Dataset evaluation threshold violations block merge and release.
- **Deterministic CI**: All CI AI evaluations run against the deterministic `mock` provider with zero paid API dependency.
