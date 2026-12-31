'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search, Users } from 'lucide-react';
import { formatShortDate } from '@kivora/ui';
import { AdminShell } from '@/components/shell';
import {
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  PaginationBar,
  Select,
  Skeleton,
  StatusBadge,
} from '@/components/ui';
import { adminApi } from '@/lib/api';
import { useAuth } from '@/components/auth-context';
import type { AuthUser } from '@/lib/types';

export default function AdminUsersPage() {
  const { user: currentUser, isAdmin } = useAuth();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');

  const { data, isLoading, error } = useQuery({
    queryKey: ['admin-users', page, search, role],
    enabled: isAdmin,
    queryFn: () => {
      const qs = new URLSearchParams({ page: String(page), limit: '20' });
      if (search.trim()) qs.set('q', search.trim());
      if (role) qs.set('role', role);
      return adminApi.requestEnvelope<AuthUser[]>(`/admin/users?${qs.toString()}`);
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({ userId, isActive }: { userId: string; isActive: boolean }) =>
      adminApi.patch(`/admin/users/${userId}/status`, { isActive }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin-users'] }),
  });

  const users = data?.data ?? [];

  return (
    <AdminShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-extrabold text-brown">Users</h1>
          <p className="text-sm text-brown-muted">
            Inspect marketplace accounts and activate or deactivate access. Deactivation revokes
            active sessions.
          </p>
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
                placeholder="Search by email..."
                className="w-full rounded-xl border border-sand-border bg-white py-2 pl-9 pr-3 text-sm text-brown"
              />
            </div>
            <Select
              aria-label="Filter by role"
              value={role}
              onChange={(e) => {
                setRole(e.target.value);
                setPage(1);
              }}
              className="w-40"
            >
              <option value="">All Roles</option>
              <option value="CUSTOMER">Customer</option>
              <option value="SELLER">Seller</option>
              <option value="ADMIN">Admin</option>
            </Select>
          </div>
        </Card>

        {error ? <ErrorBanner message={error.message} /> : null}
        {statusMutation.error ? <ErrorBanner message={statusMutation.error.message} /> : null}

        <Card className="overflow-hidden">
          {isLoading ? (
            <div className="space-y-3 p-5">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : users.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Users className="h-6 w-6" />}
                title="No users match"
                description="Try adjusting your search or role filter."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-sand-border bg-cream/60 text-xs uppercase text-brown-muted">
                  <tr>
                    <th className="px-5 py-3">User</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Store</th>
                    <th className="px-4 py-3">Joined</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id} className="border-b border-sand-border/50 last:border-none">
                      <td className="px-5 py-3">
                        <p className="font-bold text-brown">
                          {u.customerProfile
                            ? `${u.customerProfile.firstName} ${u.customerProfile.lastName}`.trim()
                            : u.email}
                        </p>
                        <p className="text-xs text-brown-muted">{u.email}</p>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status="INFO" label={u.role} />
                      </td>
                      <td className="px-4 py-3 text-brown-muted">
                        {u.sellerProfile?.store?.name ?? '—'}
                      </td>
                      <td className="px-4 py-3 text-brown-muted">{formatShortDate(u.createdAt)}</td>
                      <td className="px-4 py-3">
                        <StatusBadge
                          status={u.isActive ? 'ACTIVE' : 'INACTIVE'}
                          label={u.isActive ? 'Active' : 'Deactivated'}
                        />
                      </td>
                      <td className="px-5 py-3 text-right">
                        {u.id === currentUser?.id ? (
                          <span className="text-xs text-brown-muted">You</span>
                        ) : (
                          <Button
                            size="sm"
                            variant={u.isActive ? 'danger' : 'secondary'}
                            disabled={statusMutation.isPending}
                            onClick={() =>
                              statusMutation.mutate({ userId: u.id, isActive: !u.isActive })
                            }
                          >
                            {u.isActive ? 'Deactivate' : 'Reactivate'}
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
