import type { CapacitorConfig } from '@capacitor/cli';

// Flytte Driver: the store app carries its own copy of the app's pages (www/, written by
// scripts/prepare-www.js from tools/app-bundle.js) and talks to flytte.co (FLYTTE_URL) for data.
// Newer pages arrive as live updates (src/appupdate.js); store releases are for native changes.
// To build against a test server: FLYTTE_URL=https://… npm run sync
const config: CapacitorConfig = {
  appId: process.env.ANDROID_PACKAGE_DRIVER || 'co.flytte.driver',
  appName: 'Flytte Driver',
  webDir: 'www',
  server: {
    // Card checkout stays inside the app; every other site (flytte.co pages included) opens in the browser.
    allowNavigation: ['payments.relworx.com', 'checkout.flutterwave.com', '*.flutterwave.com'],
  },
  // Only the plugins this app needs (location with the screen off is for drivers only).
  includePlugins: ['@capgo/capacitor-updater', '@capacitor/app', '@capacitor/browser', '@capacitor/haptics', '@capacitor-firebase/messaging', '@capacitor-community/background-geolocation',
    '@capawesome/capacitor-app-shortcuts'],
  backgroundColor: '#073B42',
  // The legacy bridge keeps location updates coming after 5 minutes in the background (plugin docs).
  android: { appendUserAgent: 'FlytteApp/driver', allowMixedContent: false, useLegacyBridge: true },
  ios: { appendUserAgent: 'FlytteApp/driver', contentInset: 'never' },
  plugins: {
    // Live updates are checked and applied by public/js/native.js, from flytte.co (not Capgo's cloud).
    CapacitorUpdater: { autoUpdate: false, appReadyTimeout: 15000, resetWhenUpdate: true },
    FirebaseMessaging: { presentationOptions: ['badge', 'sound', 'alert'] },
    // Long-press the app icon (handled in public/js/native.js and public/js/driver.js).
    AppShortcuts: {
      shortcuts: [
        { id: 'online', title: 'Go online', iosIcon: 'power' },
        { id: 'earnings', title: 'Earnings', iosIcon: 'chart.bar' },
      ],
    },
  },
  // Avoids a Swift package name clash in the Firebase plugin (its README, iOS setup).
  experimental: { ios: { spm: { packageOptions: { '@capacitor-firebase/messaging': { symlink: true } } } } },
};

export default config;
