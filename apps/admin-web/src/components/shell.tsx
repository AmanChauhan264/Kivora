'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import {
  Banknote,
  Bell,
  CreditCard,
  FolderTree,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  ShieldCheck,
  ShoppingBag,
  Store,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from './auth-context';
import { adminApi } from '@/lib/api';
import { Button, Skeleton } from './ui';

const NAV_ITEMS = [
  { href: '/dashboard', label: 'Overview', icon: LayoutDashboard },
  { href: '/sellers', label: 'Sellers', icon: UserCheck },
  { href: '/users', label: 'Users', icon: Users },
  { href: '/stores', label: 'Stores', icon: Store },
  { href: '/categories', label: 'Categories', icon: FolderTree },
  { href: '/products', label: 'Products', icon: Package },
  { href: '/orders', label: 'Orders', icon: ShoppingBag },
  { href: '/payments', label: 'Payments & Refunds', icon: CreditCard },
  { href: '/payouts', label: 'Payouts', icon: Banknote },
  { href: '/notifications', label: 'Notifications', icon: Bell },
];

export function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, isLoading, isAdmin, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const { data: unreadData } = useQuery({
    queryKey: ['admin-unread-count'],
    queryFn: () => adminApi.get<{ unreadCount: number }>('/notifications/unread-count'),
    enabled: isAdmin,
    refetchInterval: 30_000,
  });

  useEffect(() => {
    if (!isLoading && !isAdmin) {
      router.replace('/login');
    }
  }, [isLoading, isAdmin, router]);

  if (isLoading || !isAdmin) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-cream p-6">
        <div className="w-full max-w-md space-y-4">
          <Skeleton className="h-10 w-40" />
          <Skeleton className="h-32 w-full" />
        </div>
      </div>
    );
  }

  const unread = unreadData?.unreadCount ?? 0;

  return (
    <div className="flex min-h-screen bg-cream">
      {mobileOpen ? (
        <div
          className="fixed inset-0 z-30 bg-brown-dark/40 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      ) : null}

      <aside
        className={clsx(
          'fixed inset-y-0 left-0 z-40 flex w-64 flex-col bg-brown text-cream-light transition-transform lg:static lg:translate-x-0',
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        )}
      >
        <div className="flex h-16 items-center justify-between border-b border-brown-light/40 px-5">
          <Link href="/dashboard" className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-kivora text-brown">
              <ShieldCheck className="h-5 w-5" />
            </span>
            <div>
              <span className="block text-lg font-extrabold leading-none">Kivora</span>
              <span className="block text-[11px] font-medium text-cream-dark/80">
                Admin Console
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
                    {unread}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-brown-light/40 p-4">
          <p className="mb-3 truncate px-2 text-xs font-semibold text-cream-dark/80">
            {user?.email}
          </p>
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
            <span className="text-sm font-bold text-brown">Marketplace Governance</span>
          </div>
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
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
