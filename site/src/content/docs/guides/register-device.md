---
title: "Register a Device"
description: "Send a device's push tokens to your own server as the signed-in customer."
---

> Added in 0.3.0. It is unit tested on iOS and Android, and has not yet been run on a device against a real server (see [Test coverage](/guides/testing/#test-coverage)).
>
> The `unregisterKey` option was added in 0.3.1.

`registerDevice` sends this device's push tokens to a server you run, so the server can push to the signed-in customer (order updates, Live Activities). The plugin makes the request itself, from native code:

```http
POST <serverUrl>/devices
Authorization: Bearer <the signed-in customer's Customer Account access token>
Content-Type: application/json

{ "platform": "ios" | "android", "pushToken": "...", "liveActivityToken": "...", "pushToStartToken": "...", "appVersion": "...", "unregisterKey": "..." }
```

`liveActivityToken`, `pushToStartToken`, `appVersion` and `unregisterKey` are left out when you do not pass them. `unregisterKey` is a secret your app makes up and keeps, for a server that requires it to remove a device without the customer's token. The server answers HTTP 200 to accept; anything else rejects.

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';
import type { RegisterDeviceRejectCode } from 'capacitor-shopify-checkout-kit';

/** Registers this device after sign-in, and again whenever the push token changes. */
export async function registerThisDevice(pushToken: string): Promise<boolean> {
  try {
    await ShopifyCheckoutKit.registerDevice({
      serverUrl: 'https://app.example.com',
      pushToken,
      platform: 'ios',
      appVersion: '1.0.0',
    });
    return true;
  } catch (error) {
    const code = (error as { code?: RegisterDeviceRejectCode }).code;
    if (code === 'NOT_SIGNED_IN' || code === 'UNAUTHORIZED') return false; // sign in again, then retry
    throw error;
  }
}
```

First list your server in the app's `capacitor.config.ts`; this is read only by native code:

```ts
const config = {
  plugins: { ShopifyCheckoutKit: { deviceServerOrigins: ['https://app.example.com'] } },
};
export default config;
```

Why the plugin sends it and not your JavaScript: the plugin keeps the Customer Account tokens out of JavaScript on purpose. `registerDevice` reads the access token from the plugin's own session, refreshes it when needed (once more if your server answers 401), and puts it in the header natively. Your app passes only the push tokens. The token is never logged, never put in a rejection message and not sent on a redirect (a 3xx is a `SERVER_ERROR`). The `serverUrl` must match an origin (scheme, host, port) from `deviceServerOrigins` exactly: a script injected into your web view can call `registerDevice`, but with any other `serverUrl` it only gets `FORBIDDEN_SERVER`, and the token is not read or sent. What this does not stop: such a script can still make your own server register a device for the signed-in customer (calling with your real `serverUrl`), so your server must not trust the request body (see below). It also does not protect a `deviceServerOrigins` entry you list for a server you do not control.

**Your server receives the customer's full Customer Account API access token.** With the default scopes it can read and change that customer's account, so use it only to identify the customer, and do not log or store it.

**Signing out does not unregister the device.** The plugin has no unregister call, and `signOutCustomer` tells your server nothing. Remove the device from your server before you sign out, or it keeps receiving that customer's notifications. Your app has no access token to send with that request, only the push token. On the server, key registrations on the push token, so that a device belongs to one customer at a time and a later `registerDevice` moves it. A session that expires leaves the device registered too.

On your server, treat the token as proof of who is calling: check it against the Customer Account API (a request with `Authorization: <token>` to `https://shopify.com/<shop id>/account/customer/api/<version>/graphql` asking for `{ customer { id } }`), take the customer ID from the answer, and store the device against that ID. Answer 401 for a missing or invalid token. Never accept a customer ID from the request body.

Rules for `serverUrl`: `https://` with a host, and an origin from `deviceServerOrigins` (a list entry is an origin only: `https://host` or `https://host:port`; entries with a path, user info, query or fragment, or `http://` for any host but the three below, are ignored). Plain `http://` is accepted only for `localhost`, `127.0.0.1` and `10.0.2.2` (the Android emulator's name for your computer), for development, and only when listed in `deviceServerOrigins` too. No user info (credentials in the URL), query or fragment. Do not ship those `http://` origins in a release build: the token is then sent unencrypted to whatever answers there (on a phone, `localhost` is the phone itself, so any app listening on that port), and a script injected into your web view can ask for that. For example, add them to `deviceServerOrigins` only when an environment variable you set for development is present in `capacitor.config.ts`, and run `npx cap sync` again without it before you build a release.

Local server testing needs the OS to allow cleartext too:

- Android: allow cleartext traffic for that host (a `network-security-config` with `<domain-config cleartextTrafficPermitted="true">`, or `android:usesCleartextTraffic="true"` while developing).
- iOS: App Transport Security blocks `http://`. Add to the app's `Info.plist` `NSAppTransportSecurity` with `NSAllowsLocalNetworking` set to `true`; Apple documents it as allowing unqualified host names (such as `localhost`), `.local` names and IP addresses (such as `127.0.0.1`) without turning ATS off for the rest of the app. Not verified on a device here. `10.0.2.2` is an Android emulator alias and does not exist on iOS; a physical phone cannot reach `localhost` on your computer and its LAN address is not accepted over `http://`, so use an `https://` tunnel for a device.

Reject codes: `INVALID_ARGUMENT` (bad or empty URL, token or platform; nothing sent), `NOT_CONFIGURED` (also: no usable `deviceServerOrigins`), `FORBIDDEN_SERVER` (`serverUrl` not listed; nothing sent, token not read), `NOT_SIGNED_IN` (no session), `SESSION_EXPIRED`, `UNAUTHORIZED` (HTTP 401 after a token refresh), `SERVER_ERROR` (any other status but 200), `NETWORK_ERROR` (your server did not answer) and `REQUEST_FAILED` (the token refresh failed on the network or at Shopify, or an unexpected native error). Checks run in this order: `NOT_CONFIGURED` (`configureCustomerAccounts` not called, or no usable `deviceServerOrigins`), then `serverUrl` (`INVALID_ARGUMENT`, then `FORBIDDEN_SERVER`), then the other arguments (`INVALID_ARGUMENT`, even when nobody is signed in), then the session, then the request. Web rejects `UNIMPLEMENTED`. See [`registerDevice`](/reference/api/#registerdevice) in the API reference.
