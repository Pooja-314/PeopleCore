import { Router } from 'express';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { prisma } from '../../infrastructure/prisma';
import { env } from '../../config/env';
import { authenticate, requirePermission } from '../../middleware/auth';
import { AppError, sendSuccess } from '../../middleware/errorHandler';
import { validateBody } from '../../middleware/validate';
import { inspectPromptSafety, validateSafeOutput } from './guardrails';
import { retrieveAuthorizedChunks, ingestAiDocument, revokeAiDocument } from './rag.service';
import { getLlmProvider } from './llm.provider';
import { runLeaveOperationsAgent, decideHumanApproval } from './agent.service';
import { metrics } from '../../infrastructure/metrics';
import { resolveRepoFile } from '../../infrastructure/paths';
import { recordAudit } from '../audit/audit.service';
import { assertConversationAccess } from '../security/authz.helpers';

export const aiRouter = Router();
aiRouter.use(authenticate);

const chatSchema = z.object({
  conversationId: z.string().uuid().optional(),
  message: z.string().min(2).max(2000),
  category: z.string().optional(),
  stream: z.boolean().default(false),
});

const feedbackSchema = z.object({
  rating: z.union([z.literal(1), z.literal(-1)]),
  note: z.string().max(500).optional(),
});

const ingestDocSchema = z.object({
  title: z.string().min(3).max(200),
  category: z.enum(['POLICY', 'HANDBOOK', 'PAYROLL_GUIDE', 'ONBOARDING', 'ANALYTICS']).default('POLICY'),
  sourceRef: z.string().min(4).max(200),
  content: z.string().min(20).max(50000),
  allowedRoles: z.array(z.enum(['EMPLOYEE', 'MANAGER', 'HR_OFFICER', 'PAYROLL_SPECIALIST', 'ADMIN'])).min(1),
});

const runAgentSchema = z.object({
  prompt: z.string().min(5).max(1000),
  departmentId: z.string().uuid().optional(),
  idempotencyKey: z.string().min(4).max(128).optional(),
});

const approvalDecisionSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  note: z.string().max(500).optional(),
});

async function assertAiEnabled(tenantId: string, flagKey: string) {
  if (!env.AI_ENABLED) {
    throw new AppError(503, 'AI_DISABLED', 'AI features are disabled by system configuration. Core HRMS workflows remain available.');
  }
  const flag = await prisma.featureFlag.findUnique({
    where: { tenantId_key: { tenantId, key: flagKey } },
  });
  if (flag && !flag.enabled) {
    throw new AppError(503, 'FEATURE_FLAG_DISABLED', `Feature '${flagKey}' is currently disabled by administrator.`);
  }
}

// GET /api/v1/ai/tools — MCP-compatible tool registry catalog (Docker- & workspace-safe path)
aiRouter.get('/tools', requirePermission('ai:query'), (_req, res) => {
  try {
    const schemaPath = resolveRepoFile('agent/schemas/tools.json');
    const raw = schemaPath ? JSON.parse(fs.readFileSync(schemaPath, 'utf-8')) : { tools: [] };
    return res.json({ success: true, data: raw });
  } catch {
    return res.json({ success: true, data: { tools: [] } });
  }
});

