'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/components/auth-context';
import { Skeleton } from '@/components/ui';

export default function HomePage() {
  const router = useRouter();
  const { isLoading, isAuthenticated, isApprovedSeller, user } = useAuth();

  useEffect(() => {
    if (isLoading) return;
    if (!isAuthenticated || user?.role !== 'SELLER') {
      router.replace('/login');
    } else if (!isApprovedSeller) {
      router.replace('/pending');
    } else {
      router.replace('/dashboard');
    }
  }, [isLoading, isAuthenticated, isApprovedSeller, user, router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-cream p-6">
      <div className="w-full max-w-sm space-y-3">
        <Skeleton className="h-10 w-36" />
        <Skeleton className="h-24 w-full" />
      </div>
    </div>
  );
}
