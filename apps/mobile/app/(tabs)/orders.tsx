import React from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSelector } from 'react-redux';
import { formatCurrency, formatShortDate } from '@kivora/ui';
import { mobileApi } from '../../src/api';
import { KBadge, KEmptyState, KErrorBox } from '../../src/components/ui';
import type { RootState } from '../../src/store';
import type { OrderRecord } from '../../src/types';
import { theme } from '../../src/theme';

export default function OrdersScreen() {
  const router = useRouter();
  const user = useSelector((s: RootState) => s.auth.user);

  const orders = useQuery({
    queryKey: ['mobile-orders'],
    queryFn: () => mobileApi.get<OrderRecord[]>('/orders?limit=25'),
    enabled: Boolean(user),
  });

  if (!user) {
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        <View style={styles.center}>
          <KEmptyState
            title="Sign in to track orders"
            message="View order status, payments, and delivery tracking."
            actionTitle="Sign In"
            onAction={() => router.push('/auth/login')}
          />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title}>Your Orders</Text>
        {orders.error ? <KErrorBox message={orders.error.message} /> : null}
        {orders.isLoading ? (
          <ActivityIndicator color={theme.colors.brown} style={{ marginTop: 24 }} />
        ) : (orders.data ?? []).length === 0 ? (
          <KEmptyState
            title="No orders yet"
            message="Complete a checkout to see your orders and live tracking."
            actionTitle="Browse Products"
            onAction={() => router.push('/(tabs)/index')}
          />
        ) : (
          (orders.data ?? []).map((ord) => (
            <Pressable
              key={ord.id}
              style={styles.card}
              onPress={() => router.push(`/orders/${ord.id}`)}
            >
              <View style={styles.row}>
                <Text style={styles.orderNum}>{ord.orderNumber}</Text>
                <KBadge status={ord.status} />
              </View>
              <Text style={styles.meta}>
                {formatShortDate(ord.createdAt)} · {ord.sellerOrders.length} store order(s)
              </Text>
              <View style={styles.row}>
                <Text style={styles.total}>{formatCurrency(ord.totalAmount, ord.currency)}</Text>
                <Text style={styles.viewLink}>View Details →</Text>
              </View>
            </Pressable>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.cream },
  center: { flex: 1, justifyContent: 'center', padding: 20 },
  container: { padding: 16, gap: 12, paddingBottom: 32 },
  title: { fontFamily: theme.fonts.extraBold, fontSize: 26, color: theme.colors.brown },
  card: {
    backgroundColor: theme.colors.creamLight,
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    borderRadius: theme.radius.lg,
    padding: 15,
    gap: 6,
  },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  orderNum: { fontFamily: theme.fonts.bold, fontSize: 15, color: theme.colors.brown },
  meta: { fontFamily: theme.fonts.regular, fontSize: 12, color: theme.colors.brownMuted },
  total: { fontFamily: theme.fonts.extraBold, fontSize: 16, color: theme.colors.brown },
  viewLink: { fontFamily: theme.fonts.semiBold, fontSize: 13, color: theme.colors.brown },
});
