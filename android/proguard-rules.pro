# Consumer R8/ProGuard rules for capacitor-shopify-checkout-kit, applied to apps that minify.
# android/scripts/check-minified.mjs (development repository) checks a minified release build
# against these rules.

# Capacitor finds the plugin by class name (capacitor.plugins.json) and calls @PluginMethod
# functions by name. Capacitor's own consumer rules cover this; kept here so the plugin does not
# depend on them.
-keep class io.github.aaronksaunders.shopifycheckoutkit.ShopifyCheckoutKitPlugin {
    @com.getcapacitor.PluginMethod public <methods>;
}

# CheckoutKitMapping encodes checkout snapshots with `Checkout.serializer()`, which returns the
# SDK's hand-written com.shopify.checkoutkit.internal.protocol.CheckoutSerializer (Checkout has no
# generated `$$serializer`). The calls are direct, so R8 resolves them, but keep both by name in
# case the SDK's own `-keep class com.shopify.checkoutkit.** { *; }` ever narrows.
# kotlinx-serialization ships its own rules for the runtime and generated serializers.
-keepclassmembers class com.shopify.checkoutkit.checkout.Checkout$Companion {
    kotlinx.serialization.KSerializer serializer();
}
-keep class com.shopify.checkoutkit.internal.protocol.CheckoutSerializer { *; }
