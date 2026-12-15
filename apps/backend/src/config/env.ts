import net from 'net';
import dotenv from 'dotenv';
import path from 'path';
import { z } from 'zod';

// Load environment files
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const TRUST_PROXY_PRESETS = new Set(['loopback', 'linklocal', 'uniquelocal']);

/**
 * Validates and converts TRUST_PROXY string into an Express-compatible setting.
 * Rejects wildcard ('true', '*', '0.0.0.0/0', '::/0') configurations.
 */
export function parseTrustProxySetting(rawValue: string): boolean | number | string[] {
  const trimmed = rawValue.trim();

  if (trimmed === '' || trimmed.toLowerCase() === 'false') {
    return false;
  }

  const lower = trimmed.toLowerCase();
  if (lower === 'true' || lower === '*') {
    throw new Error(
      'Unsafe TRUST_PROXY configuration: wildcard ("true" or "*") allows arbitrary IP spoofing.'
    );
  }

  // Exact hop count (1..10) - allowed when explicitly chosen, though CIDR/subnet allowlist is preferred
  if (/^\d+$/.test(trimmed)) {
    const hops = parseInt(trimmed, 10);
    if (hops >= 1 && hops <= 10) {
      return hops;
    }
    throw new Error(`Invalid TRUST_PROXY hop count "${trimmed}". Must be between 1 and 10.`);
  }

  const entries = trimmed
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

  if (entries.length === 0) {
    return false;
  }

  for (const entry of entries) {
    const entryLower = entry.toLowerCase();
    if (entryLower === '0.0.0.0/0' || entryLower === '::/0') {
      throw new Error(
        `Unsafe TRUST_PROXY CIDR "${entry}": broad 0.0.0.0/0 or ::/0 allows arbitrary IP spoofing.`
      );
    }

    if (TRUST_PROXY_PRESETS.has(entryLower)) {
      continue;
    }

    // Validate IP or CIDR
    const slashIndex = entry.indexOf('/');
    const ipPart = slashIndex === -1 ? entry : entry.slice(0, slashIndex);
    const maskPart = slashIndex === -1 ? null : entry.slice(slashIndex + 1);

    const ipVersion = net.isIP(ipPart);
    if (ipVersion === 0) {
      throw new Error(
        `Invalid TRUST_PROXY entry "${entry}". Expected "false", hop count (1-10), preset (loopback/linklocal/uniquelocal), or valid IP/CIDR.`
      );
    }

    if (maskPart !== null) {
      if (!/^\d+$/.test(maskPart)) {
        throw new Error(`Invalid TRUST_PROXY CIDR mask in "${entry}".`);
      }
      const mask = parseInt(maskPart, 10);
      const maxMask = ipVersion === 4 ? 32 : 128;
      if (mask < 1 || mask > maxMask) {
        throw new Error(
          `Invalid TRUST_PROXY CIDR prefix length /${mask} in "${entry}" (must be 1-${maxMask}).`
        );
      }
    }
  }

  return entries.map((e) => (TRUST_PROXY_PRESETS.has(e.toLowerCase()) ? e.toLowerCase() : e));
}

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    PORT: z
      .string()
      .transform((val) => parseInt(val, 10))
      .pipe(z.number().positive().max(65535))
      .default('5000'),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    REDIS_URL: z.string().min(1, 'REDIS_URL is required'),
    REDIS_REQUIRED: z.enum(['true', 'false']).default('false'),
    TRUST_PROXY: z.string().optional(),
    JWT_ACCESS_SECRET: z
      .string()
      .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters (256 bits) for HMAC-SHA256'),
    JWT_REFRESH_SECRET: z
      .string()
      .min(32, 'JWT_REFRESH_SECRET must be at least 32 characters (256 bits) for HMAC-SHA256'),
    JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
    JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
    CORS_ORIGIN: z
      .string()
      .default('http://localhost:3000,http://localhost:3001,http://localhost:3002'),
    RAZORPAY_KEY_ID: z.string().optional(),
    RAZORPAY_KEY_SECRET: z.string().optional(),
    RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
    CLOUDINARY_CLOUD_NAME: z.string().optional(),
    CLOUDINARY_API_KEY: z.string().optional(),
    CLOUDINARY_API_SECRET: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    // 1. Enforce distinct keys for Access and Refresh token families
    if (data.JWT_ACCESS_SECRET === data.JWT_REFRESH_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct secrets',
        path: ['JWT_REFRESH_SECRET'],
      });
    }

    // 2. Validate TRUST_PROXY (required in production; defaults to 'false' in development/test)
    if (data.NODE_ENV === 'production' && (!data.TRUST_PROXY || data.TRUST_PROXY.trim() === '')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'TRUST_PROXY must be explicitly configured in production (e.g. "false", "loopback,uniquelocal", or proxy IP/CIDR list).',
        path: ['TRUST_PROXY'],
      });
    } else if (data.TRUST_PROXY && data.TRUST_PROXY.trim() !== '') {
      try {
        parseTrustProxySetting(data.TRUST_PROXY);
      } catch (err) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: err instanceof Error ? err.message : 'Invalid TRUST_PROXY value',
          path: ['TRUST_PROXY'],
        });
      }
    }

    // 3. Reject known development placeholder values in production mode
    if (data.NODE_ENV === 'production') {
      const devPlaceholders = [
        'kivora_dev_',
        'placeholder',
        'secret_do_not_use',
        'default_secret',
        'change_me',
        '1234567890',
      ];

      const isWeakAccess = devPlaceholders.some((term) =>
        data.JWT_ACCESS_SECRET.toLowerCase().includes(term)
      );
      const isWeakRefresh = devPlaceholders.some((term) =>
        data.JWT_REFRESH_SECRET.toLowerCase().includes(term)
      );

      if (isWeakAccess) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            'JWT_ACCESS_SECRET contains insecure development placeholder in production environment',
          path: ['JWT_ACCESS_SECRET'],
        });
      }

      if (isWeakRefresh) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            'JWT_REFRESH_SECRET contains insecure development placeholder in production environment',
          path: ['JWT_REFRESH_SECRET'],
        });
      }
    }
  })
  .transform((data) => ({
    ...data,
    TRUST_PROXY: data.TRUST_PROXY && data.TRUST_PROXY.trim() !== '' ? data.TRUST_PROXY : 'false',
  }));

export type EnvConfig = z.infer<typeof envSchema>;

export function parseEnvConfig(rawEnv: NodeJS.ProcessEnv): EnvConfig {
  const result = envSchema.safeParse(rawEnv);
  if (!result.success) {
    const formattedErrors = result.error.errors
      .map((err) => `  - ${err.path.join('.')}: ${err.message}`)
      .join('\n');
    // eslint-disable-next-line no-console
    console.error(`\n❌ Invalid Environment Configuration:\n${formattedErrors}\n`);
    throw new Error(`Environment configuration validation failed.`);
  }
  return result.data;
}

export const env = parseEnvConfig(process.env);