// GET /api/v1/ai/conversations — User's own conversation history
aiRouter.get('/conversations', requirePermission('ai:query'), async (req, res, next) => {
  try {
    const convs = await prisma.aiConversation.findMany({
      where: { tenantId: req.user!.tenantId, userId: req.user!.id },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
      orderBy: { updatedAt: 'desc' },
      take: 20,
    });
    return sendSuccess(req, res, convs);
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/ai/chat — Grounded RAG Assistant (supports JSON & SSE progressive streaming)
aiRouter.post('/chat', requirePermission('ai:query'), validateBody(chatSchema), async (req, res, next) => {
  try {
    await assertAiEnabled(req.user!.tenantId, 'ai_assistant');
    metrics.inc('aiRequestsTotal');

    const body = req.body as z.infer<typeof chatSchema>;
    const safety = inspectPromptSafety(body.message);

    // Ensure conversation exists and belongs to the authenticated user & tenant (H-03)
    let conversationId = body.conversationId;
    if (conversationId) {
      const existingConv = await prisma.aiConversation.findUnique({
        where: { id: conversationId },
        select: { id: true, tenantId: true, userId: true },
      });
      assertConversationAccess(req.user!, existingConv);
    } else {
      const conv = await prisma.aiConversation.create({
        data: {
          tenantId: req.user!.tenantId,
          userId: req.user!.id,
          title: body.message.slice(0, 60),
          promptVersion: env.AI_PROMPT_VERSION,
        },
      });
      conversationId = conv.id;
    }

    await prisma.aiMessage.create({
      data: {
        conversationId,
        role: 'USER',
        content: body.message,
        correlationId: req.correlationId,
      },
    });

    if (!safety.safe) {
      await recordAudit({
        tenantId: req.user!.tenantId,
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: 'AI_PROMPT_INJECTION_BLOCKED',
        resourceType: 'AiConversation',
        resourceId: conversationId,
        correlationId: req.correlationId,
        status: 'DENIED',
      });

      const blockedMsg = await prisma.aiMessage.create({
        data: {
          conversationId,
          role: 'ASSISTANT',
          content: safety.reason!,
          provider: 'guardrail',
          model: 'safety-filter',
          promptVersion: env.AI_PROMPT_VERSION,
          correlationId: req.correlationId,
        },
      });

      return sendSuccess(req, res, {
        conversationId,
        message: blockedMsg,
        sources: [],
        blocked: true,
        grounded: false,
      });
    }

    // 1. Role- and Tenant-isolated RAG retrieval
    const sources = await retrieveAuthorizedChunks({
      tenantId: req.user!.tenantId,
      role: req.user!.role,
      query: body.message,
      category: body.category,
    });

    // 2. Live authorized HRMS context for natural-language employee/leave/analytics queries
    let liveContextSummary: string | undefined;
    const qLower = body.message.toLowerCase();
    if (qLower.includes('my leave') || qLower.includes('leave balance')) {
      if (req.user!.employeeId) {
        const bals = await prisma.leaveBalance.findMany({
          where: { tenantId: req.user!.tenantId, employeeId: req.user!.employeeId, year: 2026 },
          include: { leaveType: true },
        });
        if (bals.length > 0) {
          liveContextSummary = bals
            .map(
              (b) =>
                `${b.leaveType.name}: ${(Number(b.allocatedDays) + Number(b.carriedForward) - Number(b.usedDays) - Number(b.pendingDays)).toFixed(1)} available (${b.usedDays} used, ${b.pendingDays} pending)`
            )
            .join(' | ');
        }
      }
    } else if (qLower.includes('headcount') || qLower.includes('how many employees')) {
      const count = await prisma.employee.count({
        where: { tenantId: req.user!.tenantId, status: { in: ['ACTIVE', 'PROBATION'] }, deletedAt: null },
      });
      liveContextSummary = `Active organization headcount: ${count} employees.`;
    }

    // 3. Call provider-agnostic LLM
    const provider = getLlmProvider();
    const llmResp = await provider.generate({
      query: body.message,
      role: req.user!.role,
      sources,
      liveContextSummary,
      promptVersion: env.AI_PROMPT_VERSION,
      correlationId: req.correlationId,
    });

    const safeAnswer = validateSafeOutput(llmResp.answer, req.user!.role);
    metrics.inc('aiTotalLatencyMs', llmResp.latencyMs);
    metrics.inc('aiTokensUsedTotal', llmResp.tokenUsage.totalTokens);

    const assistantMsg = await prisma.aiMessage.create({
      data: {
        conversationId,
        role: 'ASSISTANT',
        content: safeAnswer,
        sourcesJson: sources.map((s) => ({
          title: s.title,
          sourceRef: s.sourceRef,
          category: s.category,
          score: s.score,
        })),
        model: llmResp.model,
        provider: llmResp.provider,
        promptVersion: llmResp.promptVersion,
        latencyMs: llmResp.latencyMs,
        tokenUsageJson: llmResp.tokenUsage,
        correlationId: req.correlationId,
      },
    });

    if (body.stream) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      const words = safeAnswer.split(' ');
      for (let i = 0; i < words.length; i += 4) {
        const chunk = words.slice(i, i + 4).join(' ') + ' ';
        res.write(`data: ${JSON.stringify({ type: 'token', content: chunk })}\n\n`);
      }
      res.write(
        `data: ${JSON.stringify({
          type: 'done',
          conversationId,
          messageId: assistantMsg.id,
          sources: assistantMsg.sourcesJson,
          confidence: llmResp.confidence,
          grounded: llmResp.grounded,
        })}\n\n`
      );
      return res.end();
    }

    return sendSuccess(req, res, {
      conversationId,
      message: assistantMsg,
      sources: assistantMsg.sourcesJson,
      confidence: llmResp.confidence,
      grounded: llmResp.grounded,
      provider: llmResp.provider,
      model: llmResp.model,
      promptVersion: llmResp.promptVersion,
      latencyMs: llmResp.latencyMs,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/ai/messages/:id/feedback — User feedback on own AI conversation messages (H-03)
aiRouter.post('/messages/:id/feedback', requirePermission('ai:query'), validateBody(feedbackSchema), async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof feedbackSchema>;
    const existing = await prisma.aiMessage.findUnique({
      where: { id: req.params.id },
      include: { conversation: { select: { tenantId: true, userId: true } } },
    });
    if (!existing || existing.conversation.tenantId !== req.user!.tenantId) {
      throw new AppError(404, 'MESSAGE_NOT_FOUND', 'Message not found');
    }
    assertConversationAccess(req.user!, existing.conversation);

    const updated = await prisma.aiMessage.update({
      where: { id: existing.id },
      data: { feedbackRating: body.rating, feedbackNote: body.note },
    });
    return sendSuccess(req, res, updated);
  } catch (err) {
    next(err);
  }
});

// Knowledge base document management (HR / Admin)
aiRouter.get('/documents', requirePermission('ai:manage'), async (req, res, next) => {
  try {
    const docs = await prisma.aiDocument.findMany({
      where: { tenantId: req.user!.tenantId, deletedAt: null },
      include: { _count: { select: { chunks: true } } },
      orderBy: { updatedAt: 'desc' },
    });
    return sendSuccess(req, res, docs);
  } catch (err) {
    next(err);
  }
});

aiRouter.post('/documents', requirePermission('ai:manage'), validateBody(ingestDocSchema), async (req, res, next) => {
  try {
    const result = await ingestAiDocument({
      tenantId: req.user!.tenantId,
      ...req.body,
    });
    return sendSuccess(req, res, result, 201);
  } catch (err) {
    next(err);
  }
});

aiRouter.post('/documents/:id/revoke', requirePermission('ai:manage'), async (req, res, next) => {
  try {
    await revokeAiDocument(req.user!.tenantId, req.params.id);
    return sendSuccess(req, res, { revoked: true });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// STATEFUL AGENTIC WORKFLOW & HUMAN-IN-THE-LOOP APPROVALS
// ============================================================================

aiRouter.get('/agent/executions', requirePermission('agent:run'), async (req, res, next) => {
  try {
    const canViewAll = req.user!.role === 'ADMIN' || req.user!.permissions.includes('leaves:approve_all');
    const executions = await prisma.agentExecution.findMany({
      where: {
        tenantId: req.user!.tenantId,
        ...(!canViewAll ? { userId: req.user!.id } : {}),
      },
      include: {
        checkpoints: { orderBy: { stepNumber: 'asc' } },
        approvals: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    return sendSuccess(req, res, executions);
  } catch (err) {
    next(err);
  }
});

aiRouter.post('/agent/executions', requirePermission('agent:run'), validateBody(runAgentSchema), async (req, res, next) => {
  try {
    await assertAiEnabled(req.user!.tenantId, 'agent_workflow');
    const body = req.body as z.infer<typeof runAgentSchema>;
    const result = await runLeaveOperationsAgent({
      tenantId: req.user!.tenantId,
      user: req.user!,
      prompt: body.prompt,
      departmentId: body.departmentId,
      idempotencyKey: body.idempotencyKey || (req.headers['idempotency-key'] as string | undefined),
      correlationId: req.correlationId,
    });
    return sendSuccess(req, res, result, 201);
  } catch (err) {
    next(err);
  }
});

aiRouter.post(
  '/agent/approvals/:approvalId/decide',
  requirePermission('agent:approve'),
  validateBody(approvalDecisionSchema),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof approvalDecisionSchema>;
      const result = await decideHumanApproval({
        tenantId: req.user!.tenantId,
        user: req.user!,
        approvalId: req.params.approvalId,
        decision: body.decision,
        note: body.note,
        correlationId: req.correlationId,
      });
      return sendSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  }
);
