import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import type { AppSettings } from '../shared/types.js';

function resolvePersistentDataDir(): string {
  if (process.env.DATA_DIR && process.env.DATA_DIR.trim()) {
    const customDir = path.resolve(process.env.DATA_DIR.trim());
    fs.mkdirSync(customDir, { recursive: true });
    return customDir;
  }

  const cwd = process.cwd();
  const hbuildsMarker = `${path.sep}hbuilds${path.sep}versions${path.sep}`;
  const idx = cwd.indexOf(hbuildsMarker);
  if (idx !== -1) {
    const domainRoot = cwd.slice(0, idx);
    const persistentDir = path.join(domainRoot, 'persistent-data');
    fs.mkdirSync(persistentDir, { recursive: true });
    const targetDb = path.join(persistentDir, 'exam_platform.db');
    const targetDbSize = fs.existsSync(targetDb) ? fs.statSync(targetDb).size : 0;
    console.log(`[DB] persistentDir=${persistentDir} targetDbSize=${targetDbSize}`);

    // One-time auto-migration: if persistent DB doesn't exist yet (or is still an empty initial schema),
    // recover the most populated DB from previous builds (including restored backup version folders).
    if (targetDbSize < 220000) {
      const versionsDir = path.join(domainRoot, 'hbuilds', 'versions');
      let bestDir: string | null = null;
      let bestSize = targetDbSize;
      let bestMtime = 0;
      try {
        const entries = fs.readdirSync(versionsDir, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          const candidateDataDir = path.join(versionsDir, entry.name, 'nodejs', 'data');
          const candidateDb = path.join(candidateDataDir, 'exam_platform.db');
          try {
            if (!fs.existsSync(candidateDb)) {
              console.log(`[DB] scan ${entry.name}: no exam_platform.db`);
              continue;
            }
            const st = fs.statSync(candidateDb);
            console.log(`[DB] scan ${entry.name}: exam_platform.db size=${st.size}`);
            if (st.size > bestSize || (st.size === bestSize && st.mtimeMs > bestMtime)) {
              bestSize = st.size;
              bestMtime = st.mtimeMs;
              bestDir = candidateDataDir;
            }
          } catch (e) {
            console.log(`[DB] scan ${entry.name}: err=${String(e)}`);
          }
        }
        // Also check current cwd/data as fallback
        const localData = path.join(cwd, 'data');
        const localDb = path.join(localData, 'exam_platform.db');
        if (fs.existsSync(localDb)) {
          const st = fs.statSync(localDb);
          if (st.size > bestSize) {
            bestSize = st.size;
            bestDir = localData;
          }
        }

        if (bestDir && bestSize > targetDbSize) {
          for (const file of ['exam_platform.db-wal', 'exam_platform.db-shm']) {
            const stale = path.join(persistentDir, file);
            if (fs.existsSync(stale)) {
              try { fs.unlinkSync(stale); } catch { /* ignore */ }
            }
          }
          for (const file of ['exam_platform.db', 'exam_platform.db-wal', 'exam_platform.db-shm']) {
            const src = path.join(bestDir, file);
            if (fs.existsSync(src)) {
              fs.copyFileSync(src, path.join(persistentDir, file));
            }
          }
          const srcUploads = path.join(bestDir, 'uploads');
          const dstUploads = path.join(persistentDir, 'uploads');
          if (fs.existsSync(srcUploads)) {
            fs.mkdirSync(dstUploads, { recursive: true });
            for (const f of fs.readdirSync(srcUploads)) {
              const s = path.join(srcUploads, f);
              const d = path.join(dstUploads, f);
              try {
                if (fs.statSync(s).isFile() && !fs.existsSync(d)) {
                  fs.copyFileSync(s, d);
                }
              } catch {
                // ignore individual file copy error
              }
            }
          }
          console.log(`[DB] Migrated existing live data from ${bestDir} (${bestSize} bytes) -> ${persistentDir}`);
        }
      } catch (err) {
        console.error('[DB] Auto-migration scan error:', err);
      }
    }
    return persistentDir;
  }

  const localDir = path.resolve(cwd, 'data');
  if (!fs.existsSync(localDir)) {
    fs.mkdirSync(localDir, { recursive: true });
  }
  return localDir;
}

export const DATA_DIR = resolvePersistentDataDir();

