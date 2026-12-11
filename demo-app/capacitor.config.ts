// Capacitor configuration for the Ridgeline demo app. `npx cap sync` copies it into both native projects.
import type { CapacitorConfig } from '@capacitor/cli';

/**
 * The app id differs from example-app's, so the demo and the E2E harness can be installed side by
 * side. The splash stays up until React has painted its first frame (`hideSplash` in main.tsx); the
 * home screen's skeleton then covers the product load.
 */
const config: CapacitorConfig = {
  appId: 'io.github.aaronksaunders.checkoutkitdemo',
  appName: 'Ridgeline',
  webDir: 'dist',
  plugins: {
    SplashScreen: {
      launchAutoHide: false,
      launchFadeOutDuration: 250,
      backgroundColor: '#1d3fbf',
      showSpinner: false,
    },
  },
};

export default config;
