import express from 'express';
import cors from 'cors';
import compression from 'compression';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { RESTORE_OLD_STATUS_DATA } from './restoreOldStatusData.js';
import {
  DATA_DIR,
  DEFAULT_MANAGEMENT_ID,
  checkpointWal,
  createStaffToken,
  createUserToken,
  db,
  deriveZionPrefix,
  generateJoinCode,
  getNextMemberCode,
  getSettings,
  hashPassword,
  isAdminEmail,
  isSqliteBusyError,
  updateSettings,
  verifyAdminCredentials,
  verifyHostCredentials,
  verifyPassword,
  verifyStaffToken,
  verifyUserToken,
  withWriteTransaction,
  type StaffTokenPayload,
} from './db.js';
import { renderNoticeOgImage } from './noticeOgImage.js';
import {
  clearPushLogs,
  createScheduledPush,
  deleteScheduledPush,
  dispatchCustomPush,
  dispatchItemsPush,
  ensureVapidConfigured,
  getPushAdminStatus,
  getPushAutoSend,
  getPushPublicKey,
  removePushSubscriptionByEndpoint,
  removePushSubscriptionById,
  savePushSubscription,
  sendPushToAll,
  setPushAutoSend,
  startPushScheduler,
  stopPushScheduler,
} from './webPush.js';
import type {
  Exam,
  ExamLiveLink,
  ExamNotice,
  HostAccount,
  Management,
  Participant,
  Question,
  QuestionOption,
  ReactionMap,
  ReactionTargetType,
  ScoreCell,
  ScoreMatrixExamColumn,
  ScoreMatrixResponse,
  ScoreMatrixRow,
  Submission,
  SubmissionAnswerDetail,
  SubmissionWithDetails,
  UserAccount,
  ZionGroup,
} from '../shared/types.js';

const app = express();
const PORT = Number(process.env.PORT) || 3001;
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const MIME_TO_EXT: Record<string, { ext: string; kind: 'image' | 'video' }> = {
  'image/png': { ext: 'png', kind: 'image' },
  'image/jpeg': { ext: 'jpg', kind: 'image' },
  'image/jpg': { ext: 'jpg', kind: 'image' },
  'image/gif': { ext: 'gif', kind: 'image' },
  'image/webp': { ext: 'webp', kind: 'image' },
  'video/mp4': { ext: 'mp4', kind: 'video' },
  'video/webm': { ext: 'webm', kind: 'video' },
  'video/quicktime': { ext: 'mov', kind: 'video' },
  'video/x-m4v': { ext: 'm4v', kind: 'video' },
  'video/ogg': { ext: 'ogv', kind: 'video' },
};

app.set('trust proxy', 1);
app.disable('x-powered-by');

const ALLOWED_SERVER_ORIGINS = new Set(
  (
    process.env.ALLOWED_ORIGINS ||
    'https://exam.sni.org.in,https://exam-sni-app.web.app,https://exam-sni-app.firebaseapp.com,http://localhost:5173,http://localhost:3001'
  )
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)
);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || ALLOWED_SERVER_ORIGINS.has(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error('Origin not allowed by CORS'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);

// HTTP Security Headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  }
  next();
});

// Simple sliding-window in-memory rate limiter for /api routes
const apiRateMap = new Map<string, { count: number; resetAt: number }>();
app.use('/api', (req, res, next) => {
  const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
  const isSensitive =
    /\/(login|signup|upload|google)/i.test(req.path);
  const maxReqs = isSensitive ? 20 : 180;
  const bucketKey = `${isSensitive ? 'auth' : 'gen'}:${ip}`;
  const now = Date.now();
  const entry = apiRateMap.get(bucketKey);
  if (!entry || now > entry.resetAt) {
    if (apiRateMap.size > 10000) apiRateMap.clear();
    apiRateMap.set(bucketKey, { count: 1, resetAt: now + 60_000 });
    next();
    return;
  }
  if (entry.count >= maxReqs) {
    res.status(429).json({ error: 'Too many requests. Please wait a minute and try again.' });
    return;
  }
  entry.count += 1;
  next();
});
app.use(
  compression({
    level: 6,
    threshold: 1024,
    filter: (req, res) => {
      if (req.path === '/api/live-events') return false;
      return compression.filter(req, res);
    },
  })
);
app.use(express.json({ limit: '5mb' }));
app.use('/uploads', express.static(UPLOADS_DIR, { maxAge: '30d', immutable: true }));

app.post(
  '/api/media/upload',
  requireAdmin,
  express.raw({ type: ['image/*', 'video/*'], limit: '50mb' }),
  (req, res) => {
    const contentType = String(req.headers['content-type'] || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    const mapped = MIME_TO_EXT[contentType];
    if (!mapped) {
      res.status(400).json({ error: 'Unsupported file type. Upload PNG, JPG, GIF, WEBP, MP4, WEBM, or MOV.' });
      return;
    }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      res.status(400).json({ error: 'Empty media file' });
      return;
    }
    const filename = `${crypto.randomUUID()}.${mapped.ext}`;
    fs.writeFileSync(path.join(UPLOADS_DIR, filename), req.body);
    res.status(201).json({
      url: `/uploads/${filename}`,
      kind: mapped.kind,
      mimeType: contentType,
      size: req.body.length,
    });
  }
);

// --- Helpers ---

function rowToManagement(r: Record<string, unknown>): Management {
  return {
    id: String(r.id),
    name: String(r.name),
    description: r.description ? String(r.description) : '',
    joinCode: String(r.joinCode),
    isDefault: Boolean(r.isDefault),
    memberCount: r.memberCount !== undefined ? Number(r.memberCount) : undefined,
    hostCount: r.hostCount !== undefined ? Number(r.hostCount) : undefined,
    createdAt: String(r.createdAt),
  };
}

function rowToHost(r: Record<string, unknown>): HostAccount {
  return {
    id: String(r.id),
    managementId: String(r.managementId),
    username: String(r.username),
    displayName: r.displayName ? String(r.displayName) : '',
    active: Boolean(r.active),
    createdAt: String(r.createdAt),
  };
}

function rowToUser(r: Record<string, unknown>): UserAccount {
  return {
    id: String(r.id),
    email: String(r.email),
    fullName: String(r.fullName),
    zion: r.zion ? String(r.zion) : '',
    branch: r.branch ? String(r.branch) : '',
    phone: r.phone ? String(r.phone) : '',
    managementId: r.managementId ? String(r.managementId) : '',
    managementName: r.managementName ? String(r.managementName) : undefined,
    participantId: r.participantId ? String(r.participantId) : '',
    memberCode: r.memberCode ? String(r.memberCode) : undefined,
    claimedParticipantId: r.claimedParticipantId ? String(r.claimedParticipantId) : '',
    claimedParticipantName: r.claimedParticipantName ? String(r.claimedParticipantName) : undefined,
    claimedParticipantZion: r.claimedParticipantZion ? String(r.claimedParticipantZion) : undefined,
    claimedParticipantCode: r.claimedParticipantCode ? String(r.claimedParticipantCode) : undefined,
    claimedParticipantSubmissions:
      r.claimedParticipantSubmissions !== undefined ? Number(r.claimedParticipantSubmissions) : undefined,
    claimStatus: (r.claimStatus as UserAccount['claimStatus']) || 'none',
    status: (r.status as UserAccount['status']) || 'onboarding',
    hasGoogle: Boolean(r.googleSub),
    createdAt: String(r.createdAt),
    updatedAt: String(r.updatedAt),
  };
}

function getManagementById(id: string): Management | null {
  const row = db.prepare('SELECT * FROM managements WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? rowToManagement(row) : null;
}

function getDefaultManagementId(): string {
  const row =
    (db.prepare('SELECT id FROM managements WHERE isDefault = 1 LIMIT 1').get() as { id: string } | undefined) ??
    (db.prepare('SELECT id FROM managements ORDER BY createdAt ASC LIMIT 1').get() as { id: string } | undefined);
  return row?.id || DEFAULT_MANAGEMENT_ID;
}

function getUserWithDetails(userId: string): UserAccount | null {
  const row = db
    .prepare(
      `SELECT u.*,
        m.name AS managementName,
        p.memberCode AS memberCode,
        cp.fullName AS claimedParticipantName,
        cp.zion AS claimedParticipantZion,
        cp.memberCode AS claimedParticipantCode,
        (SELECT COUNT(*) FROM submissions s WHERE s.participantId = u.claimedParticipantId) AS claimedParticipantSubmissions
       FROM users u
       LEFT JOIN managements m ON m.id = u.managementId
       LEFT JOIN participants p ON p.id = u.participantId
       LEFT JOIN participants cp ON cp.id = u.claimedParticipantId
       WHERE u.id = ?`
    )
    .get(userId) as Record<string, unknown> | undefined;
  return row ? rowToUser(row) : null;
}

function rowToParticipant(r: Record<string, unknown>): Participant {
  return {
    id: String(r.id),
    fullName: String(r.fullName),
    zion: String(r.zion),
    branch: r.branch ? String(r.branch) : '',
    memberCode: r.memberCode ? String(r.memberCode) : '',
    phone: r.phone ? String(r.phone) : '',
    managementId: r.managementId ? String(r.managementId) : DEFAULT_MANAGEMENT_ID,
    userId: r.userId ? String(r.userId) : '',
    active: Boolean(r.active),
    approvalStatus: (r.approvalStatus as Participant['approvalStatus']) || 'approved',
    appliedViaLink: Boolean(r.appliedViaLink),
    createdAt: String(r.createdAt),
  };
}

function rowToQuestion(r: Record<string, unknown>, hideCorrect = false): Question {
  const options = JSON.parse(String(r.optionsJson)) as QuestionOption[];
  return {
    id: String(r.id),
    examId: String(r.examId),
    orderIndex: Number(r.orderIndex),
    text: String(r.text),
    type: r.type as Question['type'],
    points: Number(r.points),
    explanation: r.explanation ? String(r.explanation) : '',
    options: hideCorrect
      ? options.map((o) => ({ id: o.id, text: o.text, isCorrect: false }))
      : options,
  };
}

function rowToExam(r: Record<string, unknown>): Exam {
  return {
    id: String(r.id),
    title: String(r.title),
    subtitle: r.subtitle ? String(r.subtitle) : '',
    note: r.note ? String(r.note) : '',
    startDateTime: String(r.startDateTime),
    endDateTime: String(r.endDateTime),
    resultDateTime: r.resultDateTime ? String(r.resultDateTime) : '',
    defaultPoints: Number(r.defaultPoints),
    timeLimitMinutes: r.timeLimitMinutes != null ? Number(r.timeLimitMinutes) : null,
    passingPercent: Number(r.passingPercent),
    shuffleQuestions: Boolean(r.shuffleQuestions),
    shuffleOptions: Boolean(r.shuffleOptions),
    allowRetake: Boolean(r.allowRetake),
    scorePolicy: (r.scorePolicy as Exam['scorePolicy']) || 'highest',
    showResultImmediately: Boolean(r.showResultImmediately),
    status: (r.status as Exam['status']) || 'published',
    createdAt: String(r.createdAt),
    updatedAt: String(r.updatedAt),
  };
}

function getIsoWeekRange(isoWeekStr: string): { start: string; end: string } | null {
  // Format: YYYY-Www (e.g., 2026-W50)
  const match = /^(\d{4})-W(\d{2})$/.exec(isoWeekStr.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const week = Number(match[2]);
  if (week < 1 || week > 53) return null;

  // Jan 4th is always in ISO week 1
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Day = jan4.getUTCDay() || 7; // 1=Mon .. 7=Sun
  const week1Monday = new Date(jan4);
  week1Monday.setUTCDate(jan4.getUTCDate() - (jan4Day - 1));

  const targetMonday = new Date(week1Monday);
  targetMonday.setUTCDate(week1Monday.getUTCDate() + (week - 1) * 7);
  const targetSunday = new Date(targetMonday);
  targetSunday.setUTCDate(targetMonday.getUTCDate() + 6);

  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  return { start: fmt(targetMonday), end: fmt(targetSunday) };
}

function parseAppDateTime(value: string, tzOffsetMinutes = -330): Date {
  const trimmed = String(value || '').trim();
  if (!trimmed) return new Date(NaN);
  if (/Z$|[+-]\d{2}:?\d{2}$/i.test(trimmed)) {
    return new Date(trimmed);
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(trimmed);
  if (m) {
    const [, y, mo, d, h, mi, s = '0'] = m;
    const utcWallMs = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
    return new Date(utcWallMs + tzOffsetMinutes * 60 * 1000);
  }
  return new Date(trimmed);
}

function getSafeTzOffset(raw: unknown): number {
  const n = Number(raw);
  if (Number.isFinite(n) && n >= -840 && n <= 840) {
    return n;
  }
  return -330; // Default IST (+05:30)
}

function matchesDateFilter(
  examDate: string,
  query: {
    filterMode?: string;
    date?: string;
    week?: string;
    month?: string;
    fromDate?: string;
    toDate?: string;
  }
): boolean {
  const mode = query.filterMode || 'all';
  if (mode === 'date' && query.date) {
    return examDate === query.date;
  }
  if (mode === 'week' && query.week) {
    const range = getIsoWeekRange(query.week);
    if (!range) return true;
    return examDate >= range.start && examDate <= range.end;
  }
  if (mode === 'month' && query.month) {
    return examDate.startsWith(query.month);
  }
  if (mode === 'range') {
    if (query.fromDate && examDate < query.fromDate) return false;
    if (query.toDate && examDate > query.toDate) return false;
    return true;
  }
  return true;
}

function ensureZionExists(zionName: string) {
  const clean = zionName.trim();
  if (!clean) return;
  const existing = db.prepare('SELECT id FROM zions WHERE name = ? COLLATE NOCASE').get(clean);
  if (!existing) {
    db.prepare('INSERT INTO zions (id, name, description, codePrefix, createdAt) VALUES (?, ?, ?, ?, ?)').run(
      crypto.randomUUID(),
      clean,
      '',
      deriveZionPrefix(clean),
      new Date().toISOString()
    );
  }
}

function extractAdminToken(req: express.Request): string | undefined {
  const headerToken = req.headers['x-admin-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  return undefined;
}

function extractUserToken(req: express.Request): string | undefined {
  const headerToken = req.headers['x-user-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  return undefined;
}

function getRequestStaff(req: express.Request): StaffTokenPayload | null {
  return verifyStaffToken(extractAdminToken(req));
}

function isRequestAdmin(req: express.Request): boolean {
  return getRequestStaff(req)?.role === 'admin';
}

function isRequestStaff(req: express.Request): boolean {
  return Boolean(getRequestStaff(req));
}

function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (!isRequestAdmin(req)) {
    res.status(401).json({ error: 'Admin login required' });
    return;
  }
  next();
}

function requireStaff(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (!getRequestStaff(req)) {
    res.status(401).json({ error: 'Admin or Host login required' });
    return;
  }
  next();
}

function requireUser(req: express.Request, res: express.Response, next: express.NextFunction) {
  const verified = verifyUserToken(extractUserToken(req));
  if (!verified) {
    res.status(401).json({ error: 'Please sign in first' });
    return;
  }
  (req as express.Request & { userId?: string }).userId = verified.userId;
  next();
}

// --- Routes ---

function resolveServerBuildId(): string {
  try {
    const htmlPath = path.resolve(process.cwd(), 'dist', 'index.html');
    if (fs.existsSync(htmlPath)) {
      return crypto.createHash('sha1').update(fs.readFileSync(htmlPath)).digest('hex').slice(0, 12);
    }
  } catch {
    // fallback below
  }
  return crypto.randomUUID().slice(0, 12);
}

const SERVER_BUILD_ID = resolveServerBuildId();

type LiveScope = 'all' | 'settings' | 'zions' | 'participants' | 'exams' | 'submissions' | 'notices' | 'reactions' | 'managements';
const liveClients = new Set<express.Response>();

// --- High-speed in-memory caches (invalidated automatically on every mutation) ---
const cache = {
  settings: null as ReturnType<typeof getSettings> | null,
  zions: null as ZionGroup[] | null,
  participantsAll: null as Participant[] | null,
  participantsActive: null as Participant[] | null,
  examsList: null as Exam[] | null,
  examMetaById: new Map<string, Exam>(),
  examQuestionsRawById: new Map<string, Question[]>(),
  examQuestionsStudentById: new Map<string, Question[]>(),
  examSubCountById: new Map<string, number>(),
  noticesAll: null as ExamNotice[] | null,
  noticesActive: null as ExamNotice[] | null,
  reactionCounts: null as ReactionMap | null,
};

function invalidateCacheForScope(scope: LiveScope) {
  if (scope === 'all' || scope === 'settings') {
    cache.settings = null;
  }
  if (scope === 'all' || scope === 'zions') {
    cache.zions = null;
  }
  if (scope === 'all' || scope === 'participants') {
    cache.participantsAll = null;
    cache.participantsActive = null;
  }
  if (scope === 'all' || scope === 'exams') {
    cache.examsList = null;
    cache.examMetaById.clear();
    cache.examQuestionsRawById.clear();
    cache.examQuestionsStudentById.clear();
    cache.examSubCountById.clear();
  }
  if (scope === 'all' || scope === 'submissions') {
    cache.examsList = null;
    cache.examSubCountById.clear();
    cache.participantsAll = null;
    cache.participantsActive = null;
  }
  if (scope === 'all' || scope === 'notices') {
    cache.noticesAll = null;
    cache.noticesActive = null;
  }
  if (scope === 'all' || scope === 'reactions') {
    cache.reactionCounts = null;
  }
}

function getCachedSettings() {
  if (!cache.settings) {
    cache.settings = getSettings();
  }
  return cache.settings;
}

function getCachedExamMeta(examId: string): Exam | null {
  const cached = cache.examMetaById.get(examId);
  if (cached) return cached;
  const row = db.prepare('SELECT * FROM exams WHERE id = ?').get(examId) as Record<string, unknown> | undefined;
  if (!row) return null;
  const exam = rowToExam(row);
  cache.examMetaById.set(examId, exam);
  return exam;
}

function getCachedExamQuestions(examId: string, hideCorrect: boolean): Question[] {
  const targetMap = hideCorrect ? cache.examQuestionsStudentById : cache.examQuestionsRawById;
  const cached = targetMap.get(examId);
  if (cached) return cached;

  let fullQuestions = cache.examQuestionsRawById.get(examId);
  if (!fullQuestions) {
    const qRows = db
      .prepare('SELECT * FROM questions WHERE examId = ? ORDER BY orderIndex ASC')
      .all(examId) as Record<string, unknown>[];
    fullQuestions = qRows.map((qr) => rowToQuestion(qr, false));
    cache.examQuestionsRawById.set(examId, fullQuestions);
  }
  if (!hideCorrect) return fullQuestions;

  const studentQuestions = fullQuestions.map((q) => ({
    ...q,
    options: q.options.map((o) => ({ id: o.id, text: o.text, isCorrect: false })),
  }));
  cache.examQuestionsStudentById.set(examId, studentQuestions);
  return studentQuestions;
}

// Coalesced SSE broadcast so submission storms (1000s of concurrent submits) never flood clients or server
const pendingBroadcastTimers = new Map<LiveScope, ReturnType<typeof setTimeout>>();

function flushBroadcast(scope: LiveScope) {
  pendingBroadcastTimers.delete(scope);
  if (liveClients.size === 0) return;
  const payload = `event: update\ndata: ${JSON.stringify({ scope, ts: Date.now() })}\n\n`;
  for (const client of liveClients) {
    if (client.writableEnded || client.destroyed) {
      liveClients.delete(client);
      continue;
    }
    try {
      client.write(payload);
    } catch {
      liveClients.delete(client);
    }
  }
}

function broadcastLiveUpdate(scope: LiveScope) {
  invalidateCacheForScope(scope);
  if (liveClients.size === 0) return;
  if (pendingBroadcastTimers.has(scope)) return;
  const delayMs = scope === 'submissions' || scope === 'reactions' ? 2500 : 200;
  pendingBroadcastTimers.set(
    scope,
    setTimeout(() => flushBroadcast(scope), delayMs)
  );
}

// Keep API responses uncached so live updates always reflect latest DB state
app.use('/api', (req, res, next) => {
  if (req.path !== '/live-events' && !req.path.startsWith('/og/')) {
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
});

app.get('/api/live-events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ ts: Date.now(), buildId: SERVER_BUILD_ID })}\n\n`);
  liveClients.add(res);

  const keepAlive = setInterval(() => {
    if (res.writableEnded || res.destroyed) {
      clearInterval(keepAlive);
      liveClients.delete(res);
      return;
    }
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(keepAlive);
      liveClients.delete(res);
    }
  }, 30000);

  req.on('close', () => {
    clearInterval(keepAlive);
    liveClients.delete(res);
  });
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: new Date().toISOString(), buildId: SERVER_BUILD_ID });
});

app.post('/api/admin/login', (req, res) => {
  const username = String(req.body?.username ?? '').trim();
  const password = String(req.body?.password ?? '');
  if (!username || !password) {
    res.status(400).json({ error: 'ID and Password are required' });
    return;
  }
  if (verifyAdminCredentials(username, password)) {
    const token = createStaffToken({ username, role: 'admin' });
    res.json({
      ok: true,
      token,
      username,
      role: 'admin',
      managementId: null,
      managementName: null,
      displayName: 'Super Admin',
    });
    return;
  }
  const host = verifyHostCredentials(username, password);
  if (host) {
    const mgmt = getManagementById(host.managementId);
    const token = createStaffToken({
      username: host.username,
      role: 'host',
      managementId: host.managementId,
      hostId: host.id,
      displayName: host.displayName,
    });
    res.json({
      ok: true,
      token,
      username: host.username,
      role: 'host',
      managementId: host.managementId,
      managementName: mgmt?.name || 'Management',
      displayName: host.displayName,
    });
    return;
  }
  res.status(401).json({ error: 'Invalid ID or Password' });
});

app.get('/api/admin/session', (req, res) => {
  const staff = getRequestStaff(req);
  if (!staff) {
    res.json({
      authenticated: false,
      username: null,
      role: null,
      managementId: null,
      managementName: null,
      displayName: null,
    });
    return;
  }
  const mgmt = staff.managementId ? getManagementById(staff.managementId) : null;
  res.json({
    authenticated: true,
    username: staff.username,
    role: staff.role,
    managementId: staff.managementId ?? null,
    managementName: mgmt?.name ?? null,
    displayName: staff.displayName ?? (staff.role === 'admin' ? 'Super Admin' : staff.username),
  });
});

// --- Managements & Hosts ---

app.get('/api/managements', (req, res) => {
  const staff = getRequestStaff(req);
  const rows = db
    .prepare(
      `SELECT m.*,
        (SELECT COUNT(*) FROM participants p WHERE p.managementId = m.id AND p.userId IS NOT NULL AND p.userId != '') AS memberCount,
        (SELECT COUNT(*) FROM hosts h WHERE h.managementId = m.id) AS hostCount
       FROM managements m
       ORDER BY m.isDefault DESC, m.createdAt ASC`
    )
    .all() as Record<string, unknown>[];

  if (staff?.role === 'admin') {
    res.json(rows.map(rowToManagement));
    return;
  }
  if (staff?.role === 'host' && staff.managementId) {
    res.json(rows.filter((r) => String(r.id) === staff.managementId).map(rowToManagement));
    return;
  }
  // Public callers only get basic management names/ids (never join codes)
  res.json(
    rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      description: r.description ? String(r.description) : '',
      joinCode: '',
      isDefault: Boolean(r.isDefault),
      memberCount: Number(r.memberCount ?? 0),
      createdAt: String(r.createdAt),
    }))
  );
});

