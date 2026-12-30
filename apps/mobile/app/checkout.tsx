import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDispatch, useSelector } from 'react-redux';
import { formatCurrency, generateIdempotencyKey } from '@kivora/ui';
import { mobileApi } from '../src/api';
import { resetCheckout, setCouponCode, setSelectedAddressId, type RootState } from '../src/store';
import type { Address, CheckoutPreview, OrderRecord } from '../src/types';
import { KButton, KErrorBox, KInput } from '../src/components/ui';
import { theme } from '../src/theme';

export default function CheckoutScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const dispatch = useDispatch();
  const selectedAddressId = useSelector((s: RootState) => s.checkout.selectedAddressId);
  const couponCode = useSelector((s: RootState) => s.checkout.couponCode);
  const [couponInput, setCouponInput] = useState(couponCode);
  const idempotencyKeyRef = useRef(generateIdempotencyKey('chk'));

  const addresses = useQuery({
    queryKey: ['mobile-addresses'],
    queryFn: () => mobileApi.get<Address[]>('/addresses'),
  });

  useEffect(() => {
    if (!selectedAddressId && addresses.data?.length) {
      const def = addresses.data.find((a) => a.isDefault) ?? addresses.data[0]!;
      dispatch(setSelectedAddressId(def.id));
    }
  }, [addresses.data, selectedAddressId, dispatch]);

  const preview = useQuery({
    queryKey: ['mobile-checkout-preview', selectedAddressId, couponCode],
    queryFn: () =>
      mobileApi.post<CheckoutPreview>('/checkout/preview', {
        shippingAddressId: selectedAddressId,
        ...(couponCode ? { couponCode } : {}),
      }),
    enabled: Boolean(selectedAddressId),
  });

  const placeOrder = useMutation({
    mutationFn: () =>
      mobileApi.post<{ order: OrderRecord }>(
        '/checkout',
        {
          shippingAddressId: selectedAddressId,
          ...(couponCode ? { couponCode } : {}),
        },
        { idempotencyKey: idempotencyKeyRef.current }
      ),
    onSuccess: (res) => {
      idempotencyKeyRef.current = generateIdempotencyKey('chk');
      dispatch(resetCheckout());
      void qc.invalidateQueries({ queryKey: ['mobile-cart'] });
      void qc.invalidateQueries({ queryKey: ['mobile-orders'] });
      router.replace(`/payment/${res.order.id}`);
    },
  });

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.container}>
      <View style={styles.card}>
        <View style={styles.row}>
          <Text style={styles.sectionTitle}>Shipping Address</Text>
          <Pressable onPress={() => router.push('/addresses')}>
            <Text style={styles.link}>Manage</Text>
          </Pressable>
        </View>
        {(addresses.data ?? []).length === 0 ? (
          <KButton
            title="Add Shipping Address"
            variant="secondary"
            onPress={() => router.push('/addresses')}
          />
        ) : (
          (addresses.data ?? []).map((addr) => {
            const active = addr.id === selectedAddressId;
            return (
              <Pressable
                key={addr.id}
                onPress={() => dispatch(setSelectedAddressId(addr.id))}
                style={[styles.addrItem, active ? styles.addrActive : null]}
              >
                <Text style={styles.bold}>{addr.recipientName}</Text>
                <Text style={styles.muted}>
                  {addr.street}, {addr.city}, {addr.state} {addr.postalCode}
                </Text>
              </Pressable>
            );
          })
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Promo Coupon</Text>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <View style={{ flex: 1 }}>
            <KInput
              placeholder="Enter coupon code"
              autoCapitalize="characters"
              value={couponInput}
              onChangeText={setCouponInput}
            />
          </View>
          <KButton
            title="Apply"
            variant="secondary"
            onPress={() => dispatch(setCouponCode(couponInput.trim().toUpperCase()))}
          />
        </View>
      </View>

      {preview.error ? <KErrorBox message={preview.error.message} /> : null}
      {placeOrder.error ? <KErrorBox message={placeOrder.error.message} /> : null}

      {preview.data ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Authoritative Order Summary</Text>
          {preview.data.sellerGroups.map((g) => (
            <View key={g.storeId} style={styles.groupRow}>
              <Text style={styles.bold}>{g.storeName}</Text>
              <Text style={styles.muted}>
                {g.items.length} item(s) · {formatCurrency(g.subtotal)}
              </Text>
            </View>
          ))}
          <View style={styles.line}>
            <Text style={styles.muted}>Subtotal</Text>
            <Text style={styles.bold}>{formatCurrency(preview.data.subtotal)}</Text>
          </View>
          <View style={styles.line}>
            <Text style={styles.muted}>Discount</Text>
            <Text style={{ fontFamily: theme.fonts.bold, color: theme.colors.success }}>
              -{formatCurrency(preview.data.discountAmount)}
            </Text>
          </View>
          <View style={styles.line}>
            <Text style={styles.muted}>Shipping</Text>
            <Text style={styles.bold}>{formatCurrency(preview.data.shippingFee)}</Text>
          </View>
          <View style={styles.line}>
            <Text style={styles.muted}>Tax</Text>
            <Text style={styles.bold}>{formatCurrency(preview.data.taxAmount)}</Text>
          </View>
          <View style={[styles.line, styles.totalLine]}>
            <Text style={styles.totalText}>Total Payable</Text>
            <Text style={styles.totalText}>
              {formatCurrency(preview.data.totalAmount, preview.data.currency)}
            </Text>
          </View>
          <KButton
            title="Place Order & Proceed to Payment"
            loading={placeOrder.isPending}
            disabled={!selectedAddressId}
            onPress={() => placeOrder.mutate()}
          />
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.cream },
  container: { padding: 16, gap: 14, paddingBottom: 40 },
  card: {
    backgroundColor: theme.colors.creamLight,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    padding: 16,
    gap: 10,
  },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sectionTitle: { fontFamily: theme.fonts.bold, fontSize: 17, color: theme.colors.brown },
  link: { fontFamily: theme.fonts.bold, fontSize: 13, color: theme.colors.brown },
  addrItem: {
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    borderRadius: theme.radius.md,
    padding: 12,
    backgroundColor: theme.colors.white,
  },
  addrActive: { borderColor: theme.colors.brown, backgroundColor: theme.colors.blueTint },
  bold: { fontFamily: theme.fonts.bold, fontSize: 14, color: theme.colors.brown },
  muted: { fontFamily: theme.fonts.regular, fontSize: 13, color: theme.colors.brownMuted },
  groupRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.sandBorder,
    paddingBottom: 6,
  },
  line: { flexDirection: 'row', justifyContent: 'space-between' },
  totalLine: {
    borderTopWidth: 1,
    borderTopColor: theme.colors.sandBorder,
    paddingTop: 10,
    marginTop: 4,
  },
  totalText: { fontFamily: theme.fonts.extraBold, fontSize: 18, color: theme.colors.brown },
});
