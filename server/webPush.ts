import crypto from 'node:crypto';
import { generateVAPIDKeys, sendNotification, setVapidDetails } from 'web-push';
import { db } from './db.js';
import type {
  ExamNotice,
  PushAdminStatus,
  PushLogEntry,
  PushSourceType,
  PushSubscriptionSummary,
  PushTriggerType,
  ScheduledPushEntry,
  ScheduledPushItemRef,
  ScheduledPushStatus,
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
  const triggeredBy: PushTriggerType =
    row.triggeredBy === 'auto' ? 'auto' : row.triggeredBy === 'scheduled' ? 'scheduled' : 'manual';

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

  const scheduled = listScheduledPushes();
  const pendingScheduledCount = scheduled.filter((s) => s.status === 'pending').length;

  return {
    configured: Boolean(publicKey),
    publicKey,
    autoSend,
    deviceCount: Number(countRow?.cnt ?? 0),
    totalSentCount: Number(sentRow?.total ?? 0),
    pendingScheduledCount,
    subscriptions,
    scheduled,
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

// --- Scheduled Push Notifications ---

function rowToScheduledPush(row: Record<string, unknown>): ScheduledPushEntry {
  let items: ScheduledPushItemRef[] = [];
  try {
    const parsed = JSON.parse(String(row.itemsJson ?? '[]'));
    if (Array.isArray(parsed)) {
      items = parsed
        .filter((x) => x && typeof x === 'object' && x.id)
        .map((x) => ({
          type: x.type === 'exam' ? 'exam' : 'notice',
          id: String(x.id),
        }));
    }
  } catch {
    items = [];
  }

  const rawStatus = row.status;
  const status: ScheduledPushStatus =
    rawStatus === 'sent' || rawStatus === 'failed' || rawStatus === 'cancelled' ? rawStatus : 'pending';

  return {
    id: String(row.id),
    mode: row.mode === 'items' ? 'items' : 'custom',
    title: String(row.title ?? ''),
    message: String(row.message ?? ''),
    priority: row.priority === 'important' ? 'important' : 'normal',
    saveAsNotice: Boolean(row.saveAsNotice),
    zion: String(row.zion ?? 'ALL') || 'ALL',
    items,
    scheduledAt: String(row.scheduledAt ?? ''),
    status,
    error: row.error ? String(row.error) : undefined,
    sentLogId: row.sentLogId ? String(row.sentLogId) : undefined,
    createdAt: String(row.createdAt ?? ''),
    updatedAt: String(row.updatedAt ?? ''),
  };
}

export function listScheduledPushes(limit = 50): ScheduledPushEntry[] {
  const rows = db
    .prepare(
      `SELECT * FROM push_scheduled
       ORDER BY CASE WHEN status = 'pending' THEN 0 ELSE 1 END,
                CASE WHEN status = 'pending' THEN scheduledAt ELSE '' END ASC,
                updatedAt DESC
       LIMIT ?`
    )
    .all(limit) as Record<string, unknown>[];
  return rows.map(rowToScheduledPush);
}

export interface CreateScheduledPushInput {
  mode: 'custom' | 'items';
  title?: string;
  message?: string;
  priority?: 'normal' | 'important';
  saveAsNotice?: boolean;
  zion?: string;
  items?: ScheduledPushItemRef[];
  scheduledAt: string;
}

export function createScheduledPush(input: CreateScheduledPushInput): ScheduledPushEntry {
  const parsedDate = new Date(input.scheduledAt);
  if (Number.isNaN(parsedDate.getTime())) {
    throw new Error('Invalid schedule date/time.');
  }
  const scheduledIso = parsedDate.toISOString();
  const mode = input.mode === 'items' ? 'items' : 'custom';
  const items: ScheduledPushItemRef[] = Array.isArray(input.items)
    ? input.items
        .filter((x) => x && x.id)
        .map((x) => ({ type: x.type === 'exam' ? 'exam' : 'notice', id: String(x.id).trim() }))
    : [];

  let title = String(input.title ?? '').trim();
  const message = String(input.message ?? '').trim();

  if (mode === 'items') {
    if (items.length === 0) {
      throw new Error('Select at least one notice or exam to schedule.');
    }
    if (!title) {
      if (items.length === 1) {
        const it = items[0];
        if (it.type === 'notice') {
          const r = db.prepare('SELECT title FROM notices WHERE id = ?').get(it.id) as { title?: string } | undefined;
          title = r?.title ? `Notice: ${r.title}` : 'Scheduled Notice';
        } else {
          const r = db.prepare('SELECT title FROM exams WHERE id = ?').get(it.id) as { title?: string } | undefined;
          title = r?.title ? `Exam: ${r.title}` : 'Scheduled Exam';
        }
      } else {
        title = `${items.length} Scheduled Updates`;
      }
    }
  } else if (!title) {
    throw new Error('Notification title is required.');
  }

  const now = new Date().toISOString();
  const entry: ScheduledPushEntry = {
    id: crypto.randomUUID(),
    mode,
    title,
    message,
    priority: input.priority === 'important' ? 'important' : 'normal',
    saveAsNotice: mode === 'custom' && Boolean(input.saveAsNotice),
    zion: String(input.zion ?? 'ALL').trim() || 'ALL',
    items,
    scheduledAt: scheduledIso,
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  };

  db.prepare(
    `INSERT INTO push_scheduled (id, mode, title, message, priority, saveAsNotice, zion, itemsJson, scheduledAt, status, error, sentLogId, createdAt, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', '', '', ?, ?)`
  ).run(
    entry.id,
    entry.mode,
    entry.title,
    entry.message,
    entry.priority,
    entry.saveAsNotice ? 1 : 0,
    entry.zion,
    JSON.stringify(entry.items),
    entry.scheduledAt,
    entry.createdAt,
    entry.updatedAt
  );

  return entry;
}

export function deleteScheduledPush(id: string): boolean {
  const info = db.prepare('DELETE FROM push_scheduled WHERE id = ?').run(id);
  return Number(info.changes) > 0;
}

export async function dispatchItemsPush(
  rawItems: ScheduledPushItemRef[],
  triggeredBy: PushTriggerType
): Promise<PushLogEntry> {
  const resolved: Array<{ type: 'notice' | 'exam'; id: string; title: string; body: string; url: string }> = [];
  for (const raw of rawItems) {
    const type = raw?.type === 'exam' ? 'exam' : 'notice';
    const id = String(raw?.id ?? '').trim();
    if (!id) continue;
    if (type === 'notice') {
      const row = db.prepare('SELECT id, title, message, priority FROM notices WHERE id = ?').get(id) as
        | { id: string; title: string; message: string; priority: string }
        | undefined;
      if (row) {
        resolved.push({
          type: 'notice',
          id: row.id,
          title: row.priority === 'important' ? `Important: ${row.title}` : row.title,
          body: row.message || 'Tap to read the full notice.',
          url: `/?notice=${encodeURIComponent(row.id)}`,
        });
      }
    } else {
      const row = db.prepare('SELECT id, title, subtitle, note, startDateTime FROM exams WHERE id = ?').get(id) as
        | { id: string; title: string; subtitle: string; note: string; startDateTime: string }
        | undefined;
      if (row) {
        resolved.push({
          type: 'exam',
          id: row.id,
          title: `Exam: ${row.title}`,
          body: row.subtitle || row.note || `Starts ${String(row.startDateTime || '').replace('T', ' ')}`,
          url: `/?exam=${encodeURIComponent(row.id)}`,
        });
      }
    }
  }

  if (resolved.length === 0) {
    throw new Error('Selected items were not found.');
  }

  const title =
    resolved.length === 1
      ? resolved[0].title
      : `${resolved.length} New Updates on Exam Portal`;
  const body =
    resolved.length === 1
      ? resolved[0].body
      : resolved.map((it) => it.title.replace(/^(Important|Exam):\s*/i, '')).join(' • ');
  const url = resolved.length === 1 ? resolved[0].url : '/';
  const sourceType = resolved.length === 1 ? resolved[0].type : 'batch';

  return sendPushToAll({
    title,
    body,
    url,
    tag: resolved.length === 1 ? `${resolved[0].type}-${resolved[0].id}` : `batch-${Date.now()}`,
    sourceType,
    itemIds: resolved.map((r) => r.id),
    triggeredBy,
  });
}

export async function dispatchCustomPush(
  input: {
    title: string;
    message: string;
    priority: 'normal' | 'important';
    saveAsNotice: boolean;
    zion: string;
  },
  triggeredBy: PushTriggerType,
  onNoticeCreated?: () => void
): Promise<{ log: PushLogEntry; savedNotice?: ExamNotice }> {
  const title = input.title.trim();
  const message = input.message.trim();
  if (!title) throw new Error('Notification title is required.');

  let savedNotice: ExamNotice | undefined;
  let url = '/';
  let itemIds: string[] = [];

  if (input.saveAsNotice) {
    const now = new Date().toISOString();
    savedNotice = {
      id: crypto.randomUUID(),
      title,
      message,
      examDateTime: '',
      zion: input.zion || 'ALL',
      priority: input.priority === 'important' ? 'important' : 'normal',
      active: true,
      createdAt: now,
      updatedAt: now,
    };
    db.prepare(
      'INSERT INTO notices (id, title, message, examDateTime, zion, priority, active, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      savedNotice.id,
      savedNotice.title,
      savedNotice.message,
      '',
      savedNotice.zion,
      savedNotice.priority,
      1,
      savedNotice.createdAt,
      savedNotice.updatedAt
    );
    onNoticeCreated?.();
    url = `/?notice=${encodeURIComponent(savedNotice.id)}`;
    itemIds = [savedNotice.id];
  }

  const log = await sendPushToAll({
    title: input.priority === 'important' ? `Important: ${title}` : title,
    body: message || 'Tap to open Exam Portal.',
    url,
    tag: savedNotice ? `notice-${savedNotice.id}` : `custom-${Date.now()}`,
    sourceType: savedNotice ? 'notice' : 'custom',
    itemIds,
    triggeredBy,
  });

  return { log, savedNotice };
}

let schedulerTimer: NodeJS.Timeout | null = null;
let processingDue = false;

export async function processDueScheduledPushes(onNoticeCreated?: () => void): Promise<number> {
  if (processingDue) return 0;
  processingDue = true;
  let processed = 0;

  try {
    const nowIso = new Date().toISOString();
    const dueRows = db
      .prepare(
        `SELECT * FROM push_scheduled
         WHERE status = 'pending' AND scheduledAt <= ?
         ORDER BY scheduledAt ASC
         LIMIT 20`
      )
      .all(nowIso) as Record<string, unknown>[];

    for (const row of dueRows) {
      const entry = rowToScheduledPush(row);
      const claim = db
        .prepare("UPDATE push_scheduled SET status = 'processing', updatedAt = ? WHERE id = ? AND status = 'pending'")
        .run(new Date().toISOString(), entry.id);
      if (Number(claim.changes) === 0) continue;

      try {
        let log: PushLogEntry;
        if (entry.mode === 'items') {
          log = await dispatchItemsPush(entry.items, 'scheduled');
        } else {
          const result = await dispatchCustomPush(
            {
              title: entry.title,
              message: entry.message,
              priority: entry.priority,
              saveAsNotice: entry.saveAsNotice,
              zion: entry.zion,
            },
            'scheduled',
            onNoticeCreated
          );
          log = result.log;
        }
        db.prepare(
          "UPDATE push_scheduled SET status = 'sent', sentLogId = ?, error = '', updatedAt = ? WHERE id = ?"
        ).run(log.id, new Date().toISOString(), entry.id);
        processed += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        db.prepare("UPDATE push_scheduled SET status = 'failed', error = ?, updatedAt = ? WHERE id = ?").run(
          msg.slice(0, 300),
          new Date().toISOString(),
          entry.id
        );
        console.error('[WebPush] Scheduled push failed:', entry.id, msg);
      }
    }
  } finally {
    processingDue = false;
  }

  return processed;
}

export function startPushScheduler(onNoticeCreated?: () => void): void {
  if (schedulerTimer) return;
  // Recover any stale 'processing' rows left by an unexpected restart
  try {
    db.prepare("UPDATE push_scheduled SET status = 'pending' WHERE status = 'processing'").run();
  } catch {
    // ignore
  }
  const tick = () => {
    void processDueScheduledPushes(onNoticeCreated).catch((err) =>
      console.error('[WebPush] Scheduler tick error:', err)
    );
  };
  schedulerTimer = setInterval(tick, 20000);
  schedulerTimer.unref?.();
  // Also run shortly after startup
  setTimeout(tick, 4000).unref?.();
}

export function stopPushScheduler(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}
