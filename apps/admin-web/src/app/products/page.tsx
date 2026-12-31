'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Package, Search } from 'lucide-react';
import { formatCurrency } from '@kivora/ui';
import { AdminShell } from '@/components/shell';
import {
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  PaginationBar,
  ProductThumb,
  Select,
  Skeleton,
  StatusBadge,
} from '@/components/ui';
import { useAuth } from '@/components/auth-context';
import { adminApi } from '@/lib/api';
import type { AdminProductRecord } from '@/lib/types';

export default function AdminProductsPage() {
  const { isAdmin } = useAuth();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');

  const { data, isLoading, error } = useQuery({
    queryKey: ['admin-products', page, q, status],
    enabled: isAdmin,
    queryFn: () => {
      const qs = new URLSearchParams({ page: String(page), limit: '15' });
      if (q.trim()) qs.set('q', q.trim());
      if (status) qs.set('status', status);
      return adminApi.requestEnvelope<AdminProductRecord[]>(`/admin/products?${qs.toString()}`);
    },
  });

  const moderate = useMutation({
    mutationFn: ({ id, nextStatus }: { id: string; nextStatus: 'ACTIVE' | 'DRAFT' | 'ARCHIVED' }) =>
      adminApi.patch(`/products/${id}/moderate`, { status: nextStatus }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin-products'] }),
  });

  const products = data?.data ?? [];

  return (
    <AdminShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-extrabold text-brown">Product Moderation</h1>
          <p className="text-sm text-brown-muted">
            Inspect and moderate listings across all stores.
          </p>
        </div>

        <Card className="p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-brown-muted" />
              <input
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(1);
                }}
                placeholder="Search products..."
                className="w-full rounded-xl border border-sand-border bg-white py-2 pl-9 pr-3 text-sm text-brown"
              />
            </div>
            <Select
              aria-label="Filter status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
              className="w-44"
            >
              <option value="">All Statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="DRAFT">Draft</option>
              <option value="ARCHIVED">Archived</option>
            </Select>
          </div>
        </Card>

        {error ? <ErrorBanner message={error.message} /> : null}
        {moderate.error ? <ErrorBanner message={moderate.error.message} /> : null}

        <Card className="overflow-hidden">
          {isLoading ? (
            <div className="space-y-3 p-5">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          ) : products.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Package className="h-6 w-6" />}
                title="No products found"
                description="Try adjusting search filters."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-sand-border bg-cream/60 text-xs uppercase text-brown-muted">
                  <tr>
                    <th className="px-5 py-3">Product</th>
                    <th className="px-4 py-3">Store</th>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3">Price</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Moderation</th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((p) => (
                    <tr key={p.id} className="border-b border-sand-border/50 last:border-none">
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-3">
                          <ProductThumb src={p.images?.[0]?.url} alt={p.name} />
                          <span className="font-bold text-brown">{p.name}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-brown-muted">{p.store.name}</td>
                      <td className="px-4 py-3 text-brown-muted">{p.category.name}</td>
                      <td className="px-4 py-3 font-semibold">
                        {p.variants[0] ? formatCurrency(p.variants[0].price) : '—'}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={p.status} />
                      </td>
                      <td className="px-5 py-3 text-right">
                        <div className="inline-flex gap-1.5">
                          {p.status !== 'ACTIVE' ? (
                            <Button
                              size="sm"
                              onClick={() => moderate.mutate({ id: p.id, nextStatus: 'ACTIVE' })}
                            >
                              Activate
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={() => moderate.mutate({ id: p.id, nextStatus: 'ARCHIVED' })}
                            >
                              Archive
                            </Button>
                          )}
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
