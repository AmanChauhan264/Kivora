import http from 'http';
import { createApp } from './app';
import { env } from './config/env';
import { logger } from './utils/logger';
import { prisma, disconnectDatabase } from './config/database';
import { RedisService } from './config/redis';
import { AuthOutboxService } from './modules/auth/auth-outbox.service';

const app = createApp();
const server = http.createServer(app);

export async function startServer(): Promise<http.Server> {
  // 1. Connect PostgreSQL (Mandatory authoritative store)
  await prisma.$connect();
  logger.info('PostgreSQL client connected');

  // 2. Initialize Redis eagerly at startup
  const redisReady = await RedisService.connect();
  if (!redisReady) {
    if (env.REDIS_REQUIRED === 'true') {
      logger.error('Redis is required for startup (REDIS_REQUIRED=true) and is unavailable.');
      await disconnectDatabase();
      throw new Error('Redis connection mandatory at startup');
    }
    logger.warn(
      'Redis unavailable at startup; operating in degraded PostgreSQL-authoritative revocation mode until Redis reconnects.'
    );
  }

  // 3. Start AuthOutbox background sync & reconnect flush worker
  AuthOutboxService.startWorker();
  if (redisReady) {
    await AuthOutboxService.flushPendingEvents();
  }

  // 4. Start HTTP server
  await new Promise<void>((resolve) => {
    server.listen(env.PORT, () => {
      logger.info(`🚀 Kivora Central Backend API running on port ${env.PORT}`, {
        environment: env.NODE_ENV,
        port: env.PORT,
        trustProxy: env.TRUST_PROXY,
        redisReady,
        healthEndpoint: `http://localhost:${env.PORT}/api/v1/health`,
      });
      resolve();
    });
  });

  return server;
}

async function gracefulShutdown(signal: string): Promise<void> {
  logger.info(`Received ${signal}. Starting graceful shutdown...`);

  AuthOutboxService.stopWorker();

  server.close(async () => {
    logger.info('HTTP server closed');

    await Promise.allSettled([disconnectDatabase(), RedisService.disconnect()]);

    logger.info('Graceful shutdown complete. Exiting process.');
    process.exit(0);
  });

  setTimeout(() => {
    logger.error('Graceful shutdown timed out. Forcing process exit.');
    process.exit(1);
  }, 10000).unref();
}

// Signal Listeners
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

process.on('uncaughtException', (err) => {
  logger.error('Uncaught Exception thrown', {
    error: err.message,
    stack: err.stack,
  });
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled Rejection detected', {
    reason: reason instanceof Error ? reason.message : String(reason),
    stack: reason instanceof Error ? reason.stack : undefined,
  });
});

if (require.main === module) {
  startServer().catch((err) => {
    logger.error('Server startup failed', {
      error: err instanceof Error ? err.message : String(err),
    });
    process.exit(1);
  });
}

export { server, app };
