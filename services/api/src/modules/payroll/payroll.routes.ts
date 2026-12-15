import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../infrastructure/prisma';
import { authenticate, requirePermission } from '../../middleware/auth';
import { AppError, sendSuccess } from '../../middleware/errorHandler';
import { validateBody } from '../../middleware/validate';
import { recordAudit } from '../audit/audit.service';
import { metrics } from '../../infrastructure/metrics';
import { requestPayrollBatchCalculation } from '../../infrastructure/internalClient';
import { enqueueJob } from '../../infrastructure/redis';
import { generateSyntheticBankExportCsv, sendEmailNotification } from '../integrations/integrations.service';
import {
  calculateOverlappingUnpaidLeaveDays,
  joinPayrollResultsByEmployeeId,
  PayrollEngineItemInput,
} from './payroll.helpers';

export const payrollRouter = Router();
payrollRouter.use(authenticate);

const createPeriodSchema = z.object({
  code: z.string().regex(/^\d{4}-\d{2}$/),
  name: z.string().min(3).max(60),
  startDate: z.string(),
  endDate: z.string(),
  workingDays: z.number().int().min(15).max(31).default(22),
});

const executePayrollSchema = z.object({
  payrollPeriodId: z.string().uuid(),
  idempotencyKey: z.string().min(6).max(128).optional(),
  notes: z.string().max(500).optional(),
});

const adjustmentSchema = z.object({
  employeeId: z.string().uuid(),
  adjustmentType: z.enum(['BONUS', 'RETRO_PAY', 'DEDUCTION_CORRECTION', 'TAX_CORRECTION']),
  amount: z.number(),
  reason: z.string().min(5).max(500),
});

// ============================================================================
// SALARY COMPONENTS & STRUCTURES (STRICT salary:read / salary:write RBAC)
// ============================================================================

payrollRouter.get('/components', requirePermission('salary:read'), async (req, res, next) => {
  try {
    const comps = await prisma.salaryComponent.findMany({
      where: { tenantId: req.user!.tenantId },
      orderBy: { code: 'asc' },
    });
    return sendSuccess(req, res, comps);
  } catch (err) {
    next(err);
  }
});

payrollRouter.get('/structures', requirePermission('salary:read'), async (req, res, next) => {
  try {
    const structures = await prisma.employeeSalaryStructure.findMany({
      where: { tenantId: req.user!.tenantId, isActive: true },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            department: { select: { name: true } },
            designation: { select: { title: true } },
          },
        },
      },
      orderBy: { employee: { employeeCode: 'asc' } },
      take: 100,
    });
    return sendSuccess(req, res, structures);
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// PAYROLL PERIODS & IDEMPOTENT PAYROLL RUNS
// ============================================================================

payrollRouter.get('/periods', requirePermission('payroll:read'), async (req, res, next) => {
  try {
    const periods = await prisma.payrollPeriod.findMany({
      where: { tenantId: req.user!.tenantId },
      include: { runs: { select: { id: true, status: true, totalEmployees: true, totalGross: true, totalNet: true, finalizedAt: true } } },
      orderBy: { code: 'desc' },
    });
    return sendSuccess(req, res, periods);
  } catch (err) {
    next(err);
  }
});

payrollRouter.post('/periods', requirePermission('payroll:run'), validateBody(createPeriodSchema), async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof createPeriodSchema>;
    const period = await prisma.payrollPeriod.create({
      data: {
        tenantId: req.user!.tenantId,
        code: body.code,
        name: body.name,
        startDate: new Date(body.startDate),
        endDate: new Date(body.endDate),
        workingDays: body.workingDays,
      },
    });
    return sendSuccess(req, res, period, 201);
  } catch (err) {
    next(err);
  }
});

