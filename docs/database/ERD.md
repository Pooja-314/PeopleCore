# Entity Relationship Diagram (ERD) — PeopleCore PostgreSQL Schema

```mermaid
erDiagram
    Tenant ||--o{ User : owns
    Tenant ||--o{ Role : defines
    Tenant ||--o{ Department : has
    Tenant ||--o{ Employee : employs
    Tenant ||--o{ PayrollPeriod : schedules
    Tenant ||--o{ AiDocument : indexes

    Role ||--o{ User : assigned_to
    Role ||--o{ RolePermission : grants
    Permission ||--o{ RolePermission : included_in
    User ||--o{ RefreshToken : rotates
    User ||--o| Employee : linked_to

    Department ||--o{ Team : contains
    Department ||--o{ Employee : houses
    Designation ||--o{ Employee : classifies
    Employee ||--o{ Employee : manages
    Employee ||--o{ EmploymentHistory : records
    Employee ||--o{ OnboardingInstance : undergoes
    OnboardingInstance ||--o{ OnboardingTask : tracks
    Employee ||--o{ EmployeeDocument : owns

    Shift ||--o{ ShiftAssignment : assigned
    Employee ||--o{ ShiftAssignment : follows
    Employee ||--o{ AttendanceEvent : punches
    Employee ||--o{ AttendanceRecord : summarizes
    AttendanceRecord ||--o{ AttendanceCorrection : corrects

    LeaveType ||--o{ LeavePolicy : governs
    LeaveType ||--o{ LeaveBalance : allocates
    Employee ||--o{ LeaveBalance : holds
    Employee ||--o{ LeaveRequest : submits
    LeaveRequest ||--o{ LeaveApproval : approves

    Employee ||--o{ EmployeeSalaryStructure : compensated_by
    PayrollPeriod ||--o| PayrollRun : executes_once
    PayrollRun ||--o{ PayrollRunItem : calculates
    PayrollRun ||--o{ Payslip : issues
    PayrollRun ||--o{ PayrollAdjustment : adjusts

    PerformanceCycle ||--o{ PerformanceGoal : tracks
    PerformanceCycle ||--o{ PerformanceReview : evaluates

    AiDocument ||--o{ AiChunk : embeds
    AiConversation ||--o{ AiMessage : logs
    AgentExecution ||--o{ AgentCheckpoint : checkpoints
    AgentExecution ||--o{ HumanApproval : gates
```
