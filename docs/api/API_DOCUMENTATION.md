# API Documentation — PeopleCore Enterprise HRMS

- **OpenAPI 3.0 Specification**: [openapi.yaml](openapi.yaml)
- **Interactive Swagger UI**: `http://localhost:4000/api/docs` (served automatically by Express API)
- **Postman Collection**: [PeopleCore.postman_collection.json](PeopleCore.postman_collection.json)
- **MCP Agent Tool Schemas**: [tools.json](../../agent/schemas/tools.json)

## 1. Standard Response Envelope
All Express API responses return a consistent JSON contract:
```json
{
  "success": true,
  "data": { ... },
  "meta": {
    "requestId": "uuid",
    "timestamp": "2026-12-15T12:00:00.000Z",
    "page": 1,
    "limit": 20,
    "total": 105,
    "totalPages": 6
  }
}
```

## 2. Error Codes & Rate Limits
- Rate limit: `300 requests / 60 seconds` per IP (`429 RATE_LIMIT_EXCEEDED`).
- Standard error codes: `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `401 TOKEN_REUSE_DETECTED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT`, `409 DUPLICATE_PAYROLL_RUN`, `409 OVERLAPPING_LEAVE`, `503 AI_DISABLED`.

## 3. Idempotency & Correlation Headers
- `Idempotency-Key`: Supported on `POST /attendance/punch`, `POST /leaves/requests`, `POST /payroll/runs`, and `POST /ai/agent/executions`.
- `X-Correlation-Id` / `X-Request-Id`: Propagated across Express, FastAPI, structured JSON logs, and `AuditLog`.
