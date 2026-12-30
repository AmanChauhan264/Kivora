import { Request, Response, NextFunction } from 'express';
import { RedisService } from '../config/redis';
import { ApiResponseBuilder } from '../utils/api-response';
import { HttpStatus } from '../constants/http-status';
import { ErrorCode } from '../constants/error-codes';
import { logger } from '../utils/logger';

interface RateLimiterOptions {
  windowSeconds: number;
  maxRequests: number;
  prefix: string;
}

const MAX_MEMORY_ENTRIES = 10_000;
const memoryStore = new Map<string, { count: number; resetAt: number }>();

const ATOMIC_RATE_LIMIT_LUA = `
local current = redis.call('INCR', KEYS[1])
local ttl = redis.call('TTL', KEYS[1])
if current == 1 or ttl == -1 then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
  ttl = tonumber(ARGV[1])
end
return { current, ttl }
`;

function pruneMemoryStore(now: number): void {
  for (const [key, entry] of memoryStore.entries()) {
    if (entry.resetAt <= now) {
      memoryStore.delete(key);
    }
  }
  while (memoryStore.size >= MAX_MEMORY_ENTRIES) {
    const oldestKey = memoryStore.keys().next().value;
    if (!oldestKey) break;
    memoryStore.delete(oldestKey);
  }
}

/**
 * Creates a rate limiting middleware using atomic Redis Lua script with bounded in-memory fallback
 */
export function createRateLimiter(options: RateLimiterOptions) {
  const { windowSeconds, maxRequests, prefix } = options;

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const ip = req.ip || req.socket.remoteAddress || '127.0.0.1';
    const key = `ratelimit:${prefix}:${ip}`;

    try {
      const client = RedisService.getClient();

      if (client.status === 'ready') {
        const result = (await client.eval(
          ATOMIC_RATE_LIMIT_LUA,
          1,
          key,
          String(windowSeconds)
        )) as [number, number];

        if (
          Array.isArray(result) &&
          typeof result[0] === 'number' &&
          typeof result[1] === 'number'
        ) {
          const count = result[0];
          const ttl = Math.max(1, result[1]);

          res.setHeader('RateLimit-Limit', maxRequests);
          res.setHeader('RateLimit-Remaining', Math.max(0, maxRequests - count));
          res.setHeader('RateLimit-Reset', ttl);

          if (count > maxRequests) {
            res.setHeader('Retry-After', ttl);
            logger.warn('Rate limit exceeded (Redis)', { ip, prefix, count, limit: maxRequests });
            ApiResponseBuilder.error(
              res,
              HttpStatus.TOO_MANY_REQUESTS,
              `Too many requests. Please try again after ${ttl} seconds.`,
              ErrorCode.RATE_LIMIT_EXCEEDED
            );
            return;
          }

          return next();
        }
      }
    } catch (redisErr) {
      logger.warn('Redis rate limiter encountered error, falling back to bounded memory store', {
        error: (redisErr as Error).message,
      });
    }

    const now = Date.now();
    const memoryRecord = memoryStore.get(key);

    if (!memoryRecord || memoryRecord.resetAt <= now) {
      if (memoryStore.size >= MAX_MEMORY_ENTRIES) {
        pruneMemoryStore(now);
      }
      memoryStore.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
      res.setHeader('RateLimit-Limit', maxRequests);
      res.setHeader('RateLimit-Remaining', maxRequests - 1);
      res.setHeader('RateLimit-Reset', windowSeconds);
      return next();
    }

    memoryRecord.count += 1;
    const remainingTtlSeconds = Math.max(1, Math.ceil((memoryRecord.resetAt - now) / 1000));

    res.setHeader('RateLimit-Limit', maxRequests);
    res.setHeader('RateLimit-Remaining', Math.max(0, maxRequests - memoryRecord.count));
    res.setHeader('RateLimit-Reset', remainingTtlSeconds);

    if (memoryRecord.count > maxRequests) {
      res.setHeader('Retry-After', remainingTtlSeconds);
      logger.warn('Rate limit exceeded (Memory fallback)', {
        ip,
        prefix,
        count: memoryRecord.count,
      });
      ApiResponseBuilder.error(
        res,
        HttpStatus.TOO_MANY_REQUESTS,
        `Too many requests. Please try again after ${remainingTtlSeconds} seconds.`,
        ErrorCode.RATE_LIMIT_EXCEEDED
      );
      return;
    }

    return next();
  };
}

export const loginRateLimiter = createRateLimiter({
  windowSeconds: 15 * 60,
  maxRequests: 10,
  prefix: 'login',
});

export const registerRateLimiter = createRateLimiter({
  windowSeconds: 60 * 60,
  maxRequests: 15,
  prefix: 'register',
});

export const refreshRateLimiter = createRateLimiter({
  windowSeconds: 15 * 60,
  maxRequests: 30,
  prefix: 'refresh',
});

export const generalApiRateLimiter = createRateLimiter({
  windowSeconds: 60,
  maxRequests: 120,
  prefix: 'api',
});
