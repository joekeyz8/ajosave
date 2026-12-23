import type { CapacitorConfig } from '@capacitor/cli';

// Production vs development configuration
// --------------------------------------
// The `server` block below is DEVELOPMENT ONLY. It points the native shell at the
// local Next.js dev server over cleartext HTTP, which App Store and Google Play
// review will reject (ATS / cleartext traffic). It is guarded by an explicit env
// flag so production builds never ship it.
//
// Production builds must:
//   - omit the `server` block entirely (load bundled assets from `webDir`)
//   - keep `android.allowMixedContent` false
//   - use appId `app.ajosave`, appName `Ajosave`, webDir `out`
//     (see docs/mobile-store-checklist.md)
const isDev = process.env.CAPACITOR_DEV === 'true';

const config: CapacitorConfig = {
  // Must match the bundle identifier / applicationId registered in App Store Connect
  // and Google Play Console (see docs/mobile-store-checklist.md).
  appId: 'app.ajosave',
  appName: 'Ajosave',
  // Next.js static export output directory (run `next build` with `output: 'export'`)
  webDir: 'out',
  // Development only: point to local Next.js dev server.
  // Never enable for production builds.
  ...(isDev
    ? {
        server: {
          url: 'http://localhost:3000',
          cleartext: true,
        },
      }
    : {}),
  plugins: {
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
  },
  ios: {
    contentInset: 'automatic',
  },
  android: {
    // Production: mixed content must be disabled for store submission.
    // Only allow it in local development against the cleartext dev server.
    allowMixedContent: isDev,
  },
};

export default config;