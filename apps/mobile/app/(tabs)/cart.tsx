import React from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSelector } from 'react-redux';
import { formatCurrency } from '@kivora/ui';
import { mobileApi } from '../../src/api';
import { KButton, KEmptyState, KErrorBox, KProductImage } from '../../src/components/ui';
import type { RootState } from '../../src/store';
import type { CartResponse } from '../../src/types';
import { theme } from '../../src/theme';

export default function CartScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const user = useSelector((s: RootState) => s.auth.user);

  const cartQuery = useQuery({
    queryKey: ['mobile-cart'],
    queryFn: () => mobileApi.get<CartResponse>('/cart'),
    enabled: Boolean(user),
  });

  const updateQty = useMutation({
    mutationFn: ({ itemId, quantity }: { itemId: string; quantity: number }) =>
      mobileApi.patch(`/cart/items/${itemId}`, { quantity }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['mobile-cart'] }),
  });

  const removeItem = useMutation({
    mutationFn: (itemId: string) => mobileApi.delete(`/cart/items/${itemId}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['mobile-cart'] }),
  });

  if (!user) {
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        <View style={styles.center}>
          <KEmptyState
            title="Sign in to view your cart"
            message="Your multi-vendor cart is synced securely with your Kivora account."
            actionTitle="Sign In"
            onAction={() => router.push('/auth/login')}
          />
        </View>
      </SafeAreaView>
    );
  }

  const cart = cartQuery.data;

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title}>Your Cart</Text>
        {cartQuery.error ? <KErrorBox message={cartQuery.error.message} /> : null}
        {updateQty.error ? <KErrorBox message={updateQty.error.message} /> : null}

        {cartQuery.isLoading ? (
          <ActivityIndicator color={theme.colors.brown} style={{ marginTop: 24 }} />
        ) : !cart || (cart.vendorGroups ?? []).length === 0 || cart.itemsCount === 0 ? (
          <KEmptyState
            title="Your cart is empty"
            message="Explore handcrafted goods from Kivora stores and add favorites."
            actionTitle="Start Shopping"
            onAction={() => router.push('/(tabs)')}
          />
        ) : (
          <>
            {(cart.vendorGroups ?? []).map((group) => (
              <View key={group.storeId} style={styles.group}>
                <Text style={styles.storeLabel}>{group.storeName}</Text>
                {(group.items ?? []).map((item) => (
                  <View key={item.id} style={styles.row}>
                    <KProductImage
                      uri={item.imageUrl}
                      style={{ width: 68, height: 68, borderRadius: 12 }}
                    />
                    <View style={{ flex: 1, gap: 3 }}>
                      <Text style={styles.itemName} numberOfLines={2}>
                        {item.productName}
                      </Text>
                      <Text style={styles.price}>
                        {formatCurrency(item.unitPrice, cart.currency)}
                      </Text>
                      {!item.isAvailable && item.availabilityIssue ? (
                        <Text style={styles.warnText}>{item.availabilityIssue}</Text>
                      ) : null}
                      <View style={styles.qtyRow}>
                        <Pressable
                          style={styles.qtyBtn}
                          onPress={() =>
                            item.quantity > 1
                              ? updateQty.mutate({ itemId: item.id, quantity: item.quantity - 1 })
                              : removeItem.mutate(item.id)
                          }
                        >
                          <Text style={styles.qtyBtnText}>−</Text>
                        </Pressable>
                        <Text style={styles.qtyVal}>{item.quantity}</Text>
                        <Pressable
                          style={styles.qtyBtn}
                          onPress={() =>
                            updateQty.mutate({ itemId: item.id, quantity: item.quantity + 1 })
                          }
                        >
                          <Text style={styles.qtyBtnText}>+</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => removeItem.mutate(item.id)}
                          style={{ marginLeft: 12 }}
                        >
                          <Text style={styles.removeText}>Remove</Text>
                        </Pressable>
                      </View>
                    </View>
                  </View>
                ))}
              </View>
            ))}

            <View style={styles.summary}>
              <View style={styles.summaryLine}>
                <Text style={styles.summaryLabel}>
                  Estimated Subtotal ({cart.summary.itemsCount} items)
                </Text>
                <Text style={styles.summaryVal}>
                  {formatCurrency(cart.summary.subtotal, cart.currency)}
                </Text>
              </View>
              <Text style={styles.summaryHint}>
                Taxes, shipping, and coupon discounts are calculated authoritatively at checkout.
              </Text>
              <KButton
                title="Proceed to Checkout"
                disabled={cart.hasUnavailableItems}
                onPress={() => router.push('/checkout')}
              />
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.cream },
  center: { flex: 1, justifyContent: 'center', padding: 20 },
  container: { padding: 16, gap: 14, paddingBottom: 32 },
  title: { fontFamily: theme.fonts.extraBold, fontSize: 26, color: theme.colors.brown },
  group: {
    backgroundColor: theme.colors.creamLight,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    padding: 14,
    gap: 12,
  },
  storeLabel: { fontFamily: theme.fonts.bold, fontSize: 15, color: theme.colors.brown },
  row: { flexDirection: 'row', gap: 12 },
  itemName: { fontFamily: theme.fonts.bold, fontSize: 14, color: theme.colors.brown },
  price: { fontFamily: theme.fonts.extraBold, fontSize: 14, color: theme.colors.brown },
  warnText: { fontFamily: theme.fonts.semiBold, fontSize: 11, color: theme.colors.danger },
  qtyRow: { flexDirection: 'row', alignItems: 'center', marginTop: 4 },
  qtyBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: theme.colors.white,
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qtyBtnText: { fontFamily: theme.fonts.bold, fontSize: 16, color: theme.colors.brown },
  qtyVal: {
    fontFamily: theme.fonts.bold,
    fontSize: 14,
    marginHorizontal: 10,
    color: theme.colors.brown,
  },
  removeText: { fontFamily: theme.fonts.semiBold, fontSize: 12, color: theme.colors.danger },
  summary: {
    backgroundColor: theme.colors.creamLight,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    padding: 16,
    gap: 10,
  },
  summaryLine: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  summaryLabel: { fontFamily: theme.fonts.semiBold, fontSize: 14, color: theme.colors.brownMuted },
  summaryVal: { fontFamily: theme.fonts.extraBold, fontSize: 18, color: theme.colors.brown },
  summaryHint: { fontFamily: theme.fonts.regular, fontSize: 12, color: theme.colors.brownMuted },
});
