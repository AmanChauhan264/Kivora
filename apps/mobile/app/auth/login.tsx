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
  email: z.string().email('Enter a valid email'),
  password: z.string().min(1, 'Password is required'),
});

type FormValues = z.infer<typeof schema>;

export default function MobileLoginScreen() {
  const router = useRouter();
  const dispatch = useDispatch();
  const [error, setError] = useState<string | null>(null);

  const {
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { email: '', password: '' },
  });

  const onSubmit = async (values: FormValues) => {
    setError(null);
    try {
      const res = await mobileApi.post<{
        user: MobileUser;
        tokens: { accessToken: string; refreshToken: string };
      }>('/auth/login', values, { skipAuth: true });
      setMobileAccessToken(res.tokens.accessToken);
      await saveRefreshToken(res.tokens.refreshToken);
      dispatch(setUser(res.user));
      router.replace('/(tabs)/index');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed');
    }
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: theme.colors.cream }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title}>Welcome back</Text>
        <Text style={styles.sub}>Sign in to your Kivora customer account.</Text>
        {error ? <KErrorBox message={error} /> : null}

        <View style={styles.card}>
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
          <KButton title="Sign In" loading={isSubmitting} onPress={handleSubmit(onSubmit)} />
          <KButton
            title="New here? Create Account"
            variant="secondary"
            onPress={() => router.replace('/auth/register')}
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
    gap: 14,
  },
});
