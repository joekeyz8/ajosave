import { useCallback, useEffect } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  PushNotifications,
  type Token,
  type ActionPerformed,
  type PushNotificationSchema,
} from '@capacitor/push-notifications';

export type PushPermissionState = 'granted' | 'denied' | 'default' | 'unsupported';

export interface PushSubscriptionPayload {
  /** FCM/APNs device token on native, or the serialized web PushSubscription */
  token: string;
  platform: 'ios' | 'android' | 'web';
  /** Present on web only */
  subscription?: PushSubscriptionJSON;
}

const WEB_SERVICE_WORKER_URL = '/sw.js';

function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

/**
 * Returns the current push notification permission state for the active platform.
 */
export async function getPushPermissionState(): Promise<PushPermissionState> {
  if (Capacitor.isNativePlatform()) {
    const status = await PushNotifications.checkPermissions();
    if (status.receive === 'granted') return 'granted';
    if (status.receive === 'denied') return 'denied';
    return 'default';
  }

  if (!isWebPushSupported()) return 'unsupported';
  return Notification.permission as PushPermissionState;
}

/**
 * Requests push notification permission for the active platform.
 * Returns the resulting permission state.
 */
export async function requestPushPermission(): Promise<PushPermissionState> {
  if (Capacitor.isNativePlatform()) {
    const status = await PushNotifications.requestPermissions();
    if (status.receive === 'granted') return 'granted';
    if (status.receive === 'denied') return 'denied';
    return 'default';
  }

  if (!isWebPushSupported()) return 'unsupported';
  const result = await Notification.requestPermission();
  return result as PushPermissionState;
}

/**
 * Registers the device for push notifications on native iOS/Android and on web
 * (via a service worker + PushManager subscription).
 * Call this hook once at the app root after the user is authenticated.
 *
 * @param onToken - Callback with the device token / web subscription payload (persist to your backend)
 */
export function usePushNotifications(
  onToken?: (token: string, payload?: PushSubscriptionPayload) => void,
) {
  useEffect(() => {
    if (Capacitor.isNativePlatform()) {
      const register = async () => {
        const permission = await PushNotifications.requestPermissions();
        if (permission.receive !== 'granted') return;
        await PushNotifications.register();
      };

      const tokenListener = PushNotifications.addListener(
        'registration',
        (token: Token) => {
          const platform = Capacitor.getPlatform() === 'ios' ? 'ios' : 'android';
          onToken?.(token.value, { token: token.value, platform });
        },
      );

      const errorListener = PushNotifications.addListener(
        'registrationError',
        (err) => console.error('Push registration error:', err),
      );

      const notificationListener = PushNotifications.addListener(
        'pushNotificationReceived',
        (notification: PushNotificationSchema) => {
          console.log('Push received:', notification);
        },
      );

      const actionListener = PushNotifications.addListener(
        'pushNotificationActionPerformed',
        (action: ActionPerformed) => {
          console.log('Push action:', action);
        },
      );

      register();

      return () => {
        tokenListener.then((l) => l.remove());
        errorListener.then((l) => l.remove());
        notificationListener.then((l) => l.remove());
        actionListener.then((l) => l.remove());
      };
    }

    // Web push path
    if (!isWebPushSupported()) return;

    let cancelled = false;

    const registerWeb = async () => {
      try {
        const permission = await Notification.requestPermission();
        if (permission !== 'granted' || cancelled) return;

        const registration = await navigator.serviceWorker.register(
          WEB_SERVICE_WORKER_URL,
        );
        await navigator.serviceWorker.ready;

        const vapidPublicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY as
          | string
          | undefined;
        if (!vapidPublicKey) {
          console.warn('VITE_VAPID_PUBLIC_KEY is not configured; skipping web push subscription');
          return;
        }

        let subscription = await registration.pushManager.getSubscription();
        if (!subscription) {
          subscription = await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
          });
        }

        if (cancelled) return;

        const json = subscription.toJSON();
        const token = json.endpoint ?? JSON.stringify(json);
        onToken?.(token, { token, platform: 'web', subscription: json });
      } catch (err) {
        console.error('Web push registration error:', err);
      }
    };

    registerWeb();

    return () => {
      cancelled = true;
    };
  }, [onToken]);

  const checkPermission = useCallback(() => getPushPermissionState(), []);
  const requestPermission = useCallback(() => requestPushPermission(), []);

  return { checkPermission, requestPermission };
}
