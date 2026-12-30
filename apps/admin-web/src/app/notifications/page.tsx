'use client';

import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck } from 'lucide-react';
import { formatDateTime } from '@kivora/ui';
import { AdminShell } from '@/components/shell';
import { Button, Card, EmptyState, ErrorBanner, Skeleton } from '@/components/ui';
import { adminApi } from '@/lib/api';
import type { NotificationRecord } from '@/lib/types';

export default function AdminNotificationsPage() {
  const qc = useQueryClient();

  const { data, isLoading, error } = useQuery({
    queryKey: ['admin-notifications'],
    queryFn: () =>
      adminApi.get<{ notifications: NotificationRecord[]; unreadCount: number }>(
        '/notifications?limit=30'
      ),
  });

  const markRead = useMutation({
    mutationFn: (id: string) => adminApi.patch(`/notifications/${id}/read`, {}),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin-notifications'] });
      void qc.invalidateQueries({ queryKey: ['admin-unread-count'] });
    },
  });

  const markAll = useMutation({
    mutationFn: () => adminApi.patch('/notifications/read-all', {}),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin-notifications'] });
      void qc.invalidateQueries({ queryKey: ['admin-unread-count'] });
    },
  });

  const items = data?.notifications ?? [];

  return (
    <AdminShell>
      <div className="max-w-3xl space-y-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-extrabold text-brown">Notifications</h1>
            <p className="text-sm text-brown-muted">{data?.unreadCount ?? 0} unread alert(s)</p>
          </div>
          {(data?.unreadCount ?? 0) > 0 ? (
            <Button variant="secondary" onClick={() => markAll.mutate()}>
              <CheckCheck className="h-4 w-4" /> Mark All Read
            </Button>
          ) : null}
        </div>

        {error ? <ErrorBanner message={error.message} /> : null}

        {isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Bell className="h-6 w-6" />}
            title="All caught up"
            description="No admin notifications yet."
          />
        ) : (
          <div className="space-y-3">
            {items.map((n) => (
              <Card
                key={n.id}
                className={`p-4 ${n.isRead ? 'opacity-80' : 'border-sky-dark bg-sky-tint/35'}`}
              >
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-bold text-brown">{n.title}</h3>
                    <p className="text-sm text-brown-muted">{n.message}</p>
                    <p className="mt-1 text-xs text-brown-muted/80">
                      {formatDateTime(n.createdAt)}
                    </p>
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
    </AdminShell>
  );
}
