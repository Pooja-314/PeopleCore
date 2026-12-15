# Database Design & Concurrency Control — PeopleCore

## 1. Normalization & Multi-Tenancy
- Every tenant-scoped entity includes `tenantId` with composite unique constraints (e.g., `@@unique([tenantId, email])`, `@@unique([tenantId, employeeCode])`, `@@unique([tenantId, code])`) and composite indexes leading with `tenantId`.
- Queries always filter by `req.user.tenantId` derived from the verified JWT payload—never from client-supplied tenant IDs.

## 2. Critical Constraints & Idempotency
| Table | Constraint | Purpose |
| :--- | :--- | :--- |
| `PayrollRun` | `@@unique([tenantId, payrollPeriodId])` | Guarantees at most one authoritative payroll run per pay period (Capstone requirement). |
| `PayrollRun` | `@@unique([tenantId, idempotencyKey])` | Prevents duplicate execution on client/network retry. |
| `PayrollRunItem` | `@@unique([tenantId, payrollPeriodId, employeeId])` | Database-level guarantee that an employee is never paid twice in the same period. |
| `Payslip` | `@@unique([tenantId, payrollPeriodId, employeeId])` | Ensures exactly one immutable payslip per employee per pay period. |
| `AttendanceEvent` | `@@unique([tenantId, idempotencyKey])` | Deduplicates repeated punch clicks or offline sync retries. |
| `LeaveBalance` | `version Int @default(1)` | Optimistic concurrency control preventing race conditions during concurrent leave submissions/approvals. |
| `AgentCheckpoint` | `@@unique([executionId, stepNumber])` | Idempotent state-graph checkpointing for safe resumption. |

## 3. Monetary Precision
All monetary columns (`basicSalary`, `hra`, `specialAllowance`, `grossSalary`, `totalDeductions`, `netSalary`, `amount`) use PostgreSQL `DECIMAL(12,2)` / `DECIMAL(14,2)` — zero floating-point storage.

## 4. AI Retrieval Model
`AiDocument` and `AiChunk` store `tenantId`, `allowedRoles String[]`, `embeddingVersion`, `contentHash`, `retentionUntil`, `revokedAt`, and `deletedAt`. Retrieval filters out unauthorized roles, cross-tenant rows, expired retention windows, and revoked/deleted documents before scoring similarity.
