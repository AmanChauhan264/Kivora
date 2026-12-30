import React, { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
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
          const me = await mobileApi.get<MobileUser>('/auth/me');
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

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    BalooBhai2_400Regular,
    BalooBhai2_500Medium,
    BalooBhai2_600SemiBold,
    BalooBhai2_700Bold,
    BalooBhai2_800ExtraBold,
  });

  if (!fontsLoaded) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: theme.colors.cream,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <ActivityIndicator size="large" color={theme.colors.brown} />
      </View>
    );
  }

  return (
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
  );
}
