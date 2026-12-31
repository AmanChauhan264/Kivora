'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Banknote,
  CreditCard,
  Package,
  ShoppingBag,
  Store,
  UserCheck,
  Users,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatCurrency } from '@kivora/ui';
import { AdminShell } from '@/components/shell';
import { Card, ErrorBanner, MetricCard, Skeleton } from '@/components/ui';
import { useAuth } from '@/components/auth-context';
import { adminApi } from '@/lib/api';
import type { AdminDashboardData } from '@/lib/types';

export default function AdminDashboardPage() {
  const { isAdmin } = useAuth();
  const { data, isLoading, error } = useQuery({
    queryKey: ['admin-dashboard'],
    enabled: isAdmin,
    queryFn: () => adminApi.get<AdminDashboardData>('/dashboard/admin'),
  });

  const volumeData = data
    ? [
        { name: 'Captured Vol.', amount: Number(data.capturedPaymentVolume) },
        { name: 'Commission', amount: Number(data.platformCommission) },
        { name: 'Comm. GST', amount: Number(data.platformCommissionGst) },
        { name: 'Refunds', amount: Number(data.refundSummary.totalAmount) },
      ]
    : [];

  return (
    <AdminShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-extrabold text-brown">Marketplace Overview</h1>
          <p className="text-sm text-brown-muted">
            Real-time operational metrics from PostgreSQL. No simulated placeholder statistics.
          </p>
        </div>

        {error ? <ErrorBanner message={error.message} /> : null}

        {isLoading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-28" />
            ))}
          </div>
        ) : data ? (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <MetricCard
                title="Captured Volume"
                value={formatCurrency(data.capturedPaymentVolume)}
                subtitle={`${data.capturedPaymentCount} captured payment(s)`}
                icon={<CreditCard className="h-5 w-5" />}
              />
              <MetricCard
                title="Platform Commission"
                value={formatCurrency(data.platformCommission)}
                subtitle={`GST: ${formatCurrency(data.platformCommissionGst)}`}
                icon={<ShoppingBag className="h-5 w-5" />}
              />
              <MetricCard
                title="Pending Seller KYC"
                value={data.pendingSellerApprovals}
                subtitle={`Of ${data.totalSellers} total seller(s)`}
                icon={<UserCheck className="h-5 w-5" />}
              />
              <MetricCard
                title="Pending Payouts"
                value={data.pendingPayoutRequests}
                subtitle={`Refunds: ${formatCurrency(data.refundSummary.totalAmount)}`}
                icon={<Banknote className="h-5 w-5" />}
              />
              <MetricCard
                title="Total Users"
                value={data.totalUsers}
                icon={<Users className="h-5 w-5" />}
              />
              <MetricCard
                title="Total Stores"
                value={data.totalStores}
                icon={<Store className="h-5 w-5" />}
              />
              <MetricCard
                title="Active Catalog"
                value={data.totalProducts}
                icon={<Package className="h-5 w-5" />}
              />
              <MetricCard
                title="Reconciliation Alerts"
                value={data.reconciliationIssues}
                subtitle={data.reconciliationIssues > 0 ? 'Review Payments screen' : 'All clear'}
                icon={
                  <AlertTriangle
                    className={`h-5 w-5 ${data.reconciliationIssues > 0 ? 'text-[#BA1A1A]' : ''}`}
                  />
                }
              />
            </div>

            <div className="grid gap-6 lg:grid-cols-5">
              <Card className="p-5 lg:col-span-3">
                <h2 className="mb-4 text-lg font-bold text-brown">Financial Volume Snapshot</h2>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={volumeData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#DECABE" />
                      <XAxis dataKey="name" tick={{ fill: '#3B2418', fontSize: 12 }} />
                      <YAxis tick={{ fill: '#7A543E', fontSize: 12 }} />
                      <Tooltip
                        formatter={(val: number) => formatCurrency(val)}
                        contentStyle={{
                          borderRadius: '12px',
                          borderColor: '#DECABE',
                          backgroundColor: '#FAF5ED',
                        }}
                      />
                      <Bar dataKey="amount" fill="#3B2418" radius={[8, 8, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="p-5 lg:col-span-2">
                <h2 className="mb-4 text-lg font-bold text-brown">Quick Actions</h2>
                <div className="space-y-2.5 text-sm">
                  <Link
                    href="/sellers"
                    className="flex items-center justify-between rounded-xl border border-sand-border bg-white px-4 py-3 font-semibold text-brown hover:bg-sky-tint/40"
                  >
                    <span>Review Seller KYC Queue</span>
                    <span className="rounded-full bg-sky-kivora px-2 py-0.5 text-xs font-bold">
                      {data.pendingSellerApprovals}
                    </span>
                  </Link>
                  <Link
                    href="/payouts"
                    className="flex items-center justify-between rounded-xl border border-sand-border bg-white px-4 py-3 font-semibold text-brown hover:bg-sky-tint/40"
                  >
                    <span>Review Payout Requests</span>
                    <span className="rounded-full bg-sky-kivora px-2 py-0.5 text-xs font-bold">
                      {data.pendingPayoutRequests}
                    </span>
                  </Link>
                  <Link
                    href="/payments"
                    className="flex items-center justify-between rounded-xl border border-sand-border bg-white px-4 py-3 font-semibold text-brown hover:bg-sky-tint/40"
                  >
                    <span>Payment Reconciliation Alerts</span>
                    <span className="rounded-full bg-[#FDF0F0] px-2 py-0.5 text-xs font-bold text-[#BA1A1A]">
                      {data.reconciliationIssues}
                    </span>
                  </Link>
                  <Link
                    href="/categories"
                    className="flex items-center justify-between rounded-xl border border-sand-border bg-white px-4 py-3 font-semibold text-brown hover:bg-sky-tint/40"
                  >
                    <span>Manage Marketplace Categories</span>
                  </Link>
                </div>
              </Card>
            </div>
          </>
        ) : null}
      </div>
    </AdminShell>
  );
}
