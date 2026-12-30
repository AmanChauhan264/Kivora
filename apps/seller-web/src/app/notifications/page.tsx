'use client';

import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck } from 'lucide-react';
import { formatDateTime } from '@kivora/ui';
import { DashboardShell } from '@/components/shell';
import { Button, Card, EmptyState, ErrorBanner, Skeleton } from '@/components/ui';
import { sellerApi } from '@/lib/api';
import type { NotificationRecord } from '@/lib/types';

export default function SellerNotificationsPage() {
  const qc = useQueryClient();

  const { data, isLoading, error } = useQuery({
    queryKey: ['seller-notifications'],
    queryFn: () =>
      sellerApi.get<{ notifications: NotificationRecord[]; unreadCount: number }>(
        '/notifications?limit=30'
      ),
  });

  const markRead = useMutation({
    mutationFn: (id: string) => sellerApi.patch(`/notifications/${id}/read`, {}),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['seller-notifications'] });
      void qc.invalidateQueries({ queryKey: ['seller-unread-count'] });
    },
  });

  const markAll = useMutation({
    mutationFn: () => sellerApi.patch('/notifications/read-all', {}),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['seller-notifications'] });
      void qc.invalidateQueries({ queryKey: ['seller-unread-count'] });
    },
  });

  const items = data?.notifications ?? [];

  return (
    <DashboardShell>
      <div className="max-w-3xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-extrabold text-brown">Notifications</h1>
            <p className="text-sm text-brown-muted">{data?.unreadCount ?? 0} unread alert(s)</p>
          </div>
          {items.length > 0 && (data?.unreadCount ?? 0) > 0 ? (
            <Button
              variant="secondary"
              loading={markAll.isPending}
              onClick={() => markAll.mutate()}
            >
              <CheckCheck className="h-4 w-4" />
              Mark All Read
            </Button>
          ) : null}
        </div>

        {error ? <ErrorBanner message={error.message} /> : null}

        {isLoading ? (
          <div className="space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-20 w-full" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Bell className="h-6 w-6" />}
            title="All caught up"
            description="New paid orders, approvals, and payout updates will show up here."
          />
        ) : (
          <div className="space-y-3">
            {items.map((n) => (
              <Card
                key={n.id}
                className={`p-4 transition-colors ${n.isRead ? 'opacity-80' : 'border-sky-dark bg-sky-tint/35'}`}
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      {!n.isRead ? <span className="h-2 w-2 rounded-full bg-sky-dark" /> : null}
                      <h3 className="text-sm font-bold text-brown">{n.title}</h3>
                    </div>
                    <p className="text-sm text-brown-muted">{n.message}</p>
                    <p className="text-xs text-brown-muted/80">{formatDateTime(n.createdAt)}</p>
                  </div>
                  {!n.isRead ? (
                    <Button variant="ghost" size="sm" onClick={() => markRead.mutate(n.id)}>
                      Mark Read
                    </Button>
                  ) : null}
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
    </DashboardShell>
  );
}
