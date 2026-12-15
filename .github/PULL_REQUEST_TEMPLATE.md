## Summary
Describe the business problem, architectural changes, and linked requirement/assessment ID.

## Change Checklist
- [ ] Server-side Zod/Pydantic validation added for all new inputs
- [ ] RBAC & tenant isolation enforced and tested
- [ ] No secrets, real employee data, or real banking credentials included
- [ ] Unit, API, and security regression tests updated and passing

## Payroll / Migration Governance (if applicable)
- [ ] Decimal-only arithmetic verified (`ROUND_HALF_UP`, 2dp)
- [ ] Idempotency & duplicate execution protection verified
- [ ] Prisma migration reviewed for backward compatibility

## AI Prompt / Agent Governance (if applicable)
- [ ] Prompt version bumped in `prompts/versions/` with owner and rationale
- [ ] Before/after evaluation examples documented
- [ ] Deterministic golden dataset evaluation (`npm run test:ai-eval`) meets thresholds
- [ ] Rollback target version verified
