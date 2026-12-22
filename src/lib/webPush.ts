import { api, getVisitorId } from './api';

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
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

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      ok: false,
      permission,
      error:
        permission === 'denied'
          ? 'Notifications are blocked in browser settings. Please allow notifications for this site.'
          : 'Notification permission was dismissed.',
    };
  }

  const registration =
    (await navigator.serviceWorker.register('/sw.js').catch(() => undefined)) ??
    (await navigator.serviceWorker.ready);
  await navigator.serviceWorker.ready;

  const { publicKey } = await api.getPushPublicKey();
  if (!publicKey) {
    return { ok: false, permission, error: 'Server push key is unavailable.' };
  }

  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    });
  }

  await api.subscribePush({
    subscription: subscription.toJSON(),
    zion: meta?.zion,
    deviceLabel: meta?.deviceLabel,
    visitorId: getVisitorId(),
  });

  return { ok: true, permission };
}

export async function unsubscribeDeviceFromPush(): Promise<boolean> {
  if (!isPushSupported()) return false;
  try {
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
 * If the user already granted notification permission earlier, silently re-sync
 * their subscription with the backend so the server always has an up-to-date endpoint.
 */
export async function syncExistingPushSubscription(meta?: { zion?: string }): Promise<boolean> {
  if (!isPushSupported() || Notification.permission !== 'granted') return false;
  try {
    const sub = await getActivePushSubscription();
    if (!sub) return false;
    await api.subscribePush({
      subscription: sub.toJSON(),
      zion: meta?.zion,
      visitorId: getVisitorId(),
    });
    return true;
  } catch {
    return false;
  }
}
