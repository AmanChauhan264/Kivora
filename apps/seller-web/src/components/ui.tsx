'use client';

import React from 'react';
import clsx from 'clsx';
import { getStatusTone, humanizeStatus, PRODUCT_IMAGE_FALLBACK, type StatusTone } from '@kivora/ui';
import { AlertCircle, ChevronLeft, ChevronRight, X } from 'lucide-react';

export function Button({
  variant = 'primary',
  size = 'md',
  className,
  loading,
  disabled,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'accent' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
}) {
  const variants: Record<string, string> = {
    primary: 'bg-brown text-cream-light hover:bg-brown-light shadow-sm',
    secondary: 'bg-cream-light text-brown border border-sand-border hover:bg-sand-light',
    accent: 'bg-sky-kivora text-brown hover:bg-sky-dark/90 shadow-sm',
    danger: 'bg-[#BA1A1A] text-white hover:bg-[#991515]',
    ghost: 'bg-transparent text-brown hover:bg-sand-light/70',
  };
  const sizes: Record<string, string> = {
    sm: 'px-3 py-1.5 text-sm rounded-lg',
    md: 'px-4 py-2 text-sm rounded-xl',
    lg: 'px-5 py-2.5 text-base rounded-xl',
  };

  return (
    <button
      disabled={disabled || loading}
      className={clsx(
        'inline-flex items-center justify-center gap-2 font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed',
        variants[variant],
        sizes[size],
        className
      )}
      {...props}
    >
      {loading ? (
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
      ) : null}
      {children}
    </button>
  );
}

export function Card({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div
      className={clsx(
        'rounded-2xl border border-sand-border/80 bg-cream-light shadow-card',
        className
      )}
    >
      {children}
    </div>
  );
}

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement> & { label?: string; error?: string }
>(function Input({ label, error, className, id, ...props }, ref) {
  const autoId = React.useId();
  const inputId = id ?? props.name ?? autoId;
  return (
    <div className="space-y-1">
      {label ? (
        <label htmlFor={inputId} className="block text-sm font-semibold text-brown">
          {label}
        </label>
      ) : null}
      <input
        ref={ref}
        id={inputId}
        className={clsx(
          'w-full rounded-xl border bg-white px-3.5 py-2 text-sm text-brown placeholder:text-brown-muted/60 focus:border-brown focus:outline-none focus:ring-2 focus:ring-sky-kivora/50',
          error ? 'border-[#BA1A1A]' : 'border-sand-border',
          className
        )}
        {...props}
      />
      {error ? <p className="text-xs font-medium text-[#BA1A1A]">{error}</p> : null}
    </div>
  );
});

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: string; error?: string }
>(function Textarea({ label, error, className, id, ...props }, ref) {
  const autoId = React.useId();
  const inputId = id ?? props.name ?? autoId;
  return (
    <div className="space-y-1">
      {label ? (
        <label htmlFor={inputId} className="block text-sm font-semibold text-brown">
          {label}
        </label>
      ) : null}
      <textarea
        ref={ref}
        id={inputId}
        className={clsx(
          'w-full rounded-xl border bg-white px-3.5 py-2 text-sm text-brown placeholder:text-brown-muted/60 focus:border-brown focus:outline-none focus:ring-2 focus:ring-sky-kivora/50',
          error ? 'border-[#BA1A1A]' : 'border-sand-border',
          className
        )}
        {...props}
      />
      {error ? <p className="text-xs font-medium text-[#BA1A1A]">{error}</p> : null}
    </div>
  );
});

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement> & { label?: string; error?: string }
>(function Select({ label, error, className, id, children, ...props }, ref) {
  const autoId = React.useId();
  const inputId = id ?? props.name ?? autoId;
  return (
    <div className="space-y-1">
      {label ? (
        <label htmlFor={inputId} className="block text-sm font-semibold text-brown">
          {label}
        </label>
      ) : null}
      <select
        ref={ref}
        id={inputId}
        className={clsx(
          'w-full rounded-xl border bg-white px-3.5 py-2 text-sm text-brown focus:border-brown focus:outline-none focus:ring-2 focus:ring-sky-kivora/50',
          error ? 'border-[#BA1A1A]' : 'border-sand-border',
          className
        )}
        {...props}
      >
        {children}
      </select>
      {error ? <p className="text-xs font-medium text-[#BA1A1A]">{error}</p> : null}
    </div>
  );
});

