"""PeopleCore FastAPI Workforce Analytics, Knowledge Pipeline & AI Retrieval Service."""

import hmac
import os
import time
from dataclasses import dataclass
from typing import FrozenSet, List, Optional

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.responses import PlainTextResponse

from app.analytics import AnalyticsInput, compute_workforce_analytics
from app.pipeline import PipelineBatchResult, RawKnowledgeRecord, run_knowledge_pipeline
from app.ai_service import AnswerResponse, RetrieveRequest, STORE, answer_grounded_query

DEFAULT_DEV_TOKEN = "peoplecore_internal_service_token_dev"
VALID_ROLES = frozenset({"EMPLOYEE", "MANAGER", "HR_OFFICER", "PAYROLL_SPECIALIST", "ADMIN"})

app = FastAPI(
    title="PeopleCore Workforce Analytics & AI Retrieval Service",
    version="1.0.0",
    description="Separately deployable FastAPI service for workforce analytics, knowledge ingestion, and grounded AI retrieval.",
)

START_TIME = time.time()
METRICS = {"analytics_requests": 0, "pipeline_batches": 0, "ai_queries": 0, "auth_failures_total": 0}


@dataclass(frozen=True)
class ActorContext:
    tenant_id: str
    user_id: str
    role: str
    permissions: FrozenSet[str]


def _get_configured_internal_token() -> str:
    env_mode = os.getenv("NODE_ENV", os.getenv("APP_ENV", "development")).lower()
    raw = os.getenv("INTERNAL_SERVICE_TOKEN")
    if raw is None:
        token = "" if env_mode == "production" else DEFAULT_DEV_TOKEN
    else:
        token = raw.strip()

    if not token or len(token) < 16:
        raise HTTPException(status_code=503, detail="Internal service authentication is not properly configured")
    if env_mode == "production" and token == DEFAULT_DEV_TOKEN:
        raise HTTPException(status_code=503, detail="Default development token is prohibited in production")
    return token


def verify_internal_service(x_internal_token: Optional[str] = Header(default=None, alias="X-Internal-Token")) -> None:
    configured = _get_configured_internal_token()
    if not x_internal_token:
        METRICS["auth_failures_total"] += 1
        raise HTTPException(status_code=401, detail="Missing internal service token")
    if not hmac.compare_digest(x_internal_token.encode("utf-8"), configured.encode("utf-8")):
        METRICS["auth_failures_total"] += 1
        raise HTTPException(status_code=403, detail="Invalid internal service token")


def require_actor_context(
    _svc: None = Depends(verify_internal_service),
    x_actor_tenant_id: Optional[str] = Header(default=None, alias="X-Actor-Tenant-Id"),
    x_actor_user_id: Optional[str] = Header(default=None, alias="X-Actor-User-Id"),
    x_actor_role: Optional[str] = Header(default=None, alias="X-Actor-Role"),
    x_actor_permissions: Optional[str] = Header(default=None, alias="X-Actor-Permissions"),
) -> ActorContext:
    if not x_actor_tenant_id or not x_actor_user_id or not x_actor_role:
        METRICS["auth_failures_total"] += 1
        raise HTTPException(status_code=401, detail="Missing trusted actor identity context headers")

    role = x_actor_role.strip().upper()
    if role not in VALID_ROLES:
        METRICS["auth_failures_total"] += 1
        raise HTTPException(status_code=403, detail="Invalid actor role")

    perms = frozenset(p.strip() for p in (x_actor_permissions or "").split(",") if p.strip())
    return ActorContext(
        tenant_id=x_actor_tenant_id.strip(),
        user_id=x_actor_user_id.strip(),
        role=role,
        permissions=perms,
    )


def _require_permission(actor: ActorContext, permission: str) -> None:
    if permission not in actor.permissions:
        METRICS["auth_failures_total"] += 1
        raise HTTPException(status_code=403, detail=f"Insufficient permissions. Required: {permission}")


def _enforce_scoped_retrieve_request(req: RetrieveRequest, actor: ActorContext) -> RetrieveRequest:
    # Reject attempts to spoof a different tenant or escalated role in the request body
    if req.tenantId and req.tenantId != actor.tenant_id:
        METRICS["auth_failures_total"] += 1
        raise HTTPException(status_code=403, detail="Cross-tenant retrieval is forbidden")
    if req.role and req.role.upper() != actor.role:
        METRICS["auth_failures_total"] += 1
        raise HTTPException(status_code=403, detail="Role mismatch between body and trusted identity context")
    return RetrieveRequest(
        tenantId=actor.tenant_id,
        role=actor.role,
        query=req.query,
        topK=req.topK,
    )


@app.get("/health")
def health():
    return {
        "status": "ok",
        "service": "peoplecore-workforce-analytics",
        "uptimeSeconds": int(time.time() - START_TIME),
    }


@app.get("/ready")
def ready():
    return {"status": "ready", "indexedChunks": len(STORE.chunks)}


@app.get("/metrics", response_class=PlainTextResponse)
def get_metrics(_svc: None = Depends(verify_internal_service)):
    return "\n".join(f"peoplecore_analytics_{k} {v}" for k, v in METRICS.items()) + "\n"


@app.post("/api/v1/analytics/report")
def analytics_report(
    payload: AnalyticsInput,
    actor: ActorContext = Depends(require_actor_context),
):
    _require_permission(actor, "analytics:read")
    METRICS["analytics_requests"] += 1
    return compute_workforce_analytics(payload)


@app.post("/api/v1/pipeline/ingest", response_model=PipelineBatchResult)
def ingest_knowledge(
    records: List[RawKnowledgeRecord],
    actor: ActorContext = Depends(require_actor_context),
):
    _require_permission(actor, "ai:manage")
    if actor.role not in {"HR_OFFICER", "ADMIN"}:
        METRICS["auth_failures_total"] += 1
        raise HTTPException(status_code=403, detail="Only HR_OFFICER or ADMIN may ingest knowledge documents")

    for rec in records:
        if rec.tenantId != actor.tenant_id:
            METRICS["auth_failures_total"] += 1
            raise HTTPException(status_code=403, detail="Cross-tenant knowledge ingestion is forbidden")

    METRICS["pipeline_batches"] += 1
    result = run_knowledge_pipeline(records)
    STORE.chunks.extend(result.chunks)
    return result


@app.post("/api/v1/ai/retrieve")
def retrieve_docs(
    req: RetrieveRequest,
    actor: ActorContext = Depends(require_actor_context),
):
    _require_permission(actor, "ai:query")
    scoped = _enforce_scoped_retrieve_request(req, actor)
    METRICS["ai_queries"] += 1
    return {"sources": [s.model_dump() for s in STORE.retrieve(scoped)]}


@app.post("/api/v1/ai/answer", response_model=AnswerResponse)
async def answer_query(
    req: RetrieveRequest,
    actor: ActorContext = Depends(require_actor_context),
):
    _require_permission(actor, "ai:query")
    scoped = _enforce_scoped_retrieve_request(req, actor)
    METRICS["ai_queries"] += 1
    return await answer_grounded_query(scoped)
