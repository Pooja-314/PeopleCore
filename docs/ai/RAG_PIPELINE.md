# RAG Pipeline — PeopleCore

```mermaid
flowchart LR
    DOC[HR Policy / Handbook Document] --> NORM[Text Normalization & SHA-256 Deduplication]
    NORM --> CHUNK[Overlapping Sentence Chunking]
    CHUNK --> EMB[64-Dim Normalized Embedding Vector]
    EMB --> DB[(PostgreSQL AiDocument & AiChunk)]
    Q[User Query] --> GUARD[Prompt Injection Guardrail]
    GUARD --> FILTER["Tenant + Role + Non-Revoked Filter"]
    FILTER --> DB
    DB --> SCORE[Hybrid Cosine + Lexical Similarity]
    SCORE --> SAN[Indirect Injection Sanitizer]
    SAN --> LLM[Grounded Answer + Source Citations]
```

## Security Guarantees
- Every `AiChunk` stores `tenantId`, `allowedRoles`, and references `AiDocument` (`revokedAt`, `deletedAt`, `retentionUntil`).
- Revoking a document via `POST /api/v1/ai/documents/:id/revoke` immediately excludes all its chunks from future retrieval.
- Python batch ingestion pipeline (`services/workforce-analytics/app/pipeline.py`) handles empty content, duplicates, and malformed inputs with resumable batch statistics.
