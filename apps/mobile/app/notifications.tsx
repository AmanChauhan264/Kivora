import React from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSelector } from 'react-redux';
import { formatDateTime } from '@kivora/ui';
import { mobileApi } from '../src/api';
import type { RootState } from '../src/store';
import type { NotificationRecord } from '../src/types';
import { KButton, KEmptyState, KErrorBox } from '../src/components/ui';
import { theme } from '../src/theme';

export default function MobileNotificationsScreen() {
  const qc = useQueryClient();
  const user = useSelector((s: RootState) => s.auth.user);

  const query = useQuery({
    queryKey: ['mobile-notifications'],
    queryFn: () =>
      mobileApi.get<{ notifications: NotificationRecord[]; unreadCount: number }>(
        '/notifications?limit=30'
      ),
    enabled: Boolean(user),
  });

  const markRead = useMutation({
    mutationFn: (id: string) => mobileApi.patch(`/notifications/${id}/read`, {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['mobile-notifications'] }),
  });

  const markAll = useMutation({
    mutationFn: () => mobileApi.patch('/notifications/read-all', {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['mobile-notifications'] }),
  });

  if (!user) {
    return (
      <View style={styles.center}>
        <KEmptyState title="Sign in required" message="Sign in to view your order notifications." />
      </View>
    );
  }

  const items = query.data?.notifications ?? [];

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.container}>
      {(query.data?.unreadCount ?? 0) > 0 ? (
        <KButton
          title={`Mark All Read (${query.data?.unreadCount})`}
          variant="secondary"
          loading={markAll.isPending}
          onPress={() => markAll.mutate()}
        />
      ) : null}

      {query.error ? <KErrorBox message={query.error.message} /> : null}
      {query.isLoading ? (
        <ActivityIndicator color={theme.colors.brown} style={{ marginTop: 24 }} />
      ) : items.length === 0 ? (
        <KEmptyState title="All caught up" message="Order updates and alerts will appear here." />
      ) : (
        items.map((n) => (
          <Pressable
            key={n.id}
            style={[styles.card, !n.isRead ? styles.unread : null]}
            onPress={() => {
              if (!n.isRead) markRead.mutate(n.id);
            }}
          >
            <Text style={styles.title}>{n.title}</Text>
            <Text style={styles.msg}>{n.message}</Text>
            <Text style={styles.time}>{formatDateTime(n.createdAt)}</Text>
          </Pressable>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.cream },
  center: { flex: 1, justifyContent: 'center', padding: 20, backgroundColor: theme.colors.cream },
  container: { padding: 16, gap: 10, paddingBottom: 32 },
  card: {
    backgroundColor: theme.colors.creamLight,
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    borderRadius: theme.radius.md,
    padding: 14,
    gap: 4,
  },
  unread: { borderColor: theme.colors.blueDark, backgroundColor: theme.colors.blueTint },
  title: { fontFamily: theme.fonts.bold, fontSize: 15, color: theme.colors.brown },
  msg: { fontFamily: theme.fonts.regular, fontSize: 13, color: theme.colors.brownMuted },
  time: { fontFamily: theme.fonts.regular, fontSize: 11, color: theme.colors.brownMuted },
});