app.post('/api/managements', requireAdmin, (req, res) => {
  const name = String(req.body?.name ?? '').trim();
  const description = String(req.body?.description ?? '').trim();
  const rawCode = String(req.body?.joinCode ?? '').trim().toUpperCase();
  if (!name) {
    res.status(400).json({ error: 'Management name is required' });
    return;
  }
  const dup = db.prepare('SELECT id FROM managements WHERE name = ? COLLATE NOCASE').get(name);
  if (dup) {
    res.status(409).json({ error: `Management "${name}" already exists` });
    return;
  }
  let joinCode = rawCode || generateJoinCode(name);
  let attempts = 0;
  while (db.prepare('SELECT id FROM managements WHERE joinCode = ? COLLATE NOCASE').get(joinCode) && attempts < 10) {
    joinCode = generateJoinCode(name);
    attempts++;
  }
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  db.prepare(
    'INSERT INTO managements (id, name, description, joinCode, isDefault, createdAt) VALUES (?, ?, ?, ?, 0, ?)'
  ).run(id, name, description, joinCode, createdAt);
  broadcastLiveUpdate('managements');
  res.status(201).json({ id, name, description, joinCode, isDefault: false, memberCount: 0, hostCount: 0, createdAt });
});

app.put('/api/managements/:id', requireAdmin, (req, res) => {
  const existing = db.prepare('SELECT * FROM managements WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Management not found' });
    return;
  }
  const name = String(req.body?.name ?? existing.name).trim();
  const description = req.body?.description !== undefined ? String(req.body.description).trim() : String(existing.description ?? '');
  let joinCode = req.body?.joinCode !== undefined ? String(req.body.joinCode).trim().toUpperCase() : String(existing.joinCode);
  if (req.body?.regenerateCode) {
    joinCode = generateJoinCode(name);
  }
  if (!name || !joinCode) {
    res.status(400).json({ error: 'Name and Join Code are required' });
    return;
  }
  const dupName = db
    .prepare('SELECT id FROM managements WHERE name = ? COLLATE NOCASE AND id != ?')
    .get(name, req.params.id);
  if (dupName) {
    res.status(409).json({ error: `Another management named "${name}" already exists` });
    return;
  }
  const dupCode = db
    .prepare('SELECT id FROM managements WHERE joinCode = ? COLLATE NOCASE AND id != ?')
    .get(joinCode, req.params.id);
  if (dupCode) {
    res.status(409).json({ error: `Join code "${joinCode}" is already in use` });
    return;
  }
  db.prepare('UPDATE managements SET name = ?, description = ?, joinCode = ? WHERE id = ?').run(
    name,
    description,
    joinCode,
    req.params.id
  );
  broadcastLiveUpdate('managements');
  res.json(getManagementById(String(req.params.id)));
});

app.delete('/api/managements/:id', requireAdmin, (req, res) => {
  const existing = db.prepare('SELECT * FROM managements WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Management not found' });
    return;
  }
  if (existing.isDefault) {
    res.status(400).json({ error: 'Default management cannot be deleted' });
    return;
  }
  const memberCount = (
    db.prepare('SELECT COUNT(*) as c FROM participants WHERE managementId = ?').get(req.params.id) as { c: number }
  ).c;
  if (memberCount > 0) {
    res.status(400).json({ error: `Transfer all ${memberCount} member(s) before deleting this management.` });
    return;
  }
  db.prepare('DELETE FROM managements WHERE id = ?').run(req.params.id);
  broadcastLiveUpdate('managements');
  res.json({ deleted: true });
});

app.get('/api/managements/:id/hosts', requireAdmin, (req, res) => {
  const rows = db
    .prepare('SELECT * FROM hosts WHERE managementId = ? ORDER BY createdAt ASC')
    .all(req.params.id) as Record<string, unknown>[];
  res.json(rows.map(rowToHost));
});

app.post('/api/managements/:id/hosts', requireAdmin, (req, res) => {
  const mgmt = getManagementById(String(req.params.id));
  if (!mgmt) {
    res.status(404).json({ error: 'Management not found' });
    return;
  }
  const username = String(req.body?.username ?? '').trim();
  const password = String(req.body?.password ?? '');
  const displayName = String(req.body?.displayName ?? '').trim() || username;
  if (!username || !password) {
    res.status(400).json({ error: 'Host username and password are required' });
    return;
  }
  if (password.length < 4) {
    res.status(400).json({ error: 'Password must be at least 4 characters' });
    return;
  }
  const adminUser = getCachedSettings().adminUsername;
  if (username.toLowerCase() === adminUser.toLowerCase()) {
    res.status(409).json({ error: 'Username is reserved for Admin' });
    return;
  }
  const dup = db.prepare('SELECT id FROM hosts WHERE username = ? COLLATE NOCASE').get(username);
  if (dup) {
    res.status(409).json({ error: `Host username "${username}" already exists` });
    return;
  }
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  db.prepare(
    'INSERT INTO hosts (id, managementId, username, passwordHash, displayName, active, createdAt) VALUES (?, ?, ?, ?, ?, 1, ?)'
  ).run(id, mgmt.id, username, hashPassword(password), displayName, createdAt);
  broadcastLiveUpdate('managements');
  res.status(201).json({ id, managementId: mgmt.id, username, displayName, active: true, createdAt });
});

app.put('/api/hosts/:hostId', requireAdmin, (req, res) => {
  const existing = db.prepare('SELECT * FROM hosts WHERE id = ?').get(req.params.hostId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Host not found' });
    return;
  }
  const displayName =
    req.body?.displayName !== undefined ? String(req.body.displayName).trim() : String(existing.displayName ?? '');
  const active = req.body?.active !== undefined ? (req.body.active ? 1 : 0) : Number(existing.active);
  const newPassword = req.body?.password ? String(req.body.password) : '';
  if (newPassword) {
    if (newPassword.length < 4) {
      res.status(400).json({ error: 'Password must be at least 4 characters' });
      return;
    }
    db.prepare('UPDATE hosts SET displayName = ?, active = ?, passwordHash = ? WHERE id = ?').run(
      displayName,
      active,
      hashPassword(newPassword),
      req.params.hostId
    );
  } else {
    db.prepare('UPDATE hosts SET displayName = ?, active = ? WHERE id = ?').run(displayName, active, req.params.hostId);
  }
  const updated = db.prepare('SELECT * FROM hosts WHERE id = ?').get(req.params.hostId) as Record<string, unknown>;
  broadcastLiveUpdate('managements');
  res.json(rowToHost(updated));
});

app.delete('/api/hosts/:hostId', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM hosts WHERE id = ?').run(req.params.hostId);
  broadcastLiveUpdate('managements');
  res.json({ deleted: true });
});

// --- Member User Auth, Google Sign-In, Mandatory Zion+Branch Onboarding & Waiting for Join ---

function attachUserToManagement(userId: string, managementId: string): { user: UserAccount; participant: Participant } {
  return withWriteTransaction(() => {
    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown> | undefined;
    if (!userRow) throw new Error('User not found');
    const mgmt = getManagementById(managementId);
    if (!mgmt) throw new Error('Management not found');

    const fullName = String(userRow.fullName).trim();
    const zion = String(userRow.zion || 'Other').trim() || 'Other';
    const branch = String(userRow.branch || '').trim();
    const phone = String(userRow.phone || '').trim();
    ensureZionExists(zion);

    // Check if user already has a linked participant
    let participantId = userRow.participantId ? String(userRow.participantId) : '';
    const existingById = participantId
      ? (db.prepare('SELECT * FROM participants WHERE id = ?').get(participantId) as Record<string, unknown> | undefined)
      : undefined;

    let participantRow: Record<string, unknown>;
    if (existingById) {
      db.prepare(
        "UPDATE participants SET managementId = ?, zion = ?, branch = ?, phone = ?, userId = ?, active = 1, approvalStatus = 'approved' WHERE id = ?"
      ).run(managementId, zion, branch, phone, userId, participantId);
      db.prepare('UPDATE submissions SET managementId = ?, zion = ? WHERE participantId = ?').run(
        managementId,
        zion,
        participantId
      );
      participantRow = db.prepare('SELECT * FROM participants WHERE id = ?').get(participantId) as Record<string, unknown>;
    } else {
      // Never auto-link a new joiner to an existing Old Status (unlinked) participant by name!
      // Always create a brand-new participant row so Old Status records only move when Admin explicitly copies/merges them.
      let finalName = fullName;
      const emailPrefix = String(userRow.email || '').split('@')[0] || userId.slice(0, 6);
      const nameTaken = db
        .prepare('SELECT id FROM participants WHERE fullName = ? COLLATE NOCASE')
        .get(finalName);
      if (nameTaken) {
        finalName = `${fullName} (${emailPrefix})`;
        const suffixedTaken = db
          .prepare('SELECT id FROM participants WHERE fullName = ? COLLATE NOCASE')
          .get(finalName);
        if (suffixedTaken) {
          finalName = `${fullName} (${emailPrefix}-${userId.slice(0, 4)})`;
        }
      }
      participantId = crypto.randomUUID();
      const memberCode = getNextMemberCode(zion).memberCode;
      const createdAt = new Date().toISOString();
      db.prepare(
        'INSERT INTO participants (id, fullName, zion, branch, memberCode, phone, managementId, userId, active, approvalStatus, appliedViaLink, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1, ?)'
      ).run(participantId, finalName, zion, branch, memberCode, phone, managementId, userId, 'approved', createdAt);
      participantRow = db.prepare('SELECT * FROM participants WHERE id = ?').get(participantId) as Record<string, unknown>;
    }

    const now = new Date().toISOString();
    db.prepare("UPDATE users SET managementId = ?, participantId = ?, status = 'joined', updatedAt = ? WHERE id = ?").run(
      managementId,
      participantId,
      now,
      userId
    );
    const updatedUser = getUserWithDetails(userId)!;
    return { user: updatedUser, participant: rowToParticipant(participantRow) };
  });
}

// One-time cleanup: return any Old Status participants that were auto-linked to new joiners without Admin copying
(function revertAutoLinkedOldStatusOnce() {
  const FLAG_KEY = 'reverted_auto_linked_old_status_v1';
  try {
    const done = db.prepare('SELECT value FROM settings WHERE key = ?').get(FLAG_KEY) as
      | { value?: string }
      | undefined;
    if (done?.value === '1') return;

    const autoLinked = db
      .prepare(
        `SELECT p.id AS oldPartId, p.fullName AS oldFullName, p.zion AS oldZion, p.branch AS oldBranch,
                p.phone AS oldPhone, p.managementId AS oldMgmtId, p.createdAt AS partCreatedAt,
                u.id AS userId, u.email AS userEmail, u.fullName AS userFullName, u.zion AS userZion,
                u.branch AS userBranch, u.phone AS userPhone, u.managementId AS userMgmtId, u.createdAt AS userCreatedAt
         FROM participants p
         JOIN users u ON u.id = p.userId
         WHERE p.userId IS NOT NULL AND p.userId != ''
           AND p.createdAt < '2026-12-20T00:00:00.000Z'
           AND u.createdAt >= '2026-12-20T00:00:00.000Z'`
      )
      .all() as Record<string, unknown>[];

    let revertedCount = 0;
    const now = new Date().toISOString();
    withWriteTransaction(() => {
      for (const row of autoLinked) {
        const oldPartId = String(row.oldPartId);
        const userId = String(row.userId);
        const userEmail = String(row.userEmail || '');
        const emailPrefix = userEmail.split('@')[0] || userId.slice(0, 6);
        const baseName = String(row.userFullName || row.oldFullName).trim();
        let freshName = `${baseName} (${emailPrefix})`;
        const taken = db
          .prepare('SELECT id FROM participants WHERE fullName = ? COLLATE NOCASE')
          .get(freshName);
        if (taken) {
          freshName = `${baseName} (${emailPrefix}-${userId.slice(0, 4)})`;
        }
        const zion = String(row.userZion || row.oldZion || 'Other').trim() || 'Other';
        const branch = String(row.userBranch || '').trim();
        const phone = String(row.userPhone || '').trim();
        const mgmtId = String(row.userMgmtId || row.oldMgmtId || DEFAULT_MANAGEMENT_ID);
        const newPartId = crypto.randomUUID();
        const memberCode = getNextMemberCode(zion).memberCode;

        // 1. Return old participant record back to Old Status (unlinked, keeping all its old exam scores untouched)
        db.prepare("UPDATE participants SET userId = '' WHERE id = ?").run(oldPartId);

        // 2. Give the joined user a fresh new participant row (0 old scores until Admin explicitly copies)
        db.prepare(
          'INSERT INTO participants (id, fullName, zion, branch, memberCode, phone, managementId, userId, active, approvalStatus, appliedViaLink, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1, ?)'
        ).run(newPartId, freshName, zion, branch, memberCode, phone, mgmtId, userId, 'approved', now);

        // 3. Point user to the fresh participant row
        db.prepare("UPDATE users SET participantId = ?, managementId = ?, updatedAt = ? WHERE id = ?").run(
          newPartId,
          mgmtId,
          now,
          userId
        );
        revertedCount += 1;
      }

      db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(FLAG_KEY, '1');
    });

    if (revertedCount > 0) {
      invalidateCacheForScope('participants');
      invalidateCacheForScope('submissions');
      console.log(`[Migration] Reverted ${revertedCount} auto-linked Old Status participant(s) back to Old Status.`);
    }
  } catch (err) {
    console.error('[Migration] revertAutoLinkedOldStatusOnce error:', err);
  }
})();

