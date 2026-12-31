'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Store } from 'lucide-react';
import { formatShortDate } from '@kivora/ui';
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
import type { StoreRecord } from '@/lib/types';

export default function AdminStoresPage() {
  const { isAdmin } = useAuth();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);

  const { data, isLoading, error } = useQuery({
    queryKey: ['admin-stores', page],
    enabled: isAdmin,
    queryFn: () =>
      adminApi.requestEnvelope<StoreRecord[]>(`/stores/admin/all?page=${page}&limit=15`),
  });

  const statusMutation = useMutation({
    mutationFn: ({ storeId, status }: { storeId: string; status: 'ACTIVE' | 'SUSPENDED' }) =>
      adminApi.patch(`/stores/${storeId}/status`, { status }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin-stores'] });
      void qc.invalidateQueries({ queryKey: ['admin-dashboard'] });
    },
  });

  const stores = data?.data ?? [];

  return (
    <AdminShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-extrabold text-brown">Stores</h1>
          <p className="text-sm text-brown-muted">
            Manage marketplace storefronts and moderation status.
          </p>
        </div>

        {error ? <ErrorBanner message={error.message} /> : null}
        {statusMutation.error ? <ErrorBanner message={statusMutation.error.message} /> : null}

        <Card className="overflow-hidden">
          {isLoading ? (
            <div className="space-y-3 p-5">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          ) : stores.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Store className="h-6 w-6" />}
                title="No stores found"
                description="Stores appear here as sellers register."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-sand-border bg-cream/60 text-xs uppercase text-brown-muted">
                  <tr>
                    <th className="px-5 py-3">Store</th>
                    <th className="px-4 py-3">Owner</th>
                    <th className="px-4 py-3">Created</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {stores.map((s) => (
                    <tr key={s.id} className="border-b border-sand-border/50 last:border-none">
                      <td className="px-5 py-3">
                        <p className="font-bold text-brown">{s.name}</p>
                        <p className="font-mono text-xs text-brown-muted">{s.slug}</p>
                      </td>
                      <td className="px-4 py-3 text-brown-muted">
                        {s.sellerProfile?.user?.email ?? '—'}
                      </td>
                      <td className="px-4 py-3 text-brown-muted">{formatShortDate(s.createdAt)}</td>
                      <td className="px-4 py-3">
                        <StatusBadge status={s.status} />
                      </td>
                      <td className="px-5 py-3 text-right">
                        {s.status === 'ACTIVE' ? (
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() =>
                              statusMutation.mutate({ storeId: s.id, status: 'SUSPENDED' })
                            }
                          >
                            Suspend
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            onClick={() =>
                              statusMutation.mutate({ storeId: s.id, status: 'ACTIVE' })
                            }
                          >
                            Activate
                          </Button>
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
    </AdminShell>
  );
}
