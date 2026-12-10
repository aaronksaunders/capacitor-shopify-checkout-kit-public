---
title: "Location Requests"
description: "Answer checkout's geolocation requests."
---

Checkout can ask for the device location, for example to find pickup points.

- **iOS** shows the system prompt itself. Add `NSLocationWhenInUseUsageDescription` to your `Info.plist` if your checkout uses location.
- **Android** sends a `geolocationRequest` event. Your app must declare the location permissions and hold the runtime permission, then answer with `respondToGeolocationRequest({ allow })`. With no listener, the request is denied. Setup and an example are in the README under [Android](/getting-started/installation/#android).
