import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch } from 'react-redux';
import { KivoraApiError } from '@kivora/ui';
import { mobileApi, setMobileAccessToken } from '../../src/api';
import { saveRefreshToken } from '../../src/storage';
import { setUser } from '../../src/store';
import type { MobileUser } from '../../src/types';
import { KButton, KErrorBox, KInput } from '../../src/components/ui';
import { theme } from '../../src/theme';

const schema = z.object({
  firstName: z.string().trim().min(2, 'First name must be at least 2 characters'),
  lastName: z.string().trim().min(2, 'Last name must be at least 2 characters'),
  email: z.string().trim().email('Enter a valid email address'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .regex(/[A-Z]/, 'Include at least one uppercase letter')
    .regex(/[a-z]/, 'Include at least one lowercase letter')
    .regex(/[0-9]/, 'Include at least one number'),
});

type FormValues = z.infer<typeof schema>;
type RegisterField = keyof FormValues;

const REGISTER_FIELDS: ReadonlySet<string> = new Set<RegisterField>([
  'firstName',
  'lastName',
  'email',
  'password',
]);

export default function MobileRegisterScreen() {
  const router = useRouter();
  const dispatch = useDispatch();
  const [error, setError] = useState<string | null>(null);

  const {
    control,
    handleSubmit,
    setError: setFieldError,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { firstName: '', lastName: '', email: '', password: '' },
  });

  const watchedPassword = watch('password') ?? '';

  const onSubmit = async (values: FormValues) => {
    setError(null);
    try {
      const res = await mobileApi.post<{
        user: MobileUser;
        tokens: { accessToken: string; refreshToken: string };
      }>(
        '/auth/register/customer',
        {
          firstName: values.firstName.trim(),
          lastName: values.lastName.trim(),
          email: values.email.trim().toLowerCase(),
          password: values.password,
        },
        { skipAuth: true }
      );
      setMobileAccessToken(res.tokens.accessToken);
      await saveRefreshToken(res.tokens.refreshToken);
      dispatch(setUser(res.user));
      router.replace('/(tabs)');
    } catch (err) {
      if (err instanceof KivoraApiError && Array.isArray(err.details)) {
        for (const item of err.details) {
          if (item?.field && REGISTER_FIELDS.has(item.field) && item.message) {
            setFieldError(item.field as RegisterField, { type: 'server', message: item.message });
          }
        }
      }
      setError(err instanceof Error ? err.message : 'Registration failed');
    }
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: theme.colors.cream }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title}>Join Kivora</Text>
        <Text style={styles.sub}>Create your customer account to start shopping.</Text>
        {error ? <KErrorBox message={error} /> : null}

        <View style={styles.card}>
          <Controller
            control={control}
            name="firstName"
            render={({ field: { onChange, value } }) => (
              <KInput
                label="First Name"
                value={value}
                onChangeText={onChange}
                error={errors.firstName?.message}
              />
            )}
          />
          <Controller
            control={control}
            name="lastName"
            render={({ field: { onChange, value } }) => (
              <KInput
                label="Last Name"
                value={value}
                onChangeText={onChange}
                error={errors.lastName?.message}
              />
            )}
          />
          <Controller
            control={control}
            name="email"
            render={({ field: { onChange, value } }) => (
              <KInput
                label="Email"
                autoCapitalize="none"
                keyboardType="email-address"
                value={value}
                onChangeText={onChange}
                error={errors.email?.message}
              />
            )}
          />
          <Controller
            control={control}
            name="password"
            render={({ field: { onChange, value } }) => (
              <KInput
                label="Password"
                secureTextEntry
                placeholder="Min 8 chars, upper, lower & number"
                value={value}
                onChangeText={onChange}
                error={errors.password?.message}
              />
            )}
          />
          <Text style={styles.pwHint}>
            {watchedPassword.length >= 8 ? '✓' : '○'} 8+ chars ·{' '}
            {/[A-Z]/.test(watchedPassword) ? '✓' : '○'} uppercase ·{' '}
            {/[a-z]/.test(watchedPassword) ? '✓' : '○'} lowercase ·{' '}
            {/[0-9]/.test(watchedPassword) ? '✓' : '○'} number
          </Text>
          <KButton title="Create Account" loading={isSubmitting} onPress={handleSubmit(onSubmit)} />
          <KButton
            title="Already have an account? Sign In"
            variant="secondary"
            onPress={() => router.replace('/auth/login')}
          />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 20, gap: 14 },
  title: { fontFamily: theme.fonts.extraBold, fontSize: 28, color: theme.colors.brown },
  sub: { fontFamily: theme.fonts.regular, fontSize: 14, color: theme.colors.brownMuted },
  pwHint: { fontFamily: theme.fonts.regular, fontSize: 12, color: theme.colors.brownMuted },
  card: {
    backgroundColor: theme.colors.creamLight,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    padding: 18,
    gap: 12,
  },
});
