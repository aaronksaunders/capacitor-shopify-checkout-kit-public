---
title: "Present Checkout"
description: "Show Shopify checkout in a native sheet."
---

Do the setup once when your app starts: configure the plugin and add your listeners. Then call `present` from your checkout button. Do not add listeners inside a component that renders more than once, or every event reaches your code several times.

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

/** Configures the plugin and adds the listeners. Runs once, after the window `load` event. */
export async function initCheckout(): Promise<void> {
  await ShopifyCheckoutKit.configure({ title: 'Checkout' });
  await ShopifyCheckoutKit.addListener('checkoutComplete', ({ checkout }) => {
    console.log('Order created', checkout.order?.id);
  });
  await ShopifyCheckoutKit.addListener('checkoutDismiss', () => {
    console.log('Checkout closed');
  });
}

/** Call from your checkout button. */
export async function openCheckout(checkoutUrl: string): Promise<void> {
  const { presented } = await ShopifyCheckoutKit.present({ url: checkoutUrl });
  if (!presented) {
    // A checkout is already open or still closing. Nothing new was shown.
  }
}

// Wait for `load` before adding listeners (see the next section for why).
if (document.readyState === 'complete') void initCheckout();
else window.addEventListener('load', () => void initCheckout(), { once: true });
```

`present` resolves as soon as the sheet starts to open. It does not wait for the buyer. Follow the rest through events.

`addListener` returns a handle. Call `handle.remove()` when you no longer need a listener, or `ShopifyCheckoutKit.removeAllListeners()` to remove them all.

## Add Listeners After the Page Has Loaded

On Android, Capacitor's bridge removes every plugin's listeners when the page starts loading: `BridgeWebViewClient.onPageStarted` calls `Bridge.reset()`, which calls `removeAllListeners()` on every plugin since [ionic-team/capacitor#7962](https://github.com/ionic-team/capacitor/pull/7962). `onPageStarted` can arrive after your early scripts have already called `addListener`. Then all listeners are gone, no checkout event reaches your code, and Logcat shows `No listeners found for event checkoutDismiss`.

We saw this in about 1 in 5 Android runs, on an API 33 emulator with Android System WebView 109. It affects every Capacitor plugin and is not fixed in this one. Use one of these two patterns.

Add listeners after the window `load` event:

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

/** Adds the app's listeners. */
async function start(): Promise<void> {
  await ShopifyCheckoutKit.addListener('checkoutDismiss', () => console.log('Checkout closed'));
}

// Wait for `load`, so Android's bridge reset cannot drop the listeners.
if (document.readyState === 'complete') {
  void start();
} else {
  window.addEventListener('load', () => void start(), { once: true });
}
```

Or add listeners right before `present()` and remove them after `checkoutDismiss`:

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';
import type { PluginListenerHandle } from '@capacitor/core';

/** Presents checkout with listeners that live only as long as this checkout. */
export async function presentWithListeners(checkoutUrl: string): Promise<void> {
  const handles: PluginListenerHandle[] = [];
  const removeAll = async (): Promise<void> => {
    await Promise.all(handles.splice(0).map((handle) => handle.remove()));
  };
  handles.push(
    await ShopifyCheckoutKit.addListener('checkoutComplete', ({ checkout }) => {
      console.log('Order created', checkout.order);
    }),
    await ShopifyCheckoutKit.addListener('checkoutDismiss', () => void removeAll()),
  );
  try {
    const { presented } = await ShopifyCheckoutKit.present({ url: checkoutUrl });
    if (!presented) await removeAll(); // no new checkout, so no dismiss will come for these
  } catch (error) {
    await removeAll();
    throw error;
  }
}
```

Prefer the first pattern. The second one has two traps:

- Any `checkoutDismiss` removes these listeners, including one from an earlier checkout that is still closing. Use it only when no other code presents checkout.
- On iOS, if an earlier checkout disappeared without being reported closed, `present` first emits that checkout's `checkoutDismiss`. That runs `removeAll()` before the new checkout opens, so the new checkout has no listeners.

## In a Framework App (React, Angular, Vue)

In a framework app, components mount, unmount and (in React's StrictMode) run their effects twice, and code in an Angular initializer or root constructor usually runs before the window `load` event. So do not add plugin listeners in components. Set the plugin up once, after `load`, and let components subscribe.

The plugin ships this setup as `capacitor-shopify-checkout-kit/events`, so you do not have to write it:

```ts
import { initCheckout, onCheckoutOutcome, openCheckout } from 'capacitor-shopify-checkout-kit/events';

