import React, { useEffect } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Provider, useDispatch } from 'react-redux';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  useFonts,
  BalooBhai2_400Regular,
  BalooBhai2_500Medium,
  BalooBhai2_600SemiBold,
  BalooBhai2_700Bold,
  BalooBhai2_800ExtraBold,
} from '@expo-google-fonts/baloo-bhai-2';
import { mobileApi } from '../src/api';
import { setRestoring, setUser, store } from '../src/store';
import type { MobileUser } from '../src/types';
import { theme } from '../src/theme';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: (count, err) => {
        const s = (err as { statusCode?: number })?.statusCode;
        if (s && [400, 401, 403, 404, 409].includes(s)) return false;
        return count < 2;
      },
    },
  },
});

function SessionBootstrapper({ children }: { children: React.ReactNode }) {
  const dispatch = useDispatch();

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const nextAccess = await mobileApi.refreshAccessToken();
        if (nextAccess && active) {
          const meRes = await mobileApi.get<{ user: MobileUser } | MobileUser>('/auth/me');
          const me = 'user' in meRes && meRes.user ? meRes.user : (meRes as MobileUser);
          if (active) dispatch(setUser(me));
        }
      } catch {
        if (active) dispatch(setUser(null));
      } finally {
        if (active) dispatch(setRestoring(false));
      }
    })();
    return () => {
      active = false;
    };
  }, [dispatch]);

  return <>{children}</>;
}

class RootErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'An unexpected error occurred.' };
  }

  override componentDidCatch(error: Error) {
    console.error('Kivora RootErrorBoundary caught error:', error);
  }

  override render() {
    if (this.state.hasError) {
      return (
        <View
          style={{
            flex: 1,
            backgroundColor: theme.colors.cream,
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
            gap: 12,
          }}
        >
          <Text style={{ fontSize: 24, fontWeight: '800', color: theme.colors.brown }}>
            Something went wrong
          </Text>
          <Text style={{ fontSize: 14, color: theme.colors.brownMuted, textAlign: 'center' }}>
            {this.state.message}
          </Text>
          <Pressable
            onPress={() => this.setState({ hasError: false, message: '' })}
            style={{
              backgroundColor: theme.colors.brown,
              paddingHorizontal: 20,
              paddingVertical: 10,
              borderRadius: 12,
            }}
          >
            <Text style={{ color: theme.colors.creamLight, fontWeight: '700' }}>Try again</Text>
          </Pressable>
        </View>
      );
    }
    return this.props.children;
  }
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    BalooBhai2_400Regular,
    BalooBhai2_500Medium,
    BalooBhai2_600SemiBold,
    BalooBhai2_700Bold,
    BalooBhai2_800ExtraBold,
  });

  if (!fontsLoaded && !fontError) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: theme.colors.cream,
          alignItems: 'center',
          justifyContent: 'center',
          gap: 12,
        }}
      >
        <ActivityIndicator size="large" color={theme.colors.brown} />
        <Text style={{ color: theme.colors.brown, fontSize: 16, fontWeight: '700' }}>
          Loading Kivora…
        </Text>
      </View>
    );
  }

  return (
    <RootErrorBoundary>
      <SafeAreaProvider>
      <Provider store={store}>
        <QueryClientProvider client={queryClient}>
          <SessionBootstrapper>
            <StatusBar style="dark" />
            <Stack
              screenOptions={{
                headerStyle: { backgroundColor: theme.colors.creamLight },
                headerTintColor: theme.colors.brown,
                headerTitleStyle: { fontFamily: theme.fonts.bold, fontSize: 18 },
                contentStyle: { backgroundColor: theme.colors.cream },
              }}
            >
              <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
              <Stack.Screen name="product/[id]" options={{ title: 'Product Details' }} />
              <Stack.Screen name="search" options={{ title: 'Search Kivora' }} />
              <Stack.Screen name="checkout" options={{ title: 'Checkout' }} />
              <Stack.Screen name="payment/[orderId]" options={{ title: 'Payment' }} />
              <Stack.Screen name="orders/[orderId]" options={{ title: 'Order Details' }} />
              <Stack.Screen name="addresses" options={{ title: 'Shipping Addresses' }} />
              <Stack.Screen name="notifications" options={{ title: 'Notifications' }} />
              <Stack.Screen name="auth/login" options={{ title: 'Sign In' }} />
              <Stack.Screen name="auth/register" options={{ title: 'Create Account' }} />
            </Stack>
          </SessionBootstrapper>
        </QueryClientProvider>
      </Provider>
    </SafeAreaProvider>
    </RootErrorBoundary>
  );
}
