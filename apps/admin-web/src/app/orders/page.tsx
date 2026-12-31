'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ShoppingBag } from 'lucide-react';
import { formatCurrency, formatDateTime } from '@kivora/ui';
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
} from '@/components/ui';
import { useAuth } from '@/components/auth-context';
import { adminApi } from '@/lib/api';
import type { AdminOrderRecord } from '@/lib/types';

export default function AdminOrdersPage() {
  const { isAdmin } = useAuth();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [selected, setSelected] = useState<AdminOrderRecord | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ['admin-orders', page, status],
    enabled: isAdmin,
    queryFn: () => {
      const qs = new URLSearchParams({ page: String(page), limit: '15' });
      if (status) qs.set('status', status);
      return adminApi.requestEnvelope<AdminOrderRecord[]>(`/orders/admin/all?${qs.toString()}`);
    },
  });

  const orders = data?.data ?? [];

  return (
    <AdminShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-extrabold text-brown">Orders</h1>
            <p className="text-sm text-brown-muted">
              Inspect parent orders and multi-vendor seller sub-orders.
            </p>
          </div>
          <Select
            aria-label="Filter order status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="w-52"
          >
            <option value="">All Statuses</option>
            <option value="PENDING_PAYMENT">Pending Payment</option>
            <option value="PAID">Paid</option>
            <option value="PROCESSING">Processing</option>
            <option value="SHIPPED">Shipped</option>
            <option value="DELIVERED">Delivered</option>
            <option value="CANCELLED">Cancelled</option>
            <option value="EXPIRED">Expired</option>
          </Select>
        </div>

        {error ? <ErrorBanner message={error.message} /> : null}

        <Card className="overflow-hidden">
          {isLoading ? (
            <div className="space-y-3 p-5">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          ) : orders.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<ShoppingBag className="h-6 w-6" />}
                title="No orders found"
                description="Orders placed on Kivora will appear here."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-sand-border bg-cream/60 text-xs uppercase text-brown-muted">
                  <tr>
                    <th className="px-5 py-3">Order</th>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Stores</th>
                    <th className="px-4 py-3 text-right">Total</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Inspect</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map((o) => (
                    <tr key={o.id} className="border-b border-sand-border/50 last:border-none">
                      <td className="px-5 py-3">
                        <p className="font-mono text-xs font-bold text-brown">{o.orderNumber}</p>
                        <p className="text-xs text-brown-muted">{formatDateTime(o.createdAt)}</p>
                      </td>
                      <td className="px-4 py-3 text-brown-muted">{o.user?.email ?? '—'}</td>
                      <td className="px-4 py-3">{o.sellerOrders.length} seller order(s)</td>
                      <td className="px-4 py-3 text-right font-bold">
                        {formatCurrency(o.totalAmount)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={o.status} />
                      </td>
                      <td className="px-5 py-3 text-right">
                        <Button size="sm" variant="secondary" onClick={() => setSelected(o)}>
                          Details
                        </Button>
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
        open={Boolean(selected)}
        title={`Order ${selected?.orderNumber ?? ''}`}
        onClose={() => setSelected(null)}
        maxWidth="max-w-xl"
      >
        {selected ? (
          <div className="space-y-4 text-sm">
            <div className="flex items-center justify-between">
              <StatusBadge status={selected.status} />
              <span className="font-bold text-brown">{formatCurrency(selected.totalAmount)}</span>
            </div>
            <div className="rounded-xl bg-cream p-3.5 space-y-1">
              <div className="flex justify-between">
                <span className="text-brown-muted">Subtotal</span>
                <span>{formatCurrency(selected.subtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-brown-muted">Discount</span>
                <span>-{formatCurrency(selected.discountAmount)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-brown-muted">Shipping</span>
                <span>{formatCurrency(selected.shippingFee)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-brown-muted">Tax</span>
                <span>{formatCurrency(selected.taxAmount)}</span>
              </div>
            </div>
            <div className="space-y-2">
              <p className="text-xs font-bold uppercase text-brown-muted">Seller Sub-Orders</p>
              {selected.sellerOrders.map((so) => (
                <div
                  key={so.id}
                  className="flex items-center justify-between rounded-xl border border-sand-border bg-white px-3.5 py-2.5"
                >
                  <div>
                    <p className="font-bold text-brown">{so.subOrderNumber}</p>
                    <p className="text-xs text-brown-muted">{so.store?.name ?? 'Store'}</p>
                  </div>
                  <div className="text-right">
                    <StatusBadge status={so.status} />
                    <p className="mt-1 text-xs font-semibold">{formatCurrency(so.subtotal)}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </Modal>
    </AdminShell>
  );
}
