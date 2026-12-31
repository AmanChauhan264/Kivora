'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, UserCheck, X } from 'lucide-react';
import { formatShortDate } from '@kivora/ui';
import { AdminShell } from '@/components/shell';
import {
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Modal,
  PaginationBar,
  Select,
  Skeleton,
  StatusBadge,
  Textarea,
} from '@/components/ui';
import { useAuth } from '@/components/auth-context';
import { adminApi } from '@/lib/api';
import type { SellerRecord } from '@/lib/types';

export default function AdminSellersPage() {
  const { isAdmin } = useAuth();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [kycFilter, setKycFilter] = useState('');
  const [rejectTarget, setRejectTarget] = useState<SellerRecord | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ['admin-sellers', page, kycFilter],
    enabled: isAdmin,
    queryFn: () => {
      const qs = new URLSearchParams({ page: String(page), limit: '15' });
      if (kycFilter) qs.set('kycVerified', kycFilter);
      return adminApi.requestEnvelope<SellerRecord[]>(`/admin/sellers?${qs.toString()}`);
    },
  });

  const kycMutation = useMutation({
    mutationFn: ({
      id,
      status,
      reason,
    }: {
      id: string;
      status: 'ACTIVE' | 'REJECTED';
      reason?: string;
    }) => adminApi.patch(`/admin/sellers/${id}/kyc`, { status, ...(reason ? { reason } : {}) }),
    onSuccess: () => {
      setRejectTarget(null);
      setRejectReason('');
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['admin-sellers'] });
      void qc.invalidateQueries({ queryKey: ['admin-dashboard'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Action failed'),
  });

  const sellers = data?.data ?? [];

  return (
    <AdminShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-extrabold text-brown">Seller KYC & Approvals</h1>
            <p className="text-sm text-brown-muted">
              Verify seller applications to unlock store listings.
            </p>
          </div>
          <Select
            aria-label="Filter by KYC status"
            value={kycFilter}
            onChange={(e) => {
              setKycFilter(e.target.value);
              setPage(1);
            }}
            className="w-48"
          >
            <option value="">All Sellers</option>
            <option value="false">Pending / Unverified</option>
            <option value="true">Approved</option>
          </Select>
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
          ) : sellers.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<UserCheck className="h-6 w-6" />}
                title="No sellers found"
                description="Seller registrations will appear here for KYC review."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-sand-border bg-cream/60 text-xs uppercase text-brown-muted">
                  <tr>
                    <th className="px-4 py-3">Seller</th>
                    <th className="px-3 py-3">Store</th>
                    <th className="px-3 py-3">PAN / GST</th>
                    <th className="px-3 py-3 whitespace-nowrap">Joined</th>
                    <th className="px-3 py-3 whitespace-nowrap">Status</th>
                    <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {sellers.map((s) => (
                    <tr key={s.id} className="border-b border-sand-border/50 last:border-none">
                      <td className="px-4 py-3">
                        <p className="font-bold text-brown">
                          {s.user.customerProfile
                            ? `${s.user.customerProfile.firstName} ${s.user.customerProfile.lastName}`.trim()
                            : s.user.email}
                        </p>
                        <p className="text-xs text-brown-muted break-all">{s.user.email}</p>
                      </td>
                      <td className="px-3 py-3 font-semibold text-brown">{s.store?.name ?? '—'}</td>
                      <td className="px-3 py-3 font-mono text-xs text-brown-muted whitespace-nowrap">
                        {s.panNumber || '—'} {s.gstin ? `/ ${s.gstin}` : ''}
                      </td>
                      <td className="px-3 py-3 text-brown-muted whitespace-nowrap">
                        {formatShortDate(s.createdAt)}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <StatusBadge
                          status={s.store?.status ?? (s.kycVerified ? 'ACTIVE' : 'PENDING')}
                        />
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {!s.kycVerified ? (
                          <div className="inline-flex gap-2">
                            <Button
                              size="sm"
                              loading={kycMutation.isPending}
                              onClick={() => kycMutation.mutate({ id: s.id, status: 'ACTIVE' })}
                            >
                              <Check className="h-3.5 w-3.5" /> Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={() => {
                                setRejectTarget(s);
                                setRejectReason('');
                              }}
                            >
                              <X className="h-3.5 w-3.5" /> Reject
                            </Button>
                          </div>
                        ) : (
                          <span className="text-xs font-semibold text-[#1B7A43]">Verified</span>
                        )}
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

      <Modal
        open={Boolean(rejectTarget)}
        title={`Reject Seller: ${rejectTarget?.store?.name ?? ''}`}
        onClose={() => setRejectTarget(null)}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!rejectTarget) return;
            kycMutation.mutate({
              id: rejectTarget.id,
              status: 'REJECTED',
              reason: rejectReason.trim() || 'KYC verification rejected by administrator',
            });
          }}
        >
          <Textarea
            label="Rejection Reason"
            required
            rows={3}
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Specify missing or invalid documentation..."
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setRejectTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={kycMutation.isPending}>
              Confirm Rejection
            </Button>
          </div>
        </form>
      </Modal>
    </AdminShell>
  );
}
