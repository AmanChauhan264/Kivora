import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { getPaymentConfig, type PaymentProviderMode } from '../../config/payment';
import { BadRequestError } from '../../utils/errors';
import { ErrorCode } from '../../constants/error-codes';

export interface CreateProviderOrderInput {
  orderId: string;
  orderNumber: string;
  amountMinorUnits: number; // exact integer paise (no floating point!)
  currency: string;
}

export interface ProviderOrderResult {
  provider: PaymentProviderMode;
  providerOrderId: string;
  amountMinorUnits: number;
  currency: string;
  checkoutKeyId: string;
  isSimulated: boolean;
}

export interface ProviderPaymentStatus {
  providerPaymentId: string;
  providerOrderId: string;
  amountMinorUnits: number;
  currency: string;
  status: 'authorized' | 'captured' | 'failed' | 'created';
  errorCode?: string;
  errorDescription?: string;
}

export interface ProviderRefundResult {
  providerRefundId: string;
  providerPaymentId: string;
  amountMinorUnits: number;
  currency: string;
  status: 'pending' | 'processed' | 'failed';
  isSimulated: boolean;
}

export interface PaymentProvider {
  readonly mode: PaymentProviderMode;
  readonly isSimulated: boolean;
  createOrder(input: CreateProviderOrderInput): Promise<ProviderOrderResult>;
  fetchPayment(providerPaymentId: string): Promise<ProviderPaymentStatus>;
  verifyCheckoutSignature(params: {
    providerOrderId: string;
    providerPaymentId: string;
    signature: string;
  }): boolean;
  verifyWebhookSignature(rawBody: Buffer, signature: string): boolean;
  createRefund(params: {
    providerPaymentId: string;
    amountMinorUnits: number;
    currency: string;
    reason: string;
    idempotencyKey?: string;
  }): Promise<ProviderRefundResult>;
}

/**
 * Exact Decimal-to-minor-units converter (e.g. 2800.50 INR -> 280050 paise).
 * Zero IEEE-754 floating-point math.
 */
export function toMinorUnits(amount: Prisma.Decimal | string | number): number {
  const dec = amount instanceof Prisma.Decimal ? amount : new Prisma.Decimal(amount);
  const scaled = dec.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).times(100);
  if (!scaled.isInteger() || scaled.lessThanOrEqualTo(0)) {
    throw new BadRequestError(
      'Payment amount must be a positive monetary value',
      ErrorCode.BAD_REQUEST
    );
  }
  return scaled.toNumber();
}