// One-time restore: bring back accidentally deleted Old Status records (DuddukuruHaritha, Kuncham Maruthi)
(function restoreHarithaMaruthiOnce() {
  const FLAG_KEY = 'restored_haritha_maruthi_v1';
  try {
    const done = db.prepare('SELECT value FROM settings WHERE key = ?').get(FLAG_KEY) as
      | { value?: string }
      | undefined;
    if (done?.value === '1') return;

    let restoredParticipants = 0;
    let restoredSubmissions = 0;
    withWriteTransaction(() => {
      for (const p of RESTORE_OLD_STATUS_DATA.participants) {
        const existsById = db.prepare('SELECT id FROM participants WHERE id = ?').get(p.id);
        if (existsById) continue;

        let targetName: string = p.fullName;
        const nameTaken = db
          .prepare('SELECT id FROM participants WHERE fullName = ? COLLATE NOCASE')
          .get(targetName);
        if (nameTaken) {
          targetName = `${p.fullName} (Old Status)`;
        }
        const suffixedTaken = db
          .prepare('SELECT id FROM participants WHERE fullName = ? COLLATE NOCASE')
          .get(targetName);
        if (suffixedTaken) {
          targetName = `${p.fullName} (Old-${p.memberCode})`;
        }

        db.prepare(
          `INSERT INTO participants (id, fullName, zion, branch, memberCode, phone, managementId, userId, active, approvalStatus, appliedViaLink, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?)`
        ).run(
          p.id,
          targetName,
          p.zion,
          '',
          p.memberCode || '',
          p.phone || '',
          DEFAULT_MANAGEMENT_ID,
          p.active,
          p.approvalStatus || 'approved',
          p.appliedViaLink,
          p.createdAt
        );
        restoredParticipants += 1;
      }

      const insertSub = db.prepare(
        `INSERT OR IGNORE INTO submissions (
          id, examId, participantId, participantName, zion, managementId,
          answersJson, score, maxScore, percentage, passed,
          correctCount, totalQuestions, startedAt, submittedAt, durationSeconds
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const s of RESTORE_OLD_STATUS_DATA.submissions) {
        const examExists = db.prepare('SELECT id FROM exams WHERE id = ?').get(s.examId);
        const partRow = db.prepare('SELECT fullName FROM participants WHERE id = ?').get(s.participantId) as
          | { fullName?: string }
          | undefined;
        if (!examExists || !partRow) continue;
        insertSub.run(
          s.id,
          s.examId,
          s.participantId,
          partRow.fullName || s.participantName,
          s.zion,
          DEFAULT_MANAGEMENT_ID,
          s.answersJson,
          s.score,
          s.maxScore,
          s.percentage,
          s.passed,
          s.correctCount,
          s.totalQuestions,
          s.startedAt,
          s.submittedAt,
          s.durationSeconds
        );
        restoredSubmissions += 1;
      }

      db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(FLAG_KEY, '1');
    });

    invalidateCacheForScope('participants');
    invalidateCacheForScope('submissions');
    console.log(
      `[Migration] Restored ${restoredParticipants} Old Status participant(s) and ${restoredSubmissions} submission(s).`
    );
  } catch (err) {
    console.error('[Migration] restoreHarithaMaruthiOnce error:', err);
  }
})();

app.get('/api/auth/config', (_req, res) => {
  const s = getCachedSettings();
  res.json({ googleClientId: s.googleClientId || null });
});

app.post('/api/auth/signup', (req, res) => {
  const fullName = String(req.body?.fullName ?? '').trim();
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const password = String(req.body?.password ?? '');

  if (!fullName || !email || !password) {
    res.status(400).json({ error: 'Full Name, Email, and Password are required' });
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: 'Please enter a valid email address' });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ error: 'Password must be at least 6 characters' });
    return;
  }
  const dup = db.prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE').get(email);
  if (dup) {
    res.status(409).json({ error: 'An account with this email already exists. Please login instead.' });
    return;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO users (id, email, passwordHash, googleSub, fullName, zion, branch, phone, managementId, participantId, status, createdAt, updatedAt) VALUES (?, ?, ?, '', ?, '', '', '', '', '', 'onboarding', ?, ?)"
  ).run(id, email, hashPassword(password), fullName, now, now);

  const token = createUserToken(id);
  const user = getUserWithDetails(id)!;
  broadcastLiveUpdate('managements');
  res.status(201).json({ ok: true, token, user });
});

app.post('/api/auth/login', (req, res) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const password = String(req.body?.password ?? '');
  if (!email || !password) {
    res.status(400).json({ error: 'Email and Password are required' });
    return;
  }

  // If signing in with the configured Admin Gmail + password, automatically issue Super Admin token
  if (isAdminEmail(email) && verifyAdminCredentials(email, password)) {
    const adminUsername = getCachedSettings().adminUsername;
    const adminToken = createStaffToken({ username: adminUsername, role: 'admin' });
    let userRow = db.prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE').get(email) as { id: string } | undefined;
    if (!userRow) {
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      db.prepare(
        "INSERT INTO users (id, email, passwordHash, googleSub, fullName, zion, branch, phone, managementId, participantId, status, createdAt, updatedAt) VALUES (?, ?, '', '', 'Super Admin', 'Admin', 'HQ', '', '', '', 'joined', ?, ?)"
      ).run(id, email, now, now);
      userRow = { id };
    }
    const token = createUserToken(userRow.id);
    res.json({
      ok: true,
      token,
      adminToken,
      isAdmin: true,
      role: 'admin',
      user: getUserWithDetails(userRow.id)!,
    });
    return;
  }

  const row = db.prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE').get(email) as
    | Record<string, unknown>
    | undefined;
  if (!row || !row.passwordHash) {
    res.status(401).json({ error: 'Invalid email or password (if you used Google Sign-In, click Continue with Google).' });
    return;
  }
  if (!verifyPassword(password, String(row.passwordHash))) {
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }
  const id = String(row.id);
  const token = createUserToken(id);
  res.json({ ok: true, token, isAdmin: false, user: getUserWithDetails(id)! });
});

const FIREBASE_WEB_API_KEY = process.env.FIREBASE_WEB_API_KEY || 'AIzaSyA1RP7QKzANuGMKQy8Cnjlu8IhXOJO0QCk';

app.post('/api/auth/firebase', async (req, res) => {
  const idToken = String(req.body?.idToken ?? '').trim();
  const fallbackName = String(req.body?.fullName ?? '').trim();
  if (!idToken) {
    res.status(400).json({ error: 'Missing Firebase ID token' });
    return;
  }
  try {
    const lookupRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(10000),
      }
    );
    if (!lookupRes.ok) {
      res.status(401).json({ error: 'Invalid Firebase authentication token. Please sign in again.' });
      return;
    }
    const data = (await lookupRes.json()) as {
      users?: Array<{
        localId?: string;
        email?: string;
        displayName?: string;
        providerUserInfo?: Array<{ providerId?: string }>;
      }>;
    };
    const fbUser = data.users?.[0];
    if (!fbUser?.email) {
      res.status(401).json({ error: 'Could not read email from Firebase account' });
      return;
    }

    const email = fbUser.email.trim().toLowerCase();
    const googleSub = fbUser.localId || '';
    const isGoogle = Boolean(fbUser.providerUserInfo?.some((p) => p.providerId === 'google.com'));
    const displayName = (fallbackName || fbUser.displayName || email.split('@')[0]).trim();

    const existing = db.prepare('SELECT id, fullName FROM users WHERE email = ? COLLATE NOCASE').get(email) as
      | { id: string; fullName: string }
      | undefined;

    let userId: string;
    const now = new Date().toISOString();
    if (existing) {
      userId = existing.id;
      if (isGoogle || googleSub) {
        db.prepare('UPDATE users SET googleSub = COALESCE(NULLIF(googleSub, \'\'), ?), updatedAt = ? WHERE id = ?').run(
          googleSub,
          now,
          userId
        );
      }
    } else {
      userId = crypto.randomUUID();
      db.prepare(
        "INSERT INTO users (id, email, passwordHash, googleSub, fullName, zion, branch, phone, managementId, participantId, status, createdAt, updatedAt) VALUES (?, ?, '', ?, ?, '', '', '', '', '', 'onboarding', ?, ?)"
      ).run(userId, email, isGoogle ? googleSub : '', displayName, now, now);
      broadcastLiveUpdate('managements');
    }

    const token = createUserToken(userId);
    const adminMatch = isAdminEmail(email);
    const adminToken = adminMatch
      ? createStaffToken({ username: getCachedSettings().adminUsername, role: 'admin' })
      : undefined;
    res.json({
      ok: true,
      token,
      ...(adminToken ? { adminToken, isAdmin: true, role: 'admin' } : { isAdmin: false }),
      user: getUserWithDetails(userId)!,
    });
  } catch (err) {
    console.error('[AUTH] Firebase verify error:', err);
    res.status(500).json({ error: 'Could not verify Firebase sign-in right now. Please try again.' });
  }
});

app.post('/api/auth/google', async (req, res) => {
  const credential = String(req.body?.credential ?? '').trim();
  const clientId = (getCachedSettings().googleClientId || '').trim();
  if (!clientId) {
    res.status(400).json({ error: 'Google Sign-In is not configured yet. Please ask Admin to set Google Client ID in Settings.' });
    return;
  }
  if (!credential) {
    res.status(400).json({ error: 'Missing Google credential' });
    return;
  }
  try {
    const verifyRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`);
    if (!verifyRes.ok) {
      res.status(401).json({ error: 'Invalid Google sign-in token' });
      return;
    }
    const info = (await verifyRes.json()) as {
      aud?: string;
      sub?: string;
      email?: string;
      email_verified?: string | boolean;
      name?: string;
    };
    if (info.aud !== clientId) {
      res.status(401).json({ error: 'Google token audience mismatch' });
      return;
    }
    if (!info.email || (info.email_verified !== 'true' && info.email_verified !== true)) {
      res.status(401).json({ error: 'Google email is not verified' });
      return;
    }

    const email = info.email.toLowerCase();
    const googleSub = String(info.sub || '');
    const fullName = String(info.name || email.split('@')[0]).trim();
    const existing = db.prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE').get(email) as
      | { id: string }
      | undefined;

    let userId: string;
    const now = new Date().toISOString();
    if (existing) {
      userId = existing.id;
      db.prepare('UPDATE users SET googleSub = ?, updatedAt = ? WHERE id = ?').run(googleSub, now, userId);
    } else {
      userId = crypto.randomUUID();
      db.prepare(
        "INSERT INTO users (id, email, passwordHash, googleSub, fullName, zion, branch, phone, managementId, participantId, status, createdAt, updatedAt) VALUES (?, ?, '', ?, ?, '', '', '', '', '', 'onboarding', ?, ?)"
      ).run(userId, email, googleSub, fullName, now, now);
      broadcastLiveUpdate('managements');
    }

    const token = createUserToken(userId);
    const adminMatch = isAdminEmail(email);
    const adminToken = adminMatch
      ? createStaffToken({ username: getCachedSettings().adminUsername, role: 'admin' })
      : undefined;
    res.json({
      ok: true,
      token,
      ...(adminToken ? { adminToken, isAdmin: true, role: 'admin' } : { isAdmin: false }),
      user: getUserWithDetails(userId)!,
    });
  } catch (err) {
    console.error('[AUTH] Google verify error:', err);
    res.status(500).json({ error: 'Could not verify Google sign-in right now. Please try again.' });
  }
});

app.get('/api/auth/me', requireUser, (req, res) => {
  const userId = (req as express.Request & { userId: string }).userId;
  const user = getUserWithDetails(userId);
  if (!user) {
    res.status(404).json({ error: 'Account not found' });
    return;
  }
  res.json({ user });
});

app.post('/api/auth/onboarding', requireUser, (req, res) => {
  const userId = (req as express.Request & { userId: string }).userId;
  const zion = String(req.body?.zion ?? '').trim();
  const branch = String(req.body?.branch ?? '').trim();
  const phone = String(req.body?.phone ?? '').trim();
  if (!zion || !branch) {
    res.status(400).json({ error: 'Both Zion and Branch are required.' });
    return;
  }
  const existing = db.prepare('SELECT status, participantId FROM users WHERE id = ?').get(userId) as
    | { status: string; participantId?: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Account not found' });
    return;
  }
  ensureZionExists(zion);
  const nextStatus = existing.status === 'joined' ? 'joined' : 'waiting';
  const now = new Date().toISOString();
  db.prepare('UPDATE users SET zion = ?, branch = ?, phone = ?, status = ?, updatedAt = ? WHERE id = ?').run(
    zion,
    branch,
    phone,
    nextStatus,
    now,
    userId
  );
  if (existing.participantId) {
    db.prepare('UPDATE participants SET zion = ?, branch = ?, phone = ? WHERE id = ?').run(
      zion,
      branch,
      phone,
      existing.participantId
    );
    db.prepare('UPDATE submissions SET zion = ? WHERE participantId = ?').run(zion, existing.participantId);
    broadcastLiveUpdate('participants');
  }
  broadcastLiveUpdate('managements');
  res.json({ user: getUserWithDetails(userId)! });
});

app.post('/api/auth/join-code', requireUser, (req, res) => {
  const userId = (req as express.Request & { userId: string }).userId;
  const joinCode = String(req.body?.joinCode ?? '').trim().toUpperCase();
  if (!joinCode) {
    res.status(400).json({ error: 'Please enter a Management Join Code' });
    return;
  }
  const current = getUserWithDetails(userId);
  if (!current) {
    res.status(404).json({ error: 'Account not found' });
    return;
  }
  if (!current.zion || !current.branch) {
    res.status(400).json({ error: 'Please fill in both Zion and Branch first.' });
    return;
  }
  const mgmt = db
    .prepare('SELECT id, name FROM managements WHERE joinCode = ? COLLATE NOCASE')
    .get(joinCode) as { id: string; name: string } | undefined;
  if (!mgmt) {
    res.status(404).json({ error: 'Invalid join code. Please check with your Host or wait for Admin to assign you.' });
    return;
  }
  const result = attachUserToManagement(userId, mgmt.id);
  broadcastLiveUpdate('participants');
  broadcastLiveUpdate('managements');
  res.json({ ok: true, user: result.user, participant: result.participant });
});

app.post('/api/auth/request-wait', requireUser, (req, res) => {
  const userId = (req as express.Request & { userId: string }).userId;
  const current = getUserWithDetails(userId);
  if (!current) {
    res.status(404).json({ error: 'Account not found' });
    return;
  }
  if (!current.zion || !current.branch) {
    res.status(400).json({ error: 'Please fill in both Zion and Branch first.' });
    return;
  }
  if (current.status !== 'joined') {
    db.prepare("UPDATE users SET status = 'waiting', updatedAt = ? WHERE id = ?").run(new Date().toISOString(), userId);
  }
  broadcastLiveUpdate('managements');
  res.json({ ok: true, user: getUserWithDetails(userId)! });
});

// Admin Waiting for Join queue
app.get('/api/admin/waiting-users', requireAdmin, (_req, res) => {
  const rows = db
    .prepare(
      `SELECT u.* FROM users u
       WHERE u.status != 'joined' OR u.managementId IS NULL OR u.managementId = ''
       ORDER BY u.createdAt DESC`
    )
    .all() as Record<string, unknown>[];
  res.json(rows.map(rowToUser));
});

app.post('/api/admin/waiting-users/:userId/assign', requireAdmin, (req, res) => {
  const managementId = String(req.body?.managementId ?? '').trim();
  if (!managementId) {
    res.status(400).json({ error: 'Please select a Management' });
    return;
  }
  try {
    const result = attachUserToManagement(String(req.params.userId), managementId);
    broadcastLiveUpdate('participants');
    broadcastLiveUpdate('managements');
    res.json({ ok: true, user: result.user, participant: result.participant });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to assign user' });
  }
});

app.delete('/api/admin/waiting-users/:userId', requireAdmin, (req, res) => {
  const userId = req.params.userId;
  withWriteTransaction(() => {
    db.prepare('DELETE FROM old_status_transfers WHERE targetUserId = ?').run(userId);
    db.prepare('DELETE FROM participants WHERE userId = ?').run(userId);
    db.prepare('DELETE FROM users WHERE id = ?').run(userId);
  });
  broadcastLiveUpdate('participants');
  broadcastLiveUpdate('managements');
  broadcastLiveUpdate('submissions');
  res.json({ deleted: true });
});

// Logged-in user: edit their display name (syncs linked participant & past submissions immediately)
app.put('/api/auth/profile', requireUser, (req, res) => {
  const userId = (req as express.Request & { userId: string }).userId;
  const fullName = String(req.body?.fullName ?? '').trim();
  if (!fullName) {
    res.status(400).json({ error: 'Name cannot be empty' });
    return;
  }
  const existing = db.prepare('SELECT id, participantId FROM users WHERE id = ?').get(userId) as
    | { id: string; participantId?: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Account not found' });
    return;
  }

  const now = new Date().toISOString();
  try {
    withWriteTransaction(() => {
      db.prepare('UPDATE users SET fullName = ?, updatedAt = ? WHERE id = ?').run(fullName, now, userId);
      if (existing.participantId) {
        const dup = db
          .prepare('SELECT id FROM participants WHERE fullName = ? COLLATE NOCASE AND id != ?')
          .get(fullName, existing.participantId);
        if (dup) {
          throw new Error(`Another member named "${fullName}" already exists. Please use a slightly different name.`);
        }
        db.prepare('UPDATE participants SET fullName = ? WHERE id = ?').run(fullName, existing.participantId);
        db.prepare('UPDATE submissions SET participantName = ? WHERE participantId = ?').run(
          fullName,
          existing.participantId
        );
      }
    });
  } catch (err) {
    res.status(409).json({ error: err instanceof Error ? err.message : 'Could not update name' });
    return;
  }

  if (existing.participantId) {
    broadcastLiveUpdate('participants');
    broadcastLiveUpdate('submissions');
  }
  broadcastLiveUpdate('managements');
  res.json({ ok: true, user: getUserWithDetails(userId)! });
});

// List existing unclaimed participant names so logging-in users can pick the name they used before
app.get('/api/auth/unclaimed-participants', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT p.id, p.fullName, p.zion, p.memberCode, p.managementId,
        (SELECT COUNT(*) FROM submissions s WHERE s.participantId = p.id) AS submissionCount
       FROM participants p
       WHERE (p.userId IS NULL OR p.userId = '')
         AND p.approvalStatus = 'approved'
       ORDER BY p.fullName COLLATE NOCASE ASC`
    )
    .all() as Record<string, unknown>[];
  res.json(
    rows.map((r) => ({
      id: String(r.id),
      fullName: String(r.fullName),
      zion: String(r.zion),
      memberCode: r.memberCode ? String(r.memberCode) : '',
      managementId: r.managementId ? String(r.managementId) : DEFAULT_MANAGEMENT_ID,
      submissionCount: Number(r.submissionCount ?? 0),
    }))
  );
});

// User submits a request to claim/merge an old participant record
app.post('/api/auth/claim-participant', requireUser, (req, res) => {
  const userId = (req as express.Request & { userId: string }).userId;
  const participantId = String(req.body?.participantId ?? '').trim();
  const now = new Date().toISOString();

  if (!participantId) {
    // Allow clearing/cancelling a pending claim
    db.prepare("UPDATE users SET claimedParticipantId = '', claimStatus = 'none', updatedAt = ? WHERE id = ?").run(
      now,
      userId
    );
    broadcastLiveUpdate('managements');
    res.json({ ok: true, user: getUserWithDetails(userId)! });
    return;
  }

  const target = db.prepare('SELECT id, userId FROM participants WHERE id = ?').get(participantId) as
    | { id: string; userId?: string }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'Selected name not found' });
    return;
  }
  if (target.userId && target.userId !== userId) {
    res.status(409).json({ error: 'That name is already linked to another account.' });
    return;
  }

  db.prepare(
    "UPDATE users SET claimedParticipantId = ?, claimStatus = 'pending', updatedAt = ? WHERE id = ?"
  ).run(participantId, now, userId);
  broadcastLiveUpdate('managements');
  res.json({ ok: true, user: getUserWithDetails(userId)! });
});

// Admin: list all pending name claim requests
app.get('/api/admin/claim-requests', requireAdmin, (_req, res) => {
  const rows = db
    .prepare(
      `SELECT u.*,
        m.name AS managementName,
        cp.fullName AS claimedParticipantName,
        cp.zion AS claimedParticipantZion,
        cp.memberCode AS claimedParticipantCode,
        (SELECT COUNT(*) FROM submissions s WHERE s.participantId = u.claimedParticipantId) AS claimedParticipantSubmissions
       FROM users u
       LEFT JOIN managements m ON m.id = u.managementId
       LEFT JOIN participants cp ON cp.id = u.claimedParticipantId
       WHERE u.claimStatus = 'pending' AND u.claimedParticipantId != ''
       ORDER BY u.updatedAt DESC`
    )
    .all() as Record<string, unknown>[];
  res.json(rows.map(rowToUser));
});

// Admin: approve claim -> merge old participant data to logged-in user & replace old name with user's name
app.post('/api/admin/claim-requests/:userId/approve', requireAdmin, (req, res) => {
  const userId = String(req.params.userId);
  try {
    const out = withWriteTransaction(() => {
      const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
        | Record<string, unknown>
        | undefined;
      if (!userRow) throw new Error('User not found');
      const claimedId = String(userRow.claimedParticipantId ?? '').trim();
      if (!claimedId) throw new Error('No pending name claim for this user');

      const oldPart = db.prepare('SELECT * FROM participants WHERE id = ?').get(claimedId) as
        | Record<string, unknown>
        | undefined;
      if (!oldPart) throw new Error('Old participant record no longer exists');
      if (oldPart.userId && String(oldPart.userId) !== userId) {
        throw new Error('This participant is already linked to another user');
      }

      const newFullName = String(userRow.fullName).trim();
      const newZion = String(userRow.zion || oldPart.zion || 'Other').trim();
      const newBranch = String(userRow.branch || oldPart.branch || '').trim();
      const newPhone = String(userRow.phone || oldPart.phone || '').trim();
      const targetMgmtId = String(oldPart.managementId || DEFAULT_MANAGEMENT_ID);

      // Handle rare duplicate name conflict with another participant row
      let finalName = newFullName;
      const dup = db
        .prepare('SELECT id FROM participants WHERE fullName = ? COLLATE NOCASE AND id != ?')
        .get(finalName, claimedId);
      if (dup) {
        finalName = `${newFullName} (${String(userRow.email).split('@')[0]})`;
      }

      ensureZionExists(newZion);

      // If user already had a separate empty participant record created earlier, remove it cleanly
      const prevParticipantId = userRow.participantId ? String(userRow.participantId) : '';
      if (prevParticipantId && prevParticipantId !== claimedId) {
        db.prepare('UPDATE submissions SET participantId = ?, managementId = ? WHERE participantId = ?').run(
          claimedId,
          targetMgmtId,
          prevParticipantId
        );
        db.prepare('DELETE FROM participants WHERE id = ?').run(prevParticipantId);
      }

      // Replace old name with logged-in user's name & link userId (keeps ALL scores & memberCode!)
      db.prepare(
        "UPDATE participants SET fullName = ?, zion = ?, branch = ?, phone = ?, userId = ?, active = 1, approvalStatus = 'approved' WHERE id = ?"
      ).run(finalName, newZion, newBranch, newPhone, userId, claimedId);

      // Replace participantName in all past submissions so results & scoreboard show the new name
      const subRes = db
        .prepare('UPDATE submissions SET participantName = ?, zion = ?, managementId = ? WHERE participantId = ?')
        .run(finalName, newZion, targetMgmtId, claimedId);

      const now = new Date().toISOString();
      db.prepare(
        "UPDATE users SET fullName = ?, participantId = ?, managementId = ?, status = 'joined', claimedParticipantId = '', claimStatus = 'approved', updatedAt = ? WHERE id = ?"
      ).run(finalName, claimedId, targetMgmtId, now, userId);

      return {
        mergedSubmissions: Number(subRes.changes),
        oldName: String(oldPart.fullName),
        newName: finalName,
      };
    });

    broadcastLiveUpdate('participants');
    broadcastLiveUpdate('submissions');
    broadcastLiveUpdate('managements');
    res.json({ ok: true, ...out, user: getUserWithDetails(userId)! });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not approve claim' });
  }
});

// Admin: reject claim request (leaves old participant untouched)
app.post('/api/admin/claim-requests/:userId/reject', requireAdmin, (req, res) => {
  const now = new Date().toISOString();
  db.prepare(
    "UPDATE users SET claimedParticipantId = '', claimStatus = 'rejected', updatedAt = ? WHERE id = ?"
  ).run(now, req.params.userId);
  broadcastLiveUpdate('managements');
  res.json({ ok: true });
});

// Admin: list all registered user accounts (for direct Link/Merge in Participants table & Old Status transfers)
app.get('/api/admin/users', requireAdmin, (_req, res) => {
  const rows = db
    .prepare(
      `SELECT u.*,
        m.name AS managementName,
        p.memberCode AS memberCode
       FROM users u
       LEFT JOIN managements m ON m.id = u.managementId
       LEFT JOIN participants p ON p.id = u.participantId
       ORDER BY u.fullName COLLATE NOCASE ASC, u.createdAt DESC`
    )
    .all() as Record<string, unknown>[];
  res.json(rows.map(rowToUser));
});

// Admin: Old Status folder — all legacy unlinked participant names & exam results stats
app.get('/api/admin/old-status', requireAdmin, (_req, res) => {
  const rows = db
    .prepare(
      `SELECT
        p.id,
        p.fullName,
        p.zion,
        p.memberCode,
        p.managementId,
        m.name AS managementName,
        COUNT(s.id) AS submissionCount,
        COALESCE(SUM(s.score), 0) AS totalScore,
        COALESCE(SUM(s.maxScore), 0) AS maxScore,
        MAX(s.submittedAt) AS lastSubmittedAt
       FROM participants p
       LEFT JOIN managements m ON m.id = p.managementId
       LEFT JOIN submissions s ON s.participantId = p.id
       WHERE (p.userId IS NULL OR p.userId = '')
       GROUP BY p.id
       ORDER BY p.fullName COLLATE NOCASE ASC`
    )
    .all() as Record<string, unknown>[];

  const transfersRaw = db
    .prepare(
      `SELECT t.oldParticipantId, t.targetUserId, t.copiedCount, t.copiedAt,
              u.fullName AS userName, u.email AS userEmail
       FROM old_status_transfers t
       LEFT JOIN users u ON u.id = t.targetUserId
       ORDER BY t.copiedAt DESC`
    )
    .all() as Record<string, unknown>[];

  const transfersByOldId = new Map<
    string,
    Array<{ userId: string; userName: string; userEmail: string; copiedCount: number; copiedAt: string }>
  >();
  for (const t of transfersRaw) {
    const key = String(t.oldParticipantId);
    const list = transfersByOldId.get(key) || [];
    list.push({
      userId: String(t.targetUserId),
      userName: t.userName ? String(t.userName) : 'User',
      userEmail: t.userEmail ? String(t.userEmail) : '',
      copiedCount: Number(t.copiedCount ?? 0),
      copiedAt: String(t.copiedAt),
    });
    transfersByOldId.set(key, list);
  }

  res.json(
    rows.map((r) => {
      const totalScore = Number(r.totalScore ?? 0);
      const maxScore = Number(r.maxScore ?? 0);
      const averagePercent = maxScore > 0 ? Math.round((totalScore / maxScore) * 1000) / 10 : 0;
      const id = String(r.id);
      return {
        id,
        fullName: String(r.fullName),
        zion: String(r.zion),
        memberCode: r.memberCode ? String(r.memberCode) : '',
        managementId: r.managementId ? String(r.managementId) : DEFAULT_MANAGEMENT_ID,
        managementName: r.managementName ? String(r.managementName) : 'Individual',
        submissionCount: Number(r.submissionCount ?? 0),
        totalScore,
        maxScore,
        averagePercent,
        lastSubmittedAt: r.lastSubmittedAt ? String(r.lastSubmittedAt) : undefined,
        copiedToUsers: transfersByOldId.get(id) || [],
      };
    })
  );
});

// Admin: Copy all exam results from an Old Status participant to a joined user (keeps Old Status intact, zero duplicates)
app.post('/api/admin/old-status/:participantId/copy-to-user', requireAdmin, (req, res) => {
  const oldParticipantId = String(req.params.participantId);
  const targetUserId = String(req.body?.userId ?? '').trim();
  if (!targetUserId) {
    res.status(400).json({ error: 'Please select a joined user to copy results to.' });
    return;
  }

  try {
    const out = withWriteTransaction(() => {
      const oldPart = db.prepare('SELECT * FROM participants WHERE id = ?').get(oldParticipantId) as
        | Record<string, unknown>
        | undefined;
      if (!oldPart) throw new Error('Old Status member not found.');

      const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(targetUserId) as
        | Record<string, unknown>
        | undefined;
      if (!userRow) throw new Error('Selected user not found.');

      const now = new Date().toISOString();
      let targetParticipantId = userRow.participantId ? String(userRow.participantId) : '';
      let targetPart = targetParticipantId
        ? (db.prepare('SELECT * FROM participants WHERE id = ?').get(targetParticipantId) as
            | Record<string, unknown>
            | undefined)
        : undefined;

      if (!targetPart) {
        // Ensure joined user has a linked participant record
        const targetMgmtId = String(userRow.managementId || oldPart.managementId || getDefaultManagementId());
        const targetZion = String(userRow.zion || oldPart.zion || 'Other').trim() || 'Other';
        const targetBranch = String(userRow.branch || '').trim();
        const targetPhone = String(userRow.phone || '').trim();
        ensureZionExists(targetZion);

        let finalName = String(userRow.fullName).trim() || String(oldPart.fullName);
        const dup = db.prepare('SELECT id FROM participants WHERE fullName = ? COLLATE NOCASE').get(finalName);
        if (dup) {
          finalName = `${finalName} (${String(userRow.email).split('@')[0]})`;
        }
        targetParticipantId = crypto.randomUUID();
        const memberCode = getNextMemberCode(targetZion).memberCode;
        db.prepare(
          "INSERT INTO participants (id, fullName, zion, branch, memberCode, phone, managementId, userId, active, approvalStatus, appliedViaLink, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'approved', 1, ?)"
        ).run(targetParticipantId, finalName, targetZion, targetBranch, memberCode, targetPhone, targetMgmtId, targetUserId, now);
        db.prepare("UPDATE users SET participantId = ?, managementId = ?, status = 'joined', updatedAt = ? WHERE id = ?").run(
          targetParticipantId,
          targetMgmtId,
          now,
          targetUserId
        );
        targetPart = db.prepare('SELECT * FROM participants WHERE id = ?').get(targetParticipantId) as Record<string, unknown>;
      }

      const targetMgmtId = String(targetPart.managementId || DEFAULT_MANAGEMENT_ID);
      const targetName = String(targetPart.fullName);
      const targetZion = String(targetPart.zion);

      const oldSubs = db
        .prepare('SELECT * FROM submissions WHERE participantId = ? ORDER BY submittedAt ASC')
        .all(oldParticipantId) as Record<string, unknown>[];

      const checkDup = db.prepare(
        'SELECT id FROM submissions WHERE participantId = ? AND examId = ? AND submittedAt = ? LIMIT 1'
      );
      const insertSub = db.prepare(
        `INSERT INTO submissions (
          id, examId, participantId, participantName, zion, answersJson,
          score, maxScore, percentage, passed, correctCount, totalQuestions,
          startedAt, submittedAt, durationSeconds, managementId
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      let copiedCount = 0;
      let skippedCount = 0;
      for (const s of oldSubs) {
        const exists = checkDup.get(targetParticipantId, String(s.examId), String(s.submittedAt));
        if (exists) {
          skippedCount += 1;
          continue;
        }
        insertSub.run(
          crypto.randomUUID(),
          String(s.examId),
          targetParticipantId,
          targetName,
          targetZion,
          String(s.answersJson),
          Number(s.score),
          Number(s.maxScore),
          Number(s.percentage),
          Number(s.passed),
          Number(s.correctCount),
          Number(s.totalQuestions),
          String(s.startedAt),
          String(s.submittedAt),
          Number(s.durationSeconds ?? 0),
          targetMgmtId
        );
        copiedCount += 1;
      }

      db.prepare(
        'INSERT INTO old_status_transfers (id, oldParticipantId, targetUserId, targetParticipantId, copiedCount, copiedAt) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(crypto.randomUUID(), oldParticipantId, targetUserId, targetParticipantId, copiedCount, now);

      return {
        oldName: String(oldPart.fullName),
        targetName,
        totalOldSubs: oldSubs.length,
        copiedCount,
        skippedCount,
      };
    });

    broadcastLiveUpdate('participants');
    broadcastLiveUpdate('submissions');
    broadcastLiveUpdate('managements');
    res.json({ ok: true, ...out });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to copy results' });
  }
});

