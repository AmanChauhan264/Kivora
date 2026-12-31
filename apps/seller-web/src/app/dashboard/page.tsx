'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  Package,
  ShoppingBag,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatCurrency, formatShortDate } from '@kivora/ui';
import { DashboardShell } from '@/components/shell';
import {
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  MetricCard,
  Skeleton,
  StatusBadge,
} from '@/components/ui';
import { useAuth } from '@/components/auth-context';
import { sellerApi } from '@/lib/api';
import type { SellerDashboardData } from '@/lib/types';

export default function SellerOverviewPage() {
  const { isApprovedSeller } = useAuth();
  const { data, isLoading, error } = useQuery({
    queryKey: ['seller-dashboard'],
    enabled: isApprovedSeller,
    queryFn: () => sellerApi.get<SellerDashboardData>('/dashboard/seller'),
  });

  const balanceChartData = data
    ? [
        { name: 'Gross Sales', amount: Number(data.salesSummary.grossSales) },
        { name: 'Net Earnings', amount: Number(data.salesSummary.totalEarnings) },
        { name: 'Pending Settle', amount: Number(data.balances.pendingSettlementBalance) },
        { name: 'Available', amount: Number(data.balances.availableBalance) },
        { name: 'Paid Out', amount: Number(data.balances.totalPaidOut) },
      ]
    : [];

  return (
    <DashboardShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-extrabold text-brown">Store Overview</h1>
            <p className="text-sm text-brown-muted">
              Live snapshot of your catalog, fulfillment queue, and authoritative balances.
            </p>
          </div>
          <Link href="/products">
            <Button variant="primary">
              <Package className="h-4 w-4" />
              Manage Products
            </Button>
          </Link>
        </div>

        {error ? <ErrorBanner message={error.message} /> : null}

        {isLoading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-28 w-full" />
            ))}
          </div>
        ) : data ? (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <MetricCard
                title="Gross Sales"
                value={formatCurrency(data.salesSummary.grossSales)}
                subtitle={`Net earnings: ${formatCurrency(data.salesSummary.totalEarnings)}`}
                icon={<TrendingUp className="h-5 w-5" />}
              />
              <MetricCard
                title="Available Balance"
                value={formatCurrency(data.balances.availableBalance)}
                subtitle={`Pending: ${formatCurrency(data.balances.pendingSettlementBalance)}`}
                icon={<Wallet className="h-5 w-5" />}
              />
              <MetricCard
                title="Total Orders"
                value={data.totalOrders}
                subtitle={`${data.pendingOrders} awaiting action`}
                icon={<ShoppingBag className="h-5 w-5" />}
              />
              <MetricCard
                title="Active Products"
                value={data.totalProducts}
                subtitle={`${data.lowStockProducts} low-stock SKU(s)`}
                icon={
                  data.lowStockProducts > 0 ? (
                    <AlertTriangle className="h-5 w-5 text-[#C26700]" />
                  ) : (
                    <Package className="h-5 w-5" />
                  )
                }
              />
            </div>

            <div className="grid gap-6 lg:grid-cols-5">
              <Card className="p-5 lg:col-span-3">
                <div className="mb-4 flex items-center justify-between">
                  <div>
                    <h2 className="text-lg font-bold text-brown">Financial Breakdown</h2>
                    <p className="text-xs text-brown-muted">
                      Authoritative PostgreSQL totals (INR)
                    </p>
                  </div>
                  <Link href="/earnings" className="text-sm font-bold text-brown hover:underline">
                    View Ledger <ArrowRight className="inline h-3.5 w-3.5" />
                  </Link>
                </div>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={balanceChartData}
                      margin={{ top: 8, right: 12, left: 0, bottom: 8 }}
                    >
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
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="text-lg font-bold text-brown">Recent Payouts</h2>
                  <Link href="/payouts" className="text-sm font-bold text-brown hover:underline">
                    Payouts
                  </Link>
                </div>
                {data.recentPayouts.length === 0 ? (
                  <EmptyState
                    icon={<Banknote className="h-6 w-6" />}
                    title="No payouts yet"
                    description="Request a payout once earnings move to your available balance."
                  />
                ) : (
                  <div className="space-y-3">
                    {data.recentPayouts.slice(0, 5).map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between rounded-xl border border-sand-border bg-white px-3.5 py-2.5"
                      >
                        <div>
                          <p className="text-sm font-bold text-brown">{formatCurrency(p.amount)}</p>
                          <p className="text-xs text-brown-muted">{formatShortDate(p.createdAt)}</p>
                        </div>
                        <StatusBadge status={p.status} />
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>

            <Card className="p-5">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-lg font-bold text-brown">Recent Ledger Activity</h2>
                <Link href="/earnings" className="text-sm font-bold text-brown hover:underline">
                  Full ledger
                </Link>
              </div>
              {data.recentTransactions.length === 0 ? (
                <EmptyState
                  title="No ledger entries yet"
                  description="Captured orders and refunds will appear here automatically."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-sand-border text-xs uppercase text-brown-muted">
                        <th className="py-2 pr-4">Date</th>
                        <th className="py-2 pr-4">Description</th>
                        <th className="py-2 pr-4">Type</th>
                        <th className="py-2 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.recentTransactions.slice(0, 6).map((t) => (
                        <tr key={t.id} className="border-b border-sand-border/50 last:border-none">
                          <td className="py-2.5 pr-4 whitespace-nowrap text-brown-muted">
                            {formatShortDate(t.createdAt)}
                          </td>
                          <td className="py-2.5 pr-4 text-brown">{t.description}</td>
                          <td className="py-2.5 pr-4">
                            <StatusBadge
                              status={t.type === 'CREDIT' ? 'COMPLETED' : 'PENDING'}
                              label={t.type}
                            />
                          </td>
                          <td className="py-2.5 text-right font-bold text-brown">
                            {t.type === 'CREDIT' ? '+' : '-'}
                            {formatCurrency(t.amount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </>
        ) : null}
      </div>
    </DashboardShell>
  );
}
