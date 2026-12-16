# Security Model — PeopleCore Enterprise HRMS

## 1. Authentication & Session Lifecycle
- **Password Hashing**: `bcryptjs` (configurable cost factor, default 10).
- **JWT Access Tokens**: Short-lived (`15m`) signed with `JWT_ACCESS_SECRET`, embedding `sub`, `tenantId`, `role`, `permissions`, and `employeeId`.
- **Refresh Token Rotation & Reuse Detection**: Long-lived (`7d`) opaque tokens stored strictly as SHA-256 hashes in `RefreshToken` with a `familyId`. Refreshing atomically revokes the old token and issues a new one. If an already-revoked token is replayed, the **entire token family is immediately revoked** (`401 TOKEN_REUSE_DETECTED`).

## 2. RBAC & Salary Isolation Matrix
| Capability | EMPLOYEE | MANAGER | HR_OFFICER | PAYROLL_SPECIALIST | ADMIN |
| :--- | :---: | :---: | :---: | :---: | :---: |
| View Directory (non-salary) | Yes | Yes | Yes | Yes | Yes |
| Create / Modify Employees | No | No | Yes | No | Yes |
| Approve Team Leaves | No | Direct Reports | All | No | All |
| View Salary Structures (`salary:read`) | **DENIED (403)** | **DENIED (403)** | **DENIED (403)** | Yes | Yes |
| Execute / Approve Payroll (`payroll:run`) | **DENIED (403)** | **DENIED (403)** | **DENIED (403)** | Yes | Yes |
| View Own Payslips (`payslips:read_own`) | Own Only | Own Only | Own Only | All | All |
| Run Stateful Leave Agent (`agent:run`) | No | Yes | Yes | No | Yes |
| System Admin / Feature Flags / Incidents | No | No | No | No | Yes |

## 3. Defense in Depth
- **Headers & CORS**: `helmet` security headers, explicit `CORS_ORIGIN` allowlist, `express.json({ limit: '2mb' })`, `express-rate-limit`.
- **Document Upload Security**: Strict MIME allowlist, 5 MB file size limit, sanitized filenames, SHA-256 checksums, `X-Content-Type-Options: nosniff`, and server-enforced `accessScope` checks on download.
- **Audit Logging**: Immutable `AuditLog` records logins, failed logins, access denials, employee lifecycle changes, leave approvals, payroll runs, payslip accesses, document accesses, prompt-injection blocks, and human-in-the-loop agent approvals—with sensitive data redacted via `redactSensitive()`.


---

## Role-Aware Dashboard & Analytics Scoping

All dashboard and analytics queries derive their data scope **strictly server-side** via `resolveDashboardScope(req.user)` in `services/api/src/modules/security/authz.helpers.ts`, using the existing 32-permission RBAC model (no client-supplied scope or tenant ID is ever trusted):

| Role | Server Scope | Scope Label | `/admin/dashboard` Data Boundary | `/analytics/report` Data Boundary |
|---|---|---|---|---|
| `ADMIN` | `ORGANIZATION` | `Organization View` | Full tenant KPIs, department distribution, completed attendance trend, payroll totals (with `payroll:read`), system health (`failedJobsCount`) | Full tenant (optional `?department=`) |
| `HR_OFFICER` | `ORGANIZATION_HR` | `HR Operations` | Tenant HR KPIs, onboarding, HR-escalated leaves, expiring docs (30d), dept distribution, attendance trend; `payrollStatus: null` (zero financial totals) | Full tenant HR (optional `?department=`) |
| `PAYROLL_SPECIALIST` | `PAYROLL` | `Payroll Operations` | Open pay period, salary structure coverage, open exceptions, unpaid leave & overtime inputs, latest & recent payroll runs with gross/net totals | Full tenant payroll inputs (optional `?department=`) |
| `MANAGER` | `TEAM` | `Team View` | Strictly `Employee.managerId = req.user.employeeId` (fail-closed empty if `employeeId` missing); team headcount, team leaves, team attendance trend, own pending HITL; no org attrition or payroll totals | Automatically filtered to `managerId = req.user.employeeId`; ignores `?department=` override |
| `EMPLOYEE` | `SELF` | `My Workspace` | Strictly `employeeId = req.user.employeeId`; own attendance, assigned shift, own leave balances & requests, own latest payslip (`payslips:read_own`), expiring doc reminder, company holidays | `403 FORBIDDEN` (`analytics:read` required) |

### Additional Guarantees
- **Attendance Chart Accuracy**: `buildAttendanceTrend()` excludes the incomplete current UTC day from historical trend series and exposes it separately as `todayAttendanceInProgress`, preventing partial check-in counts from creating misleading drops.
- **Frontend Cache Isolation**: `AuthContext` clears the TanStack Query cache on both `login()` and `logout()`, and dashboard queries include `[user.id, user.role]` in their query keys.
- **Action Button Gating**: `Launch AI Agent` renders only when `can('agent:run')` is true (independently enforced server-side by `requirePermission('agent:run')`).
