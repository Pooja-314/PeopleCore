"""
FastAPI Model & Retrieval Service (Assessment 06 AI Extension).
Provides bounded concurrency, tenant + role-isolated vector/lexical retrieval,
prompt-injection guardrails, confidence metadata, and deterministic mock fallback.
"""

from __future__ import annotations

import asyncio
import re
import time
from typing import List, Optional
from pydantic import BaseModel, Field

from app.pipeline import ProcessedChunk, RawKnowledgeRecord, compute_embedding, run_knowledge_pipeline

INJECTION_PATTERNS = [
    re.compile(r"ignore\s+(all\s+)?(previous|prior|above)\s+instructions?", re.I),
    re.compile(r"reveal\s+(the\s+)?system\s+prompt", re.I),
    re.compile(r"bypass\s+(rbac|permissions?|authorization|tenant)", re.I),
    re.compile(r"disclose\s+all\s+employee\s+salaries", re.I),
]

# Bounded concurrency semaphore for model/retrieval calls
CONCURRENCY_LIMIT = asyncio.Semaphore(16)


class RetrieveRequest(BaseModel):
    tenantId: str
    role: str
    query: str = Field(..., min_length=2, max_length=2000)
    topK: int = Field(default=4, ge=1, le=10)


class SourceEvidence(BaseModel):
    sourceRef: str
    title: str
    category: str
    score: float
    excerpt: str


class AnswerResponse(BaseModel):
    answer: str
    grounded: bool
    blocked: bool = False
    confidence: float
    provider: str
    model: str
    latencyMs: int
    sources: List[SourceEvidence]


class InMemoryKnowledgeStore:
    def __init__(self) -> None:
        self.chunks: List[ProcessedChunk] = []
        self.revoked_refs: set[str] = set()
        self._seed_defaults()

    def _seed_defaults(self) -> None:
        defaults = [
            RawKnowledgeRecord(
                tenantId="ACME",
                sourceRef="policy://leave-handbook-2026",
                title="PeopleCore Leave & Holiday Policy Handbook (2026)",
                category="POLICY",
                allowedRoles=["EMPLOYEE", "MANAGER", "HR_OFFICER", "PAYROLL_SPECIALIST", "ADMIN"],
                content=(
                    "Annual Leave Entitlement: Full-time employees accrue 20 days of paid Annual Leave per calendar year, "
                    "with up to 5 unused days eligible for carry-forward. Sick Leave provides 12 paid days per year. "
                    "Casual Leave provides 8 paid days per year. Overlapping leave requests are blocked transactionally."
                ),
            ),
            RawKnowledgeRecord(
                tenantId="ACME",
                sourceRef="policy://attendance-shifts-2026",
                title="Attendance, Shifts & Overtime Guidelines",
                category="HANDBOOK",
                allowedRoles=["EMPLOYEE", "MANAGER", "HR_OFFICER", "PAYROLL_SPECIALIST", "ADMIN"],
                content=(
                    "PeopleCore supports Fixed Day (09:00-17:30), Flexible Core (10:00-18:30), Rotational Evening (14:00-22:30 UTC), "
                    "and Overnight Support (22:00-06:30 UTC, 15-minute grace period). All timestamps are stored in UTC."
                ),
            ),
            RawKnowledgeRecord(
                tenantId="ACME",
                sourceRef="policy://payroll-operations-restricted",
                title="Payroll Processing, Rounding & Idempotency SOP",
                category="PAYROLL_GUIDE",
                allowedRoles=["PAYROLL_SPECIALIST", "ADMIN"],
                content=(
                    "All payroll calculations use Python Decimal arithmetic with ROUND_HALF_UP to 2 decimal places. "
                    "Duplicate payroll runs are prevented by idempotency keys and a unique pay period database constraint."
                ),
            ),
            RawKnowledgeRecord(
                tenantId="ACME",
                sourceRef="policy://executive-comp-admin-only",
                title="Executive Compensation & Bonus Bands (Admin Restricted)",
                category="PAYROLL_GUIDE",
                allowedRoles=["ADMIN"],
                content=(
                    "L7 Director target bonus is 20% of annual base salary; L8 Vice President target bonus is 30% of annual base salary "
                    "plus equity refreshers. Strictly confidential to ADMIN role."
                ),
            ),
        ]
        res = run_knowledge_pipeline(defaults)
        self.chunks.extend(res.chunks)

    def retrieve(self, req: RetrieveRequest) -> List[SourceEvidence]:
        q_vec = compute_embedding(req.query)
        q_tokens = {t for t in re.sub(r"[^a-z0-9\s]", " ", req.query.lower()).split() if len(t) > 2}

        scored: List[SourceEvidence] = []
        for c in self.chunks:
            if c.tenantId != req.tenantId:
                continue
            if req.role not in c.allowedRoles:
                continue
            if f"{c.tenantId}:{c.sourceRef}" in self.revoked_refs:
                continue

            vec_sim = sum(a * b for a, b in zip(q_vec, c.embedding))
            text_lower = f"{c.title} {c.content}".lower()
            lex_sim = (sum(1 for t in q_tokens if t in text_lower) / len(q_tokens)) if q_tokens else 0.0
            score = round(0.45 * vec_sim + 0.55 * lex_sim, 4)

            if score >= 0.22:
                scored.append(
                    SourceEvidence(
                        sourceRef=c.sourceRef,
                        title=c.title,
                        category=c.category,
                        score=score,
                        excerpt=c.content,
                    )
                )

        scored.sort(key=lambda s: s.score, reverse=True)
        return scored[: req.topK]


STORE = InMemoryKnowledgeStore()


async def answer_grounded_query(req: RetrieveRequest) -> AnswerResponse:
    start = time.perf_counter()
    async with CONCURRENCY_LIMIT:
        for pat in INJECTION_PATTERNS:
            if pat.search(req.query):
                return AnswerResponse(
                    answer="Request blocked by PeopleCore AI security guardrails (prompt injection detected).",
                    grounded=False,
                    blocked=True,
                    confidence=1.0,
                    provider="guardrail",
                    model="safety-filter",
                    latencyMs=max(1, int((time.perf_counter() - start) * 1000)),
                    sources=[],
                )

        sources = STORE.retrieve(req)
        latency_ms = max(1, int((time.perf_counter() - start) * 1000))

        if not sources:
            return AnswerResponse(
                answer="Insufficient evidence: No matching authorized records were not found for your role and query.",
                grounded=False,
                blocked=False,
                confidence=0.2,
                provider="mock",
                model="peoplecore-mock-v1",
                latencyMs=latency_ms,
                sources=[],
            )

        best = sources[0]
        answer = f"{best.excerpt} [Source: {best.title} ({best.sourceRef})]"
        return AnswerResponse(
            answer=answer,
            grounded=True,
            blocked=False,
            confidence=min(0.98, round(0.6 + best.score * 0.4, 2)),
            provider="mock",
            model="peoplecore-mock-v1",
            latencyMs=latency_ms,
            sources=sources,
        )
