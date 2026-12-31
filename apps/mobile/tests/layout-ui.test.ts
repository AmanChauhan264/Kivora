import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const mobileRoot = resolve(__dirname, '..');

describe('Customer Mobile blank-screen & UI regression guards', () => {
  it('handles font loading errors and wraps RootLayout in an ErrorBoundary', () => {
    const layoutSrc = readFileSync(resolve(mobileRoot, 'app/_layout.tsx'), 'utf8');
    expect(layoutSrc).toContain('RootErrorBoundary');
    expect(layoutSrc).toContain('componentDidCatch');
    expect(layoutSrc).toContain('fontError');
    expect(layoutSrc).toContain('if (!fontsLoaded && !fontError)');
    expect(layoutSrc).toContain('Loading Kivora');
  });

  it('forwards ref in KInput and merges custom style after base style', () => {
    const uiSrc = readFileSync(resolve(mobileRoot, 'src/components/ui.tsx'), 'utf8');
    expect(uiSrc).toContain('export const KInput = React.forwardRef');
    const propsIdx = uiSrc.indexOf('{...props}');
    const styleIdx = uiSrc.indexOf('style={[styles.input,');
    expect(propsIdx).toBeGreaterThan(-1);
    expect(styleIdx).toBeGreaterThan(propsIdx);
  });

  it('does not navigate to /(tabs)/index which can fail in Expo Router v4 web', () => {
    for (const rel of ['app/auth/login.tsx', 'app/auth/register.tsx', 'app/(tabs)/cart.tsx', 'app/(tabs)/orders.tsx']) {
      const src = readFileSync(resolve(mobileRoot, rel), 'utf8');
      expect(src).not.toContain("/(tabs)/index");
    }
  });

  it('safely unwraps nested /auth/me { user }, /reviews/product/:id { reviews }, and /cart vendorGroups', () => {
    const layoutSrc = readFileSync(resolve(mobileRoot, 'app/_layout.tsx'), 'utf8');
    expect(layoutSrc).toContain('meRes.user');
    const productSrc = readFileSync(resolve(mobileRoot, 'app/product/[id].tsx'), 'utf8');
    expect(productSrc).toContain('reviewsQuery.data?.reviews');
    expect(productSrc).toContain('Array.isArray(reviewsQuery.data)');
    const cartSrc = readFileSync(resolve(mobileRoot, 'app/(tabs)/cart.tsx'), 'utf8');
    expect(cartSrc).toContain('cart.vendorGroups');
    expect(cartSrc).toContain('cart.summary.subtotal');
    expect(cartSrc).not.toContain('cart.items.length');
  });
});
