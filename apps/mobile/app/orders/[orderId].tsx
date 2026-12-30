import React from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatCurrency, formatDateTime } from '@kivora/ui';
import { mobileApi } from '../../src/api';
import type { OrderRecord } from '../../src/types';
import { KBadge, KButton, KErrorBox } from '../../src/components/ui';
import { theme } from '../../src/theme';

export default function OrderDetailScreen() {
  const { orderId } = useLocalSearchParams<{ orderId: string }>();
  const router = useRouter();
  const qc = useQueryClient();

  const orderQuery = useQuery({
    queryKey: ['mobile-order', orderId],
    queryFn: () => mobileApi.get<OrderRecord>(`/orders/${orderId}`),
    enabled: Boolean(orderId),
  });

  const cancelMutation = useMutation({
    mutationFn: () =>
      mobileApi.post(`/orders/${orderId}/cancel`, { reason: 'Cancelled by customer' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['mobile-order', orderId] });
      void qc.invalidateQueries({ queryKey: ['mobile-orders'] });
    },
  });

  const order = orderQuery.data;

  if (orderQuery.isLoading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={theme.colors.brown} />
      </View>
    );
  }
  if (orderQuery.error || !order) {
    return (
      <View style={styles.center}>
        <KErrorBox message={orderQuery.error?.message ?? 'Order not found'} />
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.container}>
      <View style={styles.card}>
        <View style={styles.row}>
          <Text style={styles.title}>{order.orderNumber}</Text>
          <KBadge status={order.status} />
        </View>
        <Text style={styles.muted}>Placed {formatDateTime(order.createdAt)}</Text>
        <Text style={styles.total}>Total: {formatCurrency(order.totalAmount, order.currency)}</Text>
        {order.payment ? (
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <Text style={styles.muted}>Payment:</Text>
            <KBadge status={order.payment.status} />
          </View>
        ) : null}
      </View>

      {order.sellerOrders.map((so) => (
        <View key={so.id} style={styles.card}>
          <View style={styles.row}>
            <Text style={styles.store}>{so.store?.name ?? so.subOrderNumber}</Text>
            <KBadge status={so.status} />
          </View>
          {so.trackingNumber ? (
            <Text style={styles.tracking}>
              Tracking: {so.courierName ? `${so.courierName} · ` : ''}
              {so.trackingNumber}
            </Text>
          ) : null}
          {so.items.map((item) => (
            <Text key={item.id} style={styles.muted}>
              {item.quantity}× {item.productName} ({formatCurrency(item.unitPrice)})
            </Text>
          ))}
        </View>
      ))}

      {cancelMutation.error ? <KErrorBox message={cancelMutation.error.message} /> : null}

      {order.status === 'PENDING_PAYMENT' ? (
        <View style={{ gap: 10 }}>
          <KButton title="Complete Payment" onPress={() => router.push(`/payment/${order.id}`)} />
          <KButton
            title="Cancel Order"
            variant="danger"
            loading={cancelMutation.isPending}
            onPress={() => cancelMutation.mutate()}
          />
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.cream },
  center: { flex: 1, justifyContent: 'center', padding: 20, backgroundColor: theme.colors.cream },
  container: { padding: 16, gap: 12, paddingBottom: 40 },
  card: {
    backgroundColor: theme.colors.creamLight,
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    borderRadius: theme.radius.lg,
    padding: 16,
    gap: 6,
  },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontFamily: theme.fonts.extraBold, fontSize: 18, color: theme.colors.brown },
  store: { fontFamily: theme.fonts.bold, fontSize: 15, color: theme.colors.brown },
  total: {
    fontFamily: theme.fonts.extraBold,
    fontSize: 18,
    color: theme.colors.brown,
    marginTop: 4,
  },
  muted: { fontFamily: theme.fonts.regular, fontSize: 13, color: theme.colors.brownMuted },
  tracking: { fontFamily: theme.fonts.semiBold, fontSize: 13, color: theme.colors.success },
});
