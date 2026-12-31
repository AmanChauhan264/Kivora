'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Check, Circle } from 'lucide-react';
import { KivoraApiError } from '@kivora/ui';
import { useAuth } from '@/components/auth-context';
import { Button, Card, ErrorBanner, Input } from '@/components/ui';

const sellerRegisterSchema = z.object({
  firstName: z.string().trim().min(2, 'First name must be at least 2 characters'),
  lastName: z.string().trim().min(2, 'Last name must be at least 2 characters'),
  email: z.string().trim().email('Enter a valid email address'),
  phone: z
    .string()
    .trim()
    .regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number (starting with 6–9)')
    .optional()
    .or(z.literal('')),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .regex(/[A-Z]/, 'Include at least one uppercase letter')
    .regex(/[a-z]/, 'Include at least one lowercase letter')
    .regex(/[0-9]/, 'Include at least one number'),
  storeName: z.string().trim().min(3, 'Store name must be at least 3 characters'),
  panNumber: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/, 'Enter a valid 10-character PAN (e.g. ABCDE1234F)'),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(
      /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/,
      'Enter a valid 15-character GSTIN (e.g. 22ABCDE1234F1Z5)'
    )
    .optional()
    .or(z.literal('')),
});

type RegisterValues = z.infer<typeof sellerRegisterSchema>;
type RegisterField = keyof RegisterValues;

const REGISTER_FIELDS: ReadonlySet<string> = new Set<RegisterField>([
  'firstName',
  'lastName',
  'email',
  'phone',
  'password',
  'storeName',
  'panNumber',
  'gstin',
]);

export default function SellerRegisterPage() {
  const router = useRouter();
  const { registerSeller } = useAuth();
  const [error, setError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError: setFieldError,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<RegisterValues>({
    resolver: zodResolver(sellerRegisterSchema),
    defaultValues: {
      firstName: '',
      lastName: '',
      email: '',
      phone: '',
      password: '',
      storeName: '',
      panNumber: '',
      gstin: '',
    },
  });

  const watchedPassword = watch('password') ?? '';
  const passwordChecks = [
    { label: 'At least 8 characters', ok: watchedPassword.length >= 8 },
    { label: 'One uppercase letter (A–Z)', ok: /[A-Z]/.test(watchedPassword) },
    { label: 'One lowercase letter (a–z)', ok: /[a-z]/.test(watchedPassword) },
    { label: 'One number (0–9)', ok: /[0-9]/.test(watchedPassword) },
  ];

  const onSubmit = async (values: RegisterValues) => {
    setError(null);
    const trimmedPhone = values.phone?.trim();
    const normalizedGstin = values.gstin?.trim().toUpperCase();

    try {
      await registerSeller({
        firstName: values.firstName.trim(),
        lastName: values.lastName.trim(),
        email: values.email.trim().toLowerCase(),
        password: values.password,
        storeName: values.storeName.trim(),
        panNumber: values.panNumber.trim().toUpperCase(),
        ...(trimmedPhone ? { phone: trimmedPhone } : {}),
        ...(normalizedGstin ? { gstin: normalizedGstin } : {}),
      });
      router.replace('/pending');
    } catch (err) {
      if (err instanceof KivoraApiError && Array.isArray(err.details)) {
        for (const item of err.details) {
          if (item?.field && REGISTER_FIELDS.has(item.field) && item.message) {
            setFieldError(item.field as RegisterField, {
              type: 'server',
              message: item.message,
            });
          }
        }
      }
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
          <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
            {error ? <ErrorBanner message={error} /> : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="First name *"
                autoComplete="given-name"
                error={errors.firstName?.message}
                {...register('firstName')}
              />
              <Input
                label="Last name *"
                autoComplete="family-name"
                error={errors.lastName?.message}
                {...register('lastName')}
              />
            </div>

            <Input
              label="Store name *"
              autoComplete="organization"
              placeholder="e.g. Terracotta Studio"
              error={errors.storeName?.message}
              {...register('storeName')}
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Business email *"
                type="email"
                autoComplete="email"
                error={errors.email?.message}
                {...register('email')}
              />
              <Input
                label="Phone (optional)"
                type="tel"
                autoComplete="tel"
                placeholder="9876543210"
                error={errors.phone?.message}
                {...register('phone')}
              />
            </div>

            <div className="space-y-2">
              <Input
                label="Password *"
                type="password"
                autoComplete="new-password"
                placeholder="Create a strong password"
                error={errors.password?.message}
                {...register('password')}
              />
              <ul className="grid grid-cols-2 gap-1 px-1 text-xs" aria-label="Password requirements">
                {passwordChecks.map((rule) => (
                  <li
                    key={rule.label}
                    className={
                      rule.ok
                        ? 'flex items-center gap-1.5 font-semibold text-[#1B7A43]'
                        : 'flex items-center gap-1.5 text-brown-muted'
                    }
                  >
                    {rule.ok ? (
                      <Check className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <Circle className="h-3 w-3 shrink-0 opacity-60" />
                    )}
                    <span>{rule.label}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1">
                <Input
                  label="PAN number *"
                  placeholder="ABCDE1234F"
                  maxLength={10}
                  className="uppercase"
                  error={errors.panNumber?.message}
                  {...register('panNumber')}
                />
                <p className="text-[11px] text-brown-muted">
                  Required for seller KYC (format: 5 letters, 4 digits, 1 letter).
                </p>
              </div>
              <div className="space-y-1">
                <Input
                  label="GSTIN (optional)"
                  placeholder="22ABCDE1234F1Z5"
                  maxLength={15}
                  className="uppercase"
                  error={errors.gstin?.message}
                  {...register('gstin')}
                />
                <p className="text-[11px] text-brown-muted">Leave blank if not GST-registered.</p>
              </div>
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
