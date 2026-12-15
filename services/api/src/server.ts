import { createApp } from './app';
import { env } from './config/env';
import { logger } from './infrastructure/logger';
import { prisma } from './infrastructure/prisma';
import { closeRedis, getRedisClient } from './infrastructure/redis';

const app = createApp();
getRedisClient();

const server = app.listen(env.API_PORT, () => {
  logger.info('PeopleCore API listening', { port: env.API_PORT, env: env.NODE_ENV });
});

async function shutdown(signal: string) {
  logger.info('Graceful shutdown initiated', { signal });
  server.close(async () => {
    await closeRedis();
    await prisma.$disconnect();
    logger.info('PeopleCore API shut down cleanly');
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