// At startup. Safe to call any number of times; do not await it here.
void initCheckout({ title: 'Checkout' });

// In a component. The return value unsubscribes.
const unsubscribe = onCheckoutOutcome((outcome) => {
  if (outcome.type === 'complete') console.log('Order created', outcome.event.checkout.order);
  if (outcome.type === 'fail') console.warn('Checkout failed', outcome.event.error.code);
  if (outcome.type === 'dismiss') console.log('Checkout closed');
});

// From your checkout button.
export async function onCheckoutTapped(checkoutUrl: string): Promise<boolean> {
  return openCheckout(checkoutUrl);
}

// When the component goes away.
unsubscribe();
```

What it does for you:

- **`initCheckout(options)`** waits for the window `load` event, calls `configure(options)`, then adds the `checkoutComplete`, `checkoutFail`, `checkoutDismiss` and `preloadStateChange` listeners, exactly once per app run. Every call returns the same promise, which resolves with the configuration (including `sdkVersion`); options passed to later calls are ignored. If `configure` or an `addListener` call rejects, the listeners already added are removed and the next call sets up again, so a retry never adds a listener twice.
- **`onCheckoutOutcome(fn)`** calls `fn` with `{ type: 'complete', event }`, `{ type: 'fail', event }` or `{ type: 'dismiss' }`, and returns the function that unsubscribes. Every subscriber hears every outcome; one that throws is logged and does not stop the others. A `dismiss` follows every checkout that opened, including one that completed or failed.
- **`onPreloadStateChange(fn)`** does the same for `preloadStateChange` events.
- **`openCheckout(checkoutUrl)`** awaits `initCheckout`, then calls `present` and resolves with `presented`. A tap that comes before `load` still waits for the listeners. If setup has not started, it starts it with the options of your last `initCheckout` call.

Use either this helper or your own `addListener` calls for these four events, not both: the helper does not know about listeners you add, and `removeAllListeners()` also removes the helper's, after which it hears nothing until the app restarts. Other events (`checkoutStart`, `checkoutLinkClick`, `geolocationRequest` and so on) you add yourself, after `load`, as described above.

Where to call it:

- **React:** call `void initCheckout(options)` in `main.tsx`, before `createRoot(...).render(...)`. In a component, subscribe with `useEffect(() => onCheckoutOutcome(handleOutcome), [])`. The returned function is the effect's cleanup, so StrictMode's double run leaves exactly one subscription.
- **Angular:** call `void initCheckout(options)` from `main.ts` or in `provideAppInitializer(() => { void initCheckout(options); })`. Do not `await` it there, because that would hold the first render until `load`. In a component, keep the function `onCheckoutOutcome` returns and call it in `ngOnDestroy`. Outcomes arrive outside Angular's zone in zone-based apps, so update state with signals or wrap the update in `NgZone.run`.
- **Vue:** call `void initCheckout(options)` in `main.ts` before `app.mount()`. In a component, call `onCheckoutOutcome` in `onMounted` and its returned function in `onUnmounted`.

Each component below is a checkout button that takes your cart's `checkoutUrl`. They assume you already call `initCheckout(options)` at startup, as above.

Every subscriber hears every outcome, so each button remembers whether it opened the checkout and ignores the rest. `openCheckout` resolves `false` while a checkout is open or closing; on Android it also does so after a checkout disappeared without being reported closed, until you call `ShopifyCheckoutKit.dismiss()`. The messages are placeholders: show your own wording, not the plugin's diagnostic `error.message`.

They were compiled with React 19, Vue 3.5 and Angular 21, not run on a device.

### React

`CheckoutButton.tsx`:

```tsx
import { useEffect, useRef, useState } from 'react';
import { onCheckoutOutcome, openCheckout } from 'capacitor-shopify-checkout-kit/events';

