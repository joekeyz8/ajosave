import type { CapacitorConfig } from '@capacitor/cli';

// The native shell loads the deployed web app from CAPACITOR_SERVER_URL
// (e.g. https://app.ajosave.com). Next.js API routes and middleware cannot be
// statically exported, so `out/` is only a placeholder for `cap sync`.
// Local dev: CAPACITOR_SERVER_URL=http://localhost:3000 npx cap run ios
const serverUrl = process.env.CAPACITOR_SERVER_URL;

const config: CapacitorConfig = {
  appId: 'app.ajosave',
  appName: 'Ajosave',
  // Placeholder asset directory required by `cap sync` (see CI workflow)
  webDir: 'out',
  ...(serverUrl
    ? {
        server: {
          url: serverUrl,
          cleartext: serverUrl.startsWith('http://'),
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
};

export default config;
