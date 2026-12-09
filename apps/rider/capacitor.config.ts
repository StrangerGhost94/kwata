import type { CapacitorConfig } from '@capacitor/cli';

// Flytte: the store app carries its own copy of the app's pages (www/, written by
// scripts/prepare-www.js from tools/app-bundle.js) and talks to flytte.co (FLYTTE_URL) for data.
// Newer pages arrive as live updates (src/appupdate.js); store releases are for native changes.
// To build against a test server: FLYTTE_URL=https://… npm run sync
const config: CapacitorConfig = {
  appId: process.env.ANDROID_PACKAGE_RIDER || 'co.flytte.rider',
  appName: 'Flytte',
  webDir: 'www',
  server: {
    // Card checkout stays inside the app; every other site (flytte.co pages included) opens in the browser.
    allowNavigation: ['payments.relworx.com', 'checkout.flutterwave.com', '*.flutterwave.com'],
  },
  // Only the plugins this app needs.
  includePlugins: ['@capgo/capacitor-updater', '@capacitor/app', '@capacitor/browser', '@capacitor/haptics', '@capacitor-firebase/messaging', '@capacitor/local-notifications',
    '@capacitor-community/in-app-review', '@capawesome/capacitor-app-shortcuts', '@capgo/capacitor-native-biometric'],
  backgroundColor: '#073B42',
  android: { appendUserAgent: 'FlytteApp/rider', allowMixedContent: false },
  ios: { appendUserAgent: 'FlytteApp/rider', contentInset: 'never' },
  plugins: {
    // Live updates are checked and applied by public/js/native.js, from flytte.co (not Capgo's cloud).
    CapacitorUpdater: { autoUpdate: false, appReadyTimeout: 15000, resetWhenUpdate: true },
    FirebaseMessaging: { presentationOptions: ['badge', 'sound', 'alert'] },
    // Long-press the app icon (handled in public/js/native.js).
    AppShortcuts: {
      shortcuts: [
        { id: 'boda', title: 'Book a boda', iosIcon: 'scooter' },
        { id: 'parcel', title: 'Send a parcel', iosIcon: 'shippingbox' },
        { id: 'airport', title: 'Ride to the airport', iosIcon: 'airplane' },
      ],
    },
  },
  // Avoids a Swift package name clash in the Firebase plugin (its README, iOS setup).
  experimental: { ios: { spm: { packageOptions: { '@capacitor-firebase/messaging': { symlink: true } } } } },
};

export default config;
