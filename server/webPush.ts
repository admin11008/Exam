import crypto from 'node:crypto';
import { generateVAPIDKeys, sendNotification, setVapidDetails } from 'web-push';
import { db } from './db.js';
import type {
  PushAdminStatus,
  PushLogEntry,
  PushSourceType,
  PushSubscriptionSummary,
  PushTriggerType,
} from '../shared/types.js';

const SETTING_PUBLIC_KEY = 'vapidPublicKey';
const SETTING_PRIVATE_KEY = 'vapidPrivateKey';
const SETTING_SUBJECT = 'vapidSubject';
const SETTING_AUTO_SEND = 'pushAutoSend';

let initialized = false;
let currentPublicKey = '';
let currentPrivateKey = '';
let currentSubject = 'mailto:admin@exam.sni.org.in';

function getSetting(key: string): string | undefined {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value;
}

function setSetting(key: string, value: string): void {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, value);
}

export function ensureVapidConfigured(): { publicKey: string; subject: string } {
  if (initialized && currentPublicKey && currentPrivateKey) {
    return { publicKey: currentPublicKey, subject: currentSubject };
  }

  let pub = (process.env.VAPID_PUBLIC_KEY || getSetting(SETTING_PUBLIC_KEY) || '').trim();
  let priv = (process.env.VAPID_PRIVATE_KEY || getSetting(SETTING_PRIVATE_KEY) || '').trim();
  let subject = (process.env.VAPID_SUBJECT || getSetting(SETTING_SUBJECT) || 'mailto:admin@exam.sni.org.in').trim();

  if (!pub || !priv) {
    const keys = generateVAPIDKeys();
    pub = keys.publicKey;
    priv = keys.privateKey;
    setSetting(SETTING_PUBLIC_KEY, pub);
    setSetting(SETTING_PRIVATE_KEY, priv);
    setSetting(SETTING_SUBJECT, subject);
  }

  setVapidDetails(subject, pub, priv);
  currentPublicKey = pub;
  currentPrivateKey = priv;
  currentSubject = subject;
  initialized = true;
  return { publicKey: currentPublicKey, subject: currentSubject };
}

export function getPushPublicKey(): string {
  return ensureVapidConfigured().publicKey;
}

export function getPushAutoSend(): boolean {
  const val = getSetting(SETTING_AUTO_SEND);
  if (val === undefined) return true;
  return val !== 'false';
}

export function setPushAutoSend(enabled: boolean): boolean {
  setSetting(SETTING_AUTO_SEND, enabled ? 'true' : 'false');
  return enabled;
}

