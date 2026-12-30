import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { generateIdempotencyKey, getStatusTone } from '@kivora/ui';

const refundSchema = z.object({
  amount: z.number().positive().optional(),
  reason: z.string().trim().min(3),
});

describe('Admin Web Core Validation & Helpers', () => {
  it('validates refund payloads safely', () => {
    expect(refundSchema.safeParse({ amount: 250, reason: 'Damaged item' }).success).toBe(true);
    expect(refundSchema.safeParse({ amount: -10, reason: 'Bad' }).success).toBe(false);
    expect(refundSchema.safeParse({ reason: 'x' }).success).toBe(false);
  });

  it('generates distinct idempotency keys and maps admin badge tones', () => {
    const a = generateIdempotencyKey('rfnd');
    const b = generateIdempotencyKey('rfnd');
    expect(a.startsWith('rfnd-')).toBe(true);
    expect(a).not.toBe(b);
    expect(getStatusTone('PENDING')).toBe('warning');
    expect(getStatusTone('SUSPENDED')).toBe('danger');
    expect(getStatusTone('ACTIVE')).toBe('success');
  });
});