// Admin: permanently delete an unlinked Old Status entry (its name, transfer logs & its own old submissions).
// Any exam results already copied to joined user accounts remain 100% intact.
app.delete('/api/admin/old-status/:participantId', requireAdmin, (req, res) => {
  const oldParticipantId = String(req.params.participantId);
  const existing = db.prepare('SELECT id, fullName, userId FROM participants WHERE id = ?').get(oldParticipantId) as
    | { id: string; fullName: string; userId?: string }
    | undefined;
  if (!existing) {
    res.json({ deleted: true });
    return;
  }
  if (existing.userId && String(existing.userId).trim()) {
    res.status(400).json({ error: 'Cannot delete a joined member from Old Status.' });
    return;
  }
  withWriteTransaction(() => {
    db.prepare('DELETE FROM old_status_transfers WHERE oldParticipantId = ? OR targetParticipantId = ?').run(
      oldParticipantId,
      oldParticipantId
    );
    db.prepare('DELETE FROM participants WHERE id = ?').run(oldParticipantId);
  });
  broadcastLiveUpdate('participants');
  broadcastLiveUpdate('submissions');
  broadcastLiveUpdate('managements');
  res.json({ deleted: true, name: existing.fullName });
});

// Admin: directly link/merge an old unlinked participant row into any logged-in user account (ZERO data loss)
app.post('/api/admin/participants/:id/link-user', requireAdmin, (req, res) => {
  const oldPartId = String(req.params.id);
  const userId = String(req.body?.userId ?? '').trim();
  if (!userId) {
    res.status(400).json({ error: 'Please select a logged-in user account' });
    return;
  }
  try {
    const result = withWriteTransaction(() => {
      const oldPart = db.prepare('SELECT * FROM participants WHERE id = ?').get(oldPartId) as
        | Record<string, unknown>
        | undefined;
      if (!oldPart) throw new Error('Participant not found');

      const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
        | Record<string, unknown>
        | undefined;
      if (!userRow) throw new Error('Selected user account not found');

      if (oldPart.userId && String(oldPart.userId) !== userId) {
        throw new Error('This participant is already linked to another user account.');
      }

      const targetMgmtId = String(oldPart.managementId || DEFAULT_MANAGEMENT_ID);
      const oldName = String(oldPart.fullName);
      const newFullName = String(userRow.fullName).trim() || oldName;
      const newZion = String(userRow.zion || oldPart.zion || 'Other').trim();
      const newBranch = String(userRow.branch || oldPart.branch || '').trim();
      const newPhone = String(userRow.phone || oldPart.phone || '').trim();

      // If user already had another participant row (created during signup/join), merge ALL its submissions here!
      const prevPartId = userRow.participantId ? String(userRow.participantId) : '';
      let mergedFromPrev = 0;
      if (prevPartId && prevPartId !== oldPartId) {
        const moveRes = db
          .prepare('UPDATE submissions SET participantId = ?, managementId = ? WHERE participantId = ?')
          .run(oldPartId, targetMgmtId, prevPartId);
        mergedFromPrev = Number(moveRes.changes);
        db.prepare('DELETE FROM participants WHERE id = ?').run(prevPartId);
      }

      // Avoid duplicate name collision against any *other* participant row
      let finalName = newFullName;
      const dup = db
        .prepare('SELECT id FROM participants WHERE fullName = ? COLLATE NOCASE AND id != ?')
        .get(finalName, oldPartId);
      if (dup) {
        finalName = `${newFullName} (${String(userRow.email).split('@')[0]})`;
      }

      ensureZionExists(newZion);

      db.prepare(
        "UPDATE participants SET fullName = ?, zion = ?, branch = ?, phone = ?, userId = ?, active = 1, approvalStatus = 'approved' WHERE id = ?"
      ).run(finalName, newZion, newBranch, newPhone, userId, oldPartId);

      // Update display name/zion on ALL submissions belonging to this participant (ZERO submissions lost!)
      const subRes = db
        .prepare('UPDATE submissions SET participantName = ?, zion = ?, managementId = ? WHERE participantId = ?')
        .run(finalName, newZion, targetMgmtId, oldPartId);

      const now = new Date().toISOString();
      db.prepare(
        "UPDATE users SET fullName = ?, participantId = ?, managementId = ?, status = 'joined', claimedParticipantId = '', claimStatus = 'approved', updatedAt = ? WHERE id = ?"
      ).run(finalName, oldPartId, targetMgmtId, now, userId);

      return {
        oldName,
        newName: finalName,
        totalSubmissions: Number(subRes.changes),
        mergedFromPrev,
      };
    });

    broadcastLiveUpdate('participants');
    broadcastLiveUpdate('submissions');
    broadcastLiveUpdate('managements');
    res.json({ ok: true, ...result, user: getUserWithDetails(userId)! });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to link and merge participant' });
  }
});

app.get('/api/settings', (_req, res) => {
  res.json(getCachedSettings());
});

app.put('/api/settings', requireAdmin, (req, res) => {
  const updated = updateSettings(req.body ?? {});
  broadcastLiveUpdate('settings');
  res.json(updated);
});

// Zions
app.get('/api/zions', (_req, res) => {
  if (!cache.zions) {
    const rows = db.prepare('SELECT * FROM zions ORDER BY name ASC').all() as Record<string, unknown>[];
    cache.zions = rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      description: r.description ? String(r.description) : '',
      codePrefix: r.codePrefix ? String(r.codePrefix) : deriveZionPrefix(String(r.name)),
      createdAt: String(r.createdAt),
    }));
  }
  res.json(cache.zions);
});

app.post('/api/zions', requireAdmin, (req, res) => {
  const name = String(req.body?.name ?? '').trim();
  const description = String(req.body?.description ?? '').trim();
  const rawPrefix = String(req.body?.codePrefix ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!name) {
    res.status(400).json({ error: 'Zion name is required' });
    return;
  }
  const dup = db.prepare('SELECT id FROM zions WHERE name = ? COLLATE NOCASE').get(name);
  if (dup) {
    res.status(409).json({ error: 'A Zion with that name already exists' });
    return;
  }
  const codePrefix = rawPrefix || deriveZionPrefix(name);
  const item: ZionGroup = {
    id: crypto.randomUUID(),
    name,
    description,
    codePrefix,
    createdAt: new Date().toISOString(),
  };
  db.prepare('INSERT INTO zions (id, name, description, codePrefix, createdAt) VALUES (?, ?, ?, ?, ?)').run(
    item.id,
    item.name,
    item.description ?? '',
    codePrefix,
    item.createdAt
  );
  broadcastLiveUpdate('zions');
  res.status(201).json(item);
});

app.delete('/api/zions/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM zions WHERE id = ?').run(req.params.id);
  broadcastLiveUpdate('zions');
  res.json({ deleted: true });
});

// Participants
app.get('/api/participants/next-id', (req, res) => {
  const zion = String(req.query.zion ?? '').trim();
  if (!zion) {
    res.json({ prefix: 'M', memberCode: 'M-001' });
    return;
  }
  res.json(getNextMemberCode(zion));
});

app.get('/api/participants', (req, res) => {
  const onlyActive = req.query.activeOnly === 'true';
  const staff = getRequestStaff(req);
  const requestedMgmt = req.query.managementId ? String(req.query.managementId).trim() : '';
  const effectiveMgmt =
    staff?.role === 'host' && staff.managementId
      ? staff.managementId
      : requestedMgmt && requestedMgmt !== 'ALL'
        ? requestedMgmt
        : '';

  const buildScoreMap = () => {
    const statRows = db
      .prepare(
        'SELECT participantId, COUNT(*) as submissionCount, COALESCE(SUM(score), 0) as totalScore, COALESCE(SUM(maxScore), 0) as maxScore FROM submissions GROUP BY participantId'
      )
      .all() as { participantId: string; submissionCount: number; totalScore: number; maxScore: number }[];
    return new Map(statRows.map((s) => [s.participantId, s]));
  };

  let list: Participant[];
  if (onlyActive) {
    if (!cache.participantsActive) {
      const scoreMap = buildScoreMap();
      const rows = db
        .prepare("SELECT * FROM participants WHERE active = 1 AND approvalStatus = 'approved' AND userId IS NOT NULL AND userId != '' ORDER BY fullName COLLATE NOCASE ASC")
        .all() as Record<string, unknown>[];
      cache.participantsActive = rows.map((r) => {
        const p = rowToParticipant(r);
        const st = scoreMap.get(p.id);
        return {
          ...p,
          submissionCount: st?.submissionCount ?? 0,
          totalScore: st?.totalScore ?? 0,
          maxScore: st?.maxScore ?? 0,
        };
      });
    }
    list = cache.participantsActive;
  } else {
    if (!cache.participantsAll) {
      const scoreMap = buildScoreMap();
      const rows = db
        .prepare("SELECT * FROM participants WHERE ((userId IS NOT NULL AND userId != '') OR approvalStatus = 'pending') ORDER BY fullName COLLATE NOCASE ASC")
        .all() as Record<string, unknown>[];
      cache.participantsAll = rows.map((r) => {
        const p = rowToParticipant(r);
        const st = scoreMap.get(p.id);
        return {
          ...p,
          submissionCount: st?.submissionCount ?? 0,
          totalScore: st?.totalScore ?? 0,
          maxScore: st?.maxScore ?? 0,
        };
      });
    }
    list = cache.participantsAll;
  }

  if (effectiveMgmt) {
    list = list.filter((p) => (p.managementId || DEFAULT_MANAGEMENT_ID) === effectiveMgmt);
  }

  // Enrich with linked user signup/login details (email, phone, branch, Google) for staff view only
  if (staff && !onlyActive) {
    const userRows = db
      .prepare('SELECT id, email, phone, branch, fullName, googleSub FROM users')
      .all() as { id: string; email: string; phone: string; branch: string; fullName: string; googleSub: string }[];
    const userMap = new Map(userRows.map((u) => [u.id, u]));
    list = list.map((p) => {
      const u = p.userId ? userMap.get(p.userId) : undefined;
      if (!u) return p;
      return {
        ...p,
        fullName: p.fullName?.trim() ? p.fullName : u.fullName || p.fullName,
        email: u.email || undefined,
        phone: p.phone?.trim() ? p.phone : u.phone || undefined,
        branch: p.branch?.trim() ? p.branch : u.branch || undefined,
        hasGoogle: Boolean(u.googleSub),
      };
    });
  }

  res.json(list);
});

app.post('/api/participants', requireStaff, (req, res) => {
  const staff = getRequestStaff(req)!;
  const fullName = String(req.body?.fullName ?? '').trim();
  const zion = String(req.body?.zion ?? '').trim();
  const branch = String(req.body?.branch ?? '').trim();
  const rawMemberCode = String(req.body?.memberCode ?? '').trim();
  const phone = String(req.body?.phone ?? '').trim();
  const active = req.body?.active !== false;
  const managementId =
    staff.role === 'host' && staff.managementId
      ? staff.managementId
      : String(req.body?.managementId ?? '').trim() || getDefaultManagementId();

  if (!fullName) {
    res.status(400).json({ error: 'Full Name is required' });
    return;
  }
  if (!zion) {
    res.status(400).json({ error: 'Zion is required' });
    return;
  }

  const dup = db.prepare('SELECT id FROM participants WHERE fullName = ? COLLATE NOCASE').get(fullName);
  if (dup) {
    res.status(409).json({ error: `Participant "${fullName}" already exists` });
    return;
  }

  ensureZionExists(zion);
  const memberCode = rawMemberCode || getNextMemberCode(zion).memberCode;

  const participant: Participant = {
    id: crypto.randomUUID(),
    fullName,
    zion,
    branch,
    memberCode,
    phone,
    managementId,
    active,
    approvalStatus: 'approved',
    appliedViaLink: false,
    createdAt: new Date().toISOString(),
  };

  db.prepare(
    'INSERT INTO participants (id, fullName, zion, branch, memberCode, phone, managementId, active, approvalStatus, appliedViaLink, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    participant.id,
    participant.fullName,
    participant.zion,
    participant.branch ?? '',
    participant.memberCode ?? '',
    participant.phone ?? '',
    participant.managementId ?? DEFAULT_MANAGEMENT_ID,
    participant.active ? 1 : 0,
    'approved',
    0,
    participant.createdAt
  );

  broadcastLiveUpdate('participants');
  broadcastLiveUpdate('managements');
  res.status(201).json(participant);
});

// Public member self-application endpoint
app.post('/api/participants/apply', (req, res) => {
  const fullName = String(req.body?.fullName ?? '').trim();
  const zion = String(req.body?.zion ?? '').trim();
  const phone = String(req.body?.phone ?? '').trim();

  if (!fullName) {
    res.status(400).json({ error: 'Full Name is required' });
    return;
  }
  if (!zion) {
    res.status(400).json({ error: 'Zion is required' });
    return;
  }

  const dup = db.prepare('SELECT id, approvalStatus FROM participants WHERE fullName = ? COLLATE NOCASE').get(fullName) as
    | { id: string; approvalStatus: string }
    | undefined;
  if (dup) {
    res.status(409).json({
      error:
        dup.approvalStatus === 'pending'
          ? `An application for "${fullName}" is already pending admin approval.`
          : `Participant "${fullName}" is already registered.`,
    });
    return;
  }

  ensureZionExists(zion);
  const { memberCode } = getNextMemberCode(zion);
  const settings = getSettings();
  const requireApproval = settings.requireMemberApproval;
  const approvalStatus = requireApproval ? 'pending' : 'approved';
  const active = !requireApproval;

  const participant: Participant = {
    id: crypto.randomUUID(),
    fullName,
    zion,
    memberCode,
    phone,
    active,
    approvalStatus,
    appliedViaLink: true,
    createdAt: new Date().toISOString(),
  };

  db.prepare(
    'INSERT INTO participants (id, fullName, zion, memberCode, phone, active, approvalStatus, appliedViaLink, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    participant.id,
    participant.fullName,
    participant.zion,
    participant.memberCode ?? '',
    participant.phone ?? '',
    participant.active ? 1 : 0,
    approvalStatus,
    1,
    participant.createdAt
  );

  broadcastLiveUpdate('participants');
  res.status(201).json({ participant, requireApproval });
});

app.post('/api/participants/approve-all', requireStaff, (req, res) => {
  const staff = getRequestStaff(req)!;
  const info =
    staff.role === 'host' && staff.managementId
      ? db
          .prepare("UPDATE participants SET approvalStatus = 'approved', active = 1 WHERE approvalStatus = 'pending' AND managementId = ?")
          .run(staff.managementId)
      : db.prepare("UPDATE participants SET approvalStatus = 'approved', active = 1 WHERE approvalStatus = 'pending'").run();
  broadcastLiveUpdate('participants');
  res.json({ approvedCount: Number(info.changes) });
});

app.post('/api/participants/:id/approve', requireStaff, (req, res) => {
  const staff = getRequestStaff(req)!;
  const existing = db.prepare('SELECT * FROM participants WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Participant not found' });
    return;
  }
  if (staff.role === 'host' && String(existing.managementId) !== staff.managementId) {
    res.status(403).json({ error: 'You can only manage members in your own management.' });
    return;
  }
  db.prepare("UPDATE participants SET approvalStatus = 'approved', active = 1 WHERE id = ?").run(req.params.id);
  const updated = db.prepare('SELECT * FROM participants WHERE id = ?').get(req.params.id) as Record<string, unknown>;
  broadcastLiveUpdate('participants');
  res.json(rowToParticipant(updated));
});

app.post('/api/participants/:id/reject', requireStaff, (req, res) => {
  const staff = getRequestStaff(req)!;
  const existing = db.prepare('SELECT * FROM participants WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Participant not found' });
    return;
  }
  if (staff.role === 'host' && String(existing.managementId) !== staff.managementId) {
    res.status(403).json({ error: 'You can only manage members in your own management.' });
    return;
  }
  withWriteTransaction(() => {
    const linkedUserId = existing.userId ? String(existing.userId) : '';
    db.prepare('DELETE FROM old_status_transfers WHERE oldParticipantId = ? OR targetParticipantId = ?').run(
      req.params.id,
      req.params.id
    );
    if (linkedUserId) {
      db.prepare('DELETE FROM old_status_transfers WHERE targetUserId = ?').run(linkedUserId);
      db.prepare('DELETE FROM users WHERE id = ?').run(linkedUserId);
    }
    db.prepare('DELETE FROM users WHERE participantId = ?').run(req.params.id);
    db.prepare('DELETE FROM participants WHERE id = ?').run(req.params.id);
  });
  broadcastLiveUpdate('participants');
  broadcastLiveUpdate('managements');
  broadcastLiveUpdate('submissions');
  res.json({ deleted: true });
});

// Super Admin: transfer member + ALL their submissions/scores to another management (zero data loss)
app.post('/api/participants/:id/transfer', requireAdmin, (req, res) => {
  const targetManagementId = String(req.body?.targetManagementId ?? '').trim();
  if (!targetManagementId) {
    res.status(400).json({ error: 'Target management is required' });
    return;
  }
  const existing = db.prepare('SELECT * FROM participants WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Participant not found' });
    return;
  }
  const targetMgmt = getManagementById(targetManagementId);
  if (!targetMgmt) {
    res.status(404).json({ error: 'Target management not found' });
    return;
  }

  let movedSubmissions = 0;
  withWriteTransaction(() => {
    db.prepare('UPDATE participants SET managementId = ? WHERE id = ?').run(targetManagementId, req.params.id);
    const subRes = db
      .prepare('UPDATE submissions SET managementId = ? WHERE participantId = ?')
      .run(targetManagementId, req.params.id);
    movedSubmissions = Number(subRes.changes);
    if (existing.userId) {
      db.prepare('UPDATE users SET managementId = ?, updatedAt = ? WHERE id = ?').run(
        targetManagementId,
        new Date().toISOString(),
        String(existing.userId)
      );
    }
  });

  const updated = db.prepare('SELECT * FROM participants WHERE id = ?').get(req.params.id) as Record<string, unknown>;
  broadcastLiveUpdate('participants');
  broadcastLiveUpdate('submissions');
  broadcastLiveUpdate('managements');
  res.json({
    ok: true,
    participant: rowToParticipant(updated),
    movedSubmissions,
    targetManagement: targetMgmt,
  });
});

