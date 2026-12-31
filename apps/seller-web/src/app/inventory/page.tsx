'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Boxes, Search } from 'lucide-react';
import { formatCurrency } from '@kivora/ui';
import { DashboardShell } from '@/components/shell';
import {
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Input,
  Modal,
  PaginationBar,
  ProductThumb,
  Skeleton,
  StatusBadge,
} from '@/components/ui';
import { useAuth } from '@/components/auth-context';
import { sellerApi } from '@/lib/api';
import type { SellerInventoryRow } from '@/lib/types';

export default function SellerInventoryPage() {
  const { isApprovedSeller } = useAuth();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [selected, setSelected] = useState<SellerInventoryRow | null>(null);
  const [nextQty, setNextQty] = useState('');
  const [nextThreshold, setNextThreshold] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ['seller-inventory', page, search, lowStockOnly],
    enabled: isApprovedSeller,
    queryFn: () => {
      const qs = new URLSearchParams({ page: String(page), limit: '15' });
      if (search.trim()) qs.set('q', search.trim());
      if (lowStockOnly) qs.set('lowStock', 'true');
      return sellerApi.requestEnvelope<SellerInventoryRow[]>(
        `/inventory/seller/me?${qs.toString()}`
      );
    },
  });

  const updateMutation = useMutation({
    mutationFn: () => {
      const q = Number(nextQty);
      const t = Number(nextThreshold);
      if (!Number.isInteger(q) || q < 0) throw new Error('Quantity must be a non-negative integer');
      return sellerApi.put(`/inventory/${selected!.variantId}`, {
        quantity: q,
        lowStockThreshold: Number.isInteger(t) && t >= 0 ? t : undefined,
      });
    },
    onSuccess: () => {
      setSelected(null);
      void qc.invalidateQueries({ queryKey: ['seller-inventory'] });
      void qc.invalidateQueries({ queryKey: ['seller-dashboard'] });
    },
    onError: (err) => setFormError(err instanceof Error ? err.message : 'Stock update failed'),
  });

  const rows = data?.data ?? [];

  return (
    <DashboardShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-extrabold text-brown">Inventory</h1>
          <p className="text-sm text-brown-muted">
            Authoritative stock levels. Reserved units are protected during active checkouts.
          </p>
        </div>

        <Card className="p-4">
          <div className="flex flex-wrap items-center gap-4">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-brown-muted" />
              <input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search by SKU or product name..."
                className="w-full rounded-xl border border-sand-border bg-white py-2 pl-9 pr-3 text-sm text-brown"
              />
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-brown">
              <input
                type="checkbox"
                checked={lowStockOnly}
                onChange={(e) => {
                  setLowStockOnly(e.target.checked);
                  setPage(1);
                }}
                className="h-4 w-4 rounded accent-brown"
              />
              Low-stock only
            </label>
          </div>
        </Card>

        {error ? <ErrorBanner message={error.message} /> : null}

        <Card className="overflow-hidden">
          {isLoading ? (
            <div className="space-y-3 p-5">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Boxes className="h-6 w-6" />}
                title="No inventory records"
                description={
                  lowStockOnly
                    ? 'Great news — none of your SKUs are below their low-stock threshold.'
                    : 'Create products with variants to initialize inventory.'
                }
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-sand-border bg-cream/60 text-xs uppercase text-brown-muted">
                  <tr>
                    <th className="px-5 py-3">Product / Variant</th>
                    <th className="px-4 py-3">SKU</th>
                    <th className="px-4 py-3">Price</th>
                    <th className="px-4 py-3 text-right">On Hand</th>
                    <th className="px-4 py-3 text-right">Reserved</th>
                    <th className="px-4 py-3 text-right">Available</th>
                    <th className="px-4 py-3">Health</th>
                    <th className="px-5 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const isLow = row.availableQuantity <= row.lowStockThreshold;
                    return (
                      <tr key={row.id} className="border-b border-sand-border/50 last:border-none">
                        <td className="px-5 py-3">
                          <div className="flex items-center gap-3">
                            <ProductThumb
                              src={row.variant.product.images?.[0]?.url}
                              alt={row.variant.product.name}
                            />
                            <span className="font-bold text-brown">{row.variant.product.name}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-brown-muted">
                          {row.variant.sku}
                        </td>
                        <td className="px-4 py-3 font-semibold text-brown">
                          {formatCurrency(row.variant.price)}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold">{row.quantity}</td>
                        <td className="px-4 py-3 text-right text-brown-muted">
                          {row.reservedQuantity}
                        </td>
                        <td className="px-4 py-3 text-right font-extrabold text-brown">
                          {row.availableQuantity}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge
                            status={
                              row.availableQuantity === 0
                                ? 'CANCELLED'
                                : isLow
                                  ? 'PENDING'
                                  : 'ACTIVE'
                            }
                            label={
                              row.availableQuantity === 0
                                ? 'Out of Stock'
                                : isLow
                                  ? 'Low Stock'
                                  : 'Healthy'
                            }
                          />
                        </td>
                        <td className="px-5 py-3 text-right">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setSelected(row);
                              setNextQty(String(row.quantity));
                              setNextThreshold(String(row.lowStockThreshold));
                              setFormError(null);
                            }}
                          >
                            Adjust Stock
                          </Button>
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
        open={Boolean(selected)}
        title={`Adjust Stock — ${selected?.variant.sku ?? ''}`}
        onClose={() => setSelected(null)}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setFormError(null);
            updateMutation.mutate();
          }}
        >
          {formError ? <ErrorBanner message={formError} /> : null}
          <p className="text-sm text-brown-muted">
            Currently reserved:{' '}
            <strong className="text-brown">{selected?.reservedQuantity ?? 0}</strong> units.
            Physical stock cannot be set lower than reserved stock.
          </p>
          <Input
            label="Physical On-Hand Quantity"
            type="number"
            min={selected?.reservedQuantity ?? 0}
            required
            value={nextQty}
            onChange={(e) => setNextQty(e.target.value)}
          />
          <Input
            label="Low-Stock Alert Threshold"
            type="number"
            min={0}
            value={nextThreshold}
            onChange={(e) => setNextThreshold(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setSelected(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={updateMutation.isPending}>
              Update Stock
            </Button>
          </div>
        </form>
      </Modal>
    </DashboardShell>
  );
}
