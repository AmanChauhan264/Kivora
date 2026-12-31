'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useAuth } from '@/components/auth-context';
import { Button, Card, ErrorBanner, Input } from '@/components/ui';

const loginSchema = z.object({
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

type LoginValues = z.infer<typeof loginSchema>;

export default function SellerLoginPage() {
  const router = useRouter();
  const { login, logout } = useAuth();
  const [error, setError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const onSubmit = async (values: LoginValues) => {
    setError(null);
    try {
      const user = await login(values.email, values.password);
      if (user.role !== 'SELLER') {
        await logout();
        setError('This portal is for Kivora Sellers only. Please use a seller account.');
        return;
      }
      if (!user.sellerProfile?.kycVerified || user.sellerProfile.store?.status !== 'ACTIVE') {
        router.replace('/pending');
      } else {
        router.replace('/dashboard');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in');
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-cream p-4">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-brown text-2xl font-extrabold text-sky-kivora shadow-card">
            K
          </div>
          <h1 className="mt-4 text-3xl font-extrabold text-brown">Kivora Seller Studio</h1>
          <p className="mt-1 text-sm text-brown-muted">
            Sign in to manage products, inventory, orders, and payouts.
          </p>
        </div>

        <Card className="p-6 sm:p-8">
          <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
            {error ? <ErrorBanner message={error} /> : null}

            <Input
              label="Email address"
              type="email"
              placeholder="seller@yourbrand.com"
              autoComplete="email"
              error={errors.email?.message}
              {...register('email')}
            />

            <Input
              label="Password"
              type="password"
              placeholder="Enter your password"
              autoComplete="current-password"
              error={errors.password?.message}
              {...register('password')}
            />

            <Button type="submit" size="lg" className="w-full" loading={isSubmitting}>
              Sign In to Studio
            </Button>
          </form>

          <p className="mt-6 text-center text-sm text-brown-muted">
            New to selling on Kivora?{' '}
            <Link
              href="/register"
              className="font-bold text-brown underline decoration-sky-kivora decoration-2"
            >
              Open a store
            </Link>
          </p>
        </Card>
      </div>
    </div>
  );
}
