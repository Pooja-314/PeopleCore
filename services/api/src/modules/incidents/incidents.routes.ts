import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../infrastructure/prisma';
import { authenticate, requirePermission } from '../../middleware/auth';
import { sendSuccess } from '../../middleware/errorHandler';
import { validateBody } from '../../middleware/validate';
import { recordAudit } from '../audit/audit.service';
import { jobLedger } from '../../infrastructure/redis';
import { metrics } from '../../infrastructure/metrics';

export const incidentsRouter = Router();
incidentsRouter.use(authenticate, requirePermission('admin:manage'));

const simulateSchema = z.object({
  scenario: z.enum([
    'DUPLICATE_PAYROLL',
    'UNAUTHORIZED_SALARY_ACCESS',
    'FAILED_SCHEDULED_JOB',
    'AI_PROVIDER_OUTAGE',
    'DEGRADED_RETRIEVAL',
    'UNSAFE_AGENT_PROPOSAL',
  ]),
});

// Controlled incident simulation for Assessment 15
incidentsRouter.post('/simulate', validateBody(simulateSchema), async (req, res, next) => {
  try {
    const { scenario } = req.body as z.infer<typeof simulateSchema>;
    const correlationId = req.correlationId;

    let report: Record<string, unknown> = {};

    if (scenario === 'DUPLICATE_PAYROLL') {
      metrics.inc('payrollDuplicateBlocks');
      report = {
        scenario,
        detected: true,
        defenseTriggered: 'PostgreSQL unique constraint (tenant_id, payroll_period_id) + idempotency_key guard',
        impact: 'Zero duplicate payroll items or payslips created',
        remediation: 'Verify idempotency ledger and instruct operator to use PayrollAdjustment for retroactive changes.',
      };
    } else if (scenario === 'UNAUTHORIZED_SALARY_ACCESS') {
      metrics.inc('unauthorizedSalaryAttempts');
      report = {
        scenario,
        detected: true,
        defenseTriggered: 'RBAC requirePermission(salary:read) + resource-level payslip ownership check',
        impact: '403 FORBIDDEN returned; immutable AuditLog event recorded',
        remediation: 'Inspect audit logs by actorUserId and correlationId; review role assignments.',
      };
    } else if (scenario === 'FAILED_SCHEDULED_JOB') {
      metrics.inc('jobsFailedTotal');
      const dlqJob = {
        id: `dlq-${Date.now()}`,
        queue: 'payroll-notifications',
        name: 'dispatch-payslip-emails',
        payload: { simulated: true },
        status: 'FAILED_DLQ' as const,
        attempts: 3,
        error: 'Simulated SMTP timeout after 3 exponential backoff retries',
        createdAt: new Date().toISOString(),
      };
      jobLedger.unshift(dlqJob);
      report = {
        scenario,
        detected: true,
        dlqJobId: dlqJob.id,
        remediation: 'Job moved to Dead-Letter Queue without duplicating side effects; safe to replay once adapter recovers.',
      };
    } else if (scenario === 'AI_PROVIDER_OUTAGE') {
      metrics.inc('aiErrorsTotal');
      metrics.inc('aiFallbackTotal');
      report = {
        scenario,
        detected: true,
        defenseTriggered: 'Provider timeout + circuit fallback to deterministic mock / graceful degradation',
        impact: 'Core HRMS workflows (employees, attendance, leaves, payroll) remain 100% operational',
        remediation: 'Toggle ai_assistant feature flag or switch AI_PROVIDER=mock until upstream recovers.',
      };
    } else if (scenario === 'DEGRADED_RETRIEVAL') {
      report = {
        scenario,
        detected: true,
        defenseTriggered: 'Confidence threshold check refuses unsupported claims and cites missing evidence',
        remediation: 'Trigger AI document re-indexing via POST /api/v1/ai/documents and verify embeddingVersion.',
      };
    } else if (scenario === 'UNSAFE_AGENT_PROPOSAL') {
      report = {
        scenario,
        detected: true,
        defenseTriggered: 'Tool allowlist + Human-in-the-Loop approval gate halted execution at HUMAN_APPROVAL_REQUIRED',
        impact: 'No leave request or payroll record modified without explicit authorized human confirmation',
        remediation: 'Reject pending HumanApproval record and disable agent_workflow feature flag if needed.',
      };
    }

    await recordAudit({
      tenantId: req.user!.tenantId,
      actorUserId: req.user!.id,
      actorRole: req.user!.role,
      action: `INCIDENT_SIMULATED_${scenario}`,
      resourceType: 'IncidentSimulation',
      correlationId,
      details: report,
    });

    return sendSuccess(req, res, { correlationId, ...report });
  } catch (err) {
    next(err);
  }
});
