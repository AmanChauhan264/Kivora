import { describe, it, expect } from 'vitest';
import { env, parseTrustProxySetting, parseEnvConfig } from '../src/config/env';

describe('Environment Configuration Validation', () => {
  it('should load and validate default environment settings', () => {
    expect(env).toBeDefined();
    expect(env.PORT).toBeGreaterThan(0);
    expect(['development', 'production', 'test']).toContain(env.NODE_ENV);
    expect(env.DATABASE_URL).toBeDefined();
    expect(env.REDIS_URL).toBeDefined();
    expect(env.JWT_ACCESS_SECRET.length).toBeGreaterThanOrEqual(16);
    expect(env.JWT_REFRESH_SECRET.length).toBeGreaterThanOrEqual(16);
    expect(env.JWT_ACCESS_SECRET.length).toBeGreaterThanOrEqual(32);
    expect(env.JWT_REFRESH_SECRET.length).toBeGreaterThanOrEqual(32);
    expect(env.JWT_ACCESS_SECRET).not.toBe(env.JWT_REFRESH_SECRET);
    expect(parseTrustProxySetting(env.TRUST_PROXY)).toBeDefined();
  });

  it('should reject missing TRUST_PROXY in production and unsafe wildcard values', () => {
    expect(() => parseTrustProxySetting('true')).toThrow('Unsafe TRUST_PROXY');
    expect(() => parseTrustProxySetting('*')).toThrow('Unsafe TRUST_PROXY');
    expect(() => parseTrustProxySetting('0.0.0.0/0')).toThrow('Unsafe TRUST_PROXY');
    expect(() =>
      parseEnvConfig({
        NODE_ENV: 'production',
        PORT: '5000',
        DATABASE_URL: 'postgresql://localhost:5432/kivora',
        REDIS_URL: 'redis://localhost:6379',
        JWT_ACCESS_SECRET: 'a_very_strong_prod_secret_over_32_chars_long_1',
        JWT_REFRESH_SECRET: 'b_very_strong_prod_secret_over_32_chars_long_2',
      })
    ).toThrow('Environment configuration validation failed');
  });

  it('should parse CORS origins properly', () => {
    const origins = env.CORS_ORIGIN.split(',').map((o) => o.trim());
    expect(origins.length).toBeGreaterThan(0);
  });
});
