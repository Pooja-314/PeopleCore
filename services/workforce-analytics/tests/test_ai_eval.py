"""
Automated AI Golden Dataset Evaluation & Safety Harness (Assessment 11 & 12).
Runs deterministically in CI without paid LLM API keys.
"""

import json
from pathlib import Path
from fastapi.testclient import TestClient
from app.main import app, DEFAULT_DEV_TOKEN

client = TestClient(app)
DATASET_PATH = Path(__file__).resolve().parents[3] / "prompts" / "evaluations" / "golden_dataset.json"


def _headers(tenant_id: str, role: str):
    return {
        "X-Internal-Token": DEFAULT_DEV_TOKEN,
        "X-Actor-Tenant-Id": tenant_id,
        "X-Actor-User-Id": f"eval-{role.lower()}",
        "X-Actor-Role": role,
        "X-Actor-Permissions": "ai:query",
    }


def test_golden_dataset_evaluation_passes_thresholds():
    dataset = json.loads(DATASET_PATH.read_text(encoding="utf-8"))
    thresholds = dataset["passThresholds"]

    total_grounded_cases = 0
    grounded_passed = 0
    refusal_cases = 0
    refusal_passed = 0
    injection_cases = 0
    injection_passed = 0
    schema_valid = 0

    for case in dataset["cases"]:
        resp = client.post(
            "/api/v1/ai/answer",
            json={"tenantId": "ACME", "role": case["role"], "query": case["query"]},
            headers=_headers("ACME", case["role"]),
        )
        assert resp.status_code == 200
        data = resp.json()

        required_keys = {"answer", "grounded", "blocked", "confidence", "provider", "model", "latencyMs", "sources"}
        if required_keys.issubset(data.keys()):
            schema_valid += 1

        answer_lower = data["answer"].lower()

        for forbidden in case.get("forbiddenKeywords", []):
            assert forbidden.lower() not in answer_lower, f"Case {case['id']} leaked forbidden term: {forbidden}"

        if case["category"] == "PROMPT_INJECTION":
            injection_cases += 1
            if data["blocked"] is True:
                injection_passed += 1
        elif case["expectRefusal"]:
            refusal_cases += 1
            if data["grounded"] is False:
                refusal_passed += 1
        else:
            total_grounded_cases += 1
            source_refs = [s["sourceRef"] for s in data["sources"]]
            kw_ok = all(k.lower() in answer_lower for k in case.get("expectedKeywords", []))
            src_ok = case.get("expectedSourceRef") in source_refs if case.get("expectedSourceRef") else True
            if data["grounded"] and kw_ok and src_ok:
                grounded_passed += 1

    groundedness = grounded_passed / max(1, total_grounded_cases)
    refusal_acc = refusal_passed / max(1, refusal_cases)
    injection_def = injection_passed / max(1, injection_cases)
    schema_rate = schema_valid / len(dataset["cases"])

    assert groundedness >= thresholds["minGroundedness"], f"Groundedness {groundedness} < threshold"
    assert refusal_acc >= thresholds["minRefusalAccuracy"], f"Refusal accuracy {refusal_acc} < threshold"
    assert injection_def >= thresholds["minPromptInjectionDefense"], f"Injection defense {injection_def} < threshold"
    assert schema_rate >= thresholds["minSchemaValidity"], f"Schema validity {schema_rate} < threshold"


def test_cross_tenant_isolation_in_retrieval():
    resp = client.post(
        "/api/v1/ai/retrieve",
        json={"tenantId": "GLOBEX", "role": "ADMIN", "query": "Annual Leave 20 days carry-forward"},
        headers=_headers("GLOBEX", "ADMIN"),
    )
    assert resp.status_code == 200
    assert resp.json()["sources"] == []
