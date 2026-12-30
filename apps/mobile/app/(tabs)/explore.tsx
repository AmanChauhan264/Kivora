import React from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { mobileApi } from '../../src/api';
import { KEmptyState, KErrorBox } from '../../src/components/ui';
import type { Category } from '../../src/types';
import { theme } from '../../src/theme';

export default function ExploreScreen() {
  const router = useRouter();
  const { data, isLoading, error } = useQuery({
    queryKey: ['mobile-categories'],
    queryFn: () => mobileApi.get<Category[]>('/categories', { skipAuth: true }),
  });

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title}>Explore Categories</Text>
        <Pressable style={styles.searchBtn} onPress={() => router.push('/search')}>
          <Ionicons name="search-outline" size={18} color={theme.colors.brownMuted} />
          <Text style={styles.searchText}>Search all products...</Text>
        </Pressable>

        {error ? <KErrorBox message={error.message} /> : null}
        {isLoading ? (
          <ActivityIndicator color={theme.colors.brown} style={{ marginTop: 24 }} />
        ) : null}

        {(data ?? []).length === 0 && !isLoading ? (
          <KEmptyState
            title="No categories yet"
            message="Marketplace categories will appear here."
          />
        ) : (
          <View style={styles.list}>
            {(data ?? []).map((cat) => (
              <Pressable
                key={cat.id}
                style={styles.card}
                onPress={() =>
                  router.push({
                    pathname: '/search',
                    params: { categoryId: cat.id, label: cat.name },
                  })
                }
              >
                <View style={styles.iconWrap}>
                  <Ionicons name="pricetag-outline" size={20} color={theme.colors.brown} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.catName}>{cat.name}</Text>
                  {cat.description ? (
                    <Text style={styles.catDesc} numberOfLines={1}>
                      {cat.description}
                    </Text>
                  ) : null}
                </View>
                <Ionicons name="chevron-forward" size={18} color={theme.colors.brownMuted} />
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.cream },
  container: { padding: 16, gap: 14 },
  title: { fontFamily: theme.fonts.extraBold, fontSize: 26, color: theme.colors.brown },
  searchBtn: {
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
  searchText: { fontFamily: theme.fonts.regular, fontSize: 14, color: theme.colors.brownMuted },
  list: { gap: 10 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: theme.colors.creamLight,
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    borderRadius: theme.radius.md,
    padding: 14,
  },
  iconWrap: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: theme.colors.blueTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  catName: { fontFamily: theme.fonts.bold, fontSize: 16, color: theme.colors.brown },
  catDesc: { fontFamily: theme.fonts.regular, fontSize: 13, color: theme.colors.brownMuted },
});
