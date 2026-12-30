/**
 * Shared formatting and status badge helpers across Web & Mobile.
 */
export function formatCurrency(
  value: string | number | null | undefined,
  currency = 'INR'
): string {
  const num = typeof value === 'string' ? Number(value) : (value ?? 0);
  const safe = Number.isFinite(num) ? num : 0;
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(safe);
  } catch {
    return `${currency} ${safe.toFixed(2)}`;
  }
}

export function formatShortDate(iso: string | Date | null | undefined): string {
  if (!iso) return '—';
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTime(iso: string | Date | null | undefined): string {
  if (!iso) return '—';
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

export function getStatusTone(status: string | undefined | null): StatusTone {
  const s = (status ?? '').toUpperCase();
  if (
    [
      'ACTIVE',
      'APPROVED',
      'PAID',
      'CAPTURED',
      'DELIVERED',
      'PROCESSED',
      'COMPLETED',
      'ELIGIBLE',
    ].includes(s)
  ) {
    return 'success';
  }
  if (
    [
      'PENDING',
      'PENDING_PAYMENT',
      'PROCESSING',
      'CREATED',
      'SHIPPED',
      'PARTIALLY_SHIPPED',
      'PARTIALLY_DELIVERED',
      'PARTIALLY_REFUNDED',
    ].includes(s)
  ) {
    return 'warning';
  }
  if (
    ['REJECTED', 'FAILED', 'CANCELLED', 'EXPIRED', 'SUSPENDED', 'INACTIVE', 'ARCHIVED'].includes(s)
  ) {
    return 'danger';
  }
  if (['DRAFT', 'REFUNDED', 'INFO'].includes(s)) {
    return 'info';
  }
  return 'neutral';
}

export function humanizeStatus(status: string | undefined | null): string {
  if (!status) return 'Unknown';
  return status
    .toLowerCase()
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/** Allowed seller-order transitions matching backend OrderService */
export const ALLOWED_SELLER_ORDER_TRANSITIONS: Record<string, string[]> = {
  PENDING_PAYMENT: ['CANCELLED'],
  PAID: ['PROCESSING', 'CANCELLED'],
  PROCESSING: ['SHIPPED', 'CANCELLED'],
  SHIPPED: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
};

/** Safe fallback SVG placeholder for broken/missing product images (offline-safe data URI) */
export const PRODUCT_IMAGE_FALLBACK =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400"><rect width="400" height="400" fill="#F2E8DA"/><rect x="130" y="120" width="140" height="120" rx="18" fill="#E5D3BD"/><circle cx="170" cy="160" r="14" fill="#8EC5FF"/><path d="M145 225 L190 175 L222 208 L242 188 L258 225 Z" fill="#3B2418" opacity="0.75"/><text x="200" y="285" font-family="sans-serif" font-size="18" font-weight="700" fill="#3B2418" text-anchor="middle">Kivora</text></svg>`
  );