const DB_PATH = path.join(DATA_DIR, 'exam_platform.db');
export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA busy_timeout = 10000;
  PRAGMA cache_size = -64000;
  PRAGMA temp_store = MEMORY;
  PRAGMA mmap_size = 268435456;
  PRAGMA wal_autocheckpoint = 1000;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS zions (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    description TEXT DEFAULT '',
    createdAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS participants (
    id TEXT PRIMARY KEY,
    fullName TEXT NOT NULL UNIQUE COLLATE NOCASE,
    zion TEXT NOT NULL,
    memberCode TEXT DEFAULT '',
    phone TEXT DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    createdAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS exams (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    subtitle TEXT DEFAULT '',
    note TEXT DEFAULT '',
    startDateTime TEXT NOT NULL,
    endDateTime TEXT NOT NULL,
    defaultPoints INTEGER NOT NULL DEFAULT 5,
    timeLimitMinutes INTEGER,
    passingPercent INTEGER NOT NULL DEFAULT 40,
    shuffleQuestions INTEGER NOT NULL DEFAULT 0,
    shuffleOptions INTEGER NOT NULL DEFAULT 0,
    allowRetake INTEGER NOT NULL DEFAULT 0,
    scorePolicy TEXT NOT NULL DEFAULT 'highest',
    showResultImmediately INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'published',
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS questions (
    id TEXT PRIMARY KEY,
    examId TEXT NOT NULL,
    orderIndex INTEGER NOT NULL,
    text TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'single',
    points INTEGER NOT NULL DEFAULT 5,
    explanation TEXT DEFAULT '',
    optionsJson TEXT NOT NULL,
    FOREIGN KEY (examId) REFERENCES exams(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS submissions (
    id TEXT PRIMARY KEY,
    examId TEXT NOT NULL,
    participantId TEXT NOT NULL,
    participantName TEXT NOT NULL,
    zion TEXT NOT NULL,
    answersJson TEXT NOT NULL,
    score REAL NOT NULL,
    maxScore REAL NOT NULL,
    percentage REAL NOT NULL,
    passed INTEGER NOT NULL,
    correctCount INTEGER NOT NULL,
    totalQuestions INTEGER NOT NULL,
    startedAt TEXT NOT NULL,
    submittedAt TEXT NOT NULL,
    durationSeconds INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (examId) REFERENCES exams(id) ON DELETE CASCADE,
    FOREIGN KEY (participantId) REFERENCES participants(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS notices (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    message TEXT NOT NULL DEFAULT '',
    examDateTime TEXT DEFAULT '',
    zion TEXT NOT NULL DEFAULT 'ALL',
    priority TEXT NOT NULL DEFAULT 'normal',
    active INTEGER NOT NULL DEFAULT 1,
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS exam_live_links (
    id TEXT PRIMARY KEY,
    examId TEXT NOT NULL,
    token TEXT NOT NULL UNIQUE,
    durationMinutes INTEGER NOT NULL,
    expiresAt TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    createdAt TEXT NOT NULL,
    FOREIGN KEY (examId) REFERENCES exams(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS reactions (
    targetType TEXT NOT NULL,
    targetId TEXT NOT NULL,
    hearts INTEGER NOT NULL DEFAULT 0,
    thumbsUp INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (targetType, targetId)
  );

  CREATE TABLE IF NOT EXISTS reaction_votes (
    targetType TEXT NOT NULL,
    targetId TEXT NOT NULL,
    kind TEXT NOT NULL,
    voterKey TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    PRIMARY KEY (targetType, targetId, kind, voterKey)
  );

  CREATE INDEX IF NOT EXISTS idx_questions_exam ON questions(examId, orderIndex);
  CREATE INDEX IF NOT EXISTS idx_submissions_exam ON submissions(examId);
  CREATE INDEX IF NOT EXISTS idx_submissions_participant ON submissions(participantId);
  CREATE INDEX IF NOT EXISTS idx_submissions_exam_participant ON submissions(examId, participantId);
  CREATE INDEX IF NOT EXISTS idx_submissions_submitted ON submissions(submittedAt DESC);
  CREATE TABLE IF NOT EXISTS managements (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    description TEXT DEFAULT '',
    joinCode TEXT NOT NULL UNIQUE COLLATE NOCASE,
    isDefault INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS hosts (
    id TEXT PRIMARY KEY,
    managementId TEXT NOT NULL,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    passwordHash TEXT NOT NULL,
    displayName TEXT DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    createdAt TEXT NOT NULL,
    FOREIGN KEY (managementId) REFERENCES managements(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    passwordHash TEXT DEFAULT '',
    googleSub TEXT DEFAULT '',
    fullName TEXT NOT NULL,
    zion TEXT DEFAULT '',
    branch TEXT DEFAULT '',
    phone TEXT DEFAULT '',
    managementId TEXT DEFAULT '',
    participantId TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'onboarding',
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS old_status_transfers (
    id TEXT PRIMARY KEY,
    oldParticipantId TEXT NOT NULL,
    targetUserId TEXT NOT NULL,
    targetParticipantId TEXT NOT NULL,
    copiedCount INTEGER NOT NULL DEFAULT 0,
    copiedAt TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_old_status_transfers_old ON old_status_transfers(oldParticipantId);
  CREATE INDEX IF NOT EXISTS idx_hosts_management ON hosts(managementId);
  CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);
  CREATE INDEX IF NOT EXISTS idx_users_management ON users(managementId);
  CREATE INDEX IF NOT EXISTS idx_reaction_votes_voter ON reaction_votes(voterKey);
  CREATE INDEX IF NOT EXISTS idx_exam_live_links_exam ON exam_live_links(examId);
  CREATE INDEX IF NOT EXISTS idx_exam_live_links_exam_token ON exam_live_links(examId, token);

  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id TEXT PRIMARY KEY,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    userAgent TEXT DEFAULT '',
    deviceLabel TEXT DEFAULT '',
    userId TEXT DEFAULT '',
    zion TEXT DEFAULT '',
    visitorId TEXT DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS push_logs (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL DEFAULT '/',
    sourceType TEXT NOT NULL DEFAULT 'custom',
    itemIdsJson TEXT NOT NULL DEFAULT '[]',
    sentCount INTEGER NOT NULL DEFAULT 0,
    failedCount INTEGER NOT NULL DEFAULT 0,
    removedCount INTEGER NOT NULL DEFAULT 0,
    totalDevices INTEGER NOT NULL DEFAULT 0,
    triggeredBy TEXT NOT NULL DEFAULT 'manual',
    createdAt TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_push_subscriptions_active ON push_subscriptions(active, updatedAt DESC);
  CREATE INDEX IF NOT EXISTS idx_push_logs_created ON push_logs(createdAt DESC);

  CREATE TABLE IF NOT EXISTS push_scheduled (
    id TEXT PRIMARY KEY,
    mode TEXT NOT NULL DEFAULT 'custom',
    title TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT 'normal',
    saveAsNotice INTEGER NOT NULL DEFAULT 0,
    zion TEXT NOT NULL DEFAULT 'ALL',
    itemsJson TEXT NOT NULL DEFAULT '[]',
    scheduledAt TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    error TEXT DEFAULT '',
    sentLogId TEXT DEFAULT '',
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_push_scheduled_due ON push_scheduled(status, scheduledAt ASC);
`);

function ensureColumn(table: string, column: string, definition: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensureColumn('zions', 'codePrefix', "TEXT DEFAULT ''");
ensureColumn('participants', 'approvalStatus', "TEXT NOT NULL DEFAULT 'approved'");
ensureColumn('participants', 'appliedViaLink', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('participants', 'managementId', "TEXT NOT NULL DEFAULT 'mgmt-default'");
ensureColumn('participants', 'branch', "TEXT DEFAULT ''");
ensureColumn('participants', 'userId', "TEXT DEFAULT ''");
ensureColumn('users', 'claimedParticipantId', "TEXT DEFAULT ''");
ensureColumn('users', 'claimStatus', "TEXT DEFAULT 'none'");
ensureColumn('exams', 'resultDateTime', "TEXT DEFAULT ''");
ensureColumn('submissions', 'clientSubmissionId', 'TEXT');
ensureColumn('submissions', 'managementId', "TEXT NOT NULL DEFAULT 'mgmt-default'");

// Clean up orphaned joined user accounts & stale transfer records whose linked participant was already deleted
try {
  db.exec(`
    DELETE FROM users
    WHERE status = 'joined'
      AND participantId != ''
      AND participantId NOT IN (SELECT id FROM participants);
    DELETE FROM old_status_transfers
    WHERE targetParticipantId NOT IN (SELECT id FROM participants)
       OR targetUserId NOT IN (SELECT id FROM users);
  `);
} catch {
  // ignore cleanup errors on empty initial DB
}

export const DEFAULT_MANAGEMENT_ID = 'mgmt-default';

export function generateJoinCode(prefix = 'MGMT'): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 4) || 'MGMT';
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 4);
  return `${cleanPrefix}-${rand}`;
}

function ensureDefaultManagement() {
  const existing = db.prepare('SELECT id FROM managements LIMIT 1').get() as { id: string } | undefined;
  if (!existing) {
    db.prepare(
      'INSERT INTO managements (id, name, description, joinCode, isDefault, createdAt) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(
      DEFAULT_MANAGEMENT_ID,
      'Main Management',
      'Default management containing existing members and scores.',
      'MAIN2026',
      1,
      new Date().toISOString()
    );
  }
  const defaultMgmt =
    (db.prepare('SELECT id FROM managements WHERE isDefault = 1 LIMIT 1').get() as { id: string } | undefined) ??
    (db.prepare('SELECT id FROM managements ORDER BY createdAt ASC LIMIT 1').get() as { id: string } | undefined);
  const fallbackId = defaultMgmt?.id || DEFAULT_MANAGEMENT_ID;
  db.prepare("UPDATE participants SET managementId = ? WHERE managementId IS NULL OR managementId = ''").run(fallbackId);
  db.prepare("UPDATE submissions SET managementId = ? WHERE managementId IS NULL OR managementId = ''").run(fallbackId);
}

ensureDefaultManagement();

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_participants_active_status
  ON participants(active, approvalStatus);

  CREATE INDEX IF NOT EXISTS idx_participants_management
  ON participants(managementId);

  CREATE INDEX IF NOT EXISTS idx_submissions_management
  ON submissions(managementId);

  CREATE UNIQUE INDEX IF NOT EXISTS idx_submissions_client_id
  ON submissions(clientSubmissionId)
  WHERE clientSubmissionId IS NOT NULL;
`);

export function isSqliteBusyError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /SQLITE_BUSY|database is locked|SQLITE_LOCKED/i.test(msg);
}

export function withWriteTransaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw err;
  }
}

export function checkpointWal() {
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {
    // ignore checkpoint error during shutdown
  }
}

export function deriveZionPrefix(zionName: string): string {
  const clean = zionName.trim();
  if (!clean) return 'M';
  const afterZion = /^zion\s+([a-zA-Z0-9])/i.exec(clean);
  if (afterZion?.[1]) {
    return afterZion[1].toUpperCase();
  }
  const firstAlpha = /[a-zA-Z0-9]/.exec(clean);
  return firstAlpha ? firstAlpha[0].toUpperCase() : 'M';
}

export function getZionPrefix(zionName: string): string {
  const clean = zionName.trim();
  if (!clean) return 'M';
  const row = db
    .prepare('SELECT codePrefix FROM zions WHERE name = ? COLLATE NOCASE')
    .get(clean) as { codePrefix?: string } | undefined;
  const custom = (row?.codePrefix ?? '').trim().toUpperCase();
  if (custom) return custom;
  return deriveZionPrefix(clean);
}

export function getNextMemberCode(zionName: string): { prefix: string; memberCode: string } {
  const prefix = getZionPrefix(zionName);
  const rows = db
    .prepare("SELECT memberCode FROM participants WHERE memberCode IS NOT NULL AND memberCode != ''")
    .all() as { memberCode: string }[];

  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^${escaped}-(\\d+)$`, 'i');
  let maxNum = 0;
  for (const r of rows) {
    const m = pattern.exec(r.memberCode.trim());
    if (m) {
      const n = Number(m[1]);
      if (n > maxNum) maxNum = n;
    }
  }
  const nextNum = maxNum + 1;
  return {
    prefix,
    memberCode: `${prefix}-${String(nextNum).padStart(3, '0')}`,
  };
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function ensureAuthDefaults() {
  const upsertIfMissing = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  upsertIfMissing.run('adminUsername', 'surya11008');
  upsertIfMissing.run('adminEmail', 'admin11008@gmail.com');
  upsertIfMissing.run('adminPasswordHash', hashPassword('Suri742766.'));
  upsertIfMissing.run('authSecret', crypto.randomBytes(32).toString('hex'));
}

ensureAuthDefaults();

function getSettingValue(key: string): string | undefined {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value;
}

export function getAdminEmail(): string {
  return (process.env.ADMIN_EMAIL || getSettingValue('adminEmail') || 'admin11008@gmail.com').trim().toLowerCase();
}

export function isAdminEmail(email: string | undefined | null): boolean {
  if (!email) return false;
  return email.trim().toLowerCase() === getAdminEmail();
}

export function verifyAdminCredentials(username: string, password: string): boolean {
  const expectedUser = getSettingValue('adminUsername') ?? 'surya11008';
  const expectedEmail = getAdminEmail();
  const storedHash = getSettingValue('adminPasswordHash');
  if (!storedHash) return false;
  const input = username.trim().toLowerCase();
  if (input !== expectedUser.toLowerCase() && input !== expectedEmail) return false;
  return verifyPassword(password, storedHash);
}

export type StaffTokenPayload = {
  username: string;
  role: 'admin' | 'host';
  managementId?: string;
  hostId?: string;
  displayName?: string;
};

export function createStaffToken(info: StaffTokenPayload): string {
  const secret = getSettingValue('authSecret') || 'fallback-secret';
  const payload = Buffer.from(
    JSON.stringify({
      u: info.username,
      r: info.role,
      m: info.managementId || undefined,
      h: info.hostId || undefined,
      d: info.displayName || undefined,
      exp: Date.now() + 365 * 24 * 60 * 60 * 1000,
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function createAdminToken(username: string): string {
  return createStaffToken({ username, role: 'admin' });
}

export function verifyStaffToken(token: string | undefined | null): StaffTokenPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const secret = getSettingValue('authSecret') || 'fallback-secret';
  const expectedSig = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      u?: string;
      r?: 'admin' | 'host';
      m?: string;
      h?: string;
      d?: string;
      exp?: number;
    };
    if (!parsed.u || !parsed.exp || Date.now() > parsed.exp) return null;
    const role = parsed.r || 'admin';
    if (role === 'admin') {
      const currentAdmin = getSettingValue('adminUsername') ?? 'surya11008';
      if (parsed.u !== currentAdmin) return null;
      return { username: parsed.u, role: 'admin' };
    }
    if (role === 'host' && parsed.h && parsed.m) {
      const hostRow = db
        .prepare('SELECT id, username, managementId, displayName, active FROM hosts WHERE id = ?')
        .get(parsed.h) as { id: string; username: string; managementId: string; displayName: string; active: number } | undefined;
      if (!hostRow || !hostRow.active) return null;
      return {
        username: hostRow.username,
        role: 'host',
        managementId: hostRow.managementId,
        hostId: hostRow.id,
        displayName: hostRow.displayName || hostRow.username,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function verifyAdminToken(token: string | undefined | null): { username: string } | null {
  const staff = verifyStaffToken(token);
  if (!staff || staff.role !== 'admin') return null;
  return { username: staff.username };
}

export function verifyHostCredentials(
  username: string,
  password: string
): { id: string; username: string; managementId: string; displayName: string } | null {
  const row = db
    .prepare('SELECT id, username, managementId, passwordHash, displayName, active FROM hosts WHERE username = ? COLLATE NOCASE')
    .get(username.trim()) as
    | { id: string; username: string; managementId: string; passwordHash: string; displayName: string; active: number }
    | undefined;
  if (!row || !row.active) return null;
  if (!verifyPassword(password, row.passwordHash)) return null;
  return {
    id: row.id,
    username: row.username,
    managementId: row.managementId,
    displayName: row.displayName || row.username,
  };
}

export function createUserToken(userId: string): string {
  const secret = getSettingValue('authSecret') || 'fallback-secret';
  const payload = Buffer.from(
    JSON.stringify({ uid: userId, t: 'user', exp: Date.now() + 365 * 24 * 60 * 60 * 1000 })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyUserToken(token: string | undefined | null): { userId: string } | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const secret = getSettingValue('authSecret') || 'fallback-secret';
  const expectedSig = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      uid?: string;
      t?: string;
      exp?: number;
    };
    if (!parsed.uid || parsed.t !== 'user' || !parsed.exp || Date.now() > parsed.exp) return null;
    return { userId: parsed.uid };
  } catch {
    return null;
  }
}

export function getSettings(): AppSettings {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    organizationName: map.get('organizationName') ?? 'Exam',
    adminUsername: map.get('adminUsername') ?? 'surya11008',
    defaultQuestionPoints: Number(map.get('defaultQuestionPoints') ?? 5),
    requireMemberApproval: map.get('requireMemberApproval') !== 'false',
    googleClientId: map.get('googleClientId') ?? (process.env.GOOGLE_CLIENT_ID || ''),
  };
}

export function updateSettings(patch: Partial<AppSettings>): AppSettings {
  const upsert = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  );
  if (patch.organizationName !== undefined) {
    upsert.run('organizationName', patch.organizationName.trim() || 'Exam');
  }
  if (patch.adminUsername !== undefined && patch.adminUsername.trim()) {
    upsert.run('adminUsername', patch.adminUsername.trim());
  }
  if (patch.adminPassword !== undefined && patch.adminPassword.length > 0) {
    upsert.run('adminPasswordHash', hashPassword(patch.adminPassword));
  }
  if (patch.defaultQuestionPoints !== undefined) {
    const pts = Math.max(1, Math.round(Number(patch.defaultQuestionPoints) || 5));
    upsert.run('defaultQuestionPoints', String(pts));
  }
  if (patch.requireMemberApproval !== undefined) {
    upsert.run('requireMemberApproval', patch.requireMemberApproval ? 'true' : 'false');
  }
  if (patch.googleClientId !== undefined) {
    upsert.run('googleClientId', patch.googleClientId.trim());
  }
  return getSettings();
}
