import React, { useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatCurrency } from '@kivora/ui';
import { mobileApi } from '../../src/api';
import { KBadge, KButton, KErrorBox } from '../../src/components/ui';
import { theme } from '../../src/theme';

interface InitPaymentResponse {
  payment: { id: string; status: string; amount: string; currency: string };
  checkout: {
    provider: string;
    isSimulated: boolean;
    orderId: string;
    amountMinorUnits: number;
    currency: string;
  };
}

export default function PaymentScreen() {
  const { orderId } = useLocalSearchParams<{ orderId: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const init = useQuery({
    queryKey: ['mobile-payment-init', orderId],
    queryFn: () => mobileApi.post<InitPaymentResponse>(`/payments/orders/${orderId}/initiate`, {}),
    enabled: Boolean(orderId),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  });

  const simulate = useMutation({
    mutationFn: (event: 'payment.captured' | 'payment.failed') =>
      mobileApi.post('/payments/mock/simulate', { event, orderId }),
    onSuccess: async (_res, event) => {
      // ALWAYS re-fetch authoritative order/payment status from backend
      const authoritative = await mobileApi.get<{
        orderStatus: string;
        payment: { status: string };
      }>(`/payments/orders/${orderId}`);
      void qc.invalidateQueries({ queryKey: ['mobile-orders'] });
      if (event === 'payment.captured' && authoritative.orderStatus === 'PAID') {
        router.replace(`/orders/${orderId}`);
      } else {
        setStatusMessage(
          `Server status: Order ${authoritative.orderStatus}, Payment ${authoritative.payment?.status ?? 'UNKNOWN'}`
        );
      }
    },
  });

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.container}>
      {init.isLoading ? (
        <ActivityIndicator color={theme.colors.brown} style={{ marginTop: 40 }} />
      ) : init.error ? (
        <KErrorBox message={init.error.message} />
      ) : init.data ? (
        <>
          {init.data.checkout.isSimulated ? (
            <View style={styles.banner}>
              <Text style={styles.bannerTitle}>TEST MODE — Simulated Payment</Text>
              <Text style={styles.bannerBody}>
                No real money is charged. Triggering success/failure routes through the
                backend&apos;s signed webhook verification flow. Real Razorpay native checkout
                requires a custom Expo dev build and test-mode keys.
              </Text>
            </View>
          ) : null}

          <View style={styles.card}>
            <Text style={styles.label}>Amount Payable</Text>
            <Text style={styles.amount}>
              {formatCurrency(init.data.payment.amount, init.data.payment.currency)}
            </Text>
            <KBadge status={init.data.payment.status} />
            <Text style={styles.meta}>Provider Order: {init.data.checkout.orderId}</Text>
          </View>

          {statusMessage ? <Text style={styles.info}>{statusMessage}</Text> : null}
          {simulate.error ? <KErrorBox message={simulate.error.message} /> : null}

          {init.data.checkout.isSimulated ? (
            <View style={{ gap: 10 }}>
              <KButton
                title="Simulate Successful Payment (TEST MODE)"
                loading={simulate.isPending}
                onPress={() => simulate.mutate('payment.captured')}
              />
              <KButton
                title="Simulate Failed Payment (TEST MODE)"
                variant="danger"
                loading={simulate.isPending}
                onPress={() => simulate.mutate('payment.failed')}
              />
            </View>
          ) : null}

          <KButton
            title="View Order Status"
            variant="secondary"
            onPress={() => router.replace(`/orders/${orderId}`)}
          />
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.cream },
  container: { padding: 16, gap: 14 },
  banner: {
    backgroundColor: theme.colors.warningBg,
    borderWidth: 1,
    borderColor: '#FFD39B',
    borderRadius: theme.radius.md,
    padding: 14,
    gap: 4,
  },
  bannerTitle: { fontFamily: theme.fonts.bold, fontSize: 14, color: '#8A4A00' },
  bannerBody: { fontFamily: theme.fonts.regular, fontSize: 12, color: '#8A4A00', lineHeight: 18 },
  card: {
    backgroundColor: theme.colors.creamLight,
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    borderRadius: theme.radius.lg,
    padding: 20,
    gap: 8,
    alignItems: 'center',
  },
  label: { fontFamily: theme.fonts.semiBold, fontSize: 13, color: theme.colors.brownMuted },
  amount: { fontFamily: theme.fonts.extraBold, fontSize: 32, color: theme.colors.brown },
  meta: { fontFamily: theme.fonts.regular, fontSize: 12, color: theme.colors.brownMuted },
  info: {
    fontFamily: theme.fonts.bold,
    fontSize: 13,
    color: theme.colors.brown,
    textAlign: 'center',
  },
});
