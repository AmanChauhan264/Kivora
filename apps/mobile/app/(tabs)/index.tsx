import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useSelector } from 'react-redux';
import { formatCurrency } from '@kivora/ui';
import { mobileApi } from '../../src/api';
import { KEmptyState, KErrorBox, KProductImage } from '../../src/components/ui';
import type { RootState } from '../../src/store';
import type { Category, Product } from '../../src/types';
import { theme } from '../../src/theme';

export default function HomeScreen() {
  const router = useRouter();
  const user = useSelector((s: RootState) => s.auth.user);

  const categories = useQuery({
    queryKey: ['mobile-categories'],
    queryFn: () => mobileApi.get<Category[]>('/categories', { skipAuth: true }),
  });

  const products = useQuery({
    queryKey: ['mobile-home-products'],
    queryFn: () => mobileApi.get<Product[]>('/products?sort=newest&limit=12', { skipAuth: true }),
  });

  const isRefreshing = categories.isRefetching || products.isRefetching;

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.container}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => {
              void categories.refetch();
              void products.refetch();
            }}
            tintColor={theme.colors.brown}
          />
        }
      >
        {/* Header */}
        <View style={styles.header}>
          <View>
            <Text style={styles.brand}>Kivora</Text>
            <Text style={styles.greeting}>
              {user?.customerProfile?.firstName
                ? `Welcome back, ${user.customerProfile.firstName}`
                : 'Handcrafted multi-vendor finds'}
            </Text>
          </View>
          <View style={styles.headerActions}>
            <Pressable
              onPress={() => router.push('/notifications')}
              style={styles.iconBtn}
              accessibilityLabel="Notifications"
            >
              <Ionicons name="notifications-outline" size={20} color={theme.colors.brown} />
            </Pressable>
            <Pressable
              onPress={() => router.push('/(tabs)/cart')}
              style={styles.iconBtn}
              accessibilityLabel="Cart"
            >
              <Ionicons name="bag-outline" size={20} color={theme.colors.brown} />
            </Pressable>
          </View>
        </View>

        {/* Search Trigger */}
        <Pressable style={styles.searchBar} onPress={() => router.push('/search')}>
          <Ionicons name="search-outline" size={18} color={theme.colors.brownMuted} />
          <Text style={styles.searchPlaceholder}>Search ceramics, apparel, decor...</Text>
        </Pressable>

        {/* Hero Banner */}
        <View style={styles.hero}>
          <Text style={styles.heroEyebrow}>CURATED MARKETPLACE</Text>
          <Text style={styles.heroTitle}>Discover independent makers & studios.</Text>
          <Pressable style={styles.heroBtn} onPress={() => router.push('/(tabs)/explore')}>
            <Text style={styles.heroBtnText}>Explore Collection</Text>
          </Pressable>
        </View>

        {/* Categories */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Categories</Text>
          <Pressable onPress={() => router.push('/(tabs)/explore')}>
            <Text style={styles.seeAll}>See all</Text>
          </Pressable>
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 10 }}
        >
          {(categories.data ?? []).map((cat) => (
            <Pressable
              key={cat.id}
              style={styles.categoryChip}
              onPress={() =>
                router.push({
                  pathname: '/search',
                  params: { categoryId: cat.id, label: cat.name },
                })
              }
            >
              <Text style={styles.categoryChipText}>{cat.name}</Text>
            </Pressable>
          ))}
        </ScrollView>

        {/* New Arrivals */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>New Arrivals</Text>
          <Pressable onPress={() => router.push('/search')}>
            <Text style={styles.seeAll}>View all</Text>
          </Pressable>
        </View>

        {products.error ? <KErrorBox message={products.error.message} /> : null}

        {products.isLoading ? (
          <ActivityIndicator color={theme.colors.brown} style={{ marginVertical: 24 }} />
        ) : (products.data ?? []).length === 0 ? (
          <KEmptyState
            title="No products yet"
            message="Once sellers publish active listings, they'll appear here."
          />
        ) : (
          <View style={styles.grid}>
            {(products.data ?? []).map((p) => {
              const firstVar = p.variants?.[0];
              const price = firstVar ? formatCurrency(firstVar.price) : '—';
              return (
                <Pressable
                  key={p.id}
                  style={styles.card}
                  onPress={() => router.push(`/product/${p.id}`)}
                >
                  <KProductImage uri={p.images?.[0]?.url} style={{ height: 132 }} />
                  <Text style={styles.storeName} numberOfLines={1}>
                    {p.store?.name ?? 'Kivora Studio'}
                  </Text>
                  <Text style={styles.productName} numberOfLines={2}>
                    {p.name}
                  </Text>
                  <Text style={styles.price}>{price}</Text>
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.cream },
  container: { padding: 16, paddingBottom: 32, gap: 16 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  brand: {
    fontFamily: theme.fonts.extraBold,
    fontSize: 28,
    color: theme.colors.brown,
    lineHeight: 32,
  },
  greeting: { fontFamily: theme.fonts.regular, fontSize: 13, color: theme.colors.brownMuted },
  headerActions: { flexDirection: 'row', gap: 8 },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: theme.colors.creamLight,
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: theme.colors.white,
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    borderRadius: theme.radius.md,
    paddingHorizontal: 14,
    height: 46,
  },
  searchPlaceholder: {
    fontFamily: theme.fonts.regular,
    fontSize: 14,
    color: theme.colors.brownMuted,
  },
  hero: {
    backgroundColor: theme.colors.brown,
    borderRadius: theme.radius.lg,
    padding: 20,
    gap: 8,
  },
  heroEyebrow: {
    fontFamily: theme.fonts.bold,
    fontSize: 11,
    color: theme.colors.blue,
    letterSpacing: 1,
  },
  heroTitle: {
    fontFamily: theme.fonts.extraBold,
    fontSize: 22,
    color: theme.colors.creamLight,
    lineHeight: 28,
  },
  heroBtn: {
    alignSelf: 'flex-start',
    marginTop: 4,
    backgroundColor: theme.colors.blue,
    borderRadius: theme.radius.pill,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  heroBtnText: { fontFamily: theme.fonts.bold, fontSize: 13, color: theme.colors.brown },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sectionTitle: { fontFamily: theme.fonts.bold, fontSize: 19, color: theme.colors.brown },
  seeAll: { fontFamily: theme.fonts.semiBold, fontSize: 13, color: theme.colors.brownMuted },
  categoryChip: {
    backgroundColor: theme.colors.creamLight,
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    borderRadius: theme.radius.pill,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  categoryChipText: { fontFamily: theme.fonts.semiBold, fontSize: 13, color: theme.colors.brown },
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
  storeName: {
    fontFamily: theme.fonts.medium,
    fontSize: 11,
    color: theme.colors.brownMuted,
    marginTop: 4,
  },
  productName: {
    fontFamily: theme.fonts.bold,
    fontSize: 14,
    color: theme.colors.brown,
    lineHeight: 18,
  },
  price: {
    fontFamily: theme.fonts.extraBold,
    fontSize: 15,
    color: theme.colors.brown,
    marginTop: 2,
  },
});
