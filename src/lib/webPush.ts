import { api, getVisitorId } from './api';

const LOCAL_NOTIF_KEY = 'exam_local_notif_enabled';
const VAPID_KEY_CACHE = 'exam_push_vapid_key';

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'Notification' in window
  );
}

export function isLocalNotificationsEnabled(): boolean {
  if (!isPushSupported() || Notification.permission !== 'granted') return false;
  try {
    return localStorage.getItem(LOCAL_NOTIF_KEY) === '1';
  } catch {
    return false;
  }
}

export async function isNotificationSubscribed(): Promise<boolean> {
  if (!isPushSupported() || Notification.permission !== 'granted') return false;
  const sub = await getActivePushSubscription();
  if (sub) {
    try {
      const cachedKey = localStorage.getItem(VAPID_KEY_CACHE);
      if (cachedKey) return true;
    } catch {
      return true;
    }
  }
  return isLocalNotificationsEnabled();
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isPushSupported()) return 'unsupported';
  return Notification.permission;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function getActivePushSubscription(): Promise<PushSubscription | null> {
  if (!isPushSupported()) return null;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/sw.js') ?? (await navigator.serviceWorker.ready);
    if (!reg) return null;
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

async function getSwRegistrationWithTimeout(timeoutMs = 4000): Promise<ServiceWorkerRegistration | undefined> {
  if (!('serviceWorker' in navigator)) return undefined;
  try {
    const reg = await navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .catch(() => undefined);
    if (reg?.active) return reg;
    const ready = await Promise.race<ServiceWorkerRegistration | undefined>([
      navigator.serviceWorker.ready,
      new Promise<ServiceWorkerRegistration | undefined>((resolve) =>
        window.setTimeout(() => resolve(reg), timeoutMs)
      ),
    ]);
    return ready ?? reg;
  } catch {
    return undefined;
  }
}

export async function subscribeDeviceToPush(meta?: { zion?: string; deviceLabel?: string }): Promise<{
  ok: boolean;
  permission: NotificationPermission;
  error?: string;
}> {
  if (!isPushSupported()) {
    return {
      ok: false,
      permission: 'denied',
      error: 'Push notifications are not supported in this browser. On iPhone, add this app to Home Screen first.',
    };
  }

  let permission: NotificationPermission;
  try {
    permission = await Notification.requestPermission();
  } catch {
    permission = Notification.permission;
  }

  if (permission !== 'granted') {
    return {
      ok: false,
      permission,
      error:
        permission === 'denied'
          ? 'Notifications are blocked in browser settings. Please allow notifications for this site.'
          : 'Notification permission was dismissed. Please tap Allow in the browser prompt.',
    };
  }

  const registration = await getSwRegistrationWithTimeout(4000);
  const { publicKey } = await api.getPushPublicKey().catch(() => ({ publicKey: '', autoSend: false }));

  if (publicKey && registration && 'PushManager' in window) {
    try {
      const targetKeyBytes = urlBase64ToUint8Array(publicKey);
      let subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        try {
          const existingKey = subscription.options?.applicationServerKey
            ? new Uint8Array(subscription.options.applicationServerKey)
            : null;
          const sameKey =
            existingKey &&
            existingKey.length === targetKeyBytes.length &&
            existingKey.every((b, i) => b === targetKeyBytes[i]);
          if (!sameKey) {
            await subscription.unsubscribe().catch(() => undefined);
            subscription = null;
          }
        } catch {
          // ignore key comparison error
        }
      }
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: targetKeyBytes,
        });
      }

      try {
        localStorage.setItem(LOCAL_NOTIF_KEY, '1');
        localStorage.setItem(VAPID_KEY_CACHE, publicKey);
      } catch {
        // ignore storage errors
      }

      await api
        .subscribePush({
          subscription: subscription.toJSON(),
          zion: meta?.zion,
          deviceLabel: meta?.deviceLabel || navigator.userAgent.slice(0, 80),
          visitorId: getVisitorId(),
        })
        .catch(() => undefined);

      return { ok: true, permission };
    } catch {
      // Fallback to local browser notifications if browser push service (FCM) is unavailable (e.g. embedded webview / Brave)
    }
  }

  try {
    localStorage.setItem(LOCAL_NOTIF_KEY, '1');
  } catch {
    // ignore storage errors
  }

  try {
    if (registration && typeof registration.showNotification === 'function') {
      await registration.showNotification('Notifications Enabled', {
        body: 'You will receive alerts for upcoming exams and notices.',
        icon: '/icon-192.png?v=3',
        badge: '/icon-192.png?v=3',
      });
    }
  } catch {
    // ignore preview notification error
  }

  return { ok: true, permission };
}

export async function unsubscribeDeviceFromPush(): Promise<boolean> {
  if (!isPushSupported()) return false;
  try {
    try {
      localStorage.removeItem(LOCAL_NOTIF_KEY);
      localStorage.removeItem(VAPID_KEY_CACHE);
    } catch {
      // ignore storage errors
    }
    const sub = await getActivePushSubscription();
    if (!sub) return true;
    const endpoint = sub.endpoint;
    await sub.unsubscribe();
    await api.unsubscribePush(endpoint).catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}

/**
 * If the user already granted notification permission earlier (including on old Hostinger server),
 * silently migrate & re-sync their subscription to the active Cloudflare Push Worker VAPID key.
 */
export async function syncExistingPushSubscription(meta?: { zion?: string }): Promise<boolean> {
  if (!isPushSupported() || Notification.permission !== 'granted') return false;
  try {
    if ('serviceWorker' in navigator && 'PushManager' in window) {
      const reg =
        (await navigator.serviceWorker.getRegistration('/sw.js').catch(() => undefined)) ??
        (await navigator.serviceWorker.ready.catch(() => undefined));
      const { publicKey } = await api.getPushPublicKey().catch(() => ({ publicKey: '', autoSend: false }));
      if (reg && publicKey) {
        const targetKeyBytes = urlBase64ToUint8Array(publicKey);
        let sub = await reg.pushManager.getSubscription();
        if (sub) {
          const existingKey = sub.options?.applicationServerKey
            ? new Uint8Array(sub.options.applicationServerKey)
            : null;
          const sameKey =
            existingKey &&
            existingKey.length === targetKeyBytes.length &&
            existingKey.every((b, i) => b === targetKeyBytes[i]);
          if (!sameKey) {
            await sub.unsubscribe().catch(() => undefined);
            sub = null;
          }
        }
        if (!sub) {
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: targetKeyBytes,
          });
        }
        try {
          localStorage.setItem(LOCAL_NOTIF_KEY, '1');
          localStorage.setItem(VAPID_KEY_CACHE, publicKey);
        } catch {
          // ignore
        }
        await api.subscribePush({
          subscription: sub.toJSON(),
          zion: meta?.zion,
          deviceLabel: navigator.userAgent.slice(0, 80),
          visitorId: getVisitorId(),
        });
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}
