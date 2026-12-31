import React from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { getStatusTone, humanizeStatus, PRODUCT_IMAGE_FALLBACK } from '@kivora/ui';
import { theme } from '../theme';

export function KButton({
  title,
  onPress,
  variant = 'primary',
  loading = false,
  disabled = false,
  style,
}: {
  title: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'accent' | 'danger';
  loading?: boolean;
  disabled?: boolean;
  style?: ViewStyle;
}) {
  const bg =
    variant === 'primary'
      ? theme.colors.brown
      : variant === 'accent'
        ? theme.colors.blue
        : variant === 'danger'
          ? theme.colors.danger
          : theme.colors.creamLight;
  const fg =
    variant === 'primary' || variant === 'danger' ? theme.colors.creamLight : theme.colors.brown;

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityLabel={title}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: bg,
          borderColor: variant === 'secondary' ? theme.colors.sandBorder : bg,
          opacity: disabled || loading ? 0.5 : pressed ? 0.88 : 1,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} size="small" />
      ) : (
        <Text style={[styles.buttonText, { color: fg }]}>{title}</Text>
      )}
    </Pressable>
  );
}

export const KInput = React.forwardRef<
  TextInput,
  TextInputProps & { label?: string; error?: string }
>(function KInput({ label, error, style, ...props }, ref) {
  return (
    <View style={{ gap: 4 }}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <TextInput
        ref={ref}
        placeholderTextColor={theme.colors.brownMuted}
        {...props}
        style={[styles.input, error ? { borderColor: theme.colors.danger } : null, style]}
      />
      {error ? <Text style={styles.errorText}>{error}</Text> : null}
    </View>
  );
});

export function KBadge({ status, label }: { status: string; label?: string }) {
  const tone = getStatusTone(status);
  const bg =
    tone === 'success'
      ? theme.colors.successBg
      : tone === 'warning'
        ? theme.colors.warningBg
        : tone === 'danger'
          ? theme.colors.dangerBg
          : theme.colors.blueTint;
  const fg =
    tone === 'success'
      ? theme.colors.success
      : tone === 'warning'
        ? theme.colors.warning
        : tone === 'danger'
          ? theme.colors.danger
          : theme.colors.brown;

  return (
    <View style={[styles.badge, { backgroundColor: bg }]}>
      <Text style={[styles.badgeText, { color: fg }]}>{label ?? humanizeStatus(status)}</Text>
    </View>
  );
}

export function KProductImage({
  uri,
  style,
}: {
  uri?: string | null;
  style?: { width?: number | `${number}%`; height?: number; borderRadius?: number };
}) {
  return (
    <Image
      source={{ uri: uri || PRODUCT_IMAGE_FALLBACK }}
      resizeMode="cover"
      style={[
        {
          width: style?.width ?? '100%',
          height: style?.height ?? 140,
          borderRadius: style?.borderRadius ?? theme.radius.md,
          backgroundColor: theme.colors.creamDark,
        },
      ]}
    />
  );
}

export function KEmptyState({
  title,
  message,
  actionTitle,
  onAction,
}: {
  title: string;
  message: string;
  actionTitle?: string;
  onAction?: () => void;
}) {
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyMsg}>{message}</Text>
      {actionTitle && onAction ? (
        <KButton title={actionTitle} onPress={onAction} style={{ marginTop: 12 }} />
      ) : null}
    </View>
  );
}

export function KErrorBox({ message }: { message: string }) {
  return (
    <View style={styles.errorBox}>
      <Text style={styles.errorBoxText}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 46,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  buttonText: {
    fontFamily: theme.fonts.bold,
    fontSize: 15,
  },
  label: {
    fontFamily: theme.fonts.semiBold,
    fontSize: 13,
    color: theme.colors.brown,
  },
  input: {
    minHeight: 46,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    backgroundColor: theme.colors.white,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontFamily: theme.fonts.regular,
    fontSize: 15,
    color: theme.colors.brown,
  },
  errorText: {
    fontFamily: theme.fonts.medium,
    fontSize: 12,
    color: theme.colors.danger,
  },
  badge: {
    alignSelf: 'flex-start',
    borderRadius: theme.radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  badgeText: {
    fontFamily: theme.fonts.bold,
    fontSize: 11,
  },
  empty: {
    backgroundColor: theme.colors.creamLight,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.sandBorder,
    padding: 24,
    alignItems: 'center',
  },
  emptyTitle: {
    fontFamily: theme.fonts.bold,
    fontSize: 18,
    color: theme.colors.brown,
  },
  emptyMsg: {
    fontFamily: theme.fonts.regular,
    fontSize: 14,
    color: theme.colors.brownMuted,
    textAlign: 'center',
    marginTop: 4,
  },
  errorBox: {
    backgroundColor: theme.colors.dangerBg,
    borderColor: '#F8B4B4',
    borderWidth: 1,
    borderRadius: theme.radius.md,
    padding: 12,
  },
  errorBoxText: {
    fontFamily: theme.fonts.medium,
    fontSize: 13,
    color: theme.colors.danger,
  },
});