payrollRouter.get('/runs', requirePermission('payroll:read'), async (req, res, next) => {
  try {
    const runs = await prisma.payrollRun.findMany({
      where: { tenantId: req.user!.tenantId },
      include: {
        period: true,
        _count: { select: { items: true, payslips: true, adjustments: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return sendSuccess(req, res, runs);
  } catch (err) {
    next(err);
  }
});

payrollRouter.get('/runs/:id', requirePermission('payroll:read'), async (req, res, next) => {
  try {
    const run = await prisma.payrollRun.findFirst({
      where: { id: req.params.id, tenantId: req.user!.tenantId },
      include: {
        period: true,
        items: {
          include: {
            employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true, department: { select: { name: true } } } },
          },
          orderBy: { employee: { employeeCode: 'asc' } },
        },
        adjustments: {
          include: { employee: { select: { employeeCode: true, firstName: true, lastName: true } } },
        },
      },
    });
    if (!run) throw new AppError(404, 'PAYROLL_RUN_NOT_FOUND', 'Payroll run not found');
    return sendSuccess(req, res, run);
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/payroll/runs — Reproducible, Idempotent Payroll Run Execution (Capstone Challenge!)
payrollRouter.post('/runs', requirePermission('payroll:run'), validateBody(executePayrollSchema), async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof executePayrollSchema>;
    const idempotencyKey = body.idempotencyKey || (req.headers['idempotency-key'] as string | undefined) || `payroll-${body.payrollPeriodId}`;

    // 1. Idempotency check by idempotencyKey (non-FAILED runs replay idempotently)
    const existingByKey = await prisma.payrollRun.findUnique({
      where: { tenantId_idempotencyKey: { tenantId: req.user!.tenantId, idempotencyKey } },
      include: { period: true },
    });
    if (existingByKey && existingByKey.status !== 'FAILED') {
      metrics.inc('payrollDuplicateBlocks');
      return sendSuccess(req, res, { ...existingByKey, idempotentReplay: true });
    }

    // 2. Duplicate pay-period protection — allows controlled recovery ONLY for FAILED runs
    const existingByPeriod = await prisma.payrollRun.findUnique({
      where: { tenantId_payrollPeriodId: { tenantId: req.user!.tenantId, payrollPeriodId: body.payrollPeriodId } },
    });
    if (existingByPeriod && existingByPeriod.status !== 'FAILED') {
      metrics.inc('payrollDuplicateBlocks');
      throw new AppError(
        409,
        'DUPLICATE_PAYROLL_RUN',
        `A payroll run already exists for this period (status: ${existingByPeriod.status}). Finalized runs cannot be overwritten; create a PayrollAdjustment instead.`
      );
    }

    const failedRunToRecover =
      existingByPeriod?.status === 'FAILED'
        ? existingByPeriod
        : existingByKey?.status === 'FAILED'
          ? existingByKey
          : null;

    const period = await prisma.payrollPeriod.findFirst({
      where: { id: body.payrollPeriodId, tenantId: req.user!.tenantId },
    });
    if (!period) throw new AppError(404, 'PERIOD_NOT_FOUND', 'Payroll period not found');

    // 3. Gather active employees with salary structures, attendance overtime, and unpaid leaves
    const structures = await prisma.employeeSalaryStructure.findMany({
      where: {
        tenantId: req.user!.tenantId,
        isActive: true,
        employee: { status: { in: ['ACTIVE', 'PROBATION', 'NOTICE_PERIOD'] }, deletedAt: null },
      },
      include: { employee: true },
      orderBy: { employee: { employeeCode: 'asc' } },
    });

    if (structures.length === 0) {
      throw new AppError(400, 'NO_ELIGIBLE_EMPLOYEES', 'No active employees with salary structures found');
    }

    const unpaidLeaveType = await prisma.leaveType.findUnique({
      where: { tenantId_code: { tenantId: req.user!.tenantId, code: 'UNPAID' } },
    });

    const [unpaidLeaves, holidays, attendanceRecords] = await Promise.all([
      unpaidLeaveType
        ? prisma.leaveRequest.findMany({
            where: {
              tenantId: req.user!.tenantId,
              leaveTypeId: unpaidLeaveType.id,
              status: 'APPROVED',
              startDate: { lte: period.endDate },
              endDate: { gte: period.startDate },
            },
            select: { employeeId: true, startDate: true, endDate: true, isHalfDay: true },
          })
        : Promise.resolve([]),
      prisma.holiday.findMany({
        where: {
          tenantId: req.user!.tenantId,
          date: { gte: period.startDate, lte: period.endDate },
        },
        select: { date: true },
      }),
      prisma.attendanceRecord.findMany({
        where: {
          tenantId: req.user!.tenantId,
          workDate: { gte: period.startDate, lte: period.endDate },
        },
      }),
    ]);

    const holidaySet = new Set(holidays.map((h) => h.date.toISOString().slice(0, 10)));
    const unpaidByEmployee = calculateOverlappingUnpaidLeaveDays(
      unpaidLeaves,
      period.startDate,
      period.endDate,
      holidaySet
    );

    const otByEmployee = new Map<string, number>();
    for (const a of attendanceRecords) {
      otByEmployee.set(a.employeeId, (otByEmployee.get(a.employeeId) ?? 0) + a.overtimeMinutes / 60);
    }

    const engineInputs: PayrollEngineItemInput[] = structures.map((s) => {
      const unpaidDays = Math.min(period.workingDays, unpaidByEmployee.get(s.employeeId) ?? 0);
      const otHours = Number((otByEmployee.get(s.employeeId) ?? 0).toFixed(2));
      return {
        employeeId: s.employeeId,
        employeeCode: s.employee.employeeCode,
        employeeName: `${s.employee.firstName} ${s.employee.lastName}`,
        workingDays: period.workingDays,
        presentDays: Math.max(0, period.workingDays - unpaidDays),
        unpaidLeaveDays: unpaidDays,
        overtimeHours: otHours,
        basicSalary: s.basicSalary.toString(),
        hra: s.hra.toString(),
        specialAllowance: s.specialAllowance.toString(),
        otherAllowances: Array.isArray(s.otherAllowancesJson)
          ? (s.otherAllowancesJson as Array<{ name: string; amount: string }>)
          : [],
        bonuses: '0.00',
        overtimeHourlyRate: s.overtimeHourlyRate.toString(),
        taxRatePercent: s.taxRatePercent.toString(),
        otherDeductions: Array.isArray(s.otherDeductionsJson)
          ? (s.otherDeductionsJson as Array<{ name: string; amount: string }>)
          : [],
        currency: s.currency,
      };
    });

    // Authoritative Python FastAPI Decimal engine — no unsafe JS floating-point fallback
    const batch = await requestPayrollBatchCalculation({
      periodCode: period.code,
      items: engineInputs,
      correlationId: req.correlationId,
    });

    // Strict Map join by employeeId — rejects missing, duplicate, or unexpected employee results
    const joinedItems = joinPayrollResultsByEmployeeId(engineInputs, batch.items);

    // 4. Persist authoritative Decimal totals, reproducibilityChecksum, and items atomically
    let run;
    try {
      run = await prisma.$transaction(async (tx) => {
        if (failedRunToRecover) {
          // Atomic conditional delete ensures only a FAILED run is replaced and prevents concurrent recovery races
          const removed = await tx.payrollRun.deleteMany({
            where: {
              id: failedRunToRecover.id,
              tenantId: req.user!.tenantId,
              status: 'FAILED',
            },
          });
          if (removed.count === 0) {
            throw new AppError(409, 'DUPLICATE_PAYROLL_RUN', 'Failed payroll run was already recovered concurrently');
          }
        }

        const createdRun = await tx.payrollRun.create({
          data: {
            tenantId: req.user!.tenantId,
            payrollPeriodId: period.id,
            runNumber: failedRunToRecover ? failedRunToRecover.runNumber + 1 : 1,
            idempotencyKey,
            status: 'VALIDATED',
            totalEmployees: batch.employeeCount,
            totalGross: batch.totalGross,
            totalDeductions: batch.totalDeductions,
            totalNet: batch.totalNet,
            currency: 'USD',
            initiatedById: req.user!.id,
            exportChecksum: batch.reproducibilityChecksum,
            notes: body.notes ?? `Calculated via FastAPI Decimal engine (checksum: ${batch.reproducibilityChecksum.slice(0, 16)})`,
          },
        });

        await tx.payrollRunItem.createMany({
          data: joinedItems.map(({ input, output }) => ({
            tenantId: req.user!.tenantId,
            payrollRunId: createdRun.id,
            payrollPeriodId: period.id,
            employeeId: output.employeeId,
            workingDays: period.workingDays,
            presentDays: input.presentDays,
            unpaidLeaveDays: input.unpaidLeaveDays,
            overtimeHours: input.overtimeHours,
            basicSalary: output.basicSalary,
            hra: output.hra,
            specialAllowance: output.specialAllowance,
            otherAllowancesTotal: output.otherAllowancesTotal,
            bonuses: output.bonuses,
            overtimePay: output.overtimePay,
            grossSalary: output.grossSalary,
            unpaidLeaveDeduction: output.unpaidLeaveDeduction,
            taxDeduction: output.taxDeduction,
            otherDeductionsTotal: output.otherDeductionsTotal,
            totalDeductions: output.totalDeductions,
            netSalary: output.netSalary,
            breakdownJson: output as unknown as object,
          })),
        });

        await tx.payrollPeriod.update({
          where: { id: period.id },
          data: { status: 'PROCESSING' },
        });

        return createdRun;
      });
    } catch (txErr: unknown) {
      if (typeof txErr === 'object' && txErr !== null && 'code' in txErr && (txErr as { code: string }).code === 'P2002') {
        metrics.inc('payrollDuplicateBlocks');
        throw new AppError(409, 'DUPLICATE_PAYROLL_RUN', 'Concurrent payroll execution detected for this pay period');
      }
      throw txErr;
    }

    metrics.inc('payrollRunsTotal');
    await recordAudit({
      tenantId: req.user!.tenantId,
      actorUserId: req.user!.id,
      actorRole: req.user!.role,
      action: 'PAYROLL_RUN_EXECUTED',
      resourceType: 'PayrollRun',
      resourceId: run.id,
      correlationId: req.correlationId,
      details: {
        periodCode: period.code,
        totalEmployees: batch.employeeCount,
        reproducibilityChecksum: batch.reproducibilityChecksum,
        engine: 'fastapi',
      },
    });

    return sendSuccess(
      req,
      res,
      { ...run, reproducibilityChecksum: batch.reproducibilityChecksum, engine: 'fastapi', idempotentReplay: false },
      201
    );
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/payroll/runs/:id/approve — Approve & Finalize payroll run + Generate Payslips
payrollRouter.post('/runs/:id/approve', requirePermission('payroll:approve'), async (req, res, next) => {
  try {
    const run = await prisma.payrollRun.findFirst({
      where: { id: req.params.id, tenantId: req.user!.tenantId },
      include: {
        period: true,
        items: { include: { employee: true } },
      },
    });
    if (!run) throw new AppError(404, 'PAYROLL_RUN_NOT_FOUND', 'Payroll run not found');
    if (run.status === 'FINALIZED') {
      return sendSuccess(req, res, { ...run, alreadyFinalized: true });
    }

    const updated = await prisma.$transaction(async (tx) => {
      const finalized = await tx.payrollRun.update({
        where: { id: run.id },
        data: {
          status: 'FINALIZED',
          approvedById: req.user!.id,
          approvedAt: new Date(),
          finalizedAt: new Date(),
        },
      });

      await tx.payrollPeriod.update({
        where: { id: run.payrollPeriodId },
        data: { status: 'CLOSED' },
      });

      for (const item of run.items) {
        const payslipNumber = `PS-${run.period.code.replace('-', '')}-${item.employee.employeeCode}`;
        await tx.payslip.upsert({
          where: {
            tenantId_payrollPeriodId_employeeId: {
              tenantId: req.user!.tenantId,
              payrollPeriodId: run.payrollPeriodId,
              employeeId: item.employeeId,
            },
          },
          update: {},
          create: {
            tenantId: req.user!.tenantId,
            payrollRunId: run.id,
            payrollPeriodId: run.payrollPeriodId,
            employeeId: item.employeeId,
            payslipNumber,
            grossSalary: item.grossSalary,
            totalDeductions: item.totalDeductions,
            netSalary: item.netSalary,
            currency: run.currency,
            payloadJson: {
              period: run.period.name,
              employeeCode: item.employee.employeeCode,
              employeeName: `${item.employee.firstName} ${item.employee.lastName}`,
              breakdown: item.breakdownJson,
            },
          },
        });
      }

      return finalized;
    });

    await recordAudit({
      tenantId: req.user!.tenantId,
      actorUserId: req.user!.id,
      actorRole: req.user!.role,
      action: 'PAYROLL_RUN_FINALIZED',
      resourceType: 'PayrollRun',
      resourceId: run.id,
      correlationId: req.correlationId,
      details: { periodCode: run.period.code, payslipsGenerated: run.items.length },
    });

    await enqueueJob(
      'peoplecore-jobs',
      'payroll-finalized-notification',
      {
        tenantId: req.user!.tenantId,
        payrollRunId: run.id,
        periodCode: run.period.code,
        recipientEmail: req.user!.email,
        employeeCount: run.items.length,
        correlationId: req.correlationId,
      },
      `payroll-finalized:${run.id}`
    ).catch(() => {});

    await sendEmailNotification(req.user!.tenantId, {
      to: req.user!.email,
      subject: `Payroll Finalized — ${run.period.name}`,
      body: `Payroll for ${run.period.name} (${run.items.length} employees) has been finalized and payslips generated.`,
      correlationId: req.correlationId,
    }).catch(() => {});

    return sendSuccess(req, res, updated);
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/payroll/runs/:id/adjustments — Traceable adjustment on finalized run
payrollRouter.post(
  '/runs/:id/adjustments',
  requirePermission('payroll:run'),
  validateBody(adjustmentSchema),
  async (req, res, next) => {
    try {
      const run = await prisma.payrollRun.findFirst({
        where: { id: req.params.id, tenantId: req.user!.tenantId },
      });
      if (!run) throw new AppError(404, 'PAYROLL_RUN_NOT_FOUND', 'Payroll run not found');

      const body = req.body as z.infer<typeof adjustmentSchema>;
      const adj = await prisma.payrollAdjustment.create({
        data: {
          tenantId: req.user!.tenantId,
          payrollRunId: run.id,
          employeeId: body.employeeId,
          adjustmentType: body.adjustmentType,
          amount: body.amount,
          reason: body.reason,
          createdById: req.user!.id,
        },
      });

      await recordAudit({
        tenantId: req.user!.tenantId,
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: 'PAYROLL_ADJUSTMENT_CREATED',
        resourceType: 'PayrollAdjustment',
        resourceId: adj.id,
        correlationId: req.correlationId,
        details: { adjustmentType: body.adjustmentType, employeeId: body.employeeId },
      });

      return sendSuccess(req, res, adj, 201);
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/v1/payroll/runs/:id/export — Synthetic sandbox bank CSV export (NO real banking)
payrollRouter.get('/runs/:id/export', requirePermission('payroll:run'), async (req, res, next) => {
  try {
    const run = await prisma.payrollRun.findFirst({
      where: { id: req.params.id, tenantId: req.user!.tenantId },
      include: {
        period: true,
        items: { include: { employee: true } },
      },
    });
    if (!run) throw new AppError(404, 'PAYROLL_RUN_NOT_FOUND', 'Payroll run not found');

    const { csv, checksum, rowCount } = generateSyntheticBankExportCsv(
      run.period.code,
      run.items.map((i) => ({
        employeeCode: i.employee.employeeCode,
        employeeName: `${i.employee.firstName} ${i.employee.lastName}`,
        netSalary: i.netSalary.toString(),
        currency: run.currency,
      }))
    );

    // Preserve PayrollRun.exportChecksum as immutable calculation reproducibilityChecksum;
    // persist CSV export checksum separately in IntegrationRecord (F-03)
    await prisma.integrationRecord.create({
      data: {
        tenantId: req.user!.tenantId,
        provider: 'PAYROLL_EXPORT',
        operation: 'SYNTHETIC_BANK_CSV',
        status: 'SUCCESS',
        correlationId: req.correlationId,
        payloadSummary: {
          payrollRunId: run.id,
          periodCode: run.period.code,
          rowCount,
          csvChecksum: checksum,
          reproducibilityChecksum: run.exportChecksum,
          sandboxOnly: true,
        },
      },
    });

    if (req.query.format === 'csv') {
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="peoplecore-sandbox-payroll-${run.period.code}.csv"`);
      return res.send(csv);
    }

    return sendSuccess(req, res, {
      sandboxWarning: 'SYNTHETIC SANDBOX FILE — NO REAL BANKING INSTRUCTIONS',
      periodCode: run.period.code,
      rowCount,
      checksum,
      csvChecksum: checksum,
      reproducibilityChecksum: run.exportChecksum,
      csv,
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// PAYSLIPS (RESOURCE-LEVEL AUTHORIZATION: OWN ONLY vs PAYROLL/ADMIN)
// ============================================================================

payrollRouter.get('/payslips', requirePermission('payslips:read_own'), async (req, res, next) => {
  try {
    const canReadAll = req.user!.permissions.includes('payslips:read_all');
    const requestedEmployeeId = req.query.employeeId as string | undefined;

    // Explicitly block managers or employees trying to query another employee's payslips
    if (requestedEmployeeId && requestedEmployeeId !== req.user!.employeeId && !canReadAll) {
      metrics.inc('unauthorizedSalaryAttempts');
      await recordAudit({
        tenantId: req.user!.tenantId,
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: 'UNAUTHORIZED_PAYSLIP_ACCESS',
        resourceType: 'Payslip',
        resourceId: requestedEmployeeId,
        correlationId: req.correlationId,
        status: 'DENIED',
      });
      throw new AppError(403, 'FORBIDDEN', 'You are only authorized to access your own payslips');
    }

    const where = {
      tenantId: req.user!.tenantId,
      ...(canReadAll && !requestedEmployeeId
        ? {}
        : { employeeId: requestedEmployeeId || req.user!.employeeId || '__none__' }),
    };

    const payslips = await prisma.payslip.findMany({
      where,
      include: {
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
      },
      orderBy: { issuedAt: 'desc' },
      take: 100,
    });

    return sendSuccess(req, res, payslips);
  } catch (err) {
    next(err);
  }
});

payrollRouter.get('/payslips/:id', requirePermission('payslips:read_own'), async (req, res, next) => {
  try {
    const payslip = await prisma.payslip.findFirst({
      where: { id: req.params.id, tenantId: req.user!.tenantId },
      include: {
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true, email: true } },
      },
    });
    if (!payslip) throw new AppError(404, 'PAYSLIP_NOT_FOUND', 'Payslip not found');

    const canReadAll = req.user!.permissions.includes('payslips:read_all');
    if (!canReadAll && payslip.employeeId !== req.user!.employeeId) {
      metrics.inc('unauthorizedSalaryAttempts');
      await recordAudit({
        tenantId: req.user!.tenantId,
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: 'UNAUTHORIZED_PAYSLIP_ACCESS',
        resourceType: 'Payslip',
        resourceId: payslip.id,
        correlationId: req.correlationId,
        status: 'DENIED',
      });
      throw new AppError(403, 'FORBIDDEN', 'Access denied: you may only view your own payslip');
    }

    await recordAudit({
      tenantId: req.user!.tenantId,
      actorUserId: req.user!.id,
      actorRole: req.user!.role,
      action: 'PAYSLIP_ACCESSED',
      resourceType: 'Payslip',
      resourceId: payslip.id,
      correlationId: req.correlationId,
    });

    return sendSuccess(req, res, payslip);
  } catch (err) {
    next(err);
  }
});
