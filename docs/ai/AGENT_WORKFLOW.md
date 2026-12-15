# Stateful Agentic Workflow & MCP Tool Integration — PeopleCore

## 1. Explicit 10-State Workflow Graph
Implemented in `services/api/src/modules/ai/agent.service.ts` with PostgreSQL checkpoint persistence (`AgentExecution`, `AgentCheckpoint`, `HumanApproval`):

```mermaid
stateDiagram-v2
    [*] --> REQUEST_RECEIVED
    REQUEST_RECEIVED --> AUTHENTICATION_VERIFIED : Prompt Safe
    REQUEST_RECEIVED --> FAILED : Injection Blocked
    AUTHENTICATION_VERIFIED --> PERMISSIONS_VERIFIED
    PERMISSIONS_VERIFIED --> CONTEXT_RETRIEVED : agent:run & leaves:approve_team
    PERMISSIONS_VERIFIED --> FAILED : Unauthorized
    CONTEXT_RETRIEVED --> DATA_VALIDATED
    DATA_VALIDATED --> STAFFING_IMPACT_ANALYZED
    STAFFING_IMPACT_ANALYZED --> RECOMMENDATION_GENERATED
    RECOMMENDATION_GENERATED --> COMPLETED : No Pending Leaves
    RECOMMENDATION_GENERATED --> HUMAN_APPROVAL_REQUIRED : Consequential Action Proposed
    HUMAN_APPROVAL_REQUIRED --> ACTION_EXECUTED : Human Approved
    HUMAN_APPROVAL_REQUIRED --> ESCALATED : Human Rejected
    ACTION_EXECUTED --> COMPLETED
    COMPLETED --> [*]
    ESCALATED --> [*]
    FAILED --> [*]
```

## 2. MCP-Compatible Tool Registry (`agent/schemas/tools.json`)
- **Read-Only Tools**: `get_department_attendance`, `get_team_leave_requests`, `get_employee_leave_balance`, `calculate_leave_impact`, `prepare_leave_recommendation`.
- **Write Tool (HITL Mandatory)**: `execute_leave_decision` — cannot execute until an authorized user explicitly approves the `HumanApproval` record via `POST /api/v1/ai/agent/approvals/:approvalId/decide`.
- **Safety Boundaries**: No arbitrary SQL, shell execution, or unrestricted outbound URLs are exposed.
