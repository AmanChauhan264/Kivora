'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CreditCard, RotateCcw } from 'lucide-react';
import { formatCurrency, formatDateTime, generateIdempotencyKey } from '@kivora/ui';
import { AdminShell } from '@/components/shell';
import {
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Input,
  Modal,
  PaginationBar,
  Select,
  Skeleton,
  StatusBadge,
  Textarea,
} from '@/components/ui';
import { useAuth } from '@/components/auth-context';
import { adminApi } from '@/lib/api';
import type { AdminPaymentRecord } from '@/lib/types';

export default function AdminPaymentsPage() {
  const { isAdmin } = useAuth();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [reconOnly, setReconOnly] = useState(false);
  const [refundTarget, setRefundTarget] = useState<AdminPaymentRecord | null>(null);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundError, setRefundError] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ['admin-payments', page, statusFilter, reconOnly],
    enabled: isAdmin,
    queryFn: () => {
      const qs = new URLSearchParams({ page: String(page), limit: '15' });
      if (statusFilter) qs.set('status', statusFilter);
      if (reconOnly) qs.set('reconciliationRequired', 'true');
      return adminApi.requestEnvelope<AdminPaymentRecord[]>(`/admin/payments?${qs.toString()}`);
    },
  });

  const refundMutation = useMutation({
    mutationFn: () => {
      const amt = refundAmount.trim() ? Number(refundAmount) : undefined;
      if (amt !== undefined && (!Number.isFinite(amt) || amt <= 0)) {
        throw new Error('Enter a valid positive refund amount');
      }
      return adminApi.post(
        `/payments/${refundTarget!.id}/refunds`,
        {
          ...(amt !== undefined ? { amount: amt } : {}),
          reason: refundReason.trim(),
        },
        { idempotencyKey: generateIdempotencyKey('rfnd') }
      );
    },
    onSuccess: () => {
      setRefundTarget(null);
      setRefundAmount('');
      setRefundReason('');
      setRefundError(null);
      void qc.invalidateQueries({ queryKey: ['admin-payments'] });
      void qc.invalidateQueries({ queryKey: ['admin-dashboard'] });
    },
    onError: (err) => setRefundError(err instanceof Error ? err.message : 'Refund failed'),
  });

  const payments = data?.data ?? [];

  return (
    <AdminShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-extrabold text-brown">Payments & Refunds</h1>
          <p className="text-sm text-brown-muted">
            Monitor captured payments, reconciliation flags, and issue authorized refunds.
          </p>
        </div>

        <Card className="p-4">
          <div className="flex flex-wrap items-center gap-4">
            <Select
              aria-label="Filter payment status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="w-48"
            >
              <option value="">All Statuses</option>
              <option value="CAPTURED">Captured</option>
              <option value="PARTIALLY_REFUNDED">Partially Refunded</option>
              <option value="REFUNDED">Refunded</option>
              <option value="FAILED">Failed</option>
              <option value="CREATED">Created</option>
            </Select>
            <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-brown">
              <input
                type="checkbox"
                checked={reconOnly}
                onChange={(e) => {
                  setReconOnly(e.target.checked);
                  setPage(1);
                }}
                className="h-4 w-4 accent-brown"
              />
              Reconciliation required only
            </label>
          </div>
        </Card>

        {error ? <ErrorBanner message={error.message} /> : null}

        <Card className="overflow-hidden">
          {isLoading ? (
            <div className="space-y-3 p-5">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          ) : payments.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<CreditCard className="h-6 w-6" />}
                title="No payments found"
                description="Payments appear here once customers initiate checkout."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-sand-border bg-cream/60 text-xs uppercase text-brown-muted">
                  <tr>
                    <th className="px-5 py-3">Order</th>
                    <th className="px-4 py-3">Provider</th>
                    <th className="px-4 py-3 text-right">Amount</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Refunds</th>
                    <th className="px-5 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {payments.map((pay) => {
                    const canRefund =
                      pay.status === 'CAPTURED' || pay.status === 'PARTIALLY_REFUNDED';
                    return (
                      <tr key={pay.id} className="border-b border-sand-border/50 last:border-none">
                        <td className="px-5 py-3">
                          <p className="font-mono text-xs font-bold text-brown">
                            {pay.order.orderNumber}
                          </p>
                          <p className="text-xs text-brown-muted">
                            {formatDateTime(pay.createdAt)}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <span className="rounded bg-sand-light px-2 py-0.5 text-xs font-semibold uppercase">
                            {pay.provider}
                          </span>
                          {pay.reconciliationRequired ? (
                            <span
                              title={pay.reconciliationNotes ?? 'Reconciliation required'}
                              className="ml-1.5 inline-flex items-center gap-1 rounded bg-[#FDF0F0] px-1.5 py-0.5 text-[10px] font-bold text-[#BA1A1A]"
                            >
                              <AlertTriangle className="h-3 w-3" /> Check
                            </span>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 text-right font-bold">
                          {formatCurrency(pay.amount, pay.currency)}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={pay.status} />
                        </td>
                        <td className="px-4 py-3 text-brown-muted">
                          {pay.refunds.length} refund(s)
                        </td>
                        <td className="px-5 py-3 text-right">
                          {canRefund ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                setRefundTarget(pay);
                                setRefundAmount('');
                                setRefundReason('');
                                setRefundError(null);
                              }}
                            >
                              <RotateCcw className="h-3.5 w-3.5" /> Refund
                            </Button>
                          ) : (
                            <span className="text-xs text-brown-muted">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {data?.meta ? (
          <PaginationBar
            page={data.meta.page}
            totalPages={data.meta.totalPages}
            total={data.meta.total}
            onPageChange={setPage}
          />
        ) : null}
      </div>

      <Modal
        open={Boolean(refundTarget)}
        title={`Issue Refund — ${refundTarget?.order.orderNumber ?? ''}`}
        onClose={() => setRefundTarget(null)}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setRefundError(null);
            refundMutation.mutate();
          }}
        >
          {refundError ? <ErrorBanner message={refundError} /> : null}
          <p className="text-sm text-brown-muted">
            Original captured amount:{' '}
            <strong className="text-brown">{formatCurrency(refundTarget?.amount ?? 0)}</strong>.
            Leave amount blank to refund the entire remaining refundable balance.
          </p>
          <Input
            label="Amount (optional, INR)"
            type="number"
            step="0.01"
            min="1"
            value={refundAmount}
            onChange={(e) => setRefundAmount(e.target.value)}
            placeholder="Full remaining balance"
          />
          <Textarea
            label="Reason"
            required
            rows={3}
            value={refundReason}
            onChange={(e) => setRefundReason(e.target.value)}
            placeholder="Explain reason for refund..."
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setRefundTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={refundMutation.isPending}>
              Confirm Refund
            </Button>
          </div>
        </form>
      </Modal>
    </AdminShell>
  );
}
