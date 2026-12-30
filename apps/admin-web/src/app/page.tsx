'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/components/auth-context';
import { Skeleton } from '@/components/ui';

export default function AdminHomePage() {
  const router = useRouter();
  const { isLoading, isAdmin } = useAuth();

  useEffect(() => {
    if (isLoading) return;
    router.replace(isAdmin ? '/dashboard' : '/login');
  }, [isLoading, isAdmin, router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-cream p-6">
      <Skeleton className="h-24 w-64" />
    </div>
  );
}
