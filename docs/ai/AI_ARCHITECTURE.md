# AI Architecture — PeopleCore

## 1. Provider-Agnostic Design
PeopleCore isolates model execution behind `LlmProvider` (`services/api/src/modules/ai/llm.provider.ts`) and `services/workforce-analytics/app/ai_service.py`:
- **`mock` (Default)**: Deterministic, zero-cost grounded synthesis returning structured citations, confidence scores, and refusal messages when evidence is absent.
- **`openai_compatible`**: Connects to OpenAI, Azure OpenAI, Ollama, LiteLLM, or vLLM via `AI_API_BASE_URL` and server-side `AI_API_KEY`. On timeout or upstream failure, automatically degrades to `mock` while incrementing `peoplecore_ai_fallback_total`.

## 2. Graceful Degradation & Feature Flags
- `AI_ENABLED=false` or disabling `ai_assistant` / `agent_workflow` in `FeatureFlag` returns HTTP `503` on AI routes without affecting any core HRMS module (Employees, Attendance, Leaves, Payroll, Payslips, Documents).
