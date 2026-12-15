# Prompt & Agent Versioning Governance

## 1. Versioned Artifacts
- Prompts are stored in `prompts/versions/v1.0.0.json` with `version`, `owner`, `status`, `rollbackTarget`, and `changeRationale`.
- Tool JSON schemas are versioned in `agent/schemas/tools.json`.
- Code changes to `/prompts/` and `/agent/` require peer review from `@peoplecore/ai-platform` and `@peoplecore/security-reviewers` via `.github/CODEOWNERS`.

## 2. Evaluation & Rollback Procedure
1. **Local Evaluation Command**:
   ```bash
   PYTHONPATH=services/workforce-analytics pytest services/workforce-analytics/tests/test_ai_eval.py -v
   ```
2. **Rollback Path**: Set `AI_PROMPT_VERSION` in environment configuration to the prior approved version (e.g., `v1.0.0`) or toggle `ai_assistant` / `agent_workflow` feature flags off immediately without redeploying.
