'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Edit3, Package, Plus, Search } from 'lucide-react';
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
  Select,
  Skeleton,
  StatusBadge,
  Textarea,
} from '@/components/ui';
import { useAuth } from '@/components/auth-context';
import { sellerApi } from '@/lib/api';
import type { CategoryRecord, ProductRecord } from '@/lib/types';

export default function SellerProductsPage() {
  const { isApprovedSeller } = useAuth();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ProductRecord | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // Create / edit form state
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [status, setStatus] = useState<'DRAFT' | 'ACTIVE' | 'ARCHIVED'>('ACTIVE');
  const [sku, setSku] = useState('');
  const [price, setPrice] = useState('');
  const [quantity, setQuantity] = useState('10');
  const [imageUrl, setImageUrl] = useState('');

  const { data: categories } = useQuery({
    queryKey: ['categories-active'],
    queryFn: () => sellerApi.get<CategoryRecord[]>('/categories'),
  });

  const { data, isLoading, error } = useQuery({
    queryKey: ['seller-products', page, search, statusFilter],
    enabled: isApprovedSeller,
    queryFn: () => {
      const qs = new URLSearchParams({ page: String(page), limit: '10' });
      if (search.trim()) qs.set('q', search.trim());
      if (statusFilter) qs.set('status', statusFilter);
      return sellerApi.requestEnvelope<ProductRecord[]>(`/products/seller/me?${qs.toString()}`);
    },
  });

  const openCreate = () => {
    setEditing(null);
    setName('');
    setDescription('');
    setCategoryId(categories?.[0]?.id ?? '');
    setStatus('ACTIVE');
    setSku(`KIV-${Math.random().toString(36).slice(2, 8).toUpperCase()}`);
    setPrice('');
    setQuantity('10');
    setImageUrl('');
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (p: ProductRecord) => {
    setEditing(p);
    setName(p.name);
    setDescription(p.description);
    setCategoryId(p.categoryId);
    setStatus(p.status);
    setFormError(null);
    setModalOpen(true);
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (editing) {
        return sellerApi.patch(`/products/${editing.id}`, {
          name: name.trim(),
          description: description.trim(),
          categoryId,
          status,
        });
      }
      const numPrice = Number(price);
      const numQty = Number(quantity);
      if (!Number.isFinite(numPrice) || numPrice <= 0) {
        throw new Error('Enter a valid positive price');
      }
      if (!Number.isInteger(numQty) || numQty < 0) {
        throw new Error('Quantity must be a non-negative integer');
      }
      return sellerApi.post('/products', {
        name: name.trim(),
        description: description.trim(),
        categoryId,
        status,
        images: imageUrl.trim() ? [{ url: imageUrl.trim(), altText: name.trim() }] : [],
        variants: [
          {
            sku: sku.trim(),
            price: numPrice,
            quantity: numQty,
            attributes: [{ attributeName: 'Edition', value: 'Standard' }],
          },
        ],
      });
    },
    onSuccess: () => {
      setModalOpen(false);
      void qc.invalidateQueries({ queryKey: ['seller-products'] });
      void qc.invalidateQueries({ queryKey: ['seller-inventory'] });
      void qc.invalidateQueries({ queryKey: ['seller-dashboard'] });
    },
    onError: (err) => setFormError(err instanceof Error ? err.message : 'Failed to save product'),
  });

  const archiveMutation = useMutation({
    mutationFn: (productId: string) => sellerApi.post(`/products/${productId}/archive`, {}),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['seller-products'] });
      void qc.invalidateQueries({ queryKey: ['seller-dashboard'] });
    },
  });

  const products = data?.data ?? [];

  return (
    <DashboardShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-extrabold text-brown">Products</h1>
            <p className="text-sm text-brown-muted">
              Create listings, manage variants, and control catalog visibility.
            </p>
          </div>
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" />
            Add Product
          </Button>
        </div>

        <Card className="p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-brown-muted" />
              <input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search products by name..."
                className="w-full rounded-xl border border-sand-border bg-white py-2 pl-9 pr-3 text-sm text-brown"
              />
            </div>
            <Select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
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
                description="Add your first product listing to start selling on Kivora."
                action={
                  <Button onClick={openCreate}>
                    <Plus className="h-4 w-4" /> Add Product
                  </Button>
                }
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-sand-border bg-cream/60 text-xs uppercase text-brown-muted">
                  <tr>
                    <th className="px-5 py-3">Product</th>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3">Price</th>
                    <th className="px-4 py-3">Stock</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((p) => {
                    const firstVar = p.variants?.[0];
                    const totalStock = (p.variants ?? []).reduce(
                      (sum, v) =>
                        sum +
                        Math.max(
                          0,
                          (v.inventory?.quantity ?? 0) - (v.inventory?.reservedQuantity ?? 0)
                        ),
                      0
                    );
                    return (
                      <tr key={p.id} className="border-b border-sand-border/50 last:border-none">
                        <td className="px-5 py-3">
                          <div className="flex items-center gap-3">
                            <ProductThumb src={p.images?.[0]?.url} alt={p.name} />
                            <div className="min-w-0">
                              <p className="truncate font-bold text-brown">{p.name}</p>
                              <p className="text-xs text-brown-muted">
                                {p.variants?.length ?? 0} variant(s) · {firstVar?.sku ?? 'No SKU'}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-brown-muted">{p.category?.name ?? '—'}</td>
                        <td className="px-4 py-3 font-semibold text-brown">
                          {firstVar ? formatCurrency(firstVar.price) : '—'}
                        </td>
                        <td className="px-4 py-3 font-semibold text-brown">{totalStock} avail</td>
                        <td className="px-4 py-3">
                          <StatusBadge status={p.status} />
                        </td>
                        <td className="px-5 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Button variant="secondary" size="sm" onClick={() => openEdit(p)}>
                              <Edit3 className="h-3.5 w-3.5" /> Edit
                            </Button>
                            {p.status !== 'ARCHIVED' ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`Archive ${p.name}`}
                                disabled={archiveMutation.isPending}
                                onClick={() => archiveMutation.mutate(p.id)}
                              >
                                <Archive className="h-3.5 w-3.5 text-[#BA1A1A]" />
                              </Button>
                            ) : null}
                          </div>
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
        open={modalOpen}
        title={editing ? 'Edit Product' : 'Create New Product'}
        onClose={() => setModalOpen(false)}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setFormError(null);
            saveMutation.mutate();
          }}
        >
          {formError ? <ErrorBanner message={formError} /> : null}

          <Input
            label="Product name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Handcrafted Terracotta Vase"
          />

          <Textarea
            label="Description"
            required
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe materials, dimensions, and care instructions."
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <Select
              label="Category"
              required
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
            >
              <option value="">Select category</option>
              {(categories ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Select
              label="Status"
              value={status}
              onChange={(e) => setStatus(e.target.value as 'DRAFT' | 'ACTIVE' | 'ARCHIVED')}
            >
              <option value="ACTIVE">Active (Visible)</option>
              <option value="DRAFT">Draft</option>
              <option value="ARCHIVED">Archived</option>
            </Select>
          </div>

          {!editing ? (
            <>
              <div className="grid gap-4 sm:grid-cols-3">
                <Input label="SKU" required value={sku} onChange={(e) => setSku(e.target.value)} />
                <Input
                  label="Price (INR)"
                  type="number"
                  step="0.01"
                  min="1"
                  required
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                />
                <Input
                  label="Initial Stock"
                  type="number"
                  min="0"
                  required
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                />
              </div>
              <Input
                label="Image URL (optional)"
                placeholder="https://..."
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
              />
            </>
          ) : null}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saveMutation.isPending}>
              {editing ? 'Save Changes' : 'Create Product'}
            </Button>
          </div>
        </form>
      </Modal>
    </DashboardShell>
  );
}
