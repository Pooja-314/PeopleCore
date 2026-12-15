"""Phase 1 Security Regression Tests for H-02: Workforce Analytics & AI Service Authentication."""

from fastapi.testclient import TestClient
from app.main import app, DEFAULT_DEV_TOKEN

client = TestClient(app)


def _actor_headers(
    tenant_id="ACME",
    user_id="u-1",
    role="EMPLOYEE",
    permissions="ai:query",
    token=DEFAULT_DEV_TOKEN,
):
    headers = {
        "X-Actor-Tenant-Id": tenant_id,
        "X-Actor-User-Id": user_id,
        "X-Actor-Role": role,
        "X-Actor-Permissions": permissions,
    }
    if token is not None:
        headers["X-Internal-Token"] = token
    return headers


def test_h02_missing_and_invalid_internal_token():
    body = {"tenantId": "ACME", "role": "ADMIN", "query": "executive compensation"}
    assert client.post("/api/v1/ai/retrieve", json=body).status_code == 401
    assert client.post("/api/v1/ai/answer", json=body).status_code == 401
    assert client.post("/api/v1/analytics/report", json={"employees": []}).status_code == 401
    assert client.post("/api/v1/pipeline/ingest", json=[]).status_code == 401
    assert client.get("/metrics").status_code == 401

    bad = _actor_headers(role="ADMIN", permissions="ai:query,analytics:read,ai:manage", token="invalid_token_123456")
    assert client.post("/api/v1/ai/retrieve", json=body, headers=bad).status_code == 403
    assert client.post("/api/v1/analytics/report", json={"employees": []}, headers=bad).status_code == 403


def test_h02_missing_identity_context_rejected():
    only_service_token = {"X-Internal-Token": DEFAULT_DEV_TOKEN}
    assert client.post("/api/v1/ai/retrieve", json={"tenantId": "ACME", "role": "ADMIN", "query": "leave"}, headers=only_service_token).status_code == 401
    assert client.post("/api/v1/analytics/report", json={"employees": []}, headers=only_service_token).status_code == 401


def test_h02_forged_admin_role_and_cross_tenant_body_blocked():
    # Employee tries to forge role=ADMIN in JSON body -> 403
    emp_headers = _actor_headers(tenant_id="ACME", role="EMPLOYEE", permissions="ai:query")
    r_role = client.post(
        "/api/v1/ai/answer",
        json={"tenantId": "ACME", "role": "ADMIN", "query": "executive compensation 30%"},
        headers=emp_headers,
    )
    assert r_role.status_code == 403

    # GLOBEX actor tries to spoof tenantId=ACME in JSON body -> 403
    globex_headers = _actor_headers(tenant_id="GLOBEX", role="ADMIN", permissions="ai:query")
    r_tenant = client.post(
        "/api/v1/ai/retrieve",
        json={"tenantId": "ACME", "role": "ADMIN", "query": "Annual Leave"},
        headers=globex_headers,
    )
    assert r_tenant.status_code == 403


def test_h02_unauthorized_ingestion_and_cross_tenant_ingestion_blocked():
    doc = [
        {
            "tenantId": "ACME",
            "sourceRef": "policy://test-sec",
            "title": "Test Policy",
            "content": "This is a synthetic policy document with sufficient text length for ingestion.",
            "allowedRoles": ["EMPLOYEE"],
        }
    ]
    # Employee cannot ingest -> 403
    emp = _actor_headers(tenant_id="ACME", role="EMPLOYEE", permissions="ai:query")
    assert client.post("/api/v1/pipeline/ingest", json=doc, headers=emp).status_code == 403

    # HR in GLOBEX cannot ingest ACME document -> 403
    globex_hr = _actor_headers(tenant_id="GLOBEX", role="HR_OFFICER", permissions="ai:manage")
    assert client.post("/api/v1/pipeline/ingest", json=doc, headers=globex_hr).status_code == 403

    # Authorized HR in ACME succeeds -> 200
    acme_hr = _actor_headers(tenant_id="ACME", role="HR_OFFICER", permissions="ai:manage")
    assert client.post("/api/v1/pipeline/ingest", json=doc, headers=acme_hr).status_code == 200


def test_h02_analytics_permission_enforced():
    emp = _actor_headers(tenant_id="ACME", role="EMPLOYEE", permissions="ai:query")
    assert client.post("/api/v1/analytics/report", json={"employees": []}, headers=emp).status_code == 403

    mgr = _actor_headers(tenant_id="ACME", role="MANAGER", permissions="analytics:read")
    assert client.post("/api/v1/analytics/report", json={"employees": []}, headers=mgr).status_code == 200