// Super Admin: bulk transfer multiple selected members + ALL their submissions/scores to another management
app.post('/api/participants/transfer-bulk', requireAdmin, (req, res) => {
  const rawIds = Array.isArray(req.body?.participantIds) ? req.body.participantIds : [];
  const participantIds = Array.from(
    new Set(rawIds.map((id: unknown) => String(id ?? '').trim()).filter(Boolean))
  ) as string[];
  const targetManagementId = String(req.body?.targetManagementId ?? '').trim();

  if (participantIds.length === 0) {
    res.status(400).json({ error: 'Select at least one member to transfer' });
    return;
  }
  if (!targetManagementId) {
    res.status(400).json({ error: 'Target management is required' });
    return;
  }
  const targetMgmt = getManagementById(targetManagementId);
  if (!targetMgmt) {
    res.status(404).json({ error: 'Target management not found' });
    return;
  }

  let movedMembers = 0;
  let movedSubmissions = 0;
  const now = new Date().toISOString();

  withWriteTransaction(() => {
    const updatePart = db.prepare('UPDATE participants SET managementId = ? WHERE id = ?');
    const updateSubs = db.prepare('UPDATE submissions SET managementId = ? WHERE participantId = ?');
    const getUser = db.prepare('SELECT userId FROM participants WHERE id = ?');
    const updateUser = db.prepare('UPDATE users SET managementId = ?, updatedAt = ? WHERE id = ?');

    for (const pid of participantIds) {
      const pRow = getUser.get(pid) as { userId?: string } | undefined;
      if (!pRow) continue;
      const pRes = updatePart.run(targetManagementId, pid);
      if (Number(pRes.changes) > 0) movedMembers += 1;
      const sRes = updateSubs.run(targetManagementId, pid);
      movedSubmissions += Number(sRes.changes);
      if (pRow.userId) {
        updateUser.run(targetManagementId, now, String(pRow.userId));
      }
    }
  });

  broadcastLiveUpdate('participants');
  broadcastLiveUpdate('submissions');
  broadcastLiveUpdate('managements');
  res.json({
    ok: true,
    movedMembers,
    movedSubmissions,
    targetManagement: targetMgmt,
  });
});

app.post('/api/participants/bulk', requireStaff, (req, res) => {
  const staff = getRequestStaff(req)!;
  const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];
  const defaultZion = String(req.body?.defaultZion ?? 'Zion Central').trim() || 'Zion Central';
  const managementId =
    staff.role === 'host' && staff.managementId
      ? staff.managementId
      : String(req.body?.managementId ?? '').trim() || getDefaultManagementId();
  const added: Participant[] = [];
  const skipped: string[] = [];

  for (const entry of entries) {
    const fullName = String(entry?.fullName ?? '').trim();
    const zion = String(entry?.zion ?? defaultZion).trim() || defaultZion;
    const branch = String(entry?.branch ?? '').trim();
    const rawCode = String(entry?.memberCode ?? '').trim();
    const phone = String(entry?.phone ?? '').trim();
    if (!fullName) continue;

    const dup = db.prepare('SELECT id FROM participants WHERE fullName = ? COLLATE NOCASE').get(fullName);
    if (dup) {
      skipped.push(fullName);
      continue;
    }

    ensureZionExists(zion);
    const memberCode = rawCode || getNextMemberCode(zion).memberCode;
    const p: Participant = {
      id: crypto.randomUUID(),
      fullName,
      zion,
      branch,
      memberCode,
      phone,
      managementId,
      active: true,
      approvalStatus: 'approved',
      appliedViaLink: false,
      createdAt: new Date().toISOString(),
    };
    db.prepare(
      'INSERT INTO participants (id, fullName, zion, branch, memberCode, phone, managementId, active, approvalStatus, appliedViaLink, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(p.id, p.fullName, p.zion, p.branch ?? '', p.memberCode ?? '', p.phone ?? '', managementId, 1, 'approved', 0, p.createdAt);
    added.push(p);
  }

  if (added.length > 0) {
    broadcastLiveUpdate('participants');
    broadcastLiveUpdate('managements');
  }
  res.status(201).json({ added, skipped });
});

app.put('/api/participants/:id', requireStaff, (req, res) => {
  const staff = getRequestStaff(req)!;
  const existing = db.prepare('SELECT * FROM participants WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Participant not found' });
    return;
  }
  if (staff.role === 'host' && String(existing.managementId) !== staff.managementId) {
    res.status(403).json({ error: 'You can only edit members in your own management.' });
    return;
  }

  const fullName = String(req.body?.fullName ?? existing.fullName).trim();
  const zion = String(req.body?.zion ?? existing.zion).trim();
  const branch = req.body?.branch !== undefined ? String(req.body.branch).trim() : String(existing.branch ?? '');
  const memberCode = String(req.body?.memberCode ?? existing.memberCode ?? '').trim();
  const phone = String(req.body?.phone ?? existing.phone ?? '').trim();
  const active = req.body?.active !== undefined ? Boolean(req.body.active) : Boolean(existing.active);

  if (!fullName || !zion) {
    res.status(400).json({ error: 'Full Name and Zion are required' });
    return;
  }

  const dup = db
    .prepare('SELECT id, fullName, userId, memberCode FROM participants WHERE fullName = ? COLLATE NOCASE AND id != ?')
    .get(fullName, req.params.id) as
    | { id: string; fullName: string; userId?: string; memberCode?: string }
    | undefined;
  if (dup) {
    const dupLinkedUser = dup.userId ? String(dup.userId).trim() : '';
    const isEditingJoined = Boolean(existing.userId && String(existing.userId).trim());
    if (isEditingJoined && !dupLinkedUser) {
      // Rename the hidden unlinked Old Status record so the active joined member can use the clean name
      // (keeps all Old Status marks & ID intact inside Managements -> Old Status!)
      let archivedName = `${dup.fullName} (Old Status)`;
      let suffix = 2;
      while (
        db
          .prepare('SELECT id FROM participants WHERE fullName = ? COLLATE NOCASE AND id != ?')
          .get(archivedName, dup.id)
      ) {
        archivedName = `${dup.fullName} (Old Status ${suffix++})`;
      }
      db.prepare('UPDATE participants SET fullName = ? WHERE id = ?').run(archivedName, dup.id);
    } else {
      res.status(409).json({
        error: dupLinkedUser
          ? `Another joined member named "${fullName}" already exists`
          : `An Old Status record named "${fullName}" already exists`,
      });
      return;
    }
  }

  ensureZionExists(zion);

  db.prepare(
    'UPDATE participants SET fullName = ?, zion = ?, branch = ?, memberCode = ?, phone = ?, active = ? WHERE id = ?'
  ).run(fullName, zion, branch, memberCode, phone, active ? 1 : 0, req.params.id);

  // Keep submissions display snapshot consistent so name/zion edits reflect in sheet
  db.prepare('UPDATE submissions SET participantName = ?, zion = ? WHERE participantId = ?').run(
    fullName,
    zion,
    req.params.id
  );

  const updated = db.prepare('SELECT * FROM participants WHERE id = ?').get(req.params.id) as Record<string, unknown>;
  broadcastLiveUpdate('participants');
  res.json(rowToParticipant(updated));
});

app.delete('/api/participants/:id', requireStaff, (req, res) => {
  const staff = getRequestStaff(req)!;
  const existing = db.prepare('SELECT * FROM participants WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.json({ deleted: true });
    return;
  }
  if (staff.role === 'host' && String(existing.managementId) !== staff.managementId) {
    res.status(403).json({ error: 'You can only delete members in your own management.' });
    return;
  }
  withWriteTransaction(() => {
    const linkedUserId = existing.userId ? String(existing.userId) : '';
    db.prepare('DELETE FROM old_status_transfers WHERE oldParticipantId = ? OR targetParticipantId = ?').run(
      req.params.id,
      req.params.id
    );
    if (linkedUserId) {
      db.prepare('DELETE FROM old_status_transfers WHERE targetUserId = ?').run(linkedUserId);
      db.prepare('DELETE FROM users WHERE id = ?').run(linkedUserId);
    }
    db.prepare('DELETE FROM users WHERE participantId = ?').run(req.params.id);
    db.prepare('DELETE FROM participants WHERE id = ?').run(req.params.id);
  });
  broadcastLiveUpdate('participants');
  broadcastLiveUpdate('managements');
  broadcastLiveUpdate('submissions');
  res.json({ deleted: true });
});

// Exams
app.get('/api/exams', (_req, res) => {
  if (!cache.examsList) {
    const examRows = db.prepare('SELECT * FROM exams ORDER BY startDateTime DESC').all() as Record<string, unknown>[];
    const questionStats = db
      .prepare('SELECT examId, COUNT(*) as qCount, COALESCE(SUM(points), 0) as totalPts FROM questions GROUP BY examId')
      .all() as { examId: string; qCount: number; totalPts: number }[];
    const subStats = db
      .prepare('SELECT examId, COUNT(DISTINCT participantId) as subCount FROM submissions GROUP BY examId')
      .all() as { examId: string; subCount: number }[];

    const qMap = new Map(questionStats.map((s) => [s.examId, s]));
    const sMap = new Map(subStats.map((s) => [s.examId, s]));

    cache.examsList = examRows.map((r) => {
      const exam = rowToExam(r);
      const qs = qMap.get(exam.id);
      const ss = sMap.get(exam.id);
      return {
        ...exam,
        questionCount: qs?.qCount ?? 0,
        totalPoints: qs?.totalPts ?? 0,
        submissionCount: ss?.subCount ?? 0,
      };
    });
  }

  res.json(cache.examsList);
});

app.get('/api/exams/:id', (req, res) => {
  const examId = req.params.id;
  const exam = getCachedExamMeta(examId);
  if (!exam) {
    res.status(404).json({ error: 'Exam not found' });
    return;
  }

  const hideCorrect = req.query.forStudent === 'true' || !isRequestAdmin(req);
  const questions = getCachedExamQuestions(examId, hideCorrect);
  const totalPoints = questions.reduce((sum, q) => sum + q.points, 0);

  let subCount = cache.examSubCountById.get(examId);
  if (subCount === undefined) {
    subCount = (
      db.prepare('SELECT COUNT(DISTINCT participantId) as c FROM submissions WHERE examId = ?').get(examId) as {
        c: number;
      }
    ).c;
    cache.examSubCountById.set(examId, subCount);
  }

  res.json({
    ...exam,
    questions,
    questionCount: questions.length,
    totalPoints,
    submissionCount: subCount,
  });
});

app.post('/api/exams', requireAdmin, (req, res) => {
  const body = req.body ?? {};
  const title = String(body.title ?? '').trim();
  const subtitle = String(body.subtitle ?? '').trim();
  const note = String(body.note ?? '').trim();
  const startDateTime = String(body.startDateTime ?? '').trim();
  const endDateTime = String(body.endDateTime ?? '').trim();
  const resultDateTime = String(body.resultDateTime ?? '').trim();
  const defaultPoints = Math.max(1, Number(body.defaultPoints ?? 5) || 5);
  const questions = Array.isArray(body.questions) ? body.questions : [];

  if (!title) {
    res.status(400).json({ error: 'Exam Title is required' });
    return;
  }
  if (!startDateTime || !endDateTime) {
    res.status(400).json({ error: 'Exam Start Date/Time and End Date/Time are required' });
    return;
  }
  if (questions.length === 0) {
    res.status(400).json({ error: 'Please add at least one question' });
    return;
  }

  const examId = crypto.randomUUID();
  const now = new Date().toISOString();

  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO exams (
        id, title, subtitle, note, startDateTime, endDateTime, resultDateTime, defaultPoints,
        timeLimitMinutes, passingPercent, shuffleQuestions, shuffleOptions,
        allowRetake, scorePolicy, showResultImmediately, status, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      examId,
      title,
      subtitle,
      note,
      startDateTime,
      endDateTime,
      resultDateTime,
      defaultPoints,
      body.timeLimitMinutes ? Number(body.timeLimitMinutes) : null,
      Number(body.passingPercent ?? 80),
      body.shuffleQuestions ? 1 : 0,
      body.shuffleOptions ? 1 : 0,
      body.allowRetake ? 1 : 0,
      body.scorePolicy === 'latest' ? 'latest' : 'highest',
      body.showResultImmediately !== false ? 1 : 0,
      body.status === 'draft' ? 'draft' : 'published',
      now,
      now
    );

    const insertQ = db.prepare(
      'INSERT INTO questions (id, examId, orderIndex, text, type, points, explanation, optionsJson) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );

    questions.forEach((q: Record<string, unknown>, idx: number) => {
      const qText = String(q.text ?? '').trim();
      if (!qText) return;
      const rawOpts = Array.isArray(q.options) ? q.options : [];
      const cleanOpts: QuestionOption[] = rawOpts
        .map((o: Record<string, unknown>) => ({
          id: String(o.id || crypto.randomUUID()),
          text: String(o.text ?? '').trim(),
          isCorrect: Boolean(o.isCorrect),
        }))
        .filter((o: QuestionOption) => o.text.length > 0);

      if (cleanOpts.length < 2) {
        throw new Error(`Question ${idx + 1} must have at least 2 non-empty options`);
      }
      if (!cleanOpts.some((o) => o.isCorrect)) {
        throw new Error(`Question ${idx + 1} must have at least one correct answer marked`);
      }

      const pts = Math.max(1, Number(q.points ?? defaultPoints) || defaultPoints);
      insertQ.run(
        String(q.id || crypto.randomUUID()),
        examId,
        idx,
        qText,
        q.type === 'multiple' || q.type === 'boolean' ? String(q.type) : 'single',
        pts,
        String(q.explanation ?? '').trim(),
        JSON.stringify(cleanOpts)
      );
    });

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create exam' });
    return;
  }

  const created = db.prepare('SELECT * FROM exams WHERE id = ?').get(examId) as Record<string, unknown>;
  const qRows = db.prepare('SELECT * FROM questions WHERE examId = ? ORDER BY orderIndex ASC').all(examId) as Record<
    string,
    unknown
  >[];
  const savedQuestions = qRows.map((qr) => rowToQuestion(qr, false));
  const createdExam = {
    ...rowToExam(created),
    questions: savedQuestions,
    questionCount: savedQuestions.length,
    totalPoints: savedQuestions.reduce((s, q) => s + q.points, 0),
    submissionCount: 0,
  };
  broadcastLiveUpdate('exams');

  const shouldAutoPush =
    createdExam.status === 'published' &&
    body.sendNotification !== false &&
    (body.sendNotification === true || getPushAutoSend());
  if (shouldAutoPush) {
    void sendPushToAll({
      title: `New Exam: ${createdExam.title}`,
      body:
        createdExam.subtitle ||
        createdExam.note ||
        `Starts ${createdExam.startDateTime.replace('T', ' ')} · ${createdExam.questionCount} questions`,
      url: `/?exam=${encodeURIComponent(createdExam.id)}`,
      tag: `exam-${createdExam.id}`,
      sourceType: 'exam',
      itemIds: [createdExam.id],
      triggeredBy: 'auto',
    }).catch((err) => console.error('[WebPush] Auto-send exam failed:', err));
  }

  res.status(201).json(createdExam);
});

app.put('/api/exams/:id', requireAdmin, (req, res) => {
  const existing = db.prepare('SELECT * FROM exams WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Exam not found' });
    return;
  }

  const body = req.body ?? {};
  const title = String(body.title ?? existing.title).trim();
  const subtitle = String(body.subtitle ?? existing.subtitle ?? '').trim();
  const note = String(body.note ?? existing.note ?? '').trim();
  const startDateTime = String(body.startDateTime ?? existing.startDateTime).trim();
  const endDateTime = String(body.endDateTime ?? existing.endDateTime).trim();
  const resultDateTime =
    body.resultDateTime !== undefined
      ? String(body.resultDateTime ?? '').trim()
      : String(existing.resultDateTime ?? '');
  const defaultPoints = Math.max(1, Number(body.defaultPoints ?? existing.defaultPoints) || 5);
  const questions = Array.isArray(body.questions) ? body.questions : null;
  const now = new Date().toISOString();

  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE exams SET
        title = ?, subtitle = ?, note = ?, startDateTime = ?, endDateTime = ?, resultDateTime = ?,
        defaultPoints = ?, timeLimitMinutes = ?, passingPercent = ?,
        shuffleQuestions = ?, shuffleOptions = ?, allowRetake = ?,
        scorePolicy = ?, showResultImmediately = ?, status = ?, updatedAt = ?
      WHERE id = ?`
    ).run(
      title,
      subtitle,
      note,
      startDateTime,
      endDateTime,
      resultDateTime,
      defaultPoints,
      body.timeLimitMinutes !== undefined
        ? body.timeLimitMinutes
          ? Number(body.timeLimitMinutes)
          : null
        : existing.timeLimitMinutes != null
          ? Number(existing.timeLimitMinutes)
          : null,
      body.passingPercent !== undefined ? Number(body.passingPercent) : Number(existing.passingPercent),
      body.shuffleQuestions !== undefined ? (body.shuffleQuestions ? 1 : 0) : Number(existing.shuffleQuestions),
      body.shuffleOptions !== undefined ? (body.shuffleOptions ? 1 : 0) : Number(existing.shuffleOptions),
      body.allowRetake !== undefined ? (body.allowRetake ? 1 : 0) : Number(existing.allowRetake),
      body.scorePolicy !== undefined
        ? body.scorePolicy === 'latest'
          ? 'latest'
          : 'highest'
        : String(existing.scorePolicy),
      body.showResultImmediately !== undefined
        ? body.showResultImmediately
          ? 1
          : 0
        : Number(existing.showResultImmediately),
      body.status !== undefined ? String(body.status) : String(existing.status),
      now,
      req.params.id
    );

    if (questions) {
      db.prepare('DELETE FROM questions WHERE examId = ?').run(req.params.id);
      const insertQ = db.prepare(
        'INSERT INTO questions (id, examId, orderIndex, text, type, points, explanation, optionsJson) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      );
      questions.forEach((q: Record<string, unknown>, idx: number) => {
        const qText = String(q.text ?? '').trim();
        if (!qText) return;
        const rawOpts = Array.isArray(q.options) ? q.options : [];
        const cleanOpts: QuestionOption[] = rawOpts
          .map((o: Record<string, unknown>) => ({
            id: String(o.id || crypto.randomUUID()),
            text: String(o.text ?? '').trim(),
            isCorrect: Boolean(o.isCorrect),
          }))
          .filter((o: QuestionOption) => o.text.length > 0);
        if (cleanOpts.length < 2) {
          throw new Error(`Question ${idx + 1} must have at least 2 options`);
        }
        if (!cleanOpts.some((o) => o.isCorrect)) {
          throw new Error(`Question ${idx + 1} must have at least one correct option`);
        }
        const pts = Math.max(1, Number(q.points ?? defaultPoints) || defaultPoints);
        insertQ.run(
          String(q.id || crypto.randomUUID()),
          req.params.id,
          idx,
          qText,
          q.type === 'multiple' || q.type === 'boolean' ? String(q.type) : 'single',
          pts,
          String(q.explanation ?? '').trim(),
          JSON.stringify(cleanOpts)
        );
      });
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update exam' });
    return;
  }

  const updated = db.prepare('SELECT * FROM exams WHERE id = ?').get(req.params.id) as Record<string, unknown>;
  const qRows = db
    .prepare('SELECT * FROM questions WHERE examId = ? ORDER BY orderIndex ASC')
    .all(req.params.id) as Record<string, unknown>[];
  const savedQuestions = qRows.map((qr) => rowToQuestion(qr, false));
  broadcastLiveUpdate('exams');
  res.json({
    ...rowToExam(updated),
    questions: savedQuestions,
    questionCount: savedQuestions.length,
    totalPoints: savedQuestions.reduce((s, q) => s + q.points, 0),
  });
});

app.delete('/api/exams/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM exams WHERE id = ?').run(req.params.id);
  broadcastLiveUpdate('exams');
  res.json({ deleted: true });
});

// Shared helper to grade exam answers without duplicating logic between real & practice submit
function gradeExamQuestions(exam: Exam, answers: Record<string, string[]>) {
  const questions = getCachedExamQuestions(exam.id, false);

  let score = 0;
  let maxScore = 0;
  let correctCount = 0;

  const details: SubmissionAnswerDetail[] = questions.map((q) => {
    maxScore += q.points;
    const selected = Array.isArray(answers[q.id]) ? answers[q.id].map(String) : [];
    const correctIds = q.options.filter((o) => o.isCorrect).map((o) => o.id);
    const selectedSet = new Set(selected);
    const correctSet = new Set(correctIds);

    const isCorrect =
      selectedSet.size === correctSet.size && [...correctSet].every((id) => selectedSet.has(id));

    const pointsEarned = isCorrect ? q.points : 0;
    if (isCorrect) {
      score += q.points;
      correctCount += 1;
    }

    return {
      questionId: q.id,
      questionText: q.text,
      pointsEarned,
      maxPoints: q.points,
      selectedOptionIds: selected,
      correctOptionIds: correctIds,
      isCorrect,
      explanation: q.explanation,
      options: q.options,
    };
  });

  const percentage = maxScore > 0 ? Math.round((score / maxScore) * 1000) / 10 : 0;
  const passed = percentage >= exam.passingPercent;

  return {
    totalQuestions: questions.length,
    score,
    maxScore,
    correctCount,
    percentage,
    passed,
    details,
  };
}

// Submit Exam (atomic transaction + clientSubmissionId idempotency + cached grading)
app.post('/api/exams/:id/submit', (req, res) => {
  try {
    const exam = getCachedExamMeta(req.params.id);
    if (!exam) {
      res.status(404).json({ error: 'Exam not found' });
      return;
    }

    if (exam.status !== 'published') {
      res.status(403).json({ error: 'This exam is not currently published' });
      return;
    }

    const participantId = String(req.body?.participantId ?? '').trim();
    if (!participantId) {
      res.status(400).json({ error: 'Please select your Full Name from the approved list' });
      return;
    }

    const participantRow = db.prepare('SELECT * FROM participants WHERE id = ?').get(participantId) as
      | Record<string, unknown>
      | undefined;
    if (!participantRow) {
      res.status(403).json({ error: 'Selected participant is not registered by Admin' });
      return;
    }
    const participant = rowToParticipant(participantRow);
    if (!participant.active) {
      res.status(403).json({ error: 'Participant account is inactive. Contact Admin.' });
      return;
    }

    const tzOffset = getSafeTzOffset(req.body?.tzOffsetMinutes);
    const isAdminPreview = Boolean(req.body?.adminOverride) && isRequestAdmin(req);
    const liveToken = String(req.body?.liveToken ?? '').trim();
    const rawClientSubId = typeof req.body?.clientSubmissionId === 'string' ? req.body.clientSubmissionId.trim() : '';
    const clientSubmissionId = rawClientSubId && rawClientSubId.length <= 128 ? rawClientSubId : null;
    const resultDateObj = exam.resultDateTime ? parseAppDateTime(exam.resultDateTime, tzOffset) : null;
    const resultsLocked = Boolean(
      !isAdminPreview && resultDateObj && !Number.isNaN(resultDateObj.getTime()) && Date.now() < resultDateObj.getTime()
    );

    // Idempotency check: if client retried after a network timeout and this exact submission already saved, return it!
    if (clientSubmissionId) {
      const prior = db
        .prepare('SELECT * FROM submissions WHERE clientSubmissionId = ?')
        .get(clientSubmissionId) as Record<string, unknown> | undefined;
      if (prior) {
        const savedAnswers = JSON.parse(String(prior.answersJson || '{}')) as Record<string, string[]>;
        const gradedPrior = resultsLocked ? null : gradeExamQuestions(exam, savedAnswers);
        res.status(200).json({
          id: String(prior.id),
          examId: exam.id,
          examTitle: exam.title,
          examDate: exam.startDateTime.slice(0, 10),
          participantId: String(prior.participantId),
          participantName: String(prior.participantName),
          zion: String(prior.zion),
          answers: resultsLocked ? {} : savedAnswers,
          score: resultsLocked ? 0 : Number(prior.score),
          maxScore: Number(prior.maxScore),
          percentage: resultsLocked ? 0 : Number(prior.percentage),
          passed: resultsLocked ? false : Boolean(prior.passed),
          correctCount: resultsLocked ? 0 : Number(prior.correctCount),
          totalQuestions: Number(prior.totalQuestions),
          startedAt: String(prior.startedAt),
          submittedAt: String(prior.submittedAt),
          durationSeconds: Number(prior.durationSeconds),
          details: resultsLocked ? [] : gradedPrior?.details || [],
          resultsLocked,
          resultDateTime: exam.resultDateTime || '',
        } satisfies SubmissionWithDetails);
        return;
      }
    }

    if (!isAdminPreview) {
      const nowMs = Date.now();
      if (liveToken) {
        const linkRow = db
          .prepare('SELECT * FROM exam_live_links WHERE examId = ? AND token = ?')
          .get(exam.id, liveToken) as Record<string, unknown> | undefined;
        if (!linkRow || !Number(linkRow.active)) {
          res.status(403).json({ error: 'This live exam link is invalid or has been closed.' });
          return;
        }
        const expMs = new Date(String(linkRow.expiresAt ?? '')).getTime();
        // 2-minute network grace period on instant live link expiry
        if (Number.isNaN(expMs) || nowMs > expMs + 2 * 60 * 1000) {
          res.status(403).json({ error: 'This instant live exam link time limit has expired.' });
          return;
        }
      } else {
        const start = parseAppDateTime(exam.startDateTime, tzOffset);
        const end = parseAppDateTime(exam.endDateTime, tzOffset);
        if (!Number.isNaN(start.getTime()) && nowMs < start.getTime()) {
          res.status(403).json({ error: 'This exam has not started yet.' });
          return;
        }
        // 3-minute network submission grace period after scheduled end time
        if (!Number.isNaN(end.getTime()) && nowMs > end.getTime() + 3 * 60 * 1000) {
          res.status(403).json({ error: 'This exam window has already ended.' });
          return;
        }
      }
    }

    const answers = (req.body?.answers ?? {}) as Record<string, string[]>;
    const graded = gradeExamQuestions(exam, answers);
    const submittedAt = new Date().toISOString();
    const startedAt = String(req.body?.startedAt || submittedAt);
    const durationSeconds = Math.max(0, Math.round(Number(req.body?.durationSeconds ?? 0) || 0));
    const submissionId = crypto.randomUUID();
    const answersJson = JSON.stringify(answers);

    const txResult = withWriteTransaction(() => {
      if (clientSubmissionId) {
        const dupClient = db
          .prepare('SELECT id, startedAt, submittedAt, durationSeconds FROM submissions WHERE clientSubmissionId = ?')
          .get(clientSubmissionId) as Record<string, unknown> | undefined;
        if (dupClient) {
          return {
            duplicateClient: true as const,
            existingId: String(dupClient.id),
            startedAt: String(dupClient.startedAt),
            submittedAt: String(dupClient.submittedAt),
            durationSeconds: Number(dupClient.durationSeconds),
          };
        }
      }

      if ((!exam.allowRetake || Boolean(liveToken)) && !isAdminPreview) {
        const existingSub = db
          .prepare('SELECT id FROM submissions WHERE examId = ? AND participantId = ?')
          .get(exam.id, participant.id);
        if (existingSub) {
          return { duplicateAttempt: true as const };
        }
      }

      db.prepare(
        `INSERT INTO submissions (
          id, examId, participantId, participantName, zion, answersJson,
          score, maxScore, percentage, passed, correctCount, totalQuestions,
          startedAt, submittedAt, durationSeconds, clientSubmissionId, managementId
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        submissionId,
        exam.id,
        participant.id,
        participant.fullName,
        participant.zion,
        answersJson,
        graded.score,
        graded.maxScore,
        graded.percentage,
        graded.passed ? 1 : 0,
        graded.correctCount,
        graded.totalQuestions,
        startedAt,
        submittedAt,
        durationSeconds,
        clientSubmissionId,
        participant.managementId || DEFAULT_MANAGEMENT_ID
      );

      return { inserted: true as const };
    });

    if ('duplicateAttempt' in txResult) {
      res.status(409).json({
        error: liveToken
          ? `${participant.fullName} has already submitted this exam. This live link is only for members who missed the exam.`
          : `${participant.fullName} has already submitted this exam. Retakes are disabled.`,
      });
      return;
    }

    const isDupClient = 'duplicateClient' in txResult && Boolean(txResult.duplicateClient);
    const finalId = isDupClient ? txResult.existingId! : submissionId;
    const finalStartedAt = isDupClient ? txResult.startedAt! : startedAt;
    const finalSubmittedAt = isDupClient ? txResult.submittedAt! : submittedAt;
    const finalDuration = isDupClient ? txResult.durationSeconds! : durationSeconds;

    const result: SubmissionWithDetails = {
      id: finalId,
      examId: exam.id,
      examTitle: exam.title,
      examDate: exam.startDateTime.slice(0, 10),
      participantId: participant.id,
      participantName: participant.fullName,
      zion: participant.zion,
      answers: resultsLocked ? {} : answers,
      score: resultsLocked ? 0 : graded.score,
      maxScore: graded.maxScore,
      percentage: resultsLocked ? 0 : graded.percentage,
      passed: resultsLocked ? false : graded.passed,
      correctCount: resultsLocked ? 0 : graded.correctCount,
      totalQuestions: graded.totalQuestions,
      startedAt: finalStartedAt,
      submittedAt: finalSubmittedAt,
      durationSeconds: finalDuration,
      details: resultsLocked ? [] : graded.details,
      resultsLocked,
      resultDateTime: exam.resultDateTime || '',
    };

    if ('inserted' in txResult) {
      broadcastLiveUpdate('submissions');
    }
    res.status('inserted' in txResult ? 201 : 200).json(result);
  } catch (err) {
    if (isSqliteBusyError(err)) {
      res.setHeader('Retry-After', '1');
      res.status(503).json({ error: 'Server is busy saving submissions. Retrying automatically...' });
      return;
    }
    console.error('[Submit Error]', err);
    res.status(500).json({ error: 'Unable to save submission right now. Please try again.' });
  }
});

