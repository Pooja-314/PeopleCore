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
