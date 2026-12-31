'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Clock, Percent, Wallet } from 'lucide-react';
import { formatCurrency, formatDateTime } from '@kivora/ui';
import { DashboardShell } from '@/components/shell';
import {
  Card,
  EmptyState,
  ErrorBanner,
  MetricCard,
  PaginationBar,
  Skeleton,
  StatusBadge,
} from '@/components/ui';
import { useAuth } from '@/components/auth-context';
import { sellerApi } from '@/lib/api';
import type { LedgerEntryRecord } from '@/lib/types';

interface FinancialSummary {
  storeId: string;
  availableBalance: string;
  pendingSettlementBalance: string;
  totalPaidOut: string;
  paidOrdersCount: number;
  grossSales: string;
  totalCommission: string;
  totalCommissionGst: string;
  totalEarnings: string;
  isReconciled: boolean;
}

export default function SellerEarningsPage() {
  const { isApprovedSeller } = useAuth();
  const [page, setPage] = useState(1);

  const summary = useQuery({
    queryKey: ['seller-financial-summary'],
    enabled: isApprovedSeller,
    queryFn: () => sellerApi.get<FinancialSummary>('/accounting/seller/summary'),
  });

  const ledger = useQuery({
    queryKey: ['seller-ledger', page],
    enabled: isApprovedSeller,
    queryFn: () =>
      sellerApi.requestEnvelope<LedgerEntryRecord[]>(
        `/accounting/seller/ledger?page=${page}&limit=15`
      ),
  });

  const entries = ledger.data?.data ?? [];

  return (
    <DashboardShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-extrabold text-brown">Earnings & Ledger</h1>
            <p className="text-sm text-brown-muted">
              Read-only projection derived from Kivora&apos;s double-entry accounting journal.
            </p>
          </div>
          {summary.data ? (
            <StatusBadge
              status={summary.data.isReconciled ? 'COMPLETED' : 'FAILED'}
              label={
                summary.data.isReconciled ? 'Ledger Reconciled' : 'Reconciliation Check Needed'
              }
            />
          ) : null}
        </div>

        {summary.error ? <ErrorBanner message={summary.error.message} /> : null}

        {summary.isLoading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-28" />
            ))}
          </div>
        ) : summary.data ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <MetricCard
              title="Available Balance"
              value={formatCurrency(summary.data.availableBalance)}
              subtitle="Eligible for payout"
              icon={<Wallet className="h-5 w-5" />}
            />
            <MetricCard
              title="Pending Settlement"
              value={formatCurrency(summary.data.pendingSettlementBalance)}
              subtitle={`${summary.data.paidOrdersCount} paid order(s)`}
              icon={<Clock className="h-5 w-5" />}
            />
            <MetricCard
              title="Commission + GST"
              value={formatCurrency(
                Number(summary.data.totalCommission) + Number(summary.data.totalCommissionGst)
              )}
              subtitle={`Fee: ${formatCurrency(summary.data.totalCommission)}`}
              icon={<Percent className="h-5 w-5" />}
            />
            <MetricCard
              title="Total Paid Out"
              value={formatCurrency(summary.data.totalPaidOut)}
              subtitle={`Net earned: ${formatCurrency(summary.data.totalEarnings)}`}
              icon={<CheckCircle2 className="h-5 w-5" />}
            />
          </div>
        ) : null}

        <Card className="overflow-hidden">
          <div className="border-b border-sand-border px-5 py-4">
            <h2 className="text-lg font-bold text-brown">Transaction History</h2>
          </div>
          {ledger.isLoading ? (
            <div className="space-y-3 p-5">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : entries.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="No ledger transactions yet"
                description="Order earnings, refund adjustments, and payouts appear here."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-sand-border bg-cream/60 text-xs uppercase text-brown-muted">
                  <tr>
                    <th className="px-5 py-3">Timestamp</th>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3">Description</th>
                    <th className="px-4 py-3 text-right">Amount</th>
                    <th className="px-5 py-3 text-right">Balance After</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((entry) => (
                    <tr key={entry.id} className="border-b border-sand-border/50 last:border-none">
                      <td className="px-5 py-3 whitespace-nowrap text-brown-muted">
                        {formatDateTime(entry.createdAt)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge
                          status={entry.type === 'CREDIT' ? 'COMPLETED' : 'PENDING'}
                          label={entry.category.replace(/_/g, ' ')}
                        />
                      </td>
                      <td className="px-4 py-3 text-brown">{entry.description}</td>
                      <td
                        className={`px-4 py-3 text-right font-bold ${
                          entry.type === 'CREDIT' ? 'text-[#1B7A43]' : 'text-[#BA1A1A]'
                        }`}
                      >
                        {entry.type === 'CREDIT' ? '+' : '-'}
                        {formatCurrency(entry.amount)}
                      </td>
                      <td className="px-5 py-3 text-right font-semibold text-brown">
                        {formatCurrency(entry.balanceAfter)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {ledger.data?.meta ? (
          <PaginationBar
            page={ledger.data.meta.page}
            totalPages={ledger.data.meta.totalPages}
            total={ledger.data.meta.total}
            onPageChange={setPage}
          />
        ) : null}
      </div>
    </DashboardShell>
  );
}