// Practice Test Submit (ONLY allowed after exam end time; NEVER saved to submissions/scores)
app.post('/api/exams/:id/practice-submit', (req, res) => {
  const examRow = db.prepare('SELECT * FROM exams WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined;
  if (!examRow) {
    res.status(404).json({ error: 'Exam not found' });
    return;
  }
  const exam = rowToExam(examRow);

  if (exam.status !== 'published') {
    res.status(403).json({ error: 'Practice Test is only available for published exams after they end.' });
    return;
  }

  const tzOffset = getSafeTzOffset(req.body?.tzOffsetMinutes);
  const end = parseAppDateTime(exam.endDateTime, tzOffset);
  if (Number.isNaN(end.getTime()) || Date.now() <= end.getTime()) {
    res.status(403).json({ error: 'Practice Test is only available after the exam window has ended.' });
    return;
  }

  const rawParticipantId = String(req.body?.participantId ?? '').trim();
  const participantRow = rawParticipantId
    ? (db.prepare('SELECT * FROM participants WHERE id = ?').get(rawParticipantId) as
        | Record<string, unknown>
        | undefined)
    : undefined;
  const participant = participantRow ? rowToParticipant(participantRow) : null;

  const answers = (req.body?.answers ?? {}) as Record<string, string[]>;
  const graded = gradeExamQuestions(exam, answers);
  const submittedAt = new Date().toISOString();
  const startedAt = String(req.body?.startedAt || submittedAt);
  const durationSeconds = Math.max(0, Math.round(Number(req.body?.durationSeconds ?? 0) || 0));

  const practiceResult: SubmissionWithDetails = {
    id: `practice-${crypto.randomUUID()}`,
    examId: exam.id,
    examTitle: exam.title,
    examDate: exam.startDateTime.slice(0, 10),
    participantId: participant?.id || 'practice',
    participantName: participant?.fullName || 'Practice Attempt',
    zion: participant?.zion || 'Practice',
    answers,
    score: graded.score,
    maxScore: graded.maxScore,
    percentage: graded.percentage,
    passed: graded.passed,
    correctCount: graded.correctCount,
    totalQuestions: graded.totalQuestions,
    startedAt,
    submittedAt,
    durationSeconds,
    details: graded.details,
    resultsLocked: false,
    resultDateTime: exam.resultDateTime || '',
    isPractice: true,
  };

  res.json(practiceResult);
});

function rowToLiveLink(row: Record<string, unknown>): ExamLiveLink {
  return {
    id: String(row.id),
    examId: String(row.examId),
    token: String(row.token),
    durationMinutes: Number(row.durationMinutes ?? 15),
    expiresAt: String(row.expiresAt),
    active: Boolean(row.active),
    createdAt: String(row.createdAt),
  };
}

// Instant Live Exam Link management (for missed members after exam ends)
app.get('/api/exams/:id/live-links', requireAdmin, (req, res) => {
  const rows = db
    .prepare('SELECT * FROM exam_live_links WHERE examId = ? ORDER BY createdAt DESC LIMIT 20')
    .all(req.params.id) as Record<string, unknown>[];
  res.json(rows.map(rowToLiveLink));
});

app.post('/api/exams/:id/live-link', requireAdmin, (req, res) => {
  const examRow = db.prepare('SELECT id, status FROM exams WHERE id = ?').get(req.params.id) as
    | { id: string; status: string }
    | undefined;
  if (!examRow) {
    res.status(404).json({ error: 'Exam not found' });
    return;
  }
  if (examRow.status !== 'published') {
    res.status(400).json({ error: 'Publish the exam before generating a live link.' });
    return;
  }

  const rawDuration = Number(req.body?.durationMinutes);
  const durationMinutes = Number.isFinite(rawDuration)
    ? Math.max(1, Math.min(1440, Math.round(rawDuration)))
    : 15;
  const now = new Date();
  const createdAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + durationMinutes * 60 * 1000).toISOString();
  const id = crypto.randomUUID();
  const token = crypto.randomBytes(6).toString('hex');

  db.prepare(
    `INSERT INTO exam_live_links (id, examId, token, durationMinutes, expiresAt, active, createdAt)
     VALUES (?, ?, ?, ?, ?, 1, ?)`
  ).run(id, examRow.id, token, durationMinutes, expiresAt, createdAt);

  broadcastLiveUpdate('exams');
  res.status(201).json({
    id,
    examId: examRow.id,
    token,
    durationMinutes,
    expiresAt,
    active: true,
    createdAt,
  });
});

app.delete('/api/exams/:id/live-links/:linkId', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM exam_live_links WHERE id = ? AND examId = ?').run(
    req.params.linkId,
    req.params.id
  );
  broadcastLiveUpdate('exams');
  res.json({ deleted: true });
});

app.get('/api/exams/:id/live-link-status', (req, res) => {
  const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  if (!token) {
    res.json({ valid: false, expired: false, revoked: true, expiresAt: '', durationMinutes: 0, serverNow: new Date().toISOString() });
    return;
  }
  const row = db
    .prepare('SELECT * FROM exam_live_links WHERE examId = ? AND token = ?')
    .get(req.params.id, token) as Record<string, unknown> | undefined;
  if (!row || !Number(row.active)) {
    res.json({ valid: false, expired: false, revoked: true, expiresAt: '', durationMinutes: 0, serverNow: new Date().toISOString() });
    return;
  }
  const expiresAt = String(row.expiresAt);
  const expMs = new Date(expiresAt).getTime();
  const expired = Number.isNaN(expMs) || Date.now() > expMs;
  res.json({
    valid: !expired,
    expired,
    revoked: false,
    expiresAt,
    durationMinutes: Number(row.durationMinutes ?? 0),
    serverNow: new Date().toISOString(),
  });
});

// Check participant submission status for a given exam
app.get('/api/exams/:id/participant-status/:participantId', (req, res) => {
  const subs = db
    .prepare('SELECT id, score, maxScore, percentage, passed, submittedAt FROM submissions WHERE examId = ? AND participantId = ? ORDER BY submittedAt DESC')
    .all(req.params.id, req.params.participantId) as {
    id: string;
    score: number;
    maxScore: number;
    percentage: number;
    passed: number;
    submittedAt: string;
  }[];

  res.json({
    hasSubmitted: subs.length > 0,
    attempts: subs.length,
    latest: subs[0]
      ? { ...subs[0], passed: Boolean(subs[0].passed) }
      : null,
  });
});

// List Submissions
app.get('/api/submissions', (req, res) => {
  const isStaff = isRequestStaff(req);
  const rows = db
    .prepare(
      `SELECT s.*, e.title as examTitle, e.startDateTime as examStartDateTime, e.resultDateTime as examResultDateTime
       FROM submissions s
       JOIN exams e ON s.examId = e.id
       ORDER BY s.submittedAt DESC`
    )
    .all() as Record<string, unknown>[];

  const filterMode = String(req.query.filterMode ?? 'all');
  const date = req.query.date ? String(req.query.date) : undefined;
  const week = req.query.week ? String(req.query.week) : undefined;
  const month = req.query.month ? String(req.query.month) : undefined;
  const fromDate = req.query.fromDate ? String(req.query.fromDate) : undefined;
  const toDate = req.query.toDate ? String(req.query.toDate) : undefined;
  const zion = req.query.zion ? String(req.query.zion) : undefined;
  const examId = req.query.examId ? String(req.query.examId) : undefined;
  const participantId = req.query.participantId ? String(req.query.participantId) : undefined;
  const search = req.query.search ? String(req.query.search).toLowerCase() : undefined;

  const filtered: Submission[] = rows
    .map((r) => {
      const resultDateTime = r.examResultDateTime ? String(r.examResultDateTime) : '';
      const resDt = resultDateTime ? parseAppDateTime(resultDateTime) : null;
      const resultsReleased = !resDt || Number.isNaN(resDt.getTime()) || Date.now() >= resDt.getTime();
      const lockedForViewer = !isStaff && !resultsReleased;
      return {
        id: String(r.id),
        examId: String(r.examId),
        examTitle: String(r.examTitle),
        examDate: String(r.examStartDateTime).slice(0, 10),
        participantId: String(r.participantId),
        participantName: String(r.participantName),
        zion: String(r.zion),
        answers: lockedForViewer ? {} : (JSON.parse(String(r.answersJson)) as Record<string, string[]>),
        score: lockedForViewer ? 0 : Number(r.score),
        maxScore: Number(r.maxScore),
        percentage: lockedForViewer ? 0 : Number(r.percentage),
        passed: lockedForViewer ? false : Boolean(r.passed),
        correctCount: lockedForViewer ? 0 : Number(r.correctCount),
        totalQuestions: Number(r.totalQuestions),
        startedAt: String(r.startedAt),
        submittedAt: String(r.submittedAt),
        durationSeconds: Number(r.durationSeconds),
        resultsLocked: lockedForViewer,
        resultDateTime,
      };
    })
    .filter((s) => {
      if (examId && s.examId !== examId) return false;
      if (participantId && s.participantId !== participantId) return false;
      if (zion && zion !== 'ALL' && s.zion !== zion) return false;
      if (search && !s.participantName.toLowerCase().includes(search) && !s.zion.toLowerCase().includes(search)) {
        return false;
      }
      if (!matchesDateFilter(s.examDate ?? '', { filterMode, date, week, month, fromDate, toDate })) {
        return false;
      }
      return true;
    });

  res.json(filtered);
});

app.get('/api/submissions/:id', (req, res) => {
  const row = db
    .prepare(
      `SELECT s.*, e.title as examTitle, e.startDateTime as examStartDateTime, e.resultDateTime as examResultDateTime
       FROM submissions s
       JOIN exams e ON s.examId = e.id
       WHERE s.id = ?`
    )
    .get(req.params.id) as Record<string, unknown> | undefined;

  if (!row) {
    res.status(404).json({ error: 'Submission not found' });
    return;
  }

  const resultDateTime = row.examResultDateTime ? String(row.examResultDateTime) : '';
  const resDt = resultDateTime ? parseAppDateTime(resultDateTime) : null;
  const resultsReleased = !resDt || Number.isNaN(resDt.getTime()) || Date.now() >= resDt.getTime();
  if (!isRequestStaff(req) && !resultsReleased) {
    res.status(403).json({
      error: 'Results and answer review are locked until the scheduled result time.',
      resultsLocked: true,
      resultDateTime,
    });
    return;
  }

  const qRows = db
    .prepare('SELECT * FROM questions WHERE examId = ? ORDER BY orderIndex ASC')
    .all(String(row.examId)) as Record<string, unknown>[];
  const questions = qRows.map((qr) => rowToQuestion(qr, false));
  const answers = JSON.parse(String(row.answersJson)) as Record<string, string[]>;

  const details: SubmissionAnswerDetail[] = questions.map((q) => {
    const selected = Array.isArray(answers[q.id]) ? answers[q.id] : [];
    const correctIds = q.options.filter((o) => o.isCorrect).map((o) => o.id);
    const selectedSet = new Set(selected);
    const correctSet = new Set(correctIds);
    const isCorrect =
      selectedSet.size === correctSet.size && [...correctSet].every((id) => selectedSet.has(id));
    return {
      questionId: q.id,
      questionText: q.text,
      pointsEarned: isCorrect ? q.points : 0,
      maxPoints: q.points,
      selectedOptionIds: selected,
      correctOptionIds: correctIds,
      isCorrect,
      explanation: q.explanation,
      options: q.options,
    };
  });

  const full: SubmissionWithDetails = {
    id: String(row.id),
    examId: String(row.examId),
    examTitle: String(row.examTitle),
    examDate: String(row.examStartDateTime).slice(0, 10),
    participantId: String(row.participantId),
    participantName: String(row.participantName),
    zion: String(row.zion),
    answers,
    score: Number(row.score),
    maxScore: Number(row.maxScore),
    percentage: Number(row.percentage),
    passed: Boolean(row.passed),
    correctCount: Number(row.correctCount),
    totalQuestions: Number(row.totalQuestions),
    startedAt: String(row.startedAt),
    submittedAt: String(row.submittedAt),
    durationSeconds: Number(row.durationSeconds),
    details,
  };

  res.json(full);
});

app.delete('/api/submissions/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM submissions WHERE id = ?').run(req.params.id);
  broadcastLiveUpdate('submissions');
  res.json({ deleted: true });
});

