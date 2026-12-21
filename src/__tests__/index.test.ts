// The package entry point: plugin registration, lazy web fallback and type re-exports.
// Run with `npm test` (the type assertions are checked by `npm run typecheck`).
import type * as CapacitorCore from '@capacitor/core';
import { registerPlugin } from '@capacitor/core';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import type * as definitions from '../definitions';
import type * as entry from '../index';
import { ShopifyCheckoutKit } from '../index';

vi.mock('@capacitor/core', async (importOriginal) => {
  const actual = await importOriginal<typeof CapacitorCore>();
  return { ...actual, registerPlugin: vi.fn(actual.registerPlugin) };
});

describe('index', () => {
  it('registers the plugin once under the native name with a web implementation', () => {
    expect(registerPlugin).toHaveBeenCalledExactlyOnceWith('ShopifyCheckoutKit', { web: expect.any(Function) });
    expect(ShopifyCheckoutKit).toBe(vi.mocked(registerPlugin).mock.results[0].value);
  });

  it('loads the web fallback lazily', async () => {
    await expect(ShopifyCheckoutKit.getConfiguration()).resolves.toMatchObject({ sdkVersion: 'web' });
  });

  // Checked by `npm run typecheck`.
  it('re-exports the public types', () => {
    expectTypeOf<entry.ShopifyCheckoutKitPlugin>().toEqualTypeOf<definitions.ShopifyCheckoutKitPlugin>();
    expectTypeOf<entry.ConfigureOptions>().toEqualTypeOf<definitions.ConfigureOptions>();
    expectTypeOf<entry.CheckoutConfiguration>().toEqualTypeOf<definitions.CheckoutConfiguration>();
    expectTypeOf<entry.CheckoutAppearance>().toEqualTypeOf<definitions.CheckoutAppearance>();
    expectTypeOf<entry.PresentOptions>().toEqualTypeOf<definitions.PresentOptions>();
    expectTypeOf<entry.PresentResult>().toEqualTypeOf<definitions.PresentResult>();
    expectTypeOf<entry.CheckoutEvent>().toEqualTypeOf<definitions.CheckoutEvent>();
    expectTypeOf<entry.CheckoutFailEvent>().toEqualTypeOf<definitions.CheckoutFailEvent>();
    expectTypeOf<entry.PreloadStateChangeEvent>().toEqualTypeOf<definitions.PreloadStateChangeEvent>();
    expectTypeOf<entry.ShopifyCheckoutKitEventName>().toEqualTypeOf<definitions.ShopifyCheckoutKitEventName>();
  });

  // Checked by `npm run typecheck`.
  it('types registerDevice: tokens and platform in, { ok: true } out, documented reject codes', () => {
    expectTypeOf<
      Parameters<entry.ShopifyCheckoutKitPlugin['registerDevice']>[0]
    >().toEqualTypeOf<definitions.RegisterDeviceOptions>();
    expectTypeOf<definitions.RegisterDeviceOptions['platform']>().toEqualTypeOf<'ios' | 'android'>();
    expectTypeOf<definitions.RegisterDeviceOptions['pushToken']>().toEqualTypeOf<string>();
    expectTypeOf<definitions.RegisterDeviceOptions['liveActivityToken']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<definitions.RegisterDeviceOptions['unregisterKey']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<ReturnType<entry.ShopifyCheckoutKitPlugin['registerDevice']>>().toEqualTypeOf<
      Promise<definitions.RegisterDeviceResult>
    >();
    expectTypeOf<definitions.RegisterDeviceResult>().toEqualTypeOf<{ ok: true }>();
    expectTypeOf<
      'UNAUTHORIZED' | 'SERVER_ERROR' | 'NETWORK_ERROR' | 'INVALID_ARGUMENT' | 'NOT_SIGNED_IN'
    >().toExtend<definitions.RegisterDeviceRejectCode>();
  });
});
