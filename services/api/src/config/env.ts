import dotenv from 'dotenv';
import path from 'path';
import { z } from 'zod';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

export const DEV_DEFAULT_JWT_ACCESS = 'peoplecore_dev_access_secret_key_change_in_prod';
export const DEV_DEFAULT_JWT_REFRESH = 'peoplecore_dev_refresh_secret_key_change_in_prod';
export const DEV_DEFAULT_INTERNAL_TOKEN = 'peoplecore_internal_service_token_dev';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    API_PORT: z.coerce.number().default(Number(process.env.PORT) || 4000),
    EXPOSE_METRICS: z.string().default('false').transform((v) => v === 'true'),
    CORS_ORIGIN: z.string().default('http://localhost:3000'),
    DATABASE_URL: z.string().default('postgresql://peoplecore:change_me_local_dev_only@localhost:5432/peoplecore?schema=public'),
    REDIS_URL: z.string().default('redis://localhost:6379'),
    REDIS_ENABLED: z.string().default('true').transform((v) => v === 'true'),
    JWT_ACCESS_SECRET: z.string().min(16).default(DEV_DEFAULT_JWT_ACCESS),
    JWT_REFRESH_SECRET: z.string().min(16).default(DEV_DEFAULT_JWT_REFRESH),
    JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
    JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
    BCRYPT_ROUNDS: z.coerce.number().default(10),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().default(60000),
    RATE_LIMIT_MAX_REQUESTS: z.coerce.number().default(300),
    PAYROLL_ENGINE_URL: z.string().default('http://localhost:8001'),
    ANALYTICS_SERVICE_URL: z.string().default('http://localhost:8002'),
    INTERNAL_SERVICE_TOKEN: z.string().min(16).default(DEV_DEFAULT_INTERNAL_TOKEN),
    AI_ENABLED: z.string().default('true').transform((v) => v === 'true'),
    AI_PROVIDER: z.enum(['mock', 'openai_compatible']).default('mock'),
    AI_MODEL: z.string().default('peoplecore-mock-v1'),
    AI_API_BASE_URL: z.string().default('https://api.openai.com/v1'),
    AI_API_KEY: z.string().default(''),
    AI_MAX_TOKENS: z.coerce.number().default(1024),
    AI_TIMEOUT_MS: z.coerce.number().default(15000),
    AI_PROMPT_VERSION: z.string().default('v1.0.0'),
    AGENT_MAX_ITERATIONS: z.coerce.number().default(8),
    EMAIL_ADAPTER: z.enum(['mock', 'smtp']).default('mock'),
    CALENDAR_ADAPTER: z.enum(['mock']).default('mock'),
    STORAGE_ADAPTER: z.enum(['local', 'minio']).default('local'),
    STORAGE_LOCAL_DIR: z.string().default('./storage/documents'),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production') {
      if (data.JWT_ACCESS_SECRET === DEV_DEFAULT_JWT_ACCESS || data.JWT_ACCESS_SECRET.length < 32) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JWT_ACCESS_SECRET'],
          message: 'Production JWT_ACCESS_SECRET must be at least 32 characters and must not use the development default',
        });
      }
      if (data.JWT_REFRESH_SECRET === DEV_DEFAULT_JWT_REFRESH || data.JWT_REFRESH_SECRET.length < 32) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JWT_REFRESH_SECRET'],
          message: 'Production JWT_REFRESH_SECRET must be at least 32 characters and must not use the development default',
        });
      }
      if (data.JWT_ACCESS_SECRET === data.JWT_REFRESH_SECRET) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JWT_REFRESH_SECRET'],
          message: 'JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct in production',
        });
      }
      if (data.INTERNAL_SERVICE_TOKEN === DEV_DEFAULT_INTERNAL_TOKEN || data.INTERNAL_SERVICE_TOKEN.length < 32) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['INTERNAL_SERVICE_TOKEN'],
          message: 'Production INTERNAL_SERVICE_TOKEN must be at least 32 characters and must not use the development default',
        });
      }
    }
  });

export function parseEnv(rawEnv: Record<string, string | undefined>) {
  return envSchema.parse(rawEnv);
}

export const env = parseEnv(process.env);
