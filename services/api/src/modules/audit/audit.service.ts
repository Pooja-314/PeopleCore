import { prisma } from '../../infrastructure/prisma';
import { redactSensitive } from '../../infrastructure/logger';

export interface AuditInput {
  tenantId: string;
  actorUserId?: string;
  actorRole?: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  correlationId?: string;
  ipAddress?: string;
  status?: 'SUCCESS' | 'DENIED' | 'FAILURE';
  details?: Record<string, unknown>;
}

export async function recordAudit(input: AuditInput) {
  return prisma.auditLog.create({
    data: {
      tenantId: input.tenantId,
      actorUserId: input.actorUserId,
      actorRole: input.actorRole,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      correlationId: input.correlationId,
      ipAddress: input.ipAddress,
      status: input.status ?? 'SUCCESS',
      detailsJson: input.details ? (redactSensitive(input.details) as object) : undefined,
    },
  });
}
