'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Banknote, Check, Play, X } from 'lucide-react';
import { formatCurrency, formatDateTime } from '@kivora/ui';
import { AdminShell } from '@/components/shell';
import {
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  PaginationBar,
  Skeleton,
  StatusBadge,
} from '@/components/ui';
import { useAuth } from '@/components/auth-context';
import { adminApi } from '@/lib/api';
import type { AdminPayoutRecord } from '@/lib/types';

export default function AdminPayoutsPage() {
  const { isAdmin } = useAuth();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [actionError, setActionError] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ['admin-payouts', page],
    enabled: isAdmin,
    queryFn: () =>
      adminApi.requestEnvelope<AdminPayoutRecord[]>(`/payouts/admin/all?page=${page}&limit=15`),
  });

  const review = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'APPROVE' | 'REJECT' }) =>
      adminApi.patch(`/payouts/${id}/review`, { action }),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['admin-payouts'] });
      void qc.invalidateQueries({ queryKey: ['admin-dashboard'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Review failed'),
  });

  const simulateSettle = useMutation({
    mutationFn: (id: string) => adminApi.post(`/payouts/${id}/simulate-settle`, {}),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['admin-payouts'] });
      void qc.invalidateQueries({ queryKey: ['admin-dashboard'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Simulation failed'),
  });

  const payouts = data?.data ?? [];

  return (
    <AdminShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-extrabold text-brown">Seller Payouts</h1>
          <p className="text-sm text-brown-muted">
            Review payout requests and run dev/test simulated settlement.
          </p>
        </div>

        <div className="flex items-start gap-3 rounded-2xl border border-[#FFD39B] bg-[#FFF5E8] p-4 text-sm text-[#8A4A00]">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <p>
            <strong>Simulated Dev/Test Only:</strong> No real money transfers or RazorpayX payouts
            are executed. Simulated settlement posts a balanced double-entry journal entry and is
            disabled in production.
          </p>
        </div>

        {error ? <ErrorBanner message={error.message} /> : null}
        {actionError ? <ErrorBanner message={actionError} /> : null}

        <Card className="overflow-hidden">
          {isLoading ? (
            <div className="space-y-3 p-5">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          ) : payouts.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Banknote className="h-6 w-6" />}
                title="No payout requests"
                description="Seller payout requests will appear here."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-sand-border bg-cream/60 text-xs uppercase text-brown-muted">
                  <tr>
                    <th className="px-5 py-3">Store</th>
                    <th className="px-4 py-3">Bank / IFSC</th>
                    <th className="px-4 py-3 text-right">Amount</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {payouts.map((p) => (
                    <tr key={p.id} className="border-b border-sand-border/50 last:border-none">
                      <td className="px-5 py-3">
                        <p className="font-bold text-brown">{p.store.name}</p>
                        <p className="text-xs text-brown-muted">{formatDateTime(p.createdAt)}</p>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-brown-muted">
                        ••••{p.bankAccountNumber.slice(-4)} / {p.bankIfscCode}
                      </td>
                      <td className="px-4 py-3 text-right font-bold">{formatCurrency(p.amount)}</td>
                      <td className="px-4 py-3">
                        <StatusBadge status={p.status} />
                        {p.isSimulated ? (
                          <span className="ml-1.5 rounded bg-sky-tint px-1.5 py-0.5 text-[10px] font-bold text-brown">
                            SIM
                          </span>
                        ) : null}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <div className="inline-flex gap-1.5">
                          {p.status === 'PENDING' ? (
                            <>
                              <Button
                                size="sm"
                                onClick={() => review.mutate({ id: p.id, action: 'APPROVE' })}
                              >
                                <Check className="h-3.5 w-3.5" /> Approve
                              </Button>
                              <Button
                                size="sm"
                                variant="danger"
                                onClick={() => review.mutate({ id: p.id, action: 'REJECT' })}
                              >
                                <X className="h-3.5 w-3.5" /> Reject
                              </Button>
                            </>
                          ) : null}
                          {p.status === 'ELIGIBLE' ? (
                            <Button
                              size="sm"
                              variant="accent"
                              onClick={() => simulateSettle.mutate(p.id)}
                            >
                              <Play className="h-3.5 w-3.5" /> Sim Settle
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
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
    </AdminShell>
  );
}
