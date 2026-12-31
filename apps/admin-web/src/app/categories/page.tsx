'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit3, FolderTree, Plus } from 'lucide-react';
import { AdminShell } from '@/components/shell';
import {
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Input,
  Modal,
  Select,
  Skeleton,
  StatusBadge,
  Textarea,
} from '@/components/ui';
import { useAuth } from '@/components/auth-context';
import { adminApi } from '@/lib/api';
import type { CategoryRecord } from '@/lib/types';

export default function AdminCategoriesPage() {
  const { isAdmin } = useAuth();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<CategoryRecord | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [commissionRate, setCommissionRate] = useState('10');
  const [isActive, setIsActive] = useState(true);
  const [parentId, setParentId] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ['admin-categories'],
    enabled: isAdmin,
    queryFn: () => adminApi.get<CategoryRecord[]>('/categories/admin/all'),
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      const rate = Number(commissionRate);
      if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
        throw new Error('Commission rate must be between 0 and 100');
      }
      const payload = {
        name: name.trim(),
        description: description.trim() || undefined,
        commissionRate: rate,
        isActive,
        parentId: parentId || null,
      };
      return editing
        ? adminApi.patch(`/categories/${editing.id}`, payload)
        : adminApi.post('/categories', payload);
    },
    onSuccess: () => {
      setOpen(false);
      void qc.invalidateQueries({ queryKey: ['admin-categories'] });
    },
    onError: (err) => setFormError(err instanceof Error ? err.message : 'Save failed'),
  });

  const openCreate = () => {
    setEditing(null);
    setName('');
    setDescription('');
    setCommissionRate('10');
    setIsActive(true);
    setParentId('');
    setFormError(null);
    setOpen(true);
  };

  const openEdit = (c: CategoryRecord) => {
    setEditing(c);
    setName(c.name);
    setDescription(c.description ?? '');
    setCommissionRate(String(c.commissionRate ?? 10));
    setIsActive(c.isActive);
    setParentId(c.parentId ?? '');
    setFormError(null);
    setOpen(true);
  };

  const categories = data ?? [];

  return (
    <AdminShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-extrabold text-brown">Categories</h1>
            <p className="text-sm text-brown-muted">
              Organize catalog hierarchy and default commission rates.
            </p>
          </div>
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" /> New Category
          </Button>
        </div>

        {error ? <ErrorBanner message={error.message} /> : null}

        <Card className="overflow-hidden">
          {isLoading ? (
            <div className="space-y-3 p-5">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : categories.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<FolderTree className="h-6 w-6" />}
                title="No categories"
                description="Create your first marketplace category."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-sand-border bg-cream/60 text-xs uppercase text-brown-muted">
                  <tr>
                    <th className="px-5 py-3">Name</th>
                    <th className="px-4 py-3">Slug</th>
                    <th className="px-4 py-3 text-right">Commission</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {categories.map((c) => (
                    <tr key={c.id} className="border-b border-sand-border/50 last:border-none">
                      <td className="px-5 py-3 font-bold text-brown">{c.name}</td>
                      <td className="px-4 py-3 font-mono text-xs text-brown-muted">{c.slug}</td>
                      <td className="px-4 py-3 text-right font-semibold">
                        {Number(c.commissionRate)}%
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge
                          status={c.isActive ? 'ACTIVE' : 'INACTIVE'}
                          label={c.isActive ? 'Active' : 'Hidden'}
                        />
                      </td>
                      <td className="px-5 py-3 text-right">
                        <Button size="sm" variant="secondary" onClick={() => openEdit(c)}>
                          <Edit3 className="h-3.5 w-3.5" /> Edit
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <Modal
        open={open}
        title={editing ? 'Edit Category' : 'Create Category'}
        onClose={() => setOpen(false)}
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
            label="Category Name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Textarea
            label="Description"
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Commission Rate (%)"
              type="number"
              step="0.1"
              min="0"
              max="100"
              required
              value={commissionRate}
              onChange={(e) => setCommissionRate(e.target.value)}
            />
            <Select
              label="Parent Category"
              value={parentId}
              onChange={(e) => setParentId(e.target.value)}
            >
              <option value="">None (Top-level)</option>
              {categories
                .filter((c) => c.id !== editing?.id)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </Select>
          </div>
          <label className="flex items-center gap-2 text-sm font-semibold text-brown">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="h-4 w-4 accent-brown"
            />
            Active (visible to customers & sellers)
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saveMutation.isPending}>
              Save Category
            </Button>
          </div>
        </form>
      </Modal>
    </AdminShell>
  );
}
