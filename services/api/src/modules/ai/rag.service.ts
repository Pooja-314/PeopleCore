import crypto from 'crypto';
import { prisma } from '../../infrastructure/prisma';
import { metrics } from '../../infrastructure/metrics';
import { sanitizeRetrievedChunk } from './guardrails';

export interface RetrievedSource {
  documentId: string;
  title: string;
  sourceRef: string;
  category: string;
  chunkIndex: number;
  content: string;
  score: number;
}

export function computeEmbedding(text: string, dims = 64): number[] {
  const vec = new Array<number>(dims).fill(0);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 2);

  for (const token of tokens) {
    const hash = crypto.createHash('sha256').update(token).digest();
    for (let i = 0; i < 4; i++) {
      const idx = hash[i] % dims;
      const sign = hash[i + 4] % 2 === 0 ? 1 : -1;
      vec[idx] += sign;
    }
  }
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
  return vec.map((v) => Number((v / norm).toFixed(6)));
}

function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < len; i++) dot += a[i] * b[i];
  return dot;
}

function lexicalOverlapScore(query: string, content: string): number {
  const qTokens = new Set(
    query
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 2)
  );
  if (qTokens.size === 0) return 0;
  const cLower = content.toLowerCase();
  let matches = 0;
  for (const qt of qTokens) {
    if (cLower.includes(qt)) matches++;
  }
  return matches / qTokens.size;
}

/**
 * Tenant- and Role-isolated RAG retrieval.
 * Never returns chunks from another tenant, unauthorized role, or revoked/deleted documents.
 */
export async function retrieveAuthorizedChunks(params: {
  tenantId: string;
  role: string;
  query: string;
  category?: string;
  topK?: number;
}): Promise<RetrievedSource[]> {
  metrics.inc('ragRetrievalsTotal');
  const topK = params.topK ?? 4;
  const now = new Date();

  const chunks = await prisma.aiChunk.findMany({
    where: {
      tenantId: params.tenantId,
      allowedRoles: { has: params.role },
      document: {
        tenantId: params.tenantId,
        revokedAt: null,
        deletedAt: null,
        OR: [{ retentionUntil: null }, { retentionUntil: { gt: now } }],
        ...(params.category ? { category: params.category } : {}),
      },
    },
    include: {
      document: { select: { id: true, title: true, sourceRef: true, category: true } },
    },
  });

  const qVec = computeEmbedding(params.query);

  const scored: RetrievedSource[] = chunks
    .map((c) => {
      const vecScore = cosineSimilarity(qVec, c.embedding);
      const lexScore = lexicalOverlapScore(params.query, `${c.document.title} ${c.content}`);
      const combined = Number((vecScore * 0.45 + lexScore * 0.55).toFixed(4));
      return {
        documentId: c.document.id,
        title: c.document.title,
        sourceRef: c.document.sourceRef,
        category: c.document.category,
        chunkIndex: c.chunkIndex,
        content: sanitizeRetrievedChunk(c.content),
        score: combined,
      };
    })
    .filter((s) => s.score >= 0.18)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  return scored;
}

/**
 * Ingest or re-index a document with chunking, deduplication hash, and role scoping.
 */
export async function ingestAiDocument(params: {
  tenantId: string;
  title: string;
  category: string;
  sourceRef: string;
  content: string;
  allowedRoles: string[];
  retentionUntil?: Date | null;
}) {
  const contentHash = crypto.createHash('sha256').update(params.content).digest('hex');

  const existing = await prisma.aiDocument.findUnique({
    where: { tenantId_sourceRef: { tenantId: params.tenantId, sourceRef: params.sourceRef } },
  });

  if (existing && existing.contentHash === contentHash && !existing.revokedAt && !existing.deletedAt) {
    return { document: existing, reindexed: false, chunkCount: 0 };
  }

  const doc = await prisma.aiDocument.upsert({
    where: { tenantId_sourceRef: { tenantId: params.tenantId, sourceRef: params.sourceRef } },
    update: {
      title: params.title,
      category: params.category,
      content: params.content,
      contentHash,
      allowedRoles: params.allowedRoles,
      retentionUntil: params.retentionUntil ?? null,
      revokedAt: null,
      deletedAt: null,
      version: { increment: 1 },
    },
    create: {
      tenantId: params.tenantId,
      title: params.title,
      category: params.category,
      sourceRef: params.sourceRef,
      content: params.content,
      contentHash,
      allowedRoles: params.allowedRoles,
      retentionUntil: params.retentionUntil ?? null,
    },
  });

  const sentences = params.content.split(/(?<=[.!?])\s+/).filter(Boolean);
  const chunkTexts: string[] = [];
  for (let i = 0; i < Math.max(1, sentences.length); i += 2) {
    const slice = sentences.slice(i, i + 3).join(' ');
    if (slice.trim()) chunkTexts.push(slice.trim());
  }

  await prisma.aiChunk.deleteMany({ where: { documentId: doc.id } });
  for (let idx = 0; idx < chunkTexts.length; idx++) {
    await prisma.aiChunk.create({
      data: {
        tenantId: params.tenantId,
        documentId: doc.id,
        chunkIndex: idx,
        content: chunkTexts[idx],
        tokenCount: Math.ceil(chunkTexts[idx].split(/\s+/).length * 1.3),
        embedding: computeEmbedding(chunkTexts[idx]),
        allowedRoles: params.allowedRoles,
        metadataJson: { title: doc.title, sourceRef: doc.sourceRef, category: doc.category, version: doc.version },
      },
    });
  }

  return { document: doc, reindexed: true, chunkCount: chunkTexts.length };
}

export async function revokeAiDocument(tenantId: string, documentId: string) {
  return prisma.aiDocument.updateMany({
    where: { id: documentId, tenantId },
    data: { revokedAt: new Date() },
  });
}