// Build Google Sheets-style Score Matrix
function buildScoreMatrix(query: {
  filterMode?: string;
  date?: string;
  week?: string;
  month?: string;
  fromDate?: string;
  toDate?: string;
  zion?: string;
  search?: string;
  examId?: string;
  managementId?: string;
  includeInactive?: string;
  isAdmin?: boolean;
}): ScoreMatrixResponse {
  const allExamsRaw = db
    .prepare("SELECT * FROM exams WHERE status != 'archived' ORDER BY startDateTime ASC")
    .all() as Record<string, unknown>[];

  const qStats = db
    .prepare('SELECT examId, COUNT(*) as qCount, COALESCE(SUM(points), 0) as maxPts FROM questions GROUP BY examId')
    .all() as { examId: string; qCount: number; maxPts: number }[];
  const qStatsMap = new Map(qStats.map((s) => [s.examId, s]));

  const filteredExams = allExamsRaw
    .map(rowToExam)
    .filter((exam) => {
      if (query.examId && query.examId !== 'ALL' && exam.id !== query.examId) return false;
      const examDate = exam.startDateTime.slice(0, 10);
      return matchesDateFilter(examDate, query);
    });

  const participantsRaw = db
    .prepare('SELECT * FROM participants ORDER BY fullName COLLATE NOCASE ASC')
    .all() as Record<string, unknown>[];

  const searchTerm = (query.search ?? '').trim().toLowerCase();
  const zionFilter = query.zion && query.zion !== 'ALL' ? query.zion : null;
  const mgmtFilter = query.managementId && query.managementId !== 'ALL' ? query.managementId : null;
  const includeInactive = query.includeInactive === 'true';

  const participants = participantsRaw.map(rowToParticipant).filter((p) => {
    if (!p.userId || !p.userId.trim()) return false; // Exclude Old Status (unlinked) participants from Scoreboard
    if (!includeInactive && !p.active) return false;
    if (mgmtFilter && (p.managementId || DEFAULT_MANAGEMENT_ID) !== mgmtFilter) return false;
    if (zionFilter && p.zion !== zionFilter) return false;
    if (
      searchTerm &&
      !p.fullName.toLowerCase().includes(searchTerm) &&
      !p.zion.toLowerCase().includes(searchTerm) &&
      !(p.branch ?? '').toLowerCase().includes(searchTerm) &&
      !(p.memberCode ?? '').toLowerCase().includes(searchTerm)
    ) {
      return false;
    }
    return true;
  });

  const allSubs = db.prepare('SELECT * FROM submissions ORDER BY submittedAt ASC').all() as Record<string, unknown>[];

  // Group submissions by `${participantId}::${examId}` respecting exam.scorePolicy
  const examMap = new Map(filteredExams.map((e) => [e.id, e]));
  const cellGroups = new Map<string, Record<string, unknown>[]>();

  for (const s of allSubs) {
    const exId = String(s.examId);
    if (!examMap.has(exId)) continue;
    const key = `${String(s.participantId)}::${exId}`;
    const arr = cellGroups.get(key) ?? [];
    arr.push(s);
    cellGroups.set(key, arr);
  }

  const totalPossibleAllFiltered = filteredExams.reduce(
    (sum, ex) => sum + (qStatsMap.get(ex.id)?.maxPts ?? 0),
    0
  );

  // Build rows
  const rows: ScoreMatrixRow[] = participants.map((participant) => {
    const cells: Record<string, ScoreCell> = {};
    let totalScore = 0;
    let totalPossibleOnAttempted = 0;
    let examsAttended = 0;
    let examsPassed = 0;

    for (const exam of filteredExams) {
      const key = `${participant.id}::${exam.id}`;
      const subs = cellGroups.get(key);
      if (!subs || subs.length === 0) continue;

      let chosen = subs[subs.length - 1]; // latest
      if (exam.scorePolicy === 'highest') {
        chosen = subs.reduce((best, cur) => (Number(cur.score) >= Number(best.score) ? cur : best), subs[0]);
      }

      const score = Number(chosen.score);
      const maxScore = Number(chosen.maxScore);
      const pct = Number(chosen.percentage);
      const passed = Boolean(chosen.passed);

      const resDt = exam.resultDateTime ? parseAppDateTime(exam.resultDateTime) : null;
      const resultsReleased = !resDt || Number.isNaN(resDt.getTime()) || Date.now() >= resDt.getTime();
      const lockedForViewer = !query.isAdmin && !resultsReleased;

      cells[exam.id] = {
        examId: exam.id,
        examDate: exam.startDateTime.slice(0, 10),
        submissionId: String(chosen.id),
        score: lockedForViewer ? 0 : score,
        maxScore,
        percentage: lockedForViewer ? 0 : pct,
        passed: lockedForViewer ? false : passed,
        attempts: subs.length,
        submittedAt: String(chosen.submittedAt),
        durationSeconds: Number(chosen.durationSeconds),
        resultsLocked: lockedForViewer,
      };

      if (!lockedForViewer) {
        totalScore += score;
        totalPossibleOnAttempted += maxScore;
        if (passed) examsPassed += 1;
      }
      examsAttended += 1;
    }

    const averagePercent =
      totalPossibleOnAttempted > 0 ? Math.round((totalScore / totalPossibleOnAttempted) * 1000) / 10 : 0;

    return {
      participant,
      cells,
      totalScore,
      totalPossibleOnAttempted,
      totalPossibleAllFiltered,
      averagePercent,
      examsAttended,
      examsPassed,
      rank: 0,
    };
  });

  // Compute rank by totalScore desc, then averagePercent desc
  const ranked = [...rows].sort((a, b) => {
    if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
    if (b.averagePercent !== a.averagePercent) return b.averagePercent - a.averagePercent;
    return a.participant.fullName.localeCompare(b.participant.fullName);
  });

  ranked.forEach((r, idx) => {
    if (r.examsAttended === 0) {
      r.rank = ranked.length;
    } else if (idx > 0 && ranked[idx - 1].totalScore === r.totalScore && ranked[idx - 1].averagePercent === r.averagePercent) {
      r.rank = ranked[idx - 1].rank;
    } else {
      r.rank = idx + 1;
    }
  });

  // Columns with per-exam statistics across displayed participants
  const columns: ScoreMatrixExamColumn[] = filteredExams.map((exam) => {
    const qs = qStatsMap.get(exam.id);
    const maxPoints = qs?.maxPts ?? 0;
    const resDt = exam.resultDateTime ? parseAppDateTime(exam.resultDateTime) : null;
    const resultsReleased = !resDt || Number.isNaN(resDt.getTime()) || Date.now() >= resDt.getTime();
    const examScores = rows.map((r) => r.cells[exam.id]).filter((c) => c && !c.resultsLocked);
    const subCount = rows.map((r) => r.cells[exam.id]).filter(Boolean).length;
    const avgScore =
      examScores.length > 0
        ? Math.round((examScores.reduce((s, c) => s + c.score, 0) / examScores.length) * 10) / 10
        : 0;
    const avgPct =
      examScores.length > 0
        ? Math.round((examScores.reduce((s, c) => s + c.percentage, 0) / examScores.length) * 10) / 10
        : 0;

    return {
      examId: exam.id,
      title: exam.title,
      subtitle: exam.subtitle,
      examDate: exam.startDateTime.slice(0, 10),
      startDateTime: exam.startDateTime,
      endDateTime: exam.endDateTime,
      resultDateTime: exam.resultDateTime || '',
      resultsReleased,
      maxPoints,
      questionCount: qs?.qCount ?? 0,
      submissionCount: subCount,
      averageScore: avgScore,
      averagePercent: avgPct,
    };
  });

  const attendedRows = rows.filter((r) => r.examsAttended > 0);
  const overallAveragePercent =
    attendedRows.length > 0
      ? Math.round((attendedRows.reduce((s, r) => s + r.averagePercent, 0) / attendedRows.length) * 10) / 10
      : 0;
  const highestTotalScore = rows.reduce((m, r) => Math.max(m, r.totalScore), 0);
  const totalSubmissions = rows.reduce((s, r) => s + r.examsAttended, 0);

  const linkedParticipantsCount = participantsRaw.filter((p) => {
    const uid = p.userId ? String(p.userId).trim() : '';
    return uid.length > 0;
  }).length;

  return {
    columns,
    rows,
    summary: {
      totalParticipants: linkedParticipantsCount,
      activeParticipants: rows.length,
      totalExams: columns.length,
      totalSubmissions,
      overallAveragePercent,
      highestTotalScore,
    },
  };
}

app.get('/api/scoreboard', (req, res) => {
  const staff = getRequestStaff(req);
  const requestedMgmt = req.query.managementId ? String(req.query.managementId) : undefined;
  const effectiveMgmt = staff?.role === 'host' && staff.managementId ? staff.managementId : requestedMgmt;
  const matrix = buildScoreMatrix({
    filterMode: req.query.filterMode ? String(req.query.filterMode) : 'all',
    date: req.query.date ? String(req.query.date) : undefined,
    week: req.query.week ? String(req.query.week) : undefined,
    month: req.query.month ? String(req.query.month) : undefined,
    fromDate: req.query.fromDate ? String(req.query.fromDate) : undefined,
    toDate: req.query.toDate ? String(req.query.toDate) : undefined,
    zion: req.query.zion ? String(req.query.zion) : undefined,
    search: req.query.search ? String(req.query.search) : undefined,
    examId: req.query.examId ? String(req.query.examId) : undefined,
    managementId: effectiveMgmt,
    includeInactive: req.query.includeInactive ? String(req.query.includeInactive) : undefined,
    isAdmin: req.query.isAdmin === 'true' && isRequestStaff(req),
  });
  res.json(matrix);
});

app.get('/api/scoreboard/export', (req, res) => {
  const staff = getRequestStaff(req);
  const requestedMgmt = req.query.managementId ? String(req.query.managementId) : undefined;
  const effectiveMgmt = staff?.role === 'host' && staff.managementId ? staff.managementId : requestedMgmt;
  const matrix = buildScoreMatrix({
    filterMode: req.query.filterMode ? String(req.query.filterMode) : 'all',
    date: req.query.date ? String(req.query.date) : undefined,
    week: req.query.week ? String(req.query.week) : undefined,
    month: req.query.month ? String(req.query.month) : undefined,
    fromDate: req.query.fromDate ? String(req.query.fromDate) : undefined,
    toDate: req.query.toDate ? String(req.query.toDate) : undefined,
    zion: req.query.zion ? String(req.query.zion) : undefined,
    search: req.query.search ? String(req.query.search) : undefined,
    examId: req.query.examId ? String(req.query.examId) : undefined,
    managementId: effectiveMgmt,
  });

  const escapeCsv = (val: string | number) => {
    const str = String(val);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const headers = [
    'Rank',
    'Full Name',
    'Zion',
    'Member ID',
    ...matrix.columns.map((c) => `${c.examDate} | ${c.title} (/${c.maxPoints})`),
    'Exams Attended',
    'Total Score',
    'Attempted Max',
    'Average %',
  ];

  const sortedRows = [...matrix.rows].sort((a, b) => a.rank - b.rank || a.participant.fullName.localeCompare(b.participant.fullName));
  const lines = [
    headers.map(escapeCsv).join(','),
    ...sortedRows.map((row) =>
      [
        row.examsAttended > 0 ? row.rank : '-',
        row.participant.fullName,
        row.participant.zion,
        row.participant.memberCode || '',
        ...matrix.columns.map((col) => {
          const cell = row.cells[col.examId];
          return cell ? cell.score : '';
        }),
        row.examsAttended,
        row.totalScore,
        row.totalPossibleOnAttempted,
        `${row.averagePercent}%`,
      ]
        .map(escapeCsv)
        .join(',')
    ),
  ];

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="zion-exam-score-matrix.csv"');
  res.send('\uFEFF' + lines.join('\r\n'));
});

// Exam Notices
function rowToNotice(r: Record<string, unknown>): ExamNotice {
  return {
    id: String(r.id),
    title: String(r.title),
    message: r.message ? String(r.message) : '',
    examDateTime: r.examDateTime ? String(r.examDateTime) : '',
    zion: r.zion ? String(r.zion) : 'ALL',
    priority: r.priority === 'important' ? 'important' : 'normal',
    active: Boolean(r.active),
    createdAt: String(r.createdAt),
    updatedAt: String(r.updatedAt),
  };
}

app.get('/api/notices', (req, res) => {
  const activeOnly = req.query.activeOnly === 'true';
  if (activeOnly) {
    if (!cache.noticesActive) {
      const rows = db
        .prepare('SELECT * FROM notices WHERE active = 1 ORDER BY priority DESC, createdAt DESC')
        .all() as Record<string, unknown>[];
      cache.noticesActive = rows.map(rowToNotice);
    }
    res.json(cache.noticesActive);
    return;
  }
  if (!cache.noticesAll) {
    const rows = db
      .prepare('SELECT * FROM notices ORDER BY active DESC, priority DESC, createdAt DESC')
      .all() as Record<string, unknown>[];
    cache.noticesAll = rows.map(rowToNotice);
  }
  res.json(cache.noticesAll);
});

app.get('/api/notices/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM notices WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Notice not found' });
    return;
  }
  if (!row.active && !isRequestAdmin(req)) {
    res.status(404).json({ error: 'Notice not found' });
    return;
  }
  res.json(rowToNotice(row));
});

app.post('/api/notices', requireAdmin, (req, res) => {
  const title = String(req.body?.title ?? '').trim();
  const message = String(req.body?.message ?? '').trim();
  const examDateTime = String(req.body?.examDateTime ?? '').trim();
  const zion = String(req.body?.zion ?? 'ALL').trim() || 'ALL';
  const priority = req.body?.priority === 'important' ? 'important' : 'normal';
  const active = req.body?.active !== false;

  if (!title) {
    res.status(400).json({ error: 'Notice title is required' });
    return;
  }

  const now = new Date().toISOString();
  const notice: ExamNotice = {
    id: crypto.randomUUID(),
    title,
    message,
    examDateTime,
    zion,
    priority,
    active,
    createdAt: now,
    updatedAt: now,
  };

  db.prepare(
    'INSERT INTO notices (id, title, message, examDateTime, zion, priority, active, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    notice.id,
    notice.title,
    notice.message,
    notice.examDateTime ?? '',
    notice.zion,
    notice.priority,
    notice.active ? 1 : 0,
    notice.createdAt,
    notice.updatedAt
  );

  broadcastLiveUpdate('notices');

  const reqSendNotif = req.body?.sendNotification;
  const shouldAutoPushNotice =
    notice.active &&
    reqSendNotif !== false &&
    (reqSendNotif === true || getPushAutoSend());
  if (shouldAutoPushNotice) {
    void sendPushToAll({
      title: notice.priority === 'important' ? `Important: ${notice.title}` : notice.title,
      body: notice.message || 'Tap to read the full notice.',
      url: `/?notice=${encodeURIComponent(notice.id)}`,
      tag: `notice-${notice.id}`,
      sourceType: 'notice',
      itemIds: [notice.id],
      triggeredBy: 'auto',
    }).catch((err) => console.error('[WebPush] Auto-send notice failed:', err));
  }

  res.status(201).json(notice);
});

app.put('/api/notices/:id', requireAdmin, (req, res) => {
  const existing = db.prepare('SELECT * FROM notices WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Notice not found' });
    return;
  }

  const title = String(req.body?.title ?? existing.title).trim();
  if (!title) {
    res.status(400).json({ error: 'Notice title is required' });
    return;
  }

  const message =
    req.body?.message !== undefined ? String(req.body.message ?? '').trim() : String(existing.message ?? '');
  const examDateTime =
    req.body?.examDateTime !== undefined
      ? String(req.body.examDateTime ?? '').trim()
      : String(existing.examDateTime ?? '');
  const zion = req.body?.zion !== undefined ? String(req.body.zion ?? 'ALL').trim() || 'ALL' : String(existing.zion);
  const priority =
    req.body?.priority !== undefined
      ? req.body.priority === 'important'
        ? 'important'
        : 'normal'
      : existing.priority === 'important'
        ? 'important'
        : 'normal';
  const active = req.body?.active !== undefined ? Boolean(req.body.active) : Boolean(existing.active);
  const now = new Date().toISOString();

  db.prepare(
    'UPDATE notices SET title = ?, message = ?, examDateTime = ?, zion = ?, priority = ?, active = ?, updatedAt = ? WHERE id = ?'
  ).run(title, message, examDateTime, zion, priority, active ? 1 : 0, now, req.params.id);

  const updated = db.prepare('SELECT * FROM notices WHERE id = ?').get(req.params.id) as Record<string, unknown>;
  broadcastLiveUpdate('notices');
  res.json(rowToNotice(updated));
});

app.delete('/api/notices/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM notices WHERE id = ?').run(req.params.id);
  broadcastLiveUpdate('notices');
  res.json({ deleted: true });
});

// --- Free Web Push (VAPID) Notifications ---

app.get('/api/push/public-key', (_req, res) => {
  try {
    res.json({
      publicKey: getPushPublicKey(),
      autoSend: getPushAutoSend(),
    });
  } catch (err) {
    console.error('[WebPush] Failed to load VAPID public key:', err);
    res.status(500).json({ error: 'Web Push is not configured' });
  }
});

app.post('/api/push/subscribe', (req, res) => {
  try {
    const subscription = req.body?.subscription ?? req.body;
    const endpoint = String(subscription?.endpoint ?? '').trim();
    const p256dh = String(subscription?.keys?.p256dh ?? '').trim();
    const auth = String(subscription?.keys?.auth ?? '').trim();
    if (!endpoint || !p256dh || !auth) {
      res.status(400).json({ error: 'Invalid push subscription object' });
      return;
    }

    let userId = String(req.body?.userId ?? '').trim();
    let zion = String(req.body?.zion ?? '').trim();
    const userToken = String(req.headers['x-user-token'] ?? '').trim();
    if (userToken) {
      const verified = verifyUserToken(userToken);
      if (verified) {
        userId = verified.userId;
        const uRow = db.prepare('SELECT zion FROM users WHERE id = ?').get(verified.userId) as
          | { zion?: string }
          | undefined;
        if (uRow?.zion) zion = uRow.zion;
      }
    }

    const saved = savePushSubscription({
      endpoint,
      keys: { p256dh, auth },
      userAgent: String(req.headers['user-agent'] ?? ''),
      deviceLabel: String(req.body?.deviceLabel ?? '').trim(),
      userId,
      zion,
      visitorId: String(req.body?.visitorId ?? '').trim(),
    });
    res.status(saved.isNew ? 201 : 200).json({ ok: true, id: saved.id, isNew: saved.isNew });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save subscription' });
  }
});

app.post('/api/push/unsubscribe', (req, res) => {
  const endpoint = String(req.body?.endpoint ?? '').trim();
  if (!endpoint) {
    res.status(400).json({ error: 'Endpoint is required' });
    return;
  }
  const removed = removePushSubscriptionByEndpoint(endpoint);
  res.json({ ok: true, removed });
});

app.get('/api/push/admin/status', requireAdmin, (_req, res) => {
  try {
    res.json(getPushAdminStatus());
  } catch (err) {
    console.error('[WebPush] Status error:', err);
    res.status(500).json({ error: 'Failed to load notification status' });
  }
});

app.put('/api/push/admin/settings', requireAdmin, (req, res) => {
  const autoSend = Boolean(req.body?.autoSend);
  const updated = setPushAutoSend(autoSend);
  res.json({ ok: true, autoSend: updated });
});