export function detectDeviceLabel(userAgent: string): string {
  const ua = userAgent || '';
  if (!ua) return 'Unknown device';

  let os = 'Device';
  if (/android/i.test(ua)) os = 'Android';
  else if (/iphone/i.test(ua)) os = 'iPhone';
  else if (/ipad/i.test(ua)) os = 'iPad';
  else if (/windows/i.test(ua)) os = 'Windows';
  else if (/macintosh|mac os x/i.test(ua)) os = 'Mac';
  else if (/linux/i.test(ua)) os = 'Linux';

  let browser = '';
  if (/edg\//i.test(ua)) browser = 'Edge';
  else if (/opr\/|opera/i.test(ua)) browser = 'Opera';
  else if (/samsungbrowser/i.test(ua)) browser = 'Samsung Browser';
  else if (/chrome|crios/i.test(ua)) browser = 'Chrome';
  else if (/firefox|fxios/i.test(ua)) browser = 'Firefox';
  else if (/safari/i.test(ua)) browser = 'Safari';

  return browser ? `${os} · ${browser}` : os;
}

export interface SaveSubscriptionInput {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  userAgent?: string;
  deviceLabel?: string;
  userId?: string;
  zion?: string;
  visitorId?: string;
}

export function savePushSubscription(input: SaveSubscriptionInput): { id: string; isNew: boolean } {
  const endpoint = String(input.endpoint || '').trim();
  const p256dh = String(input.keys?.p256dh || '').trim();
  const auth = String(input.keys?.auth || '').trim();
  if (!endpoint || !p256dh || !auth) {
    throw new Error('Invalid push subscription payload');
  }

  const now = new Date().toISOString();
  const userAgent = String(input.userAgent || '').slice(0, 500);
  const deviceLabel = String(input.deviceLabel || '').trim().slice(0, 120) || detectDeviceLabel(userAgent);
  const userId = String(input.userId || '').trim().slice(0, 120);
  const zion = String(input.zion || '').trim().slice(0, 120);
  const visitorId = String(input.visitorId || '').trim().slice(0, 120);

  const existing = db
    .prepare('SELECT id FROM push_subscriptions WHERE endpoint = ?')
    .get(endpoint) as { id: string } | undefined;

  if (existing) {
    db.prepare(
      `UPDATE push_subscriptions
       SET p256dh = ?, auth = ?, userAgent = ?, deviceLabel = ?, userId = ?, zion = ?, visitorId = ?, active = 1, updatedAt = ?
       WHERE id = ?`
    ).run(p256dh, auth, userAgent, deviceLabel, userId, zion, visitorId, now, existing.id);
    return { id: existing.id, isNew: false };
  }

  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO push_subscriptions (id, endpoint, p256dh, auth, userAgent, deviceLabel, userId, zion, visitorId, active, createdAt, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(id, endpoint, p256dh, auth, userAgent, deviceLabel, userId, zion, visitorId, now, now);
  return { id, isNew: true };
}

export function removePushSubscriptionByEndpoint(endpoint: string): boolean {
  const clean = String(endpoint || '').trim();
  if (!clean) return false;
  const info = db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(clean);
  return Number(info.changes) > 0;
}

export function removePushSubscriptionById(id: string): boolean {
  const info = db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(id);
  return Number(info.changes) > 0;
}

export function clearPushLogs(): void {
  db.prepare('DELETE FROM push_logs').run();
}

function rowToPushLog(row: Record<string, unknown>): PushLogEntry {
  let itemIds: string[] = [];
  try {
    const parsed = JSON.parse(String(row.itemIdsJson ?? '[]'));
    if (Array.isArray(parsed)) itemIds = parsed.map((x) => String(x));
  } catch {
    itemIds = [];
  }
  const sourceType = row.sourceType;
  const validSource: PushSourceType =
    sourceType === 'notice' || sourceType === 'exam' || sourceType === 'batch' ? sourceType : 'custom';
  const triggeredBy: PushTriggerType = row.triggeredBy === 'auto' ? 'auto' : 'manual';

  return {
    id: String(row.id),
    title: String(row.title ?? ''),
    body: String(row.body ?? ''),
    url: String(row.url ?? '/'),
    sourceType: validSource,
    itemIds,
    sentCount: Number(row.sentCount ?? 0),
    failedCount: Number(row.failedCount ?? 0),
    removedCount: Number(row.removedCount ?? 0),
    totalDevices: Number(row.totalDevices ?? 0),
    triggeredBy,
    createdAt: String(row.createdAt ?? ''),
  };
}

export function getPushAdminStatus(): PushAdminStatus {
  const { publicKey } = ensureVapidConfigured();
  const autoSend = getPushAutoSend();

  const countRow = db
    .prepare('SELECT COUNT(*) as cnt FROM push_subscriptions WHERE active = 1')
    .get() as { cnt: number };
  const sentRow = db
    .prepare('SELECT COALESCE(SUM(sentCount), 0) as total FROM push_logs')
    .get() as { total: number };

  const subRows = db
    .prepare(
      `SELECT id, deviceLabel, zion, userId, active, createdAt, updatedAt
       FROM push_subscriptions
       WHERE active = 1
       ORDER BY updatedAt DESC
       LIMIT 200`
    )
    .all() as Record<string, unknown>[];

  const subscriptions: PushSubscriptionSummary[] = subRows.map((r) => ({
    id: String(r.id),
    deviceLabel: String(r.deviceLabel || 'Unknown device'),
    zion: r.zion ? String(r.zion) : undefined,
    userId: r.userId ? String(r.userId) : undefined,
    active: Boolean(r.active),
    createdAt: String(r.createdAt ?? ''),
    updatedAt: String(r.updatedAt ?? ''),
  }));

  const logRows = db
    .prepare('SELECT * FROM push_logs ORDER BY createdAt DESC LIMIT 100')
    .all() as Record<string, unknown>[];

  return {
    configured: Boolean(publicKey),
    publicKey,
    autoSend,
    deviceCount: Number(countRow?.cnt ?? 0),
    totalSentCount: Number(sentRow?.total ?? 0),
    subscriptions,
    logs: logRows.map(rowToPushLog),
  };
}

export interface SendPushInput {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  sourceType: PushSourceType;
  itemIds?: string[];
  triggeredBy: PushTriggerType;
}

export function stripHtmlForPush(text: string, maxLen = 180): string {
  const plain = String(text || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= maxLen) return plain;
  return `${plain.slice(0, maxLen - 1).trimEnd()}…`;
}

export async function sendPushToAll(input: SendPushInput): Promise<PushLogEntry> {
  ensureVapidConfigured();

  const title = stripHtmlForPush(input.title, 100) || 'Exam Portal Update';
  const body = stripHtmlForPush(input.body, 220);
  const url = String(input.url || '/').trim() || '/';
  const tag = String(input.tag || `${input.sourceType}-${Date.now()}`).slice(0, 64);

  const subRows = db
    .prepare('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE active = 1')
    .all() as { id: string; endpoint: string; p256dh: string; auth: string }[];

  const payload = JSON.stringify({
    title,
    body,
    url,
    tag,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    timestamp: Date.now(),
  });

  let sentCount = 0;
  let failedCount = 0;
  let removedCount = 0;
  const expiredIds: string[] = [];

  const CONCURRENCY = 20;
  for (let i = 0; i < subRows.length; i += CONCURRENCY) {
    const batch = subRows.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (sub) => {
        try {
          await sendNotification(
            {
              endpoint: sub.endpoint,
              keys: {
                p256dh: sub.p256dh,
                auth: sub.auth,
              },
            },
            payload,
            {
              TTL: 86400, // 24h so sleeping/locked/offline phones receive it when back online
              urgency: 'high',
            }
          );
          sentCount += 1;
        } catch (err) {
          const statusCode =
            typeof err === 'object' && err !== null && 'statusCode' in err
              ? Number((err as { statusCode?: unknown }).statusCode)
              : 0;
          if (statusCode === 404 || statusCode === 410) {
            expiredIds.push(sub.id);
            removedCount += 1;
          } else {
            failedCount += 1;
            console.error('[WebPush] Send error:', statusCode, err instanceof Error ? err.message : err);
          }
        }
      })
    );
  }

  if (expiredIds.length > 0) {
    const delStmt = db.prepare('DELETE FROM push_subscriptions WHERE id = ?');
    for (const id of expiredIds) {
      delStmt.run(id);
    }
  }

  const logEntry: PushLogEntry = {
    id: crypto.randomUUID(),
    title,
    body,
    url,
    sourceType: input.sourceType,
    itemIds: Array.isArray(input.itemIds) ? input.itemIds : [],
    sentCount,
    failedCount,
    removedCount,
    totalDevices: subRows.length,
    triggeredBy: input.triggeredBy,
    createdAt: new Date().toISOString(),
  };

  db.prepare(
    `INSERT INTO push_logs (id, title, body, url, sourceType, itemIdsJson, sentCount, failedCount, removedCount, totalDevices, triggeredBy, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    logEntry.id,
    logEntry.title,
    logEntry.body,
    logEntry.url,
    logEntry.sourceType,
    JSON.stringify(logEntry.itemIds),
    logEntry.sentCount,
    logEntry.failedCount,
    logEntry.removedCount,
    logEntry.totalDevices,
    logEntry.triggeredBy,
    logEntry.createdAt
  );

  return logEntry;
}
