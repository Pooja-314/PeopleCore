"""
Python AI Data & Knowledge Pipeline (Assessment 05 AI Extension).
Provides typed ingestion, normalization, SHA-256 deduplication, sentence chunking,
and deterministic normalized vector embedding generation with partial-failure resilience.
"""

from __future__ import annotations

import hashlib
import math
import re
from typing import Dict, List, Optional
from pydantic import BaseModel, Field


class RawKnowledgeRecord(BaseModel):
    tenantId: str = Field(..., min_length=1)
    sourceRef: str = Field(..., min_length=3)
    title: str = Field(..., min_length=2)
    category: str = Field(default="POLICY")
    content: str
    allowedRoles: List[str] = Field(default_factory=lambda: ["EMPLOYEE", "MANAGER", "HR_OFFICER", "PAYROLL_SPECIALIST", "ADMIN"])


class ProcessedChunk(BaseModel):
    tenantId: str
    sourceRef: str
    title: str
    category: str
    chunkIndex: int
    content: str
    contentHash: str
    tokenCount: int
    embedding: List[float]
    allowedRoles: List[str]


class PipelineBatchResult(BaseModel):
    processedDocuments: int
    skippedEmpty: int
    skippedDuplicates: int
    totalChunks: int
    chunks: List[ProcessedChunk]
    errors: List[Dict[str, str]]


def normalize_text(text: str) -> str:
    cleaned = re.sub(r"\s+", " ", text or "").strip()
    return cleaned


def compute_embedding(text: str, dims: int = 64) -> List[float]:
    vec = [0.0] * dims
    tokens = [t for t in re.sub(r"[^a-z0-9\s]", " ", text.lower()).split() if len(t) > 2]
    for token in tokens:
        digest = hashlib.sha256(token.encode("utf-8")).digest()
        for i in range(4):
            idx = digest[i] % dims
            sign = 1.0 if digest[i + 4] % 2 == 0 else -1.0
            vec[idx] += sign
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [round(v / norm, 6) for v in vec]


def chunk_text(text: str, max_sentences: int = 3, stride: int = 2) -> List[str]:
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", text) if s.strip()]
    if not sentences:
        return []
    chunks = []
    for i in range(0, len(sentences), stride):
        chunk = " ".join(sentences[i : i + max_sentences]).strip()
        if chunk:
            chunks.append(chunk)
        if i + max_sentences >= len(sentences):
            break
    return chunks


def run_knowledge_pipeline(records: List[RawKnowledgeRecord], seen_hashes: Optional[set] = None) -> PipelineBatchResult:
    dedup = seen_hashes if seen_hashes is not None else set()
    processed_docs = 0
    skipped_empty = 0
    skipped_duplicates = 0
    all_chunks: List[ProcessedChunk] = []
    errors: List[Dict[str, str]] = []

    for rec in records:
        try:
            normalized = normalize_text(rec.content)
            if len(normalized) < 15:
                skipped_empty += 1
                continue

            doc_hash = hashlib.sha256(f"{rec.tenantId}:{rec.sourceRef}:{normalized}".encode("utf-8")).hexdigest()
            if doc_hash in dedup:
                skipped_duplicates += 1
                continue
            dedup.add(doc_hash)

            pieces = chunk_text(normalized)
            for idx, piece in enumerate(pieces):
                all_chunks.append(
                    ProcessedChunk(
                        tenantId=rec.tenantId,
                        sourceRef=rec.sourceRef,
                        title=rec.title,
                        category=rec.category,
                        chunkIndex=idx,
                        content=piece,
                        contentHash=doc_hash,
                        tokenCount=max(1, int(len(piece.split()) * 1.3)),
                        embedding=compute_embedding(piece),
                        allowedRoles=rec.allowedRoles,
                    )
                )
            processed_docs += 1
        except Exception as exc:
            errors.append({"sourceRef": rec.sourceRef, "error": str(exc)})

    return PipelineBatchResult(
        processedDocuments=processed_docs,
        skippedEmpty=skipped_empty,
        skippedDuplicates=skipped_duplicates,
        totalChunks=len(all_chunks),
        chunks=all_chunks,
        errors=errors,
    )
