'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Banknote, Plus } from 'lucide-react';
import { formatCurrency, formatDateTime, generateIdempotencyKey } from '@kivora/ui';
import { DashboardShell } from '@/components/shell';
import {
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Input,
  Modal,
  PaginationBar,
  Skeleton,
  StatusBadge,
} from '@/components/ui';
import { useAuth } from '@/components/auth-context';
import { sellerApi } from '@/lib/api';
import type { PayoutRecord } from '@/lib/types';

export default function SellerPayoutsPage() {
  const { isApprovedSeller } = useAuth();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [bankAccountNumber, setBankAccountNumber] = useState('');
  const [bankIfscCode, setBankIfscCode] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const summary = useQuery({
    queryKey: ['seller-financial-summary'],
    enabled: isApprovedSeller,
    queryFn: () =>
      sellerApi.get<{ availableBalance: string; totalPaidOut: string }>(
        '/accounting/seller/summary'
      ),
  });

  const payouts = useQuery({
    queryKey: ['seller-payouts', page],
    enabled: isApprovedSeller,
    queryFn: () => sellerApi.requestEnvelope<PayoutRecord[]>(`/payouts/me?page=${page}&limit=15`),
  });

  const requestMutation = useMutation({
    mutationFn: () => {
      const num = Number(amount);
      if (!Number.isFinite(num) || num <= 0) {
        throw new Error('Enter a valid payout amount');
      }
      return sellerApi.post(
        '/payouts/request',
        {
          amount: num,
          bankAccountNumber: bankAccountNumber.trim(),
          bankIfscCode: bankIfscCode.trim().toUpperCase(),
        },
        { idempotencyKey: generateIdempotencyKey('payout') }
      );
    },
    onSuccess: () => {
      setModalOpen(false);
      setAmount('');
      void qc.invalidateQueries({ queryKey: ['seller-payouts'] });
      void qc.invalidateQueries({ queryKey: ['seller-financial-summary'] });
      void qc.invalidateQueries({ queryKey: ['seller-dashboard'] });
    },
    onError: (err) => setFormError(err instanceof Error ? err.message : 'Payout request failed'),
  });

  const rows = payouts.data?.data ?? [];

  return (
    <DashboardShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-extrabold text-brown">Payouts</h1>
            <p className="text-sm text-brown-muted">
              Available balance:{' '}
              <strong className="text-brown">
                {formatCurrency(summary.data?.availableBalance ?? 0)}
              </strong>
            </p>
          </div>
          <Button
            onClick={() => {
              setFormError(null);
              setModalOpen(true);
            }}
          >
            <Plus className="h-4 w-4" />
            Request Payout
          </Button>
        </div>

        <div className="flex items-start gap-3 rounded-2xl border border-[#FFD39B] bg-[#FFF5E8] p-4 text-sm text-[#8A4A00]">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <p>
            <strong>MVP Development Mode:</strong> Payout requests are reviewed by administrators
            and settled using explicit simulated dev/test accounting entries. Real bank transfers
            and RazorpayX disbursements are not active.
          </p>
        </div>

        {payouts.error ? <ErrorBanner message={payouts.error.message} /> : null}

        <Card className="overflow-hidden">
          {payouts.isLoading ? (
            <div className="space-y-3 p-5">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Banknote className="h-6 w-6" />}
                title="No payout requests"
                description="When funds are available, submit a payout request for admin review."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-sand-border bg-cream/60 text-xs uppercase text-brown-muted">
                  <tr>
                    <th className="px-5 py-3">Requested</th>
                    <th className="px-4 py-3">Bank Account</th>
                    <th className="px-4 py-3">IFSC</th>
                    <th className="px-4 py-3 text-right">Amount</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3">Reference</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => (
                    <tr key={p.id} className="border-b border-sand-border/50 last:border-none">
                      <td className="px-5 py-3 whitespace-nowrap text-brown-muted">
                        {formatDateTime(p.createdAt)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs">
                        ••••{p.bankAccountNumber.slice(-4)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs">{p.bankIfscCode}</td>
                      <td className="px-4 py-3 text-right font-bold text-brown">
                        {formatCurrency(p.amount)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={p.status} />
                        {p.isSimulated ? (
                          <span className="ml-1.5 rounded bg-sky-tint px-1.5 py-0.5 text-[10px] font-bold text-brown">
                            SIM
                          </span>
                        ) : null}
                      </td>
                      <td className="px-5 py-3 font-mono text-xs text-brown-muted">
                        {p.bankReferenceNumber ?? p.failureReason ?? '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {payouts.data?.meta ? (
          <PaginationBar
            page={payouts.data.meta.page}
            totalPages={payouts.data.meta.totalPages}
            total={payouts.data.meta.total}
            onPageChange={setPage}
          />
        ) : null}
      </div>

      <Modal open={modalOpen} title="Request Payout" onClose={() => setModalOpen(false)}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setFormError(null);
            requestMutation.mutate();
          }}
        >
          {formError ? <ErrorBanner message={formError} /> : null}
          <p className="text-sm text-brown-muted">
            Eligible available balance:{' '}
            <strong className="text-brown">
              {formatCurrency(summary.data?.availableBalance ?? 0)}
            </strong>
          </p>
          <Input
            label="Amount (INR)"
            type="number"
            step="0.01"
            min="1"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <Input
            label="Bank Account Number"
            required
            value={bankAccountNumber}
            onChange={(e) => setBankAccountNumber(e.target.value)}
            placeholder="e.g. 123456789012"
          />
          <Input
            label="IFSC Code"
            required
            value={bankIfscCode}
            onChange={(e) => setBankIfscCode(e.target.value.toUpperCase())}
            placeholder="e.g. HDFC0001234"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={requestMutation.isPending}>
              Submit Request
            </Button>
          </div>
        </form>
      </Modal>
    </DashboardShell>
  );
}
