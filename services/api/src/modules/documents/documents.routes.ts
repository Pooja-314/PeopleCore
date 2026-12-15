import { Router } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { z } from 'zod';
import { prisma } from '../../infrastructure/prisma';
import { env } from '../../config/env';
import { authenticate, requirePermission } from '../../middleware/auth';
import { AppError, sendSuccess } from '../../middleware/errorHandler';
import { recordAudit } from '../audit/audit.service';

export const documentsRouter = Router();
documentsRouter.use(authenticate);

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/json',
  'image/png',
  'image/jpeg',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB max
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      cb(new AppError(400, 'INVALID_FILE_TYPE', `Unsupported file type: ${file.mimetype}`));
      return;
    }
    cb(null, true);
  },
});

const uploadMetaSchema = z.object({
  employeeId: z.string().uuid(),
  title: z.string().min(2).max(160),
  category: z.enum(['OFFER_LETTER', 'ID_PROOF', 'CONTRACT', 'TAX_FORM', 'POLICY', 'PAYSLIP', 'OTHER']).default('OTHER'),
  accessScope: z.enum(['PUBLIC_TENANT', 'EMPLOYEE_HR', 'HR_ONLY', 'PAYROLL_ONLY']).default('EMPLOYEE_HR'),
  expiresAt: z.string().optional(),
});

function canAccessDocument(
  user: NonNullable<Express.Request['user']>,
  doc: { employeeId: string; accessScope: string }
): boolean {
  if (user.role === 'ADMIN') return true;
  if (doc.accessScope === 'PUBLIC_TENANT') return true;
  if (doc.accessScope === 'PAYROLL_ONLY') return user.role === 'PAYROLL_SPECIALIST';
  if (doc.accessScope === 'HR_ONLY') return user.role === 'HR_OFFICER';
  if (doc.accessScope === 'EMPLOYEE_HR') {
    return user.role === 'HR_OFFICER' || user.employeeId === doc.employeeId;
  }
  return false;
}

documentsRouter.get('/', requirePermission('documents:read'), async (req, res, next) => {
  try {
    const employeeId = req.query.employeeId as string | undefined;
    const docs = await prisma.employeeDocument.findMany({
      where: {
        tenantId: req.user!.tenantId,
        deletedAt: null,
        ...(employeeId ? { employeeId } : {}),
      },
      include: {
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const authorized = docs.filter((d) => canAccessDocument(req.user!, d));
    return sendSuccess(req, res, authorized);
  } catch (err) {
    next(err);
  }
});

documentsRouter.post('/', requirePermission('documents:write'), upload.single('file'), async (req, res, next) => {
  try {
    const meta = uploadMetaSchema.parse(req.body);
    const employee = await prisma.employee.findFirst({
      where: { id: meta.employeeId, tenantId: req.user!.tenantId },
    });
    if (!employee) throw new AppError(404, 'EMPLOYEE_NOT_FOUND', 'Employee not found');

    const fileBuffer = req.file?.buffer ?? Buffer.from(req.body.content || 'Synthetic PeopleCore document content', 'utf-8');
    const fileName = (req.file?.originalname || `${meta.title.replace(/[^a-z0-9]/gi, '_')}.txt`).replace(/[^a-zA-Z0-9._-]/g, '_');
    const mimeType = req.file?.mimetype || 'text/plain';
    const checksum = crypto.createHash('sha256').update(fileBuffer).digest('hex');

    const storageDir = path.resolve(process.cwd(), env.STORAGE_LOCAL_DIR, req.user!.tenantId);
    fs.mkdirSync(storageDir, { recursive: true });
    const storageKey = `${crypto.randomUUID()}_${fileName}`;
    fs.writeFileSync(path.join(storageDir, storageKey), fileBuffer);

    const prevVersions = await prisma.employeeDocument.count({
      where: { tenantId: req.user!.tenantId, employeeId: meta.employeeId, title: meta.title },
    });

    const doc = await prisma.employeeDocument.create({
      data: {
        tenantId: req.user!.tenantId,
        employeeId: meta.employeeId,
        title: meta.title,
        category: meta.category,
        fileName,
        mimeType,
        fileSize: fileBuffer.length,
        storageKey,
        checksum,
        version: prevVersions + 1,
        accessScope: meta.accessScope,
        expiresAt: meta.expiresAt ? new Date(meta.expiresAt) : null,
        uploadedById: req.user!.id,
      },
    });

    await recordAudit({
      tenantId: req.user!.tenantId,
      actorUserId: req.user!.id,
      actorRole: req.user!.role,
      action: 'DOCUMENT_UPLOADED',
      resourceType: 'EmployeeDocument',
      resourceId: doc.id,
      correlationId: req.correlationId,
      details: { category: doc.category, accessScope: doc.accessScope, version: doc.version },
    });

    return sendSuccess(req, res, doc, 201);
  } catch (err) {
    next(err);
  }
});

documentsRouter.get('/:id/download', requirePermission('documents:read'), async (req, res, next) => {
  try {
    const doc = await prisma.employeeDocument.findFirst({
      where: { id: req.params.id, tenantId: req.user!.tenantId, deletedAt: null },
    });
    if (!doc) throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document not found');

    if (!canAccessDocument(req.user!, doc)) {
      await recordAudit({
        tenantId: req.user!.tenantId,
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: 'DOCUMENT_ACCESS_DENIED',
        resourceType: 'EmployeeDocument',
        resourceId: doc.id,
        correlationId: req.correlationId,
        status: 'DENIED',
      });
      throw new AppError(403, 'FORBIDDEN', 'You are not authorized to access this document');
    }

    const filePath = path.resolve(process.cwd(), env.STORAGE_LOCAL_DIR, req.user!.tenantId, path.basename(doc.storageKey));
    if (!fs.existsSync(filePath)) {
      throw new AppError(404, 'FILE_MISSING', 'Stored document binary not found');
    }

    await recordAudit({
      tenantId: req.user!.tenantId,
      actorUserId: req.user!.id,
      actorRole: req.user!.role,
      action: 'DOCUMENT_DOWNLOADED',
      resourceType: 'EmployeeDocument',
      resourceId: doc.id,
      correlationId: req.correlationId,
    });

    res.setHeader('Content-Type', doc.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${doc.fileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.sendFile(filePath);
  } catch (err) {
    next(err);
  }
});
