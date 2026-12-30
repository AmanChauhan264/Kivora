import { Prisma } from '@prisma/client';

export type DecimalLike = Prisma.Decimal | number | string;

export function toDecimal(value: DecimalLike): Prisma.Decimal {
  return value instanceof Prisma.Decimal ? value : new Prisma.Decimal(value);
}

/**
 * Rounds a Decimal to 2 fractional digits using standard half-up rounding.
 */
export function roundMoney(value: DecimalLike): Prisma.Decimal {
  return toDecimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export function addMoney(a: DecimalLike, b: DecimalLike): Prisma.Decimal {
  return roundMoney(toDecimal(a).plus(toDecimal(b)));
}

export function subMoney(a: DecimalLike, b: DecimalLike): Prisma.Decimal {
  return roundMoney(toDecimal(a).minus(toDecimal(b)));
}

export function mulMoney(a: DecimalLike, b: DecimalLike): Prisma.Decimal {
  return roundMoney(toDecimal(a).times(toDecimal(b)));
}

export function pctOf(amount: DecimalLike, percent: DecimalLike): Prisma.Decimal {
  return roundMoney(toDecimal(amount).times(toDecimal(percent)).dividedBy(100));
}

export function maxMoney(a: DecimalLike, b: DecimalLike): Prisma.Decimal {
  const da = toDecimal(a);
  const db = toDecimal(b);
  return da.greaterThanOrEqualTo(db) ? roundMoney(da) : roundMoney(db);
}

export function minMoney(a: DecimalLike, b: DecimalLike): Prisma.Decimal {
  const da = toDecimal(a);
  const db = toDecimal(b);
  return da.lessThanOrEqualTo(db) ? roundMoney(da) : roundMoney(db);
}

export function sumMoney(values: DecimalLike[]): Prisma.Decimal {
  return values
    .reduce<Prisma.Decimal>((acc, val) => acc.plus(toDecimal(val)), new Prisma.Decimal(0))
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}
