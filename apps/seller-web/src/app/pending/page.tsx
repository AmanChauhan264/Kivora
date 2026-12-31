'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Clock, RefreshCw, ShieldAlert, LogOut } from 'lucide-react';
import { useAuth } from '@/components/auth-context';
import { Button, Card, StatusBadge } from '@/components/ui';

export default function PendingApprovalPage() {
  const router = useRouter();
  const { user, isApprovedSeller, refreshUser, logout } = useAuth();
  const [checking, setChecking] = useState(false);

  const storeStatus = user?.sellerProfile?.store?.status ?? 'PENDING';
  const rejectionReason = user?.sellerProfile?.rejectionReason;
  const isRejectedOrSuspended = storeStatus === 'REJECTED' || storeStatus === 'SUSPENDED';

  const handleRefresh = async () => {
    setChecking(true);
    const updated = await refreshUser();
    setChecking(false);
    if (updated?.sellerProfile?.kycVerified && updated.sellerProfile.store?.status === 'ACTIVE') {
      router.replace('/dashboard');
    }
  };

  useEffect(() => {
    if (isApprovedSeller) {
      router.replace('/dashboard');
    }
  }, [isApprovedSeller, router]);

  if (isApprovedSeller) {
    return null;
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-cream p-4">
      <Card className="w-full max-w-lg p-8 text-center">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-sky-tint text-brown">
          {isRejectedOrSuspended ? (
            <ShieldAlert className="h-8 w-8 text-[#BA1A1A]" />
          ) : (
            <Clock className="h-8 w-8 text-[#C26700]" />
          )}
        </div>

        <div className="mt-4 flex justify-center">
          <StatusBadge status={storeStatus} />
        </div>

        <h1 className="mt-3 text-2xl font-extrabold text-brown">
          {isRejectedOrSuspended
            ? `Store ${storeStatus === 'REJECTED' ? 'Application Rejected' : 'Suspended'}`
            : 'Store Approval Pending'}
        </h1>

        <p className="mt-2 text-sm text-brown-muted">
          {isRejectedOrSuspended
            ? rejectionReason ||
              'Your store is not currently authorized to list products. Contact Kivora support for assistance.'
            : `Thanks for registering ${user?.sellerProfile?.store?.name ?? 'your store'}. A Kivora administrator needs to verify your KYC before you can publish products and manage orders.`}
        </p>

        {!user?.isActive && user ? (
          <p className="mt-3 rounded-xl border border-[#F8B4B4] bg-[#FDF0F0] p-3 text-xs font-semibold text-[#BA1A1A]">
            Your account is currently deactivated.
          </p>
        ) : null}

        <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
          <Button variant="primary" loading={checking} onClick={handleRefresh}>
            <RefreshCw className="h-4 w-4" />
            Check Approval Status
          </Button>
          <Button
            variant="secondary"
            onClick={async () => {
              await logout();
              router.replace('/login');
            }}
          >
            <LogOut className="h-4 w-4" />
            Sign Out
          </Button>
        </div>
      </Card>
    </div>
  );
}
