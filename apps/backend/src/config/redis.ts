import Redis from 'ioredis';
import { env } from './env';
import { logger } from '../utils/logger';

type ReadyListener = () => void | Promise<void>;

export class RedisService {
  private static instance: Redis | null = null;
  private static isConnecting = false;
  private static readyListeners: ReadyListener[] = [];

  public static getClient(): Redis {
    if (!RedisService.instance) {
      RedisService.initClient();
    }
    return RedisService.instance!;
  }

  public static onReady(listener: ReadyListener): void {
    RedisService.readyListeners.push(listener);
  }

  /**
   * Eagerly connects to Redis (used at server startup and health checks).
   * Returns true if ready, false if Redis is temporarily unavailable.
   */
  public static async connect(timeoutMs = 5000): Promise<boolean> {
    const client = RedisService.getClient();
    if (client.status === 'ready') {
      return true;
    }

    try {
      await Promise.race([
        client.status === 'wait'
          ? client.connect()
          : new Promise<void>((resolve, reject) => {
              const onReady = () => {
                cleanup();
                resolve();
              };
              const onError = (err: Error) => {
                cleanup();
                reject(err);
              };
              const cleanup = () => {
                client.off('ready', onReady);
                client.off('error', onError);
              };
              client.once('ready', onReady);
              client.once('error', onError);
            }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Redis connect timeout')), timeoutMs)
        ),
      ]);

      const pingResponse = await client.ping();
      return pingResponse === 'PONG';
    } catch (err) {
      logger.warn('Redis eager connect failed; operating with PostgreSQL fallback', {
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  }

  private static initClient(): void {
    if (RedisService.isConnecting || RedisService.instance) return;
    RedisService.isConnecting = true;

    try {
      RedisService.instance = new Redis(env.REDIS_URL, {
        maxRetriesPerRequest: 2,
        retryStrategy(times) {
          if (times > 5) {
            logger.warn(`Redis connection retry limit reached (${times} attempts). Backing off.`);
            return 10000; // Retry every 10s in background so outbox & cache recover automatically
          }
          const delay = Math.min(times * 500, 3000);
          return delay;
        },
        lazyConnect: true,
        enableReadyCheck: true,
      });

      RedisService.instance.on('connect', () => {
        logger.info('Redis client connected');
      });

      RedisService.instance.on('ready', () => {
        logger.info('Redis client ready to accept commands');
        for (const listener of RedisService.readyListeners) {
          Promise.resolve(listener()).catch((err) => {
            logger.warn('Redis onReady listener error', {
              error: err instanceof Error ? err.message : String(err),
            });
          });
        }
      });

      RedisService.instance.on('error', (err) => {
        logger.error('Redis connection error', { error: err.message });
      });

      RedisService.instance.on('close', () => {
        logger.warn('Redis connection closed');
      });
    } finally {
      RedisService.isConnecting = false;
    }
  }

  public static async checkHealth(): Promise<{
    isHealthy: boolean;
    latencyMs?: number;
    error?: string;
  }> {
    const startTime = Date.now();
    try {
      const client = RedisService.getClient();
      if (client.status !== 'ready') {
        await client.connect().catch((err) => {
          throw err;
        });
      }
      const pingResponse = await client.ping();
      if (pingResponse === 'PONG') {
        return {
          isHealthy: true,
          latencyMs: Date.now() - startTime,
        };
      }
      return {
        isHealthy: false,
        error: `Unexpected ping response: ${pingResponse}`,
      };
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      return {
        isHealthy: false,
        error: errorMessage,
      };
    }
  }

  public static async disconnect(): Promise<void> {
    if (RedisService.instance) {
      try {
        if (RedisService.instance.status !== 'wait' && RedisService.instance.status !== 'end') {
          await RedisService.instance.quit();
        } else {
          RedisService.instance.disconnect();
        }
        RedisService.instance = null;
        logger.info('Redis connection disconnected gracefully');
      } catch (err) {
        logger.error('Error during Redis client disconnect', {
          error: err instanceof Error ? err.message : String(err),
        });
        RedisService.instance?.disconnect();
        RedisService.instance = null;
      }
    }
  }
}

export async function disconnectRedis(): Promise<void> {
  await RedisService.disconnect();
}