const TONE_CLASSES: Record<StatusTone, string> = {
  success: 'bg-[#EAF6EE] text-[#1B7A43] border-[#A7DFBA]',
  warning: 'bg-[#FFF5E8] text-[#C26700] border-[#FFD39B]',
  danger: 'bg-[#FDF0F0] text-[#BA1A1A] border-[#F8B4B4]',
  info: 'bg-[#EEF5FF] text-[#0D6EFD] border-[#B6D4FE]',
  neutral: 'bg-sand-light text-brown-muted border-sand-border',
};

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const tone = getStatusTone(status);
  return (
    <span
      className={clsx(
        'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold',
        TONE_CLASSES[tone]
      )}
    >
      {label ?? humanizeStatus(status)}
    </span>
  );
}

export function MetricCard({
  title,
  value,
  subtitle,
  icon,
}: {
  title: string;
  value: string | number;
  subtitle?: string;
  icon: React.ReactNode;
}) {
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-brown-muted">{title}</p>
          <p className="mt-1 truncate text-2xl font-extrabold text-brown">{value}</p>
          {subtitle ? <p className="mt-1 text-xs text-brown-muted">{subtitle}</p> : null}
        </div>
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-tint text-brown">
          {icon}
        </div>
      </div>
    </Card>
  );
}

export function ErrorBanner({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 rounded-xl border border-[#F8B4B4] bg-[#FDF0F0] px-4 py-3 text-sm text-[#BA1A1A]"
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
  icon?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-sand-dark bg-cream-light/60 px-6 py-12 text-center">
      {icon ? (
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-cream-dark text-brown">
          {icon}
        </div>
      ) : null}
      <h3 className="text-lg font-bold text-brown">{title}</h3>
      <p className="mt-1 max-w-md text-sm text-brown-muted">{description}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx('animate-pulse rounded-xl bg-cream-dark/80', className)} />;
}

export function Modal({
  open,
  title,
  onClose,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-brown-dark/45 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className={clsx(
          'max-h-[90vh] w-full overflow-y-auto rounded-2xl border border-sand-border bg-cream-light p-6 shadow-elevated kivora-scrollbar',
          maxWidth
        )}
      >
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 className="text-xl font-bold text-brown">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-brown-muted hover:bg-sand-light hover:text-brown"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function PaginationBar({
  page,
  totalPages,
  total,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  total: number;
  onPageChange: (nextPage: number) => void;
}) {
  if (totalPages <= 1) return null;
  return (
    <div className="flex items-center justify-between gap-4 pt-4 text-sm text-brown-muted">
      <span>
        Page <strong className="text-brown">{page}</strong> of{' '}
        <strong className="text-brown">{totalPages}</strong> ({total} total)
      </span>
      <div className="flex items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft className="h-4 w-4" /> Prev
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Next <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

export function ProductThumb({
  src,
  alt,
  className,
}: {
  src?: string | null;
  alt: string;
  className?: string;
}) {
  return (
    <img
      src={src || PRODUCT_IMAGE_FALLBACK}
      alt={alt}
      onError={(e) => {
        const img = e.currentTarget;
        if (img.src !== PRODUCT_IMAGE_FALLBACK) {
          img.src = PRODUCT_IMAGE_FALLBACK;
        }
      }}
      className={clsx(
        'h-12 w-12 rounded-xl border border-sand-border object-cover bg-cream',
        className
      )}
    />
  );
}
