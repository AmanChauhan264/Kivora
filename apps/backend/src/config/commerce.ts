import { Prisma } from '@prisma/client';

function parseNonNegativeEnvNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

/**
 * Configurable marketplace commerce rules for MVP calculations.
 * Values are environment-driven so tax/shipping/commission policies are not silently hardcoded
 * as legal requirements. Defaults are development/MVP placeholders.
 */
export function getCommerceConfig() {
  return {
    currency: process.env.DEFAULT_CURRENCY?.trim() || 'INR',
    defaultTaxRatePercent: new Prisma.Decimal(
      parseNonNegativeEnvNumber('DEFAULT_TAX_RATE_PERCENT', 0)
    ),
    defaultCommissionRatePercent: new Prisma.Decimal(
      parseNonNegativeEnvNumber('DEFAULT_COMMISSION_RATE_PERCENT', 10)
    ),
    commissionGstRatePercent: new Prisma.Decimal(
      parseNonNegativeEnvNumber('COMMISSION_GST_RATE_PERCENT', 18)
    ),
    flatShippingFeePerStore: new Prisma.Decimal(
      parseNonNegativeEnvNumber('FLAT_SHIPPING_FEE_PER_STORE', 50)
    ),
    freeShippingThresholdPerStore: new Prisma.Decimal(
      parseNonNegativeEnvNumber('FREE_SHIPPING_THRESHOLD_PER_STORE', 999)
    ),
    reservationTtlMinutes: Math.max(
      1,
      Math.floor(parseNonNegativeEnvNumber('RESERVATION_TTL_MINUTES', 15))
    ),
  };
}
