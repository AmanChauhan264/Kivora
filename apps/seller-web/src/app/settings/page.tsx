'use client';

import React, { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CheckCircle2, Save } from 'lucide-react';
import { DashboardShell } from '@/components/shell';
import { Button, Card, ErrorBanner, Input, Skeleton, StatusBadge, Textarea } from '@/components/ui';
import { sellerApi } from '@/lib/api';
import { useAuth } from '@/components/auth-context';
import type { StoreSummary } from '@/lib/types';

export default function SellerSettingsPage() {
  const { refreshUser, isApprovedSeller } = useAuth();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const {
    data: store,
    isLoading,
    error,
  } = useQuery({
    queryKey: ['seller-store-me'],
    enabled: isApprovedSeller,
    queryFn: () => sellerApi.get<StoreSummary>('/stores/me'),
  });

  useEffect(() => {
    if (store) {
      setName(store.name ?? '');
      setDescription(store.description ?? '');
      setLogoUrl(store.logoUrl ?? '');
    }
  }, [store]);

  const updateMutation = useMutation({
    mutationFn: () =>
      sellerApi.patch(`/stores/${store!.id}`, {
        name: name.trim(),
        description: description.trim() || undefined,
        logoUrl: logoUrl.trim() || undefined,
      }),
    onSuccess: async () => {
      setSavedMsg('Store profile updated successfully.');
      await refreshUser();
    },
  });

  return (
    <DashboardShell>
      <div className="max-w-2xl space-y-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-extrabold text-brown">Store Settings</h1>
            <p className="text-sm text-brown-muted">
              Manage your public storefront identity on Kivora.
            </p>
          </div>
          {store ? <StatusBadge status={store.status} /> : null}
        </div>

        {error ? <ErrorBanner message={error.message} /> : null}
        {updateMutation.error ? <ErrorBanner message={updateMutation.error.message} /> : null}
        {savedMsg ? (
          <div className="flex items-center gap-2 rounded-xl border border-[#A7DFBA] bg-[#EAF6EE] px-4 py-3 text-sm font-semibold text-[#1B7A43]">
            <CheckCircle2 className="h-4 w-4" />
            {savedMsg}
          </div>
        ) : null}

        <Card className="p-6">
          {isLoading ? (
            <div className="space-y-4">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-24 w-full" />
            </div>
          ) : (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                setSavedMsg(null);
                updateMutation.mutate();
              }}
            >
              <Input
                label="Store Name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <Textarea
                label="Store Description"
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Tell customers about your brand and craftsmanship."
              />
              <Input
                label="Store Logo URL (optional)"
                value={logoUrl}
                onChange={(e) => setLogoUrl(e.target.value)}
                placeholder="https://..."
              />
              <div className="pt-2">
                <Button type="submit" loading={updateMutation.isPending}>
                  <Save className="h-4 w-4" />
                  Save Store Profile
                </Button>
              </div>
            </form>
          )}
        </Card>
      </div>
    </DashboardShell>
  );
}
