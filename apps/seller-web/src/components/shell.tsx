'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import {
  Bell,
  Boxes,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  ShoppingBag,
  Store,
  Wallet,
  Banknote,
  X,
} from 'lucide-react';
import { useAuth } from './auth-context';
import { sellerApi } from '@/lib/api';
import { Button, Skeleton, StatusBadge } from './ui';

const NAV_ITEMS = [
  { href: '/dashboard', label: 'Overview', icon: LayoutDashboard },
  { href: '/products', label: 'Products', icon: Package },
  { href: '/inventory', label: 'Inventory', icon: Boxes },
  { href: '/orders', label: 'Orders', icon: ShoppingBag },
  { href: '/earnings', label: 'Earnings', icon: Wallet },
  { href: '/payouts', label: 'Payouts', icon: Banknote },
  { href: '/settings', label: 'Store Settings', icon: Store },
  { href: '/notifications', label: 'Notifications', icon: Bell },
];

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, isLoading, isAuthenticated, isApprovedSeller, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const { data: unreadData } = useQuery({
    queryKey: ['seller-unread-count'],
    queryFn: () => sellerApi.get<{ unreadCount: number }>('/notifications/unread-count'),
    enabled: isApprovedSeller,
    refetchInterval: 30_000,
  });

  useEffect(() => {
    if (isLoading) return;
    if (!isAuthenticated) {
      router.replace('/login');
      return;
    }
    if (user?.role !== 'SELLER') {
      router.replace('/login');
      return;
    }
    if (!isApprovedSeller) {
      router.replace('/pending');
    }
  }, [isLoading, isAuthenticated, isApprovedSeller, user, router]);

  if (isLoading || !isAuthenticated || !isApprovedSeller) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-cream p-6">
        <div className="w-full max-w-md space-y-4">
          <Skeleton className="h-10 w-40" />
          <Skeleton className="h-32 w-full" />
        </div>
      </div>
    );
  }

  const store = user?.sellerProfile?.store;
  const unread = unreadData?.unreadCount ?? 0;

  return (
    <div className="flex min-h-screen bg-cream">
      {/* Mobile backdrop */}
      {mobileOpen ? (
        <div
          className="fixed inset-0 z-30 bg-brown-dark/40 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      ) : null}

      {/* Sidebar */}
      <aside
        className={clsx(
          'fixed inset-y-0 left-0 z-40 flex w-64 flex-col bg-brown text-cream-light transition-transform lg:static lg:translate-x-0',
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        )}
      >
        <div className="flex h-16 items-center justify-between border-b border-brown-light/40 px-5">
          <Link href="/dashboard" className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-kivora text-lg font-extrabold text-brown">
              K
            </span>
            <div>
              <span className="block text-lg font-extrabold leading-none tracking-tight">
                Kivora
              </span>
              <span className="block text-[11px] font-medium text-cream-dark/80">
                Seller Studio
              </span>
            </div>
          </Link>
          <button
            type="button"
            className="rounded-lg p-1 text-cream-dark lg:hidden"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active = pathname === href || pathname.startsWith(`${href}/`);
            return (
              <Link
                key={href}
                href={href}
                onClick={() => setMobileOpen(false)}
                className={clsx(
                  'flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors',
                  active
                    ? 'bg-sky-kivora text-brown'
                    : 'text-cream-light/85 hover:bg-brown-light/60 hover:text-white'
                )}
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-4 w-4 shrink-0" />
                  {label}
                </span>
                {href === '/notifications' && unread > 0 ? (
                  <span
                    className={clsx(
                      'rounded-full px-2 py-0.5 text-[11px] font-bold',
                      active ? 'bg-brown text-cream-light' : 'bg-sky-kivora text-brown'
                    )}
                  >
                    {unread > 99 ? '99+' : unread}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-brown-light/40 p-4">
          <div className="mb-3 rounded-xl bg-brown-surface p-3">
            <p className="truncate text-sm font-bold text-cream-light">
              {store?.name ?? 'My Store'}
            </p>
            <p className="truncate text-xs text-cream-dark/75">{user?.email}</p>
          </div>
          <Button
            variant="ghost"
            className="w-full justify-start text-cream-light hover:bg-brown-light/60 hover:text-white"
            onClick={async () => {
              await logout();
              router.replace('/login');
            }}
          >
            <LogOut className="h-4 w-4" />
            Sign Out
          </Button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-sand-border bg-cream-light/95 px-4 backdrop-blur lg:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              className="rounded-lg p-2 text-brown hover:bg-sand-light lg:hidden"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <p className="truncate text-base font-bold text-brown">
                {store?.name ?? 'Seller Dashboard'}
              </p>
            </div>
            {store?.status ? <StatusBadge status={store.status} /> : null}
          </div>

          <div className="flex items-center gap-3">
            <Link
              href="/notifications"
              className="relative rounded-xl border border-sand-border bg-white p-2 text-brown hover:bg-sand-light"
              aria-label="Notifications"
            >
              <Bell className="h-4 w-4" />
              {unread > 0 ? (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-sky-kivora px-1 text-[10px] font-bold text-brown">
                  {unread}
                </span>
              ) : null}
            </Link>
            <span className="hidden text-sm font-semibold text-brown-muted sm:inline">
              {user?.customerProfile?.firstName ?? user?.email}
            </span>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
