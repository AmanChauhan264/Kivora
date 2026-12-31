'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ShoppingBag, Truck } from 'lucide-react';
import {
  ALLOWED_SELLER_ORDER_TRANSITIONS,
  formatCurrency,
  formatDateTime,
  humanizeStatus,
} from '@kivora/ui';
import { DashboardShell } from '@/components/shell';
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
} from '@/components/ui';
import { useAuth } from '@/components/auth-context';
import { sellerApi } from '@/lib/api';
import type { SellerOrderRecord } from '@/lib/types';

export default function SellerOrdersPage() {
  const { isApprovedSeller } = useAuth();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [selected, setSelected] = useState<SellerOrderRecord | null>(null);
  const [nextStatus, setNextStatus] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [courierName, setCourierName] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ['seller-orders', page, statusFilter],
    enabled: isApprovedSeller,
    queryFn: () => {
      const qs = new URLSearchParams({ page: String(page), limit: '15' });
      if (statusFilter) qs.set('status', statusFilter);
      return sellerApi.requestEnvelope<SellerOrderRecord[]>(`/orders/seller/me?${qs.toString()}`);
    },
  });

  const transitionMutation = useMutation({
    mutationFn: () =>
      sellerApi.patch(`/orders/seller/${selected!.id}/status`, {
        status: nextStatus,
        ...(nextStatus === 'SHIPPED'
          ? {
              trackingNumber: trackingNumber.trim() || undefined,
              courierName: courierName.trim() || undefined,
            }
          : {}),
      }),
    onSuccess: () => {
      setSelected(null);
      void qc.invalidateQueries({ queryKey: ['seller-orders'] });
      void qc.invalidateQueries({ queryKey: ['seller-dashboard'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Status update failed'),
  });

  const orders = data?.data ?? [];

  return (
    <DashboardShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-extrabold text-brown">Orders</h1>
            <p className="text-sm text-brown-muted">
              Fulfill customer sub-orders using validated backend state transitions.
            </p>
          </div>
          <Select
            aria-label="Filter orders by status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="w-48"
          >
            <option value="">All Statuses</option>
            <option value="PENDING_PAYMENT">Pending Payment</option>
            <option value="PAID">Paid</option>
            <option value="PROCESSING">Processing</option>
            <option value="SHIPPED">Shipped</option>
            <option value="DELIVERED">Delivered</option>
            <option value="CANCELLED">Cancelled</option>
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
                title="No orders yet"
                description="Customer orders containing your products will appear here."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-sand-border bg-cream/60 text-xs uppercase text-brown-muted">
                  <tr>
                    <th className="px-5 py-3">Sub-Order</th>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Items</th>
                    <th className="px-4 py-3 text-right">Subtotal</th>
                    <th className="px-4 py-3 text-right">Earnings</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map((ord) => (
                    <tr key={ord.id} className="border-b border-sand-border/50 last:border-none">
                      <td className="px-5 py-3 font-mono text-xs font-bold text-brown">
                        {ord.subOrderNumber}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-brown-muted">
                        {formatDateTime(ord.createdAt)}
                      </td>
                      <td className="px-4 py-3 text-brown">{ord.items.length} item(s)</td>
                      <td className="px-4 py-3 text-right font-semibold">
                        {formatCurrency(ord.subtotal)}
                      </td>
                      <td className="px-4 py-3 text-right font-bold text-[#1B7A43]">
                        {formatCurrency(ord.sellerEarnings)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={ord.status} />
                      </td>
                      <td className="px-5 py-3 text-right">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            const allowed = ALLOWED_SELLER_ORDER_TRANSITIONS[ord.status] ?? [];
                            setSelected(ord);
                            setNextStatus(allowed[0] ?? '');
                            setTrackingNumber(ord.trackingNumber ?? '');
                            setCourierName(ord.courierName ?? '');
                            setActionError(null);
                          }}
                        >
                          Manage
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
        title={`Order ${selected?.subOrderNumber ?? ''}`}
        onClose={() => setSelected(null)}
        maxWidth="max-w-xl"
      >
        {selected ? (
          <div className="space-y-5">
            {actionError ? <ErrorBanner message={actionError} /> : null}

            <div className="flex items-center justify-between">
              <StatusBadge status={selected.status} />
              <span className="text-xs text-brown-muted">{formatDateTime(selected.createdAt)}</span>
            </div>

            {selected.order?.shippingAddressSnapshot ? (
              <div className="rounded-xl border border-sand-border bg-white p-3.5 text-sm">
                <p className="text-xs font-bold uppercase text-brown-muted">Shipping Destination</p>
                <p className="mt-1 font-bold text-brown">
                  {selected.order.shippingAddressSnapshot.recipientName}
                </p>
                <p className="text-brown-muted">
                  {selected.order.shippingAddressSnapshot.street},{' '}
                  {selected.order.shippingAddressSnapshot.city},{' '}
                  {selected.order.shippingAddressSnapshot.state}{' '}
                  {selected.order.shippingAddressSnapshot.postalCode}
                </p>
              </div>
            ) : null}

            <div className="space-y-2">
              <p className="text-xs font-bold uppercase text-brown-muted">Line Items</p>
              {selected.items.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between rounded-xl border border-sand-border bg-white px-3.5 py-2.5 text-sm"
                >
                  <div>
                    <p className="font-semibold text-brown">{item.productName}</p>
                    <p className="text-xs text-brown-muted">
                      SKU: {item.variantSku} · Qty {item.quantity}
                    </p>
                  </div>
                  <p className="font-bold text-brown">{formatCurrency(item.totalPrice)}</p>
                </div>
              ))}
            </div>

            <div className="rounded-xl bg-cream p-3.5 text-sm space-y-1">
              <div className="flex justify-between">
                <span className="text-brown-muted">Subtotal</span>
                <span className="font-semibold">{formatCurrency(selected.subtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-brown-muted">Platform Fee + GST</span>
                <span className="text-[#BA1A1A]">
                  -{formatCurrency(Number(selected.platformFee) + Number(selected.commissionGst))}
                </span>
              </div>
              <div className="flex justify-between border-t border-sand-border pt-1.5 font-extrabold text-brown">
                <span>Your Net Earnings</span>
                <span>{formatCurrency(selected.sellerEarnings)}</span>
              </div>
            </div>

            {(ALLOWED_SELLER_ORDER_TRANSITIONS[selected.status] ?? []).length > 0 ? (
              <form
                className="space-y-3 border-t border-sand-border pt-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  setActionError(null);
                  transitionMutation.mutate();
                }}
              >
                <Select
                  label="Update Status"
                  value={nextStatus}
                  onChange={(e) => setNextStatus(e.target.value)}
                >
                  {(ALLOWED_SELLER_ORDER_TRANSITIONS[selected.status] ?? []).map((s) => (
                    <option key={s} value={s}>
                      {humanizeStatus(s)}
                    </option>
                  ))}
                </Select>

                {nextStatus === 'SHIPPED' ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Input
                      label="Tracking Number"
                      value={trackingNumber}
                      onChange={(e) => setTrackingNumber(e.target.value)}
                      placeholder="TRK123456"
                    />
                    <Input
                      label="Courier Name"
                      value={courierName}
                      onChange={(e) => setCourierName(e.target.value)}
                      placeholder="Delhivery / BlueDart"
                    />
                  </div>
                ) : null}

                <div className="flex justify-end gap-2">
                  <Button type="button" variant="secondary" onClick={() => setSelected(null)}>
                    Close
                  </Button>
                  <Button
                    type="submit"
                    variant={nextStatus === 'CANCELLED' ? 'danger' : 'primary'}
                    loading={transitionMutation.isPending}
                  >
                    <Truck className="h-4 w-4" />
                    Confirm {humanizeStatus(nextStatus)}
                  </Button>
                </div>
              </form>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </DashboardShell>
  );
}
