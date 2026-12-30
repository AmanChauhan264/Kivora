import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch } from 'react-redux';
import { mobileApi, setMobileAccessToken } from '../../src/api';
import { saveRefreshToken } from '../../src/storage';
import { setUser } from '../../src/store';
import type { MobileUser } from '../../src/types';
import { KButton, KErrorBox, KInput } from '../../src/components/ui';
import { theme } from '../../src/theme';

const schema = z.object({
  firstName: z.string().trim().min(2, 'First name required'),
  lastName: z.string().trim().min(1, 'Last name required'),
  email: z.string().email('Enter a valid email'),
  password: z
    .string()
    .min(8, 'Min 8 characters')
    .regex(/[A-Z]/, 'Need an uppercase letter')
    .regex(/[a-z]/, 'Need a lowercase letter')
    .regex(/[0-9]/, 'Need a number'),
});

type FormValues = z.infer<typeof schema>;

export default function MobileRegisterScreen() {
  const router = useRouter();
  const dispatch = useDispatch();
  const [error, setError] = useState<string | null>(null);

  const {
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { firstName: '', lastName: '', email: '', password: '' },
  });

  const onSubmit = async (values: FormValues) => {
    setError(null);
    try {
      const res = await mobileApi.post<{
        user: MobileUser;
        tokens: { accessToken: string; refreshToken: string };
      }>('/auth/register/customer', values, { skipAuth: true });
      setMobileAccessToken(res.tokens.accessToken);
      await saveRefreshToken(res.tokens.refreshToken);
      dispatch(setUser(res.user));
      router.replace('/(tabs)/index');
    } catch (err) {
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
                value={value}
                onChangeText={onChange}
                error={errors.password?.message}
              />
            )}
          />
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
  card: {
    backgroundColor: theme.colors.creamLight,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    padding: 18,
    gap: 12,
  },
});
