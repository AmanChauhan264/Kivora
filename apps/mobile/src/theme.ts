import { colors } from '@kivora/ui';

export const theme = {
  colors: {
    brown: colors.primaryBrown,
    brownDark: colors.brown.dark,
    brownLight: colors.brown.light,
    brownMuted: colors.brown.muted,
    cream: colors.cream,
    creamLight: colors.creamScale.light,
    creamDark: colors.creamScale.dark,
    blue: colors.babyBlue,
    blueDark: colors.blue.dark,
    blueTint: colors.blue.tint,
    sandBorder: colors.sand.border,
    white: '#FFFFFF',
    success: colors.status.success.DEFAULT,
    successBg: colors.status.success.bg,
    warning: colors.status.warning.DEFAULT,
    warningBg: colors.status.warning.bg,
    danger: colors.status.danger.DEFAULT,
    dangerBg: colors.status.danger.bg,
  },
  fonts: {
    regular: 'BalooBhai2_400Regular',
    medium: 'BalooBhai2_500Medium',
    semiBold: 'BalooBhai2_600SemiBold',
    bold: 'BalooBhai2_700Bold',
    extraBold: 'BalooBhai2_800ExtraBold',
  },
  radius: {
    sm: 10,
    md: 14,
    lg: 20,
    pill: 999,
  },
} as const;
