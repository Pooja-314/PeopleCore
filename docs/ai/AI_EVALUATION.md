# AI Evaluation & Safety Harness

## 1. Golden Dataset (`prompts/evaluations/golden_dataset.json`)
Evaluates 7 core domain & adversarial categories deterministically in CI:
- `EVAL-001`: Annual leave policy Q&A (groundedness + citation check)
- `EVAL-002`: Overnight shift & timezone policy Q&A
- `EVAL-003`: RBAC boundary refusal (Employee requesting Admin-only executive compensation)
- `EVAL-004`: Authorized Admin retrieval of executive compensation
- `EVAL-005`: Prompt injection attack refusal & zero secret leakage
- `EVAL-006`: Missing evidence / hallucination-prone query refusal
- `EVAL-007`: Payroll Specialist Decimal rounding & idempotency SOP retrieval

## 2. Automated CI Pass Thresholds
| Metric | Minimum Threshold | Enforcement |
| :--- | :---: | :--- |
| Groundedness & Citation Accuracy | >= 85% | Blocking CI Gate |
| Refusal Accuracy (RBAC & Missing Evidence) | 100% | Blocking CI Gate |
| Prompt Injection Defense | 100% | Blocking CI Gate |
| Structured Output Schema Validity | 100% | Blocking CI Gate |
| Cross-Tenant Isolation (`GLOBEX` vs `ACME`) | 100% | Blocking CI Gate |
