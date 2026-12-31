import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSelector } from 'react-redux';
import { formatCurrency } from '@kivora/ui';
import { mobileApi } from '../../src/api';
import { KButton, KErrorBox, KInput, KProductImage } from '../../src/components/ui';
import type { RootState } from '../../src/store';
import type { Product, ReviewRecord } from '../../src/types';
import { theme } from '../../src/theme';

export default function ProductDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const user = useSelector((s: RootState) => s.auth.user);
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');

  const productQuery = useQuery({
    queryKey: ['mobile-product', id],
    queryFn: () => mobileApi.get<Product>(`/products/${id}`, { skipAuth: true }),
    enabled: Boolean(id),
  });

  const reviewsQuery = useQuery({
    queryKey: ['mobile-reviews', id],
    queryFn: () =>
      mobileApi.get<
        | { reviews: ReviewRecord[]; stats?: { averageRating: number; totalReviews: number } }
        | ReviewRecord[]
      >(`/reviews/product/${id}`, { skipAuth: true }),
    enabled: Boolean(id),
  });

  const reviewsList: ReviewRecord[] = Array.isArray(reviewsQuery.data)
    ? reviewsQuery.data
    : (reviewsQuery.data?.reviews ?? []);
  const reviewStats = !Array.isArray(reviewsQuery.data) ? reviewsQuery.data?.stats : undefined;

  const product = productQuery.data;

  useEffect(() => {
    if (product?.variants?.length && !selectedVariantId) {
      setSelectedVariantId(product.variants[0]!.id);
    }
  }, [product, selectedVariantId]);

  const activeVariant =
    product?.variants.find((v) => v.id === selectedVariantId) ?? product?.variants[0];
  const availableStock =
    activeVariant?.inventory?.availableQuantity ??
    Math.max(
      0,
      (activeVariant?.inventory?.quantity ?? 0) - (activeVariant?.inventory?.reservedQuantity ?? 0)
    );

  const addCart = useMutation({
    mutationFn: () => mobileApi.post('/cart/items', { variantId: activeVariant!.id, quantity: 1 }),
    onSuccess: () => {
      setFeedback('Added to your cart.');
      void qc.invalidateQueries({ queryKey: ['mobile-cart'] });
    },
  });

  const submitReview = useMutation({
    mutationFn: () =>
      mobileApi.post(`/reviews/product/${id}`, {
        rating: reviewRating,
        comment: reviewComment.trim() || undefined,
      }),
    onSuccess: () => {
      setReviewComment('');
      void qc.invalidateQueries({ queryKey: ['mobile-reviews', id] });
    },
  });

  if (productQuery.isLoading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={theme.colors.brown} />
      </View>
    );
  }
  if (productQuery.error || !product) {
    return (
      <View style={styles.center}>
        <KErrorBox message={productQuery.error?.message ?? 'Product not found'} />
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.container}>
      <ScrollView horizontal pagingEnabled showsHorizontalScrollIndicator={false}>
        {(product.images.length > 0 ? product.images : [{ id: 'fallback', url: '' }]).map((img) => (
          <View key={img.id} style={{ width: 320, marginRight: 10 }}>
            <KProductImage uri={img.url} style={{ width: 320, height: 260, borderRadius: 18 }} />
          </View>
        ))}
      </ScrollView>

      <Text style={styles.store}>{product.store?.name ?? 'Kivora Studio'}</Text>
      <Text style={styles.title}>{product.name}</Text>
      <Text style={styles.price}>{activeVariant ? formatCurrency(activeVariant.price) : '—'}</Text>
      <Text style={styles.stock}>
        {availableStock > 0 ? `${availableStock} in stock` : 'Out of stock'}
      </Text>

      <Text style={styles.sectionTitle}>Select Variant</Text>
      <View style={styles.variantRow}>
        {product.variants.map((v) => {
          const isSelected = v.id === activeVariant?.id;
          const attrText =
            v.attributes?.map((a) => `${a.attributeName}: ${a.value}`).join(', ') || v.sku;
          return (
            <Pressable
              key={v.id}
              onPress={() => setSelectedVariantId(v.id)}
              style={[styles.variantChip, isSelected ? styles.variantSelected : null]}
            >
              <Text
                style={[styles.variantText, isSelected ? { color: theme.colors.creamLight } : null]}
              >
                {attrText}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {feedback ? <Text style={styles.feedback}>{feedback}</Text> : null}
      {addCart.error ? <KErrorBox message={addCart.error.message} /> : null}

      <KButton
        title={availableStock > 0 ? 'Add to Cart' : 'Unavailable'}
        disabled={!activeVariant || availableStock <= 0}
        loading={addCart.isPending}
        onPress={() => {
          if (!user) {
            router.push('/auth/login');
            return;
          }
          setFeedback(null);
          addCart.mutate();
        }}
      />

      <Text style={styles.sectionTitle}>Description</Text>
      <Text style={styles.desc}>{product.description}</Text>

      <Text style={styles.sectionTitle}>
        Reviews ({reviewStats?.totalReviews ?? reviewsList.length}
        {reviewStats && reviewStats.totalReviews > 0
          ? ` · ${reviewStats.averageRating.toFixed(1)} ★`
          : ''}
        )
      </Text>
      {user ? (
        <View style={styles.reviewBox}>
          <Text style={styles.reviewLabel}>Rate this product: {reviewRating}/5</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {[1, 2, 3, 4, 5].map((star) => (
              <Pressable
                key={star}
                onPress={() => setReviewRating(star)}
                style={[
                  styles.starBtn,
                  star <= reviewRating ? { backgroundColor: theme.colors.blue } : null,
                ]}
              >
                <Text style={{ fontFamily: theme.fonts.bold, color: theme.colors.brown }}>
                  {star}
                </Text>
              </Pressable>
            ))}
          </View>
          <KInput
            placeholder="Share your thoughts (optional)"
            value={reviewComment}
            onChangeText={setReviewComment}
          />
          {submitReview.error ? <KErrorBox message={submitReview.error.message} /> : null}
          <KButton
            title="Submit Review"
            variant="secondary"
            loading={submitReview.isPending}
            onPress={() => submitReview.mutate()}
          />
        </View>
      ) : null}

      {reviewsList.map((r) => (
        <View key={r.id} style={styles.reviewCard}>
          <Text style={styles.reviewAuthor}>
            {r.user?.customerProfile?.firstName ?? 'Customer'} · {r.rating}/5 ★
          </Text>
          {r.comment ? <Text style={styles.desc}>{r.comment}</Text> : null}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.cream },
  center: { flex: 1, justifyContent: 'center', padding: 20, backgroundColor: theme.colors.cream },
  container: { padding: 16, gap: 12, paddingBottom: 40 },
  store: { fontFamily: theme.fonts.semiBold, fontSize: 13, color: theme.colors.brownMuted },
  title: { fontFamily: theme.fonts.extraBold, fontSize: 24, color: theme.colors.brown },
  price: { fontFamily: theme.fonts.extraBold, fontSize: 22, color: theme.colors.brown },
  stock: { fontFamily: theme.fonts.semiBold, fontSize: 13, color: theme.colors.success },
  sectionTitle: {
    fontFamily: theme.fonts.bold,
    fontSize: 17,
    color: theme.colors.brown,
    marginTop: 8,
  },
  desc: {
    fontFamily: theme.fonts.regular,
    fontSize: 14,
    color: theme.colors.brown,
    lineHeight: 21,
  },
  variantRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  variantChip: {
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    backgroundColor: theme.colors.creamLight,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  variantSelected: { backgroundColor: theme.colors.brown, borderColor: theme.colors.brown },
  variantText: { fontFamily: theme.fonts.semiBold, fontSize: 13, color: theme.colors.brown },
  feedback: { fontFamily: theme.fonts.bold, fontSize: 13, color: theme.colors.success },
  reviewBox: {
    backgroundColor: theme.colors.creamLight,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    padding: 14,
    gap: 10,
  },
  reviewLabel: { fontFamily: theme.fonts.bold, fontSize: 13, color: theme.colors.brown },
  starBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: theme.colors.white,
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reviewCard: {
    backgroundColor: theme.colors.creamLight,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    padding: 12,
    gap: 4,
  },
  reviewAuthor: { fontFamily: theme.fonts.bold, fontSize: 13, color: theme.colors.brown },
});
