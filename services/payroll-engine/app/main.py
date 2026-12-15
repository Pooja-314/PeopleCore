"""PeopleCore FastAPI Payroll Calculation Microservice."""

import hmac
import os
import time
from typing import Optional

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.responses import PlainTextResponse

from app.calculator import (
    PayrollBatchRequest,
    PayrollBatchResponse,
    PayrollItemInput,
    PayrollItemOutput,
    calculate_employee_payroll,
    calculate_payroll_batch,
)

DEFAULT_DEV_TOKEN = "peoplecore_internal_service_token_dev"

app = FastAPI(
    title="PeopleCore Payroll Engine",
    version="1.0.0",
    description="Decimal-precision, reproducible payroll calculation microservice.",
)

METRICS = {"calculations_total": 0, "batches_total": 0, "errors_total": 0, "auth_failures_total": 0}
START_TIME = time.time()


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


def verify_internal_token(x_internal_token: Optional[str] = Header(default=None, alias="X-Internal-Token")) -> None:
    configured = _get_configured_internal_token()
    if not x_internal_token:
        METRICS["auth_failures_total"] += 1
        raise HTTPException(status_code=401, detail="Missing internal service token")
    if not hmac.compare_digest(x_internal_token.encode("utf-8"), configured.encode("utf-8")):
        METRICS["auth_failures_total"] += 1
        raise HTTPException(status_code=403, detail="Invalid internal service token")


@app.get("/health")
def health():
    return {
        "status": "ok",
        "service": "peoplecore-payroll-engine",
        "uptimeSeconds": int(time.time() - START_TIME),
    }


@app.get("/ready")
def ready():
    return {"status": "ready", "decimalPrecision": True, "roundingMode": "ROUND_HALF_UP"}


@app.get("/metrics", response_class=PlainTextResponse)
def get_metrics(_auth: None = Depends(verify_internal_token)):
    return "\n".join(f"peoplecore_payroll_{k} {v}" for k, v in METRICS.items()) + "\n"


@app.post("/api/v1/payroll/calculate", response_model=PayrollItemOutput)
def calculate_single(
    item: PayrollItemInput,
    _auth: None = Depends(verify_internal_token),
):
    METRICS["calculations_total"] += 1
    return calculate_employee_payroll(item)


@app.post("/api/v1/payroll/calculate-batch", response_model=PayrollBatchResponse)
def calculate_batch(
    req: PayrollBatchRequest,
    _auth: None = Depends(verify_internal_token),
):
    try:
        res = calculate_payroll_batch(req)
        METRICS["batches_total"] += 1
        METRICS["calculations_total"] += res.employeeCount
        return res
    except ValueError as exc:
        METRICS["errors_total"] += 1
        raise HTTPException(status_code=400, detail=str(exc)) from exc