/** A button that opens checkout and shows how it ended. */
export function CheckoutButton({ checkoutUrl }: { checkoutUrl: string }) {
  const [message, setMessage] = useState('');
  // Whether the open checkout is the one this button opened.
  const opened = useRef(false);

  // `onCheckoutOutcome` returns its unsubscribe function, which React runs as the cleanup.
  useEffect(
    () =>
      onCheckoutOutcome((outcome) => {
        if (!opened.current) return;
        // `dismiss` also follows `complete`, so it must not overwrite the message.
        if (outcome.type === 'complete') setMessage('Thanks for your order.');
        if (outcome.type === 'fail') setMessage('Checkout failed. Please try again.');
        if (outcome.type === 'dismiss') opened.current = false;
      }),
    [],
  );

  /** Opens checkout and says so if it cannot. */
  async function handleClick() {
    setMessage('');
    try {
      if (await openCheckout(checkoutUrl)) opened.current = true;
      else setMessage('Checkout is already open.');
    } catch (error) {
      console.error(error);
      setMessage('Checkout could not be opened.');
    }
  }

  return (
    <>
      <button type="button" onClick={handleClick}>
        Checkout
      </button>
      <p>{message}</p>
    </>
  );
}
```

### Vue

`CheckoutButton.vue`:

```vue
<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { onCheckoutOutcome, openCheckout } from 'capacitor-shopify-checkout-kit/events';

/** `checkoutUrl` is the `checkoutUrl` of a Storefront API cart. */
const props = defineProps<{ checkoutUrl: string }>();
const message = ref('');
let unsubscribe: (() => void) | undefined;
/** Whether the open checkout is the one this button opened. */
let opened = false;

onMounted(() => {
  unsubscribe = onCheckoutOutcome((outcome) => {
    if (!opened) return;
    // `dismiss` also follows `complete`, so it must not overwrite the message.
    if (outcome.type === 'complete') message.value = 'Thanks for your order.';
    if (outcome.type === 'fail') message.value = 'Checkout failed. Please try again.';
    if (outcome.type === 'dismiss') opened = false;
  });
});
onUnmounted(() => unsubscribe?.());

/** Opens checkout and says so if it cannot. */
async function handleClick() {
  message.value = '';
  try {
    if (await openCheckout(props.checkoutUrl)) opened = true;
    else message.value = 'Checkout is already open.';
  } catch (error) {
    console.error(error);
    message.value = 'Checkout could not be opened.';
  }
}
</script>

<template>
  <div>
    <button type="button" @click="handleClick">Checkout</button>
    <p>{{ message }}</p>
  </div>
</template>
```

### Angular

`checkout-button.component.ts`, for Angular 19 or later. Use it as `<app-checkout-button [checkoutUrl]="cartCheckoutUrl" />`, with `CheckoutButtonComponent` in the parent's `imports`:

```typescript
import { Component, OnDestroy, input, signal } from '@angular/core';
import { onCheckoutOutcome, openCheckout } from 'capacitor-shopify-checkout-kit/events';

/** A button that opens checkout and shows how it ended. */
@Component({
  selector: 'app-checkout-button',
  template: `
    <button type="button" (click)="handleClick()">Checkout</button>
    <p>{{ message() }}</p>
  `,
})
export class CheckoutButtonComponent implements OnDestroy {
  /** The `checkoutUrl` of a Storefront API cart. */
  readonly checkoutUrl = input.required<string>();
  /** A signal, so the view updates although outcomes arrive outside Angular's zone. */
  readonly message = signal('');

  /** Whether the open checkout is the one this button opened. */
  private opened = false;

  /** Removes this component's subscription. */
  private readonly unsubscribe = onCheckoutOutcome((outcome) => {
    if (!this.opened) return;
    // `dismiss` also follows `complete`, so it must not overwrite the message.
    if (outcome.type === 'complete') this.message.set('Thanks for your order.');
    if (outcome.type === 'fail') this.message.set('Checkout failed. Please try again.');
    if (outcome.type === 'dismiss') this.opened = false;
  });

  /** Opens checkout and says so if it cannot. */
  async handleClick(): Promise<void> {
    this.message.set('');
    try {
      if (await openCheckout(this.checkoutUrl())) this.opened = true;
      else this.message.set('Checkout is already open.');
    } catch (error) {
      console.error(error);
      this.message.set('Checkout could not be opened.');
    }
  }

  /** Stops listening when the component goes away. */
  ngOnDestroy(): void {
    this.unsubscribe();
  }
}
```
