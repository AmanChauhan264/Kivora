import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useDispatch, useSelector } from 'react-redux';
import { useQueryClient } from '@tanstack/react-query';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { mobileApi, setMobileAccessToken } from '../../src/api';
import { saveRefreshToken } from '../../src/storage';
import { setUser, type RootState } from '../../src/store';
import { KButton } from '../../src/components/ui';
import { theme } from '../../src/theme';

export default function ProfileScreen() {
  const router = useRouter();
  const dispatch = useDispatch();
  const qc = useQueryClient();
  const user = useSelector((s: RootState) => s.auth.user);

  const handleLogout = async () => {
    try {
      await mobileApi.post('/auth/logout', {});
    } catch {
      // Ignore network errors on logout
    } finally {
      setMobileAccessToken(null);
      await saveRefreshToken(null);
      dispatch(setUser(null));
      qc.clear();
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title}>Profile</Text>

        {!user ? (
          <View style={styles.card}>
            <Text style={styles.welcomeTitle}>Welcome to Kivora</Text>
            <Text style={styles.sub}>
              Sign in to manage addresses, track multi-vendor orders, and leave reviews.
            </Text>
            <KButton
              title="Sign In"
              onPress={() => router.push('/auth/login')}
              style={{ marginTop: 8 }}
            />
            <KButton
              title="Create Account"
              variant="secondary"
              onPress={() => router.push('/auth/register')}
            />
          </View>
        ) : (
          <>
            <View style={styles.card}>
              <Text style={styles.userName}>
                {user.customerProfile
                  ? `${user.customerProfile.firstName} ${user.customerProfile.lastName}`.trim()
                  : user.email}
              </Text>
              <Text style={styles.sub}>{user.email}</Text>
            </View>

            <View style={styles.menu}>
              {[
                {
                  label: 'Shipping Addresses',
                  icon: 'location-outline' as const,
                  path: '/addresses' as const,
                },
                {
                  label: 'Your Orders',
                  icon: 'receipt-outline' as const,
                  path: '/(tabs)/orders' as const,
                },
                {
                  label: 'Notifications',
                  icon: 'notifications-outline' as const,
                  path: '/notifications' as const,
                },
              ].map((item) => (
                <Pressable
                  key={item.path}
                  style={styles.menuRow}
                  onPress={() => router.push(item.path)}
                >
                  <Ionicons name={item.icon} size={20} color={theme.colors.brown} />
                  <Text style={styles.menuText}>{item.label}</Text>
                  <Ionicons name="chevron-forward" size={18} color={theme.colors.brownMuted} />
                </Pressable>
              ))}
            </View>

            <KButton title="Sign Out" variant="danger" onPress={handleLogout} />
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.cream },
  container: { padding: 16, gap: 16 },
  title: { fontFamily: theme.fonts.extraBold, fontSize: 26, color: theme.colors.brown },
  card: {
    backgroundColor: theme.colors.creamLight,
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    borderRadius: theme.radius.lg,
    padding: 18,
    gap: 8,
  },
  welcomeTitle: { fontFamily: theme.fonts.bold, fontSize: 20, color: theme.colors.brown },
  userName: { fontFamily: theme.fonts.bold, fontSize: 20, color: theme.colors.brown },
  sub: { fontFamily: theme.fonts.regular, fontSize: 14, color: theme.colors.brownMuted },
  menu: {
    backgroundColor: theme.colors.creamLight,
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    borderRadius: theme.radius.lg,
    overflow: 'hidden',
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.sandBorder,
  },
  menuText: { flex: 1, fontFamily: theme.fonts.semiBold, fontSize: 15, color: theme.colors.brown },
});
