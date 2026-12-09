import type { CapacitorConfig } from '@capacitor/cli';

// Flytte Driver: the store app loads the live web app (FLYTTE_URL, default https://flytte.co) and adds the
// native parts in public/js/native.js. To build against a test server: FLYTTE_URL=https://… npx cap sync
const site = (process.env.FLYTTE_URL || 'https://flytte.co').replace(/\/+$/, '');
const host = new URL(site).hostname;

const config: CapacitorConfig = {
  appId: process.env.ANDROID_PACKAGE_DRIVER || 'co.flytte.driver',
  appName: 'Flytte Driver',
  webDir: 'www',
  server: {
    url: site + '/driver',
    errorPath: 'offline.html',              // shown when the phone can't reach Flytte
    // Card checkout stays inside the app; every other site opens in the phone's browser.
    allowNavigation: [host, 'payments.relworx.com', 'checkout.flutterwave.com', '*.flutterwave.com'],
  },
  // Only the plugins this app needs (location with the screen off is for drivers only).
  includePlugins: ['@capacitor/app', '@capacitor/haptics', '@capacitor-firebase/messaging', '@capacitor-community/background-geolocation',
    '@capawesome/capacitor-app-shortcuts'],
  backgroundColor: '#073B42',
  // The legacy bridge keeps location updates coming after 5 minutes in the background (plugin docs).
  android: { appendUserAgent: 'FlytteApp/driver', allowMixedContent: false, useLegacyBridge: true },
  ios: { appendUserAgent: 'FlytteApp/driver', contentInset: 'never' },
  plugins: {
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
