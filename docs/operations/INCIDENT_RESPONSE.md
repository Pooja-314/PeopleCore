# Incident Response Playbook & Simulation Evidence (Assessment 15)

PeopleCore includes a controlled Incident Simulation console (`POST /api/v1/incidents/simulate` & `/admin` UI) to train and verify operational resilience across all 8 mandatory incident classes:

| # | Incident Scenario | Detection Signal | Automated Defense / Containment | Recovery & Preventive Regression Test |
| :--- | :--- | :--- | :--- | :--- |
| 1 | **Incorrect Payroll Totals** | Reconciliation diff / `reproducibilityChecksum` mismatch | FastAPI Python `Decimal` (`ROUND_HALF_UP`, 2dp) eliminates float drift | Create traceable `PayrollAdjustment`; verified by `test_decimal_rounding_precision` |
| 2 | **Duplicate Payroll Execution** | `peoplecore_payroll_duplicate_blocks` metric + `409 DUPLICATE_PAYROLL_RUN` | Unique DB constraints `(tenantId, payrollPeriodId)` & `(tenantId, idempotencyKey)` | Idempotent replay returns existing run; verified by `test_leap_year_february_period_and_reproducibility` |
| 3 | **Attendance Discrepancies** | `MISSING_PUNCH` status or overnight date mismatch | UTC storage + shift-timezone anchor + audited `AttendanceCorrection` workflow | Approve correction transactionally; verified by `attendance-leave.test.ts` |
| 4 | **Unauthorized Salary Access** | `UnauthorizedSalaryAccessSpike` alert + `AuditLog` (`status: DENIED`) | Server-side `requirePermission('salary:read')` + payslip ownership check (`403`) | Inspect `correlationId` in `/api/v1/audit`; verified by `security-ai.test.ts` |
| 5 | **Failed Scheduled Jobs** | `BackgroundJobsFailing` alert + `jobLedger` `FAILED_DLQ` | Bounded exponential retry (3 attempts) + idempotent job IDs + DLQ recording | Fix downstream adapter & safely replay job without duplicate side effects |
| 6 | **AI Provider Outage** | `AiProviderFallbackHigh` alert + `peoplecore_ai_errors_total` | Timeout abort + automatic fallback to deterministic `mock` provider; core HRMS unaffected | Toggle `ai_assistant` feature flag or set `AI_PROVIDER=mock` |
| 7 | **Degraded Retrieval** | Low similarity score / ungrounded response rate | Refusal message when score < threshold; never fabricates employee/payroll facts | Re-index documents via `POST /api/v1/ai/documents`; verified by `test_ai_eval.py` |
| 8 | **Unsafe Agent Action Proposal** | Pending `HumanApproval` + `AGENT_WORKFLOW_EXECUTED` audit log | Read-only vs write tool separation + mandatory `HUMAN_APPROVAL_REQUIRED` checkpoint | Operator rejects proposal (`ESCALATED`) and disables `agent_workflow` flag |
