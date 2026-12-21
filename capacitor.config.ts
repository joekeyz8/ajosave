import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.ajosave',
  appName: 'Ajosave',
  // Next.js static export output directory (run `next build` with `output: 'export'`)
  webDir: 'out',
  server: {
    // For development: point to local Next.js dev server
    // Remove this block for production builds
    url: 'http://localhost:3000',
    cleartext: true,
  },
  plugins: {
    PushNotifications: {
      // Show alerts, play sounds, and update the badge for payout-day notifications
      presentationOptions: ['badge', 'sound', 'alert'],
    },
  },
  ios: {
    contentInset: 'automatic',
    // Allow push notifications to be delivered while the app is in the background
    // (requires the Push Notifications capability and APNs entitlements in Xcode)
    limitsNavigationsToAppBoundDomains: false,
  },
  android: {
    allowMixedContent: true,
    // FCM is used for Android push delivery; the google-services.json file
    // must be placed in android/app/ for the PushNotifications plugin to work.
    // Default notification channel used when a payload does not specify one.
    // Payout reminders and payout-processed notifications target the
    // "payout_reminders" channel created by the app at runtime.
  },
};

export default config;