export function fromMinorUnits(minorUnits: number): Prisma.Decimal {
  if (!Number.isInteger(minorUnits) || minorUnits < 0) {
    throw new BadRequestError('Minor units must be a non-negative integer', ErrorCode.BAD_REQUEST);
  }
  return new Prisma.Decimal(minorUnits)
    .dividedBy(100)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

function timingSafeHexEquals(expected: string, received: string): boolean {
  if (!expected || !received || expected.length !== received.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(received, 'utf8'));
}

/**
 * Explicit development/test simulated payment provider.
 * Hard-blocked in production via getPaymentConfig().
 */
export class MockPaymentProvider implements PaymentProvider {
  public readonly mode: PaymentProviderMode = 'mock';
  public readonly isSimulated = true;
  private readonly webhookSecret: string;
  private readonly signingSecret: string;

  constructor(webhookSecret: string) {
    this.webhookSecret = webhookSecret;
    this.signingSecret = `${webhookSecret}_checkout`;
  }

  public async createOrder(input: CreateProviderOrderInput): Promise<ProviderOrderResult> {
    return {
      provider: 'mock',
      providerOrderId: `mock_order_${crypto.randomBytes(8).toString('hex')}`,
      amountMinorUnits: input.amountMinorUnits,
      currency: input.currency,
      checkoutKeyId: 'mock_test_key_dev_only',
      isSimulated: true,
    };
  }

  public signCheckoutPayload(providerOrderId: string, providerPaymentId: string): string {
    return crypto
      .createHmac('sha256', this.signingSecret)
      .update(`${providerOrderId}|${providerPaymentId}`)
      .digest('hex');
  }

  public signWebhookPayload(rawBody: Buffer | string): string {
    return crypto.createHmac('sha256', this.webhookSecret).update(rawBody).digest('hex');
  }

  public verifyCheckoutSignature(params: {
    providerOrderId: string;
    providerPaymentId: string;
    signature: string;
  }): boolean {
    const expected = this.signCheckoutPayload(params.providerOrderId, params.providerPaymentId);
    return timingSafeHexEquals(expected, params.signature);
  }

  public verifyWebhookSignature(rawBody: Buffer, signature: string): boolean {
    const expected = this.signWebhookPayload(rawBody);
    return timingSafeHexEquals(expected, signature);
  }

  public async fetchPayment(providerPaymentId: string): Promise<ProviderPaymentStatus> {
    // Mock provider returns metadata; authoritative simulated transitions arrive via signed webhook
    return {
      providerPaymentId,
      providerOrderId: '',
      amountMinorUnits: 0,
      currency: 'INR',
      status: providerPaymentId.startsWith('mock_auth_')
        ? 'authorized'
        : providerPaymentId.startsWith('mock_fail_')
          ? 'failed'
          : 'captured',
    };
  }

  public async createRefund(params: {
    providerPaymentId: string;
    amountMinorUnits: number;
    currency: string;
    reason: string;
    idempotencyKey?: string;
  }): Promise<ProviderRefundResult> {
    const deterministic = params.idempotencyKey
      ? crypto.createHash('sha256').update(params.idempotencyKey).digest('hex').slice(0, 12)
      : crypto.randomBytes(6).toString('hex');

    return {
      providerRefundId: `mock_rfnd_${deterministic}`,
      providerPaymentId: params.providerPaymentId,
      amountMinorUnits: params.amountMinorUnits,
      currency: params.currency,
      status: 'processed',
      isSimulated: true,
    };
  }
}

/**
 * Razorpay TEST MODE provider using official REST API via Node built-in fetch (zero extra deps).
 */
export class RazorpayTestProvider implements PaymentProvider {
  public readonly mode: PaymentProviderMode = 'razorpay';
  public readonly isSimulated = false;
  private readonly keyId: string;
  private readonly keySecret: string;
  private readonly webhookSecret: string;
  private readonly baseUrl = 'https://api.razorpay.com/v1';

  constructor(keyId: string, keySecret: string, webhookSecret: string) {
    if (!keyId.startsWith('rzp_test_')) {
      throw new Error('RazorpayTestProvider accepts rzp_test_* keys only.');
    }
    this.keyId = keyId;
    this.keySecret = keySecret;
    this.webhookSecret = webhookSecret;
  }

  private getAuthHeader(): string {
    return `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64')}`;
  }

  public async createOrder(input: CreateProviderOrderInput): Promise<ProviderOrderResult> {
    const res = await fetch(`${this.baseUrl}/orders`, {
      method: 'POST',
      headers: {
        Authorization: this.getAuthHeader(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: input.amountMinorUnits,
        currency: input.currency,
        receipt: input.orderNumber,
        notes: { orderId: input.orderId },
      }),
    });
    if (!res.ok) {
      throw new Error(`Razorpay order creation failed with status ${res.status}`);
    }
    const data = (await res.json()) as { id: string; amount: number; currency: string };
    return {
      provider: 'razorpay',
      providerOrderId: data.id,
      amountMinorUnits: data.amount,
      currency: data.currency,
      checkoutKeyId: this.keyId,
      isSimulated: false,
    };
  }

  public async fetchPayment(providerPaymentId: string): Promise<ProviderPaymentStatus> {
    const res = await fetch(`${this.baseUrl}/payments/${encodeURIComponent(providerPaymentId)}`, {
      headers: { Authorization: this.getAuthHeader() },
    });
    if (!res.ok) {
      throw new Error(`Razorpay fetch payment failed with status ${res.status}`);
    }
    const data = (await res.json()) as {
      id: string;
      order_id: string;
      amount: number;
      currency: string;
      status: 'authorized' | 'captured' | 'failed' | 'created';
      error_code?: string;
      error_description?: string;
    };
    return {
      providerPaymentId: data.id,
      providerOrderId: data.order_id,
      amountMinorUnits: data.amount,
      currency: data.currency,
      status: data.status,
      errorCode: data.error_code,
      errorDescription: data.error_description,
    };
  }

  public verifyCheckoutSignature(params: {
    providerOrderId: string;
    providerPaymentId: string;
    signature: string;
  }): boolean {
    const expected = crypto
      .createHmac('sha256', this.keySecret)
      .update(`${params.providerOrderId}|${params.providerPaymentId}`)
      .digest('hex');
    return timingSafeHexEquals(expected, params.signature);
  }

  public verifyWebhookSignature(rawBody: Buffer, signature: string): boolean {
    const expected = crypto.createHmac('sha256', this.webhookSecret).update(rawBody).digest('hex');
    return timingSafeHexEquals(expected, signature);
  }

  public async createRefund(params: {
    providerPaymentId: string;
    amountMinorUnits: number;
    currency: string;
    reason: string;
    idempotencyKey?: string;
  }): Promise<ProviderRefundResult> {
    const res = await fetch(
      `${this.baseUrl}/payments/${encodeURIComponent(params.providerPaymentId)}/refund`,
      {
        method: 'POST',
        headers: {
          Authorization: this.getAuthHeader(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: params.amountMinorUnits,
          notes: { reason: params.reason },
          ...(params.idempotencyKey ? { receipt: params.idempotencyKey.slice(0, 40) } : {}),
        }),
      }
    );
    if (!res.ok) {
      throw new Error(`Razorpay refund failed with status ${res.status}`);
    }
    const data = (await res.json()) as {
      id: string;
      amount: number;
      currency: string;
      status: 'pending' | 'processed' | 'failed';
    };
    return {
      providerRefundId: data.id,
      providerPaymentId: params.providerPaymentId,
      amountMinorUnits: data.amount,
      currency: data.currency,
      status: data.status,
      isSimulated: false,
    };
  }
}

export function getPaymentProvider(): PaymentProvider {
  const cfg = getPaymentConfig();
  if (cfg.mode === 'razorpay') {
    if (!cfg.razorpayKeyId || !cfg.razorpayKeySecret) {
      throw new Error(
        'Razorpay TEST MODE credentials missing (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET).'
      );
    }
    return new RazorpayTestProvider(
      cfg.razorpayKeyId,
      cfg.razorpayKeySecret,
      cfg.razorpayWebhookSecret
    );
  }
  return new MockPaymentProvider(cfg.mockWebhookSecret);
}
