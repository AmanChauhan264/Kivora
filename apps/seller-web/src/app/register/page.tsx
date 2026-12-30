'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useAuth } from '@/components/auth-context';
import { Button, Card, ErrorBanner, Input } from '@/components/ui';

const sellerRegisterSchema = z.object({
  firstName: z.string().trim().min(2, 'First name is required'),
  lastName: z.string().trim().min(1, 'Last name is required'),
  email: z.string().email('Enter a valid email address'),
  phone: z.string().trim().optional(),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .regex(/[A-Z]/, 'Include at least one uppercase letter')
    .regex(/[a-z]/, 'Include at least one lowercase letter')
    .regex(/[0-9]/, 'Include at least one number'),
  storeName: z.string().trim().min(2, 'Store name must be at least 2 characters'),
  panNumber: z.string().trim().optional(),
  gstNumber: z.string().trim().optional(),
});

type RegisterValues = z.infer<typeof sellerRegisterSchema>;

export default function SellerRegisterPage() {
  const router = useRouter();
  const { registerSeller } = useAuth();
  const [error, setError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterValues>({ resolver: zodResolver(sellerRegisterSchema) });

  const onSubmit = async (values: RegisterValues) => {
    setError(null);
    try {
      await registerSeller({
        firstName: values.firstName,
        lastName: values.lastName,
        email: values.email,
        password: values.password,
        storeName: values.storeName,
        phone: values.phone || undefined,
        panNumber: values.panNumber || undefined,
        gstNumber: values.gstNumber || undefined,
      });
      router.replace('/pending');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-cream p-4 py-10">
      <div className="w-full max-w-xl space-y-6">
        <div className="text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-brown text-2xl font-extrabold text-sky-kivora shadow-card">
            K
          </div>
          <h1 className="mt-4 text-3xl font-extrabold text-brown">Open Your Kivora Store</h1>
          <p className="mt-1 text-sm text-brown-muted">
            Submit your store details for quick administrator KYC verification.
          </p>
        </div>

        <Card className="p-6 sm:p-8">
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            {error ? <ErrorBanner message={error} /> : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="First name"
                error={errors.firstName?.message}
                {...register('firstName')}
              />
              <Input label="Last name" error={errors.lastName?.message} {...register('lastName')} />
            </div>

            <Input
              label="Store name"
              placeholder="e.g. Terracotta Studio"
              error={errors.storeName?.message}
              {...register('storeName')}
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Business email"
                type="email"
                error={errors.email?.message}
                {...register('email')}
              />
              <Input
                label="Phone (optional)"
                placeholder="9876543210"
                error={errors.phone?.message}
                {...register('phone')}
              />
            </div>

            <Input
              label="Password"
              type="password"
              placeholder="Min 8 chars, upper, lower & number"
              error={errors.password?.message}
              {...register('password')}
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="PAN number (optional)"
                placeholder="ABCDE1234F"
                error={errors.panNumber?.message}
                {...register('panNumber')}
              />
              <Input
                label="GST number (optional)"
                placeholder="22ABCDE1234F1Z5"
                error={errors.gstNumber?.message}
                {...register('gstNumber')}
              />
            </div>

            <Button type="submit" size="lg" className="w-full" loading={isSubmitting}>
              Create Seller Account
            </Button>
          </form>

          <p className="mt-6 text-center text-sm text-brown-muted">
            Already have a seller account?{' '}
            <Link
              href="/login"
              className="font-bold text-brown underline decoration-sky-kivora decoration-2"
            >
              Sign in
            </Link>
          </p>
        </Card>
      </div>
    </div>
  );
}
