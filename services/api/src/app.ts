import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import swaggerUi from 'swagger-ui-express';
import YAML from 'yaml';
import fs from 'fs';
import path from 'path';
import { env } from './config/env';
import { prisma } from './infrastructure/prisma';
import { isRedisHealthy } from './infrastructure/redis';
import { checkInternalServiceHealth } from './infrastructure/internalClient';
import { resolveRepoFile } from './infrastructure/paths';
import { metrics } from './infrastructure/metrics';
import { requestContextMiddleware } from './middleware/requestContext';
import { errorHandler, sendSuccess } from './middleware/errorHandler';
import { authRouter } from './modules/auth/auth.routes';
import { employeesRouter } from './modules/employees/employees.routes';
import { organizationRouter } from './modules/organization/organization.routes';
import { onboardingRouter } from './modules/onboarding/onboarding.routes';
import { documentsRouter } from './modules/documents/documents.routes';
import { attendanceRouter } from './modules/attendance/attendance.routes';
import { leavesRouter } from './modules/leaves/leaves.routes';
import { payrollRouter } from './modules/payroll/payroll.routes';
import { performanceRouter } from './modules/performance/performance.routes';
import { integrationsRouter } from './modules/integrations/integrations.routes';
import { auditRouter } from './modules/audit/audit.routes';
import { aiRouter } from './modules/ai/ai.routes';
import { adminRouter } from './modules/admin/admin.routes';
import { incidentsRouter } from './modules/incidents/incidents.routes';
import { analyticsRouter } from './modules/analytics/analytics.routes';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);

  // Security headers & CORS
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(
    cors({
      origin: env.CORS_ORIGIN.split(',').map((o) => o.trim()),
      credentials: true,
    })
  );

  // Request size limits
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  // Rate limiting
  if (env.NODE_ENV !== 'test') {
    app.use(
      rateLimit({
        windowMs: env.RATE_LIMIT_WINDOW_MS,
        max: env.RATE_LIMIT_MAX_REQUESTS,
        standardHeaders: true,
        legacyHeaders: false,
        message: {
          success: false,
          error: { code: 'RATE_LIMIT_EXCEEDED', message: 'Too many requests, please try again shortly.' },
        },
      })
    );
  }

  app.use(requestContextMiddleware);

  // Health, Readiness, and Metrics endpoints
  app.get('/health', (req, res) => {
    return sendSuccess(req, res, {
      status: 'ok',
      service: 'peoplecore-api',
      version: '1.0.0',
      uptimeSeconds: Math.round(process.uptime()),
    });
  });

  app.get('/ready', async (req, res) => {
    let dbOk = false;
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbOk = true;
    } catch {
      dbOk = false;
    }
    const [redisOk, payrollStatus, analyticsStatus] = await Promise.all([
      isRedisHealthy(),
      checkInternalServiceHealth(env.PAYROLL_ENGINE_URL),
      checkInternalServiceHealth(env.ANALYTICS_SERVICE_URL),
    ]);
    const statusCode = dbOk ? 200 : 503;
    return res.status(statusCode).json({
      success: dbOk,
      data: {
        status: dbOk ? 'ready' : 'degraded',
        dependencies: {
          postgres: dbOk ? 'up' : 'down',
          redis: redisOk ? 'up' : 'fallback_in_memory',
          worker: redisOk ? 'bullmq_ready' : 'in_process_fallback',
          payrollEngine: payrollStatus,
          workforceAnalytics: analyticsStatus,
        },
      },
      meta: { requestId: req.requestId, timestamp: new Date().toISOString() },
    });
  });

  app.get('/metrics', (req, res) => {
    if (env.NODE_ENV === 'production' && !env.EXPOSE_METRICS) {
      const token = req.headers['x-internal-token'];
      if (typeof token !== 'string' || token !== env.INTERNAL_SERVICE_TOKEN) {
        return res.status(403).json({
          success: false,
          error: { code: 'FORBIDDEN', message: 'Metrics endpoint is internal-only in production' },
        });
      }
    }
    res.setHeader('Content-Type', 'text/plain; version=0.0.4');
    return res.send(metrics.toPrometheusText());
  });

  // OpenAPI / Swagger UI (works in both local workspace and Docker /app runtime)
  const openApiPath = resolveRepoFile('docs/api/openapi.yaml');
  if (openApiPath) {
    const spec = YAML.parse(fs.readFileSync(openApiPath, 'utf-8'));
    app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(spec));
    app.get('/api/openapi.json', (_req, res) => res.json(spec));
  }

  // Versioned REST API v1
  const v1 = express.Router();
  v1.use('/auth', authRouter);
  v1.use('/employees', employeesRouter);
  v1.use('/organization', organizationRouter);
  v1.use('/onboarding', onboardingRouter);
  v1.use('/documents', documentsRouter);
  v1.use('/attendance', attendanceRouter);
  v1.use('/leaves', leavesRouter);
  v1.use('/payroll', payrollRouter);
  v1.use('/performance', performanceRouter);
  v1.use('/integrations', integrationsRouter);
  v1.use('/audit', auditRouter);
  v1.use('/ai', aiRouter);
  v1.use('/admin', adminRouter);
  v1.use('/incidents', incidentsRouter);
  v1.use('/analytics', analyticsRouter);

  app.use('/api/v1', v1);

  // 404 handler
  app.use((req, res) => {
    res.status(404).json({
      success: false,
      error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.originalUrl} not found` },
      meta: { requestId: req.requestId, timestamp: new Date().toISOString() },
    });
  });

  app.use(errorHandler);

  return app;
}