app.post('/api/push/admin/send', requireAdmin, async (req, res) => {
  try {
    ensureVapidConfigured();
    const mode = req.body?.mode === 'items' ? 'items' : 'custom';
    const scheduledAtRaw = String(req.body?.scheduledAt ?? '').trim();

    if (scheduledAtRaw) {
      const targetTime = new Date(scheduledAtRaw);
      if (Number.isNaN(targetTime.getTime())) {
        res.status(400).json({ error: 'Invalid schedule date and time.' });
        return;
      }
      if (targetTime.getTime() <= Date.now() - 5000) {
        res.status(400).json({ error: 'Please choose a future date and time.' });
        return;
      }

      const scheduledPush = createScheduledPush({
        mode,
        title: String(req.body?.title ?? '').trim(),
        message: String(req.body?.message ?? '').trim(),
        priority: req.body?.priority === 'important' ? 'important' : 'normal',
        saveAsNotice: Boolean(req.body?.saveAsNotice),
        zion: String(req.body?.zion ?? 'ALL').trim() || 'ALL',
        items: Array.isArray(req.body?.items) ? req.body.items : [],
        scheduledAt: targetTime.toISOString(),
      });

      res.status(201).json({
        ok: true,
        scheduled: true,
        scheduledPush,
        sentCount: 0,
        failedCount: 0,
        removedCount: 0,
        totalDevices: 0,
      });
      return;
    }

    if (mode === 'items') {
      const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
      if (rawItems.length === 0) {
        res.status(400).json({ error: 'Select at least one notice or exam to push.' });
        return;
      }

      const log = await dispatchItemsPush(rawItems, 'manual');
      res.json({
        ok: true,
        sentCount: log.sentCount,
        failedCount: log.failedCount,
        removedCount: log.removedCount,
        totalDevices: log.totalDevices,
        log,
      });
      return;
    }

    const title = String(req.body?.title ?? '').trim();
    const message = String(req.body?.message ?? '').trim();
    const saveAsNotice = Boolean(req.body?.saveAsNotice);
    const priority = req.body?.priority === 'important' ? 'important' : 'normal';
    const zion = String(req.body?.zion ?? 'ALL').trim() || 'ALL';

    if (!title) {
      res.status(400).json({ error: 'Notification title is required.' });
      return;
    }

    const { log, savedNotice } = await dispatchCustomPush(
      { title, message, priority, saveAsNotice, zion },
      'manual',
      () => broadcastLiveUpdate('notices')
    );

    res.json({
      ok: true,
      sentCount: log.sentCount,
      failedCount: log.failedCount,
      removedCount: log.removedCount,
      totalDevices: log.totalDevices,
      savedNotice,
      log,
    });
  } catch (err) {
    console.error('[WebPush] Send error:', err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to send push notification' });
  }
});

app.delete('/api/push/admin/scheduled/:id', requireAdmin, (req, res) => {
  const deleted = deleteScheduledPush(String(req.params.id));
  res.json({ ok: true, deleted });
});

app.delete('/api/push/admin/subscriptions/:id', requireAdmin, (req, res) => {
  const removed = removePushSubscriptionById(String(req.params.id));
  res.json({ ok: true, removed });
});

app.delete('/api/push/admin/logs', requireAdmin, (_req, res) => {
  clearPushLogs();
  res.json({ ok: true });
});

// --- Emoji Reactions (Unlimited for exam/notice, One-vote-per-person for participant/score) ---

app.get('/api/reactions', (req, res) => {
  if (!cache.reactionCounts) {
    const rows = db
      .prepare('SELECT targetType, targetId, hearts, thumbsUp FROM reactions')
      .all() as Array<{ targetType: string; targetId: string; hearts: number; thumbsUp: number }>;
    const map: ReactionMap = {};
    for (const r of rows) {
      map[`${r.targetType}:${r.targetId}`] = {
        hearts: Number(r.hearts ?? 0),
        thumbsUp: Number(r.thumbsUp ?? 0),
      };
    }
    cache.reactionCounts = map;
  }
  const map = cache.reactionCounts;

  if (req.query.withVotes === '1') {
    const voterKey = String(req.query.voterKey ?? '').trim() || req.ip || 'anon';
    const voteRows = db
      .prepare('SELECT targetType, targetId, kind FROM reaction_votes WHERE voterKey = ?')
      .all(voterKey) as Array<{ targetType: string; targetId: string; kind: string }>;
    const myVotes: Record<string, { heart?: boolean; thumbsUp?: boolean }> = {};
    for (const v of voteRows) {
      const key = `${v.targetType}:${v.targetId}`;
      const cur = myVotes[key] || {};
      if (v.kind === 'heart') cur.heart = true;
      if (v.kind === 'thumbsUp') cur.thumbsUp = true;
      myVotes[key] = cur;
    }
    res.json({ counts: map, myVotes });
    return;
  }

  res.json(map);
});

app.post('/api/reactions', (req, res) => {
  const rawType = String(req.body?.targetType ?? '');
  const targetType: ReactionTargetType | null =
    rawType === 'exam' || rawType === 'notice' || rawType === 'participant' || rawType === 'score'
      ? rawType
      : null;
  const targetId = String(req.body?.targetId ?? '').trim();
  const kind = req.body?.kind === 'heart' ? 'heart' : req.body?.kind === 'thumbsUp' ? 'thumbsUp' : null;
  if (!targetType || !targetId || !kind) {
    res.status(400).json({ error: 'Invalid reaction payload' });
    return;
  }

  const isSingleVote = targetType === 'participant' || targetType === 'score';
  let alreadyVoted = false;
  let delta = 1;

  if (isSingleVote) {
    const voterKey = String(req.body?.voterKey ?? '').trim() || req.ip || 'anon';
    const voteRes = db
      .prepare(
        `INSERT OR IGNORE INTO reaction_votes (targetType, targetId, kind, voterKey, createdAt)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(targetType, targetId, kind, voterKey, new Date().toISOString());
    if (voteRes.changes === 0) {
      alreadyVoted = true;
      delta = 0;
    }
  } else {
    const rawCount = Number(req.body?.count ?? 1);
    delta = Number.isFinite(rawCount) ? Math.max(1, Math.min(50, Math.round(rawCount))) : 1;
  }

  if (delta > 0) {
    const addHeart = kind === 'heart' ? delta : 0;
    const addThumb = kind === 'thumbsUp' ? delta : 0;
    db.prepare(
      `INSERT INTO reactions (targetType, targetId, hearts, thumbsUp)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(targetType, targetId) DO UPDATE SET
         hearts = hearts + excluded.hearts,
         thumbsUp = thumbsUp + excluded.thumbsUp`
    ).run(targetType, targetId, addHeart, addThumb);
    broadcastLiveUpdate('reactions');
  }

  const row = db
    .prepare('SELECT hearts, thumbsUp FROM reactions WHERE targetType = ? AND targetId = ?')
    .get(targetType, targetId) as { hearts: number; thumbsUp: number } | undefined;

  res.json({
    targetType,
    targetId,
    hearts: Number(row?.hearts ?? 0),
    thumbsUp: Number(row?.thumbsUp ?? 0),
    alreadyVoted,
  });
});

// Exact-ID backup restoration so existing open exam/participant links keep working after deploys
app.get('/api/admin/backup-snapshot', requireAdmin, (_req, res) => {
  const settings = getSettings();
  const zions: ZionGroup[] = (db.prepare('SELECT * FROM zions ORDER BY name ASC').all() as Record<string, unknown>[]).map(
    (r) => ({
      id: String(r.id),
      name: String(r.name),
      description: r.description ? String(r.description) : '',
      codePrefix: r.codePrefix ? String(r.codePrefix) : deriveZionPrefix(String(r.name)),
      createdAt: String(r.createdAt),
    })
  );
  const participants = (
    db.prepare('SELECT * FROM participants ORDER BY fullName ASC').all() as Record<string, unknown>[]
  ).map(rowToParticipant);
  const examRows = db.prepare('SELECT * FROM exams ORDER BY startDateTime DESC').all() as Record<string, unknown>[];
  const exams = examRows.map((er) => {
    const exam = rowToExam(er);
    const qRows = db
      .prepare('SELECT * FROM questions WHERE examId = ? ORDER BY orderIndex ASC')
      .all(exam.id) as Record<string, unknown>[];
    return {
      ...exam,
      questions: qRows.map((qr) => rowToQuestion(qr, false)),
    };
  });
  const notices = (db.prepare('SELECT * FROM notices ORDER BY createdAt DESC').all() as Record<string, unknown>[]).map(
    rowToNotice
  );
  const submissions = (
    db.prepare('SELECT * FROM submissions ORDER BY submittedAt DESC').all() as Record<string, unknown>[]
  ).map((r) => ({
    id: String(r.id),
    examId: String(r.examId),
    participantId: String(r.participantId),
    participantName: String(r.participantName),
    zion: String(r.zion),
    answers: JSON.parse(String(r.answersJson || '{}')) as Record<string, string[]>,
    score: Number(r.score ?? 0),
    maxScore: Number(r.maxScore ?? 0),
    percentage: Number(r.percentage ?? 0),
    passed: Boolean(r.passed),
    correctCount: Number(r.correctCount ?? 0),
    totalQuestions: Number(r.totalQuestions ?? 0),
    startedAt: String(r.startedAt),
    submittedAt: String(r.submittedAt),
    durationSeconds: Number(r.durationSeconds ?? 0),
  }));
  const reactions = db
    .prepare('SELECT targetType, targetId, hearts, thumbsUp FROM reactions')
    .all() as Array<{ targetType: string; targetId: string; hearts: number; thumbsUp: number }>;
  const reactionVotes = db
    .prepare('SELECT targetType, targetId, kind, voterKey, createdAt FROM reaction_votes')
    .all() as Array<{ targetType: string; targetId: string; kind: string; voterKey: string; createdAt: string }>;
  const examLiveLinks = (
    db.prepare('SELECT * FROM exam_live_links ORDER BY createdAt DESC').all() as Record<string, unknown>[]
  ).map(rowToLiveLink);

  res.json({
    settings,
    zions,
    participants,
    exams,
    notices,
    submissions,
    reactions,
    reactionVotes,
    examLiveLinks,
  });
});

app.post('/api/admin/restore-snapshot', requireAdmin, (req, res) => {
  const {
    settings: snapSettings,
    zions,
    participants,
    exams,
    notices,
    submissions,
    reactions,
    reactionVotes,
    examLiveLinks,
  } = req.body ?? {};
  db.exec('BEGIN');
  try {
    if (snapSettings && typeof snapSettings === 'object') {
      updateSettings({
        organizationName: snapSettings.organizationName,
        defaultQuestionPoints: snapSettings.defaultQuestionPoints,
        requireMemberApproval: snapSettings.requireMemberApproval,
      });
    }
    if (Array.isArray(zions)) {
      const insZ = db.prepare(
        'INSERT OR IGNORE INTO zions (id, name, description, codePrefix, createdAt) VALUES (?, ?, ?, ?, ?)'
      );
      for (const z of zions) {
        insZ.run(z.id, z.name, z.description || '', z.codePrefix || deriveZionPrefix(z.name), z.createdAt || new Date().toISOString());
      }
    }
    if (Array.isArray(participants)) {
      const insP = db.prepare(
        'INSERT OR IGNORE INTO participants (id, fullName, zion, memberCode, phone, active, approvalStatus, appliedViaLink, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      for (const p of participants) {
        insP.run(
          p.id,
          p.fullName,
          p.zion,
          p.memberCode || '',
          p.phone || '',
          p.active ? 1 : 0,
          p.approvalStatus || 'approved',
          p.appliedViaLink ? 1 : 0,
          p.createdAt || new Date().toISOString()
        );
      }
    }
    if (Array.isArray(exams)) {
      const insE = db.prepare(
        `INSERT OR IGNORE INTO exams (
          id, title, subtitle, note, startDateTime, endDateTime, resultDateTime,
          defaultPoints, timeLimitMinutes, passingPercent,
          shuffleQuestions, shuffleOptions, allowRetake, scorePolicy,
          showResultImmediately, status, createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const insQ = db.prepare(
        'INSERT OR IGNORE INTO questions (id, examId, orderIndex, text, type, points, explanation, optionsJson) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      );
      for (const ex of exams) {
        insE.run(
          ex.id,
          ex.title,
          ex.subtitle || '',
          ex.note || '',
          ex.startDateTime,
          ex.endDateTime,
          ex.resultDateTime || '',
          Number(ex.defaultPoints ?? 5),
          ex.timeLimitMinutes ?? null,
          Number(ex.passingPercent ?? 80),
          ex.shuffleQuestions ? 1 : 0,
          ex.shuffleOptions ? 1 : 0,
          ex.allowRetake ? 1 : 0,
          ex.scorePolicy === 'latest' ? 'latest' : 'highest',
          ex.showResultImmediately !== false ? 1 : 0,
          ex.status || 'published',
          ex.createdAt || new Date().toISOString(),
          ex.updatedAt || new Date().toISOString()
        );
        if (Array.isArray(ex.questions)) {
          for (let i = 0; i < ex.questions.length; i++) {
            const q = ex.questions[i];
            insQ.run(
              q.id,
              ex.id,
              Number(q.orderIndex ?? i),
              q.text,
              q.type || 'single',
              Number(q.points ?? ex.defaultPoints ?? 5),
              q.explanation || '',
              JSON.stringify(q.options || [])
            );
          }
        }
      }
    }
    if (Array.isArray(notices)) {
      const insN = db.prepare(
        'INSERT OR IGNORE INTO notices (id, title, message, examDateTime, zion, priority, active, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      for (const n of notices) {
        insN.run(
          n.id,
          n.title,
          n.message || '',
          n.examDateTime || '',
          n.zion || 'ALL',
          n.priority === 'important' ? 'important' : 'normal',
          n.active !== false ? 1 : 0,
          n.createdAt || new Date().toISOString(),
          n.updatedAt || new Date().toISOString()
        );
      }
    }
    if (Array.isArray(submissions)) {
      const insS = db.prepare(
        `INSERT OR IGNORE INTO submissions (
          id, examId, participantId, participantName, zion, answersJson,
          score, maxScore, percentage, passed, correctCount, totalQuestions,
          startedAt, submittedAt, durationSeconds
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const s of submissions) {
        insS.run(
          s.id,
          s.examId,
          s.participantId,
          s.participantName,
          s.zion,
          JSON.stringify(s.answers || {}),
          Number(s.score ?? 0),
          Number(s.maxScore ?? 0),
          Number(s.percentage ?? 0),
          s.passed ? 1 : 0,
          Number(s.correctCount ?? 0),
          Number(s.totalQuestions ?? 0),
          s.startedAt,
          s.submittedAt,
          Number(s.durationSeconds ?? 0)
        );
      }
    }
    if (Array.isArray(reactions)) {
      const insR = db.prepare(
        `INSERT INTO reactions (targetType, targetId, hearts, thumbsUp)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(targetType, targetId) DO UPDATE SET
           hearts = MAX(hearts, excluded.hearts),
           thumbsUp = MAX(thumbsUp, excluded.thumbsUp)`
      );
      for (const r of reactions) {
        if (!r?.targetType || !r?.targetId) continue;
        insR.run(
          String(r.targetType),
          String(r.targetId),
          Math.max(0, Number(r.hearts ?? 0) || 0),
          Math.max(0, Number(r.thumbsUp ?? 0) || 0)
        );
      }
    }
    if (Array.isArray(reactionVotes)) {
      const insV = db.prepare(
        'INSERT OR IGNORE INTO reaction_votes (targetType, targetId, kind, voterKey, createdAt) VALUES (?, ?, ?, ?, ?)'
      );
      for (const v of reactionVotes) {
        if (!v?.targetType || !v?.targetId || !v?.kind || !v?.voterKey) continue;
        insV.run(
          String(v.targetType),
          String(v.targetId),
          String(v.kind),
          String(v.voterKey),
          String(v.createdAt || new Date().toISOString())
        );
      }
    }
    if (Array.isArray(examLiveLinks)) {
      const insL = db.prepare(
        'INSERT OR IGNORE INTO exam_live_links (id, examId, token, durationMinutes, expiresAt, active, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      for (const l of examLiveLinks) {
        if (!l?.id || !l?.examId || !l?.token) continue;
        insL.run(
          String(l.id),
          String(l.examId),
          String(l.token),
          Math.max(1, Number(l.durationMinutes ?? 15) || 15),
          String(l.expiresAt || new Date().toISOString()),
          l.active ? 1 : 0,
          String(l.createdAt || new Date().toISOString())
        );
      }
    }
    db.exec('COMMIT');
    broadcastLiveUpdate('all');
    res.json({ ok: true });
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err instanceof Error ? err.message : 'Restore failed' });
  }
});

// Dynamic Notice OG card image (.jpg for large WhatsApp/Telegram embeds, .png also supported)
app.get('/api/og/notice/:file', async (req, res) => {
  const rawFile = String(req.params.file || '').trim();
  const wantsPng = /\.png$/i.test(rawFile);
  const noticeId = rawFile.replace(/\.(png|jpe?g)$/i, '').trim();
  const fallbackNoticeOg = [
    path.resolve(process.cwd(), 'dist/og-notice.png'),
    path.resolve(process.cwd(), 'public/og-notice.png'),
  ].find((p) => fs.existsSync(p));

  if (!noticeId) {
    if (fallbackNoticeOg) return res.sendFile(fallbackNoticeOg);
    return res.status(404).end();
  }

  const noticeRow = db
    .prepare('SELECT id, title, message, examDateTime, zion, priority, active, updatedAt FROM notices WHERE id = ?')
    .get(noticeId) as
    | {
        id: string;
        title: string;
        message: string;
        examDateTime?: string;
        zion: string;
        priority: 'normal' | 'important';
        active: number;
        updatedAt?: string;
      }
    | undefined;

  if (!noticeRow || !noticeRow.active) {
    if (fallbackNoticeOg) return res.sendFile(fallbackNoticeOg);
    return res.status(404).end();
  }

  try {
    const settings = getSettings();
    const orgName = settings.organizationName || 'Exam';
    const hostDomain = (req.get('host') || 'exam.sni.org.in').split(':')[0];
    const rendered = await renderNoticeOgImage(
      {
        id: noticeRow.id,
        title: noticeRow.title,
        message: noticeRow.message || '',
        examDateTime: noticeRow.examDateTime || '',
        zion: noticeRow.zion || 'ALL',
        priority: noticeRow.priority === 'important' ? 'important' : 'normal',
        updatedAt: noticeRow.updatedAt || '',
      },
      orgName,
      hostDomain
    );
    res.setHeader('Content-Type', wantsPng ? 'image/png' : 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(wantsPng ? rendered.png : rendered.jpeg);
  } catch (err) {
    console.error('Notice OG image render failed:', err);
    if (fallbackNoticeOg) return res.sendFile(fallbackNoticeOg);
    res.status(500).end();
  }
});

// Serve built frontend in production with dynamic Open Graph embed metadata
const distDir = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
  const indexHtmlPath = path.join(distDir, 'index.html');
  const escapeMetaAttr = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  let cachedIndexHtml = '';
  let cachedIndexMtimeMs = 0;
  const getIndexHtml = () => {
    try {
      const stat = fs.statSync(indexHtmlPath);
      if (!cachedIndexHtml || stat.mtimeMs !== cachedIndexMtimeMs) {
        cachedIndexHtml = fs.readFileSync(indexHtmlPath, 'utf8');
        cachedIndexMtimeMs = stat.mtimeMs;
      }
    } catch {
      if (!cachedIndexHtml) cachedIndexHtml = fs.readFileSync(indexHtmlPath, 'utf8');
    }
    return cachedIndexHtml;
  };

  app.use(
    express.static(distDir, {
      index: false,
      maxAge: '7d',
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('sw.js') || filePath.endsWith('manifest.webmanifest') || filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-store, must-revalidate');
        } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    })
  );
  app.get('/{*splat}', async (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) return next();

    let html = getIndexHtml();
    const settings = getCachedSettings();
    const orgName = settings.organizationName || 'Exam';
    let ogTitle = `${orgName} — Official Exam Portal`;
    let ogDesc = 'Official Exam Portal: Online Quizzes, Upcoming Exam Notices, Practice Tests & Date-by-Date Score Portal.';
    const hostProto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
    const hostHeader = req.get('host') || 'exam.sni.org.in';
    const baseUrl = `${hostProto}://${hostHeader}`;
    let ogUrl = `${baseUrl}${req.originalUrl || '/'}`;
    let ogImagePath = '/og-image.png?v=2';
    let ogImageType = 'image/png';
    let ogWidth = 1200;
    let ogHeight = 630;

    const examId = typeof req.query.exam === 'string' ? req.query.exam.trim() : '';
    const applyParam = typeof req.query.apply === 'string' ? req.query.apply.trim() : '';
    const noticeId = typeof req.query.notice === 'string' ? req.query.notice.trim() : '';

    const stripHtmlForMeta = (raw: string) =>
      raw
        .replace(/<\/(p|div|li|h1|h2|h3|h4|blockquote)>/gi, ' · ')
        .replace(/<br\s*\/?>/gi, ' · ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/\u200B/g, '')
        .replace(/(\s*·\s*)+/g, ' · ')
        .replace(/\s+/g, ' ')
        .replace(/^·\s*|\s*·$/g, '')
        .trim();

    if (noticeId) {
      const noticeRow = db
        .prepare('SELECT id, title, message, examDateTime, zion, priority, active, updatedAt FROM notices WHERE id = ?')
        .get(noticeId) as
        | {
            id?: string;
            title?: string;
            message?: string;
            examDateTime?: string;
            zion?: string;
            priority?: string;
            active?: number;
            updatedAt?: string;
          }
        | undefined;
      ogUrl = `${baseUrl}/?notice=${encodeURIComponent(noticeId)}`;
      if (noticeRow?.id && noticeRow?.title && noticeRow.active) {
        ogTitle = `${noticeRow.title} — ${orgName}`;
        const parts: string[] = [];
        if (noticeRow.examDateTime) {
          parts.push(noticeRow.examDateTime.replace('T', ' '));
        }
        parts.push(noticeRow.zion && noticeRow.zion !== 'ALL' ? noticeRow.zion : 'All Zions');
        ogDesc = parts.join(' · ');
        ogImagePath = `/api/og/notice/${encodeURIComponent(noticeId)}.jpg${
          noticeRow.updatedAt ? `?v=${encodeURIComponent(noticeRow.updatedAt)}` : ''
        }`;
        ogImageType = 'image/jpeg';
        try {
          const rendered = await renderNoticeOgImage(
            {
              id: noticeRow.id,
              title: noticeRow.title,
              message: noticeRow.message || '',
              examDateTime: noticeRow.examDateTime || '',
              zion: noticeRow.zion || 'ALL',
              priority: noticeRow.priority === 'important' ? 'important' : 'normal',
              updatedAt: noticeRow.updatedAt || '',
            },
            orgName,
            hostHeader.split(':')[0]
          );
          ogWidth = rendered.width;
          ogHeight = rendered.height;
        } catch {
          // Keep default dimensions if render fails
        }
      } else {
        ogImagePath = '/og-notice.png';
      }
    } else if (examId) {
      const liveTokenParam = typeof req.query.live === 'string' ? req.query.live.trim() : '';
      const examRow = db
        .prepare('SELECT title, subtitle FROM exams WHERE id = ?')
        .get(examId) as { title?: string; subtitle?: string } | undefined;
      const liveRow = liveTokenParam
        ? (db
            .prepare('SELECT durationMinutes, expiresAt, active FROM exam_live_links WHERE examId = ? AND token = ?')
            .get(examId, liveTokenParam) as
            | { durationMinutes?: number; expiresAt?: string; active?: number }
            | undefined)
        : undefined;
      const isActiveLiveLink = Boolean(
        liveRow &&
          Number(liveRow.active) &&
          liveRow.expiresAt &&
          Date.now() <= new Date(liveRow.expiresAt).getTime()
      );
      if (examRow?.title) {
        ogTitle = isActiveLiveLink ? `Live Exam: ${examRow.title} — ${orgName}` : `${examRow.title} — ${orgName}`;
        ogDesc = isActiveLiveLink
          ? `Instant Live Exam (${liveRow?.durationMinutes || 15} min) · Only for members who missed the exam.`
          : examRow.subtitle?.trim() || `Take ${examRow.title} online on ${orgName}.`;
      }
      ogUrl = liveTokenParam
        ? `${baseUrl}/?exam=${encodeURIComponent(examId)}&live=${encodeURIComponent(liveTokenParam)}`
        : `${baseUrl}/?exam=${encodeURIComponent(examId)}`;
    } else if (applyParam === '1' || applyParam === 'true' || applyParam === 'member') {
      ogTitle = `Member Registration — ${orgName}`;
      ogDesc = `Select your Zion & enter your Full Name to get your official Zion Member ID.`;
      ogUrl = `${baseUrl}/?apply=1`;
      ogImagePath = '/og-apply.png';
    }

    const safeTitle = escapeMetaAttr(ogTitle);
    const safeDesc = escapeMetaAttr(ogDesc);
    const safeUrl = escapeMetaAttr(ogUrl);
    const safeOrg = escapeMetaAttr(orgName);
    const safeOgImage = escapeMetaAttr(`${baseUrl}${ogImagePath}`);

    html = html
      .replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`)
      .replace(/(<meta\s+name="description"\s+content=")[^"]*(")/i, `$1${safeDesc}$2`)
      .replace(/(<meta\s+property="og:site_name"\s+content=")[^"]*(")/i, `$1${safeOrg}$2`)
      .replace(/(<meta\s+property="og:url"\s+content=")[^"]*(")/i, `$1${safeUrl}$2`)
      .replace(/(<meta\s+property="og:title"\s+content=")[^"]*(")/i, `$1${safeTitle}$2`)
      .replace(/(<meta\s+property="og:description"\s+content=")[^"]*(")/i, `$1${safeDesc}$2`)
      .replace(/(<meta\s+property="og:image"\s+content=")[^"]*(")/i, `$1${safeOgImage}$2`)
      .replace(/(<meta\s+property="og:image:secure_url"\s+content=")[^"]*(")/i, `$1${safeOgImage}$2`)
      .replace(/(<meta\s+property="og:image:type"\s+content=")[^"]*(")/i, `$1${ogImageType}$2`)
      .replace(/(<meta\s+property="og:image:width"\s+content=")[^"]*(")/i, `$1${ogWidth}$2`)
      .replace(/(<meta\s+property="og:image:height"\s+content=")[^"]*(")/i, `$1${ogHeight}$2`)
      .replace(/(<meta\s+property="og:image:alt"\s+content=")[^"]*(")/i, `$1${safeTitle}$2`)
      .replace(/(<meta\s+name="twitter:title"\s+content=")[^"]*(")/i, `$1${safeTitle}$2`)
      .replace(/(<meta\s+name="twitter:description"\s+content=")[^"]*(")/i, `$1${safeDesc}$2`)
      .replace(/(<meta\s+name="twitter:image"\s+content=")[^"]*(")/i, `$1${safeOgImage}$2`);

    res.setHeader('Cache-Control', 'no-store, must-revalidate');
    res.type('html').send(html);
  });
}

// Global error handler so unexpected errors never drop connections or crash the server
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (res.headersSent) return;
  if (isSqliteBusyError(err)) {
    res.setHeader('Retry-After', '1');
    res.status(503).json({ error: 'Server is busy. Please try again in a moment.' });
    return;
  }
  console.error('[Unhandled Express Error]', err);
  res.status(500).json({ error: 'Internal server error' });
});

process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason);
});

const server = app.listen(PORT, () => {
  console.log(`ZionExam Pro API running on http://localhost:${PORT}`);
  startPushScheduler(() => broadcastLiveUpdate('notices'));
});

// Tune HTTP keep-alive timeouts for reverse proxies (Nginx / Cloudflare) & high concurrency
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.requestTimeout = 30000;

function gracefulShutdown(signal: string) {
  console.log(`Received ${signal}. Closing server and checkpointing database...`);
  stopPushScheduler();
  for (const timer of pendingBroadcastTimers.values()) {
    clearTimeout(timer);
  }
  pendingBroadcastTimers.clear();
  for (const client of liveClients) {
    try {
      client.end();
    } catch {
      // ignore
    }
  }
  liveClients.clear();
  server.close(() => {
    checkpointWal();
    process.exit(0);
  });
  setTimeout(() => {
    checkpointWal();
    process.exit(0);
  }, 5000).unref();
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
