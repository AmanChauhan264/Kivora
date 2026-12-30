import { env } from './env';

export type PaymentProviderMode = 'mock' | 'razorpay';

export interface PaymentConfig {
  mode: PaymentProviderMode;
  razorpayKeyId?: string;
  razorpayKeySecret?: string;
  razorpayWebhookSecret: string;
  mockWebhookSecret: string;
  allowSimulatedPayouts: boolean;
}

function isRealRazorpayTestKey(key?: string): boolean {
  if (!key) return false;
  const trimmed = key.trim();
  if (!trimmed || trimmed.includes('placeholder')) return false;
  return trimmed.startsWith('rzp_test_');
}

/**
 * Resolves payment provider configuration strictly favoring safety:
 * - Never allows `mock` provider in production.
 * - Rejects live Razorpay keys (`rzp_live_*`) in this MVP build (TEST MODE only).
 * - Falls back to `mock` in development/test when Razorpay test keys are placeholders.
 */
export function getPaymentConfig(): PaymentConfig {
  const isProd = env.NODE_ENV === 'production';
  const requested = (process.env.PAYMENT_PROVIDER || '').trim().toLowerCase();
  const keyId = env.RAZORPAY_KEY_ID?.trim();
  const keySecret = env.RAZORPAY_KEY_SECRET?.trim();
  const webhookSecret = env.RAZORPAY_WEBHOOK_SECRET?.trim();

  if (keyId && keyId.startsWith('rzp_live_')) {
    throw new Error(
      'SAFETY BLOCK: Live Razorpay keys (rzp_live_*) are rejected in this MVP build. Use Razorpay TEST MODE keys (rzp_test_*) only.'
    );
  }

  let mode: PaymentProviderMode;
  if (requested === 'mock') {
    if (isProd) {
      throw new Error('SAFETY BLOCK: PAYMENT_PROVIDER=mock is strictly forbidden in production.');
    }
    mode = 'mock';
  } else if (requested === 'razorpay') {
    mode = 'razorpay';
  } else if (isRealRazorpayTestKey(keyId) && keySecret && !keySecret.includes('placeholder')) {
    mode = 'razorpay';
  } else {
    if (isProd) {
      throw new Error(
        'Payment configuration error: valid Razorpay credentials must be configured in production.'
      );
    }
    mode = 'mock';
  }

  const mockWebhookSecret =
    process.env.MOCK_PAYMENT_WEBHOOK_SECRET?.trim() || 'kivora_mock_webhook_secret_dev_test_only';

  return {
    mode,
    razorpayKeyId: isRealRazorpayTestKey(keyId) ? keyId : undefined,
    razorpayKeySecret: keySecret && !keySecret.includes('placeholder') ? keySecret : undefined,
    razorpayWebhookSecret:
      mode === 'razorpay' && webhookSecret && !webhookSecret.includes('placeholder')
        ? webhookSecret
        : mockWebhookSecret,
    mockWebhookSecret,
    allowSimulatedPayouts: !isProd,
  };
}
