import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { formatCurrency } from '@kivora/ui';
import { mobileApi } from '../src/api';
import { KEmptyState, KErrorBox, KInput, KProductImage } from '../src/components/ui';
import type { Product } from '../src/types';
import { theme } from '../src/theme';

export default function SearchScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ categoryId?: string; label?: string }>();
  const [rawQuery, setRawQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [sort, setSort] = useState<'newest' | 'price_asc' | 'price_desc'>('newest');
  const [inStockOnly, setInStockOnly] = useState(false);

  useEffect(() => {
    const id = setTimeout(() => setDebouncedQuery(rawQuery.trim()), 350);
    return () => clearTimeout(id);
  }, [rawQuery]);

  const query = useQuery({
    queryKey: ['mobile-search', debouncedQuery, params.categoryId, sort, inStockOnly],
    queryFn: () => {
      const qs = new URLSearchParams({ sort, limit: '24' });
      if (debouncedQuery) qs.set('q', debouncedQuery);
      if (params.categoryId) qs.set('categoryId', params.categoryId);
      if (inStockOnly) qs.set('inStock', 'true');
      return mobileApi.get<Product[]>(`/products?${qs.toString()}`, { skipAuth: true });
    },
  });

  const products = query.data ?? [];

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.container}>
      {params.label ? <Text style={styles.catLabel}>Category: {params.label}</Text> : null}
      <KInput
        placeholder="Search handcrafted products..."
        value={rawQuery}
        onChangeText={setRawQuery}
      />

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 8 }}
      >
        {(
          [
            { key: 'newest', label: 'Newest' },
            { key: 'price_asc', label: 'Price: Low → High' },
            { key: 'price_desc', label: 'Price: High → Low' },
          ] as const
        ).map((opt) => (
          <Pressable
            key={opt.key}
            style={[styles.chip, sort === opt.key ? styles.chipActive : null]}
            onPress={() => setSort(opt.key)}
          >
            <Text style={[styles.chipText, sort === opt.key ? styles.chipTextActive : null]}>
              {opt.label}
            </Text>
          </Pressable>
        ))}
        <Pressable
          style={[styles.chip, inStockOnly ? styles.chipActive : null]}
          onPress={() => setInStockOnly((v) => !v)}
        >
          <Text style={[styles.chipText, inStockOnly ? styles.chipTextActive : null]}>
            In Stock
          </Text>
        </Pressable>
      </ScrollView>

      {query.error ? <KErrorBox message={query.error.message} /> : null}
      {query.isLoading ? (
        <ActivityIndicator color={theme.colors.brown} style={{ marginTop: 24 }} />
      ) : products.length === 0 ? (
        <KEmptyState
          title="No matches found"
          message="Try a different keyword or clear the active filters."
        />
      ) : (
        <View style={styles.grid}>
          {products.map((p) => (
            <Pressable
              key={p.id}
              style={styles.card}
              onPress={() => router.push(`/product/${p.id}`)}
            >
              <KProductImage uri={p.images?.[0]?.url} style={{ height: 130 }} />
              <Text style={styles.store} numberOfLines={1}>
                {p.store?.name ?? 'Kivora'}
              </Text>
              <Text style={styles.name} numberOfLines={2}>
                {p.name}
              </Text>
              <Text style={styles.price}>
                {p.variants?.[0] ? formatCurrency(p.variants[0].price) : '—'}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.cream },
  container: { padding: 16, gap: 12, paddingBottom: 32 },
  catLabel: { fontFamily: theme.fonts.bold, fontSize: 15, color: theme.colors.brown },
  chip: {
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    backgroundColor: theme.colors.creamLight,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  chipActive: { backgroundColor: theme.colors.brown, borderColor: theme.colors.brown },
  chipText: { fontFamily: theme.fonts.semiBold, fontSize: 12, color: theme.colors.brown },
  chipTextActive: { color: theme.colors.creamLight },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  card: {
    width: '48%',
    backgroundColor: theme.colors.creamLight,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    padding: 10,
    gap: 4,
  },
  store: { fontFamily: theme.fonts.medium, fontSize: 11, color: theme.colors.brownMuted },
  name: { fontFamily: theme.fonts.bold, fontSize: 14, color: theme.colors.brown },
  price: { fontFamily: theme.fonts.extraBold, fontSize: 15, color: theme.colors.brown },
});
