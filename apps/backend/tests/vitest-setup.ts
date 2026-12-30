import { beforeAll } from 'vitest';
import { RedisService } from '../src/config/redis';

/**
 * Isolated test hygiene: clears ONLY `ratelimit:*` keys on the isolated test Redis
 * (port 6380 / NODE_ENV=test) before each test file executes so combined sequential
 * suites do not cross-contaminate IP rate-limit counters.
 * Production rate limiting code is completely untouched.
 */
beforeAll(async () => {
  const redisUrl = process.env.REDIS_URL || '';
  const isIsolatedTestRedis = redisUrl.includes(':6380') || redisUrl.includes('kivora_test');
  if (!isIsolatedTestRedis || process.env.NODE_ENV !== 'test') {
    return;
  }

  try {
    await RedisService.connect();
    const client = RedisService.getClient();
    if (client.status === 'ready') {
      const keys = await client.keys('ratelimit:*');
      if (keys.length > 0) {
        await client.del(...keys);
      }
    }
  } catch {
    // Unit tests that intentionally disconnect/mock Redis continue unaffected
  }
});
