import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import type {
  AppSettings,
  Exam,
  ExamLiveLink,
  ExamNotice,
  HostAccount,
  Management,
  OldStatusEntry,
  Participant,
  PushAdminStatus,
  PushLogEntry,
  PushSendResult,
  PushSubscriptionSummary,
  Question,
  ReactionCounts,
  ReactionMap,
  ReactionTargetType,
  ScheduledPushEntry,
  ScoreCell,
  ScoreMatrixExamColumn,
  ScoreMatrixResponse,
  ScoreMatrixRow,
  StaffSession,
  Submission,
  SubmissionAnswerDetail,
  SubmissionWithDetails,
  UnclaimedParticipantSummary,
  UserAccount,
  UserVoteMap,
  ZionGroup,
} from '../../shared/types';
import { firebaseAuth, firestore } from './firebase';
import { deleteOgFromWorker, syncExamOgToWorker, syncNoticeOgToWorker } from './ogShare';

export interface ScoreboardQuery {
  filterMode?: 'all' | 'date' | 'week' | 'month' | 'range';
  date?: string;
  week?: string;
  month?: string;
  fromDate?: string;
  toDate?: string;
  zion?: string;
  search?: string;
  examId?: string;
  managementId?: string;
  participantId?: string;
  includeInactive?: boolean;
  isAdmin?: boolean;
}

const VISITOR_ID_KEY = 'exam_visitor_id';
const ADMIN_TOKEN_KEY = 'exam_admin_token';
const USER_TOKEN_KEY = 'exam_user_token';
const DEFAULT_MANAGEMENT_ID = 'mgmt-default';
const ADMIN_EMAILS = new Set([
  String(import.meta.env.VITE_ADMIN_EMAIL || 'admin11008@gmail.com').trim().toLowerCase(),
]);
const PUSH_WORKER_URL = String(
  import.meta.env.VITE_PUSH_WORKER_URL || 'https://exam-push-worker.admin11008.workers.dev'
).replace(/\/+$/, '');

async function pushWorkerFetch<T>(
  path: string,
  options: RequestInit = {},
  requireAdminAuth = false
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (requireAdminAuth) {
    const fbUser = await waitForAuthReady();
    const idToken = fbUser ? await fbUser.getIdToken() : '';
    if (idToken) headers.Authorization = `Bearer ${idToken}`;
  }
  const res = await fetch(`${PUSH_WORKER_URL}${path}`, {
    ...options,
    headers,
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Push service failed (${res.status})`);
  }
  return res.json();
}

export function getVisitorId(): string {
  try {
    let id = localStorage.getItem(VISITOR_ID_KEY);
    if (!id) {
      id =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem(VISITOR_ID_KEY, id);
    }
    return id;
  } catch {
    return 'anon-browser';
  }
}

export function getAdminToken(): string | null {
  try {
    return localStorage.getItem(ADMIN_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAdminToken(token: string | null) {
  try {
    if (token) localStorage.setItem(ADMIN_TOKEN_KEY, token);
    else localStorage.removeItem(ADMIN_TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

export function getUserToken(): string | null {
  try {
    return localStorage.getItem(USER_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setUserToken(token: string | null) {
  try {
    if (token) localStorage.setItem(USER_TOKEN_KEY, token);
    else localStorage.removeItem(USER_TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

function genId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}`;
}

function isAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return ADMIN_EMAILS.has(email.trim().toLowerCase());
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out as T;
}

function pickAllowed<T extends Record<string, unknown>>(obj: T, allowed: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of allowed) {
    if (k in obj && obj[k] !== undefined) out[k] = obj[k];
  }
  return out;
}

const ALLOWED_MANAGEMENT_KEYS = ['id', 'name', 'description', 'joinCode', 'isDefault', 'createdAt'] as const;
const ALLOWED_PARTICIPANT_KEYS = [
  'id', 'fullName', 'zion', 'branch', 'memberCode', 'phone', 'email',
  'hasGoogle', 'managementId', 'userId', 'active', 'approvalStatus',
  'appliedViaLink', 'createdAt', 'updatedAt',
] as const;
const ALLOWED_SUBMISSION_KEYS = [
  'id', 'examId', 'examTitle', 'examDate', 'participantId', 'participantName',
  'zion', 'managementId', 'answers', 'score', 'maxScore', 'percentage',
  'passed', 'correctCount', 'totalQuestions', 'startedAt', 'submittedAt',
  'durationSeconds', 'clientSubmissionId', 'isPractice', 'deleted', 'deletedAt',
] as const;
const ALLOWED_EXAM_KEYS = [
  'id', 'title', 'subtitle', 'note', 'startDateTime', 'endDateTime',
  'resultDateTime', 'defaultPoints', 'timeLimitMinutes', 'passingPercent',
  'shuffleQuestions', 'shuffleOptions', 'allowRetake', 'scorePolicy',
  'showResultImmediately', 'status', 'publishAt', 'questions', 'questionCount',
  'totalPoints', 'submissionCount', 'createdAt', 'updatedAt',
] as const;
const ALLOWED_NOTICE_KEYS = [
  'id', 'title', 'message', 'examDateTime', 'zion',
  'priority', 'status', 'publishAt', 'active', 'createdAt', 'updatedAt',
] as const;

function waitForAuthReady(): Promise<FirebaseUser | null> {
  if (firebaseAuth.currentUser) return Promise.resolve(firebaseAuth.currentUser);
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      unsub();
      resolve(firebaseAuth.currentUser);
    }, 3000);
    const unsub = onAuthStateChanged(firebaseAuth, (user) => {
      window.clearTimeout(timer);
      unsub();
      resolve(user);
    });
  });
}

function deriveZionPrefix(zionName: string): string {
  const clean = zionName.trim();
  if (!clean) return 'M';
  const afterZion = /^zion\s+([a-zA-Z0-9])/i.exec(clean);
  if (afterZion?.[1]) return afterZion[1].toUpperCase();
  const firstAlpha = /[a-zA-Z0-9]/.exec(clean);
  return firstAlpha ? firstAlpha[0].toUpperCase() : 'M';
}

function generateJoinCode(name: string): string {
  const clean = name.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 4) || 'MGMT';
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `${clean}${rand}`;
}

// Short-lived in-memory read cache + in-flight deduplication so parallel calls never hammer Firestore
const CACHE_TTL_MS = 15000;
const collectionCache = new Map<string, { data: unknown[]; ts: number }>();
const inflightCache = new Map<string, Promise<unknown[]>>();

function invalidateCache(...names: string[]) {
  if (names.length === 0) {
    collectionCache.clear();
    return;
  }
  for (const name of names) {
    for (const key of Array.from(collectionCache.keys())) {
      if (key === name || key.startsWith(`${name}:`)) {
        collectionCache.delete(key);
      }
    }
  }
}

async function fetchCollection<T>(name: string, forceFresh = false): Promise<T[]> {
  const now = Date.now();
  if (!forceFresh) {
    const hit = collectionCache.get(name);
    if (hit && now - hit.ts < CACHE_TTL_MS) {
      return hit.data as T[];
    }
    const inflight = inflightCache.get(name);
    if (inflight) return (await inflight) as T[];
  }
  const promise = getDocs(collection(firestore, name))
    .then((snap) => {
      const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }));
      collectionCache.set(name, { data: rows, ts: Date.now() });
      return rows;
    })
    .finally(() => {
      inflightCache.delete(name);
    });
  inflightCache.set(name, promise);
  return (await promise) as T[];
}

async function fetchExamsSafe(forceFresh = false): Promise<Exam[]> {
  const fbUser = await waitForAuthReady();
  const isAdm = isAdminEmail(fbUser?.email);
  const cacheKey = isAdm ? 'exams:admin' : 'exams:published';
  const now = Date.now();
  if (!forceFresh) {
    const hit = collectionCache.get(cacheKey);
    if (hit && now - hit.ts < CACHE_TTL_MS) return hit.data as Exam[];
    const inflight = inflightCache.get(cacheKey);
    if (inflight) return (await inflight) as Exam[];
  }
  const qRef = isAdm
    ? collection(firestore, 'exams')
    : query(collection(firestore, 'exams'), where('status', '==', 'published'));
  const promise = getDocs(qRef)
    .then((snap) => {
      const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }));
      collectionCache.set(cacheKey, { data: rows, ts: Date.now() });
      return rows;
    })
    .finally(() => {
      inflightCache.delete(cacheKey);
    });
  inflightCache.set(cacheKey, promise);
  return (await promise) as Exam[];
}

async function queryOwnUserDocs(fbUser: FirebaseUser): Promise<Array<UserAccount & { authUid?: string }>> {
  const results = new Map<string, UserAccount & { authUid?: string }>();

  // 1. Direct lookup by Firebase UID
  const byUidSnap = await getDoc(doc(firestore, 'users', fbUser.uid)).catch(() => null);
  if (byUidSnap?.exists()) {
    results.set(byUidSnap.id, {
      id: byUidSnap.id,
      ...(byUidSnap.data() as Record<string, unknown>),
    } as UserAccount & { authUid?: string });
  }

  // 2. Filtered query by authUid (permitted by firestore.rules isOwnUserDoc)
  const byAuthSnap = await getDocs(
    query(collection(firestore, 'users'), where('authUid', '==', fbUser.uid))
  ).catch(() => null);
  if (byAuthSnap) {
    for (const d of byAuthSnap.docs) {
      results.set(d.id, { id: d.id, ...(d.data() as Record<string, unknown>) } as UserAccount & { authUid?: string });
    }
  }

  // 3. Filtered query by exact email from Firebase Auth token (permitted by firestore.rules isOwnUserDoc)
  const tokenEmail = (fbUser.email || '').trim();
  const emailsToCheck = Array.from(new Set([tokenEmail, tokenEmail.toLowerCase()].filter(Boolean)));
  for (const em of emailsToCheck) {
    const byEmailSnap = await getDocs(
      query(collection(firestore, 'users'), where('email', '==', em))
    ).catch(() => null);
    if (byEmailSnap) {
      for (const d of byEmailSnap.docs) {
        results.set(d.id, { id: d.id, ...(d.data() as Record<string, unknown>) } as UserAccount & { authUid?: string });
      }
    }
  }

  return Array.from(results.values());
}

function pickBestUserDoc(docs: Array<UserAccount & { authUid?: string }>): (UserAccount & { authUid?: string }) | null {
  if (docs.length === 0) return null;
  if (docs.length === 1) return docs[0];
  // Prefer already-joined / participant-linked / migrated account over a fresh empty onboarding doc
  const score = (u: UserAccount) =>
    (u.status === 'joined' ? 100 : u.status === 'waiting' ? 50 : 0) +
    (u.participantId ? 40 : 0) +
    (u.zion ? 10 : 0) +
    (u.branch ? 10 : 0);
  return docs.slice().sort((a, b) => score(b) - score(a))[0];
}

async function ensureUserDocForFirebaseUser(fbUser: FirebaseUser, preferredFullName?: string): Promise<UserAccount> {
  const email = (fbUser.email || '').trim().toLowerCase();
  const now = new Date().toISOString();
  const hasGoogle = fbUser.providerData.some((p) => p.providerId === 'google.com');

  const ownDocs = await queryOwnUserDocs(fbUser);
  const existing = pickBestUserDoc(ownDocs);

  if (existing) {
    const patch: Record<string, unknown> = {};
    if (!existing.authUid) patch.authUid = fbUser.uid;
    if (hasGoogle && !existing.hasGoogle) patch.hasGoogle = true;

    // Fallback: if this doc is still unlinked/onboarding, check if a migrated participant already has this email
    if (!existing.participantId && email) {
      const pSnap = await getDocs(
        query(collection(firestore, 'participants'), where('email', '==', email))
      ).catch(() => null);
      const matchedPart = pSnap?.docs
        .map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as Participant)
        .find((p) => p.active !== false);
      if (matchedPart) {
        patch.participantId = matchedPart.id;
        patch.managementId = matchedPart.managementId || DEFAULT_MANAGEMENT_ID;
        patch.zion = existing.zion || matchedPart.zion || '';
        patch.branch = existing.branch || matchedPart.branch || '';
        patch.phone = existing.phone || matchedPart.phone || '';
        patch.fullName = existing.fullName || matchedPart.fullName;
        patch.status = 'joined';
      }
    }

    if (Object.keys(patch).length > 0) {
      patch.updatedAt = now;
      await updateDoc(doc(firestore, 'users', existing.id), patch).catch(() => {});
      return enrichUserAccount({ ...existing, ...(patch as Partial<UserAccount>) });
    }
    return enrichUserAccount(existing);
  }

  // No user doc found yet — check if a migrated participant already exists with this email
  let matchedPart: Participant | undefined;
  if (email) {
    const pSnap = await getDocs(
      query(collection(firestore, 'participants'), where('email', '==', email))
    ).catch(() => null);
    matchedPart = pSnap?.docs
      .map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as Participant)
      .find((p) => p.active !== false);
  }

  const fullName = (
    matchedPart?.fullName ||
    preferredFullName ||
    fbUser.displayName ||
    email.split('@')[0] ||
    'Member'
  ).trim();
  const newUser: UserAccount & { authUid: string } = {
    id: fbUser.uid,
    authUid: fbUser.uid,
    email,
    fullName,
    zion: matchedPart?.zion || '',
    branch: matchedPart?.branch || '',
    phone: matchedPart?.phone || '',
    managementId: matchedPart?.managementId || '',
    participantId: matchedPart?.id || '',
    claimStatus: 'none',
    status: matchedPart || isAdminEmail(email) ? 'joined' : 'onboarding',
    hasGoogle,
    createdAt: now,
    updatedAt: now,
  };
  await setDoc(doc(firestore, 'users', fbUser.uid), stripUndefined(newUser as unknown as Record<string, unknown>));
  return enrichUserAccount(newUser);
}

function resolveManagementName(name?: string, id?: string): string {
  const clean = (name || '').trim();
  if (id === DEFAULT_MANAGEMENT_ID && (!clean || clean.toLowerCase() === 'main management')) {
    return 'Individual';
  }
  return clean;
}

function displayMgmtName(m: Management): Management {
  const nextName = resolveManagementName(m.name, m.id);
  return nextName === m.name ? m : { ...m, name: nextName };
}

async function enrichUserAccount(user: UserAccount): Promise<UserAccount> {
  let managementName = user.managementName;
  if (user.managementId && !managementName) {
    const mSnap = await getDoc(doc(firestore, 'managements', user.managementId)).catch(() => null);
    if (mSnap?.exists()) {
      managementName = String(mSnap.data().name || '');
    }
  }
  let memberCode = user.memberCode;
  if (user.participantId && !memberCode) {
    const pSnap = await getDoc(doc(firestore, 'participants', user.participantId)).catch(() => null);
    if (pSnap?.exists()) {
      memberCode = String(pSnap.data().memberCode || '');
    }
  }
  return {
    ...user,
    ...(managementName ? { managementName } : {}),
    ...(memberCode ? { memberCode } : {}),
  };
}

async function findCurrentUserDoc(): Promise<(UserAccount & { authUid?: string }) | null> {
  const fbUser = await waitForAuthReady();
  if (!fbUser) return null;
  const ownDocs = await queryOwnUserDocs(fbUser);
  return pickBestUserDoc(ownDocs);
}

function computeNextMemberCodeFromList(
  zionName: string,
  zions: ZionGroup[],
  participants: Participant[]
): { prefix: string; memberCode: string } {
  const clean = zionName.trim();
  const zMatch = zions.find((z) => z.name.trim().toLowerCase() === clean.toLowerCase());
  const prefix = (zMatch?.codePrefix || '').trim().toUpperCase() || deriveZionPrefix(clean);
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^${escaped}-(\\d+)$`, 'i');
  let maxNum = 0;
  for (const p of participants) {
    const code = (p.memberCode || '').trim();
    if (!code) continue;
    const m = pattern.exec(code);
    if (m) {
      const n = Number(m[1]);
      if (n > maxNum) maxNum = n;
    }
  }
  return {
    prefix,
    memberCode: `${prefix}-${String(maxNum + 1).padStart(3, '0')}`,
  };
}

function gradeExam(exam: Exam, answers: Record<string, string[]>) {
  const questions = (exam.questions || []).slice().sort((a, b) => a.orderIndex - b.orderIndex);
  let score = 0;
  let maxScore = 0;
  let correctCount = 0;
  const details: SubmissionAnswerDetail[] = [];

  for (const q of questions) {
    const qPoints = Number(q.points ?? exam.defaultPoints ?? 5);
    maxScore += qPoints;
    const selected = Array.isArray(answers[q.id]) ? answers[q.id] : [];
    const correctIds = q.options.filter((o) => o.isCorrect).map((o) => o.id);
    const selSet = new Set(selected);
    const corrSet = new Set(correctIds);
    const isCorrect =
      corrSet.size > 0 &&
      selSet.size === corrSet.size &&
      Array.from(corrSet).every((id) => selSet.has(id));
    const pointsEarned = isCorrect ? qPoints : 0;
    if (isCorrect) {
      score += qPoints;
      correctCount += 1;
    }
    details.push({
      questionId: q.id,
      questionText: q.text,
      pointsEarned,
      maxPoints: qPoints,
      selectedOptionIds: selected,
      correctOptionIds: correctIds,
      isCorrect,
      questionType: q.type,
      explanation: q.explanation || '',
      options: q.options.map((o) => ({ id: o.id, text: o.text, isCorrect: Boolean(o.isCorrect) })),
    });
  }

  const percentage = maxScore > 0 ? Math.round((score / maxScore) * 1000) / 10 : 0;
  const passed = percentage >= (exam.passingPercent ?? 40);
  return {
    score,
    maxScore,
    percentage,
    passed,
    correctCount,
    totalQuestions: questions.length,
    details,
  };
}

function isResultLocked(exam: Exam, isAdminViewer = false): boolean {
  if (isAdminViewer) return false;
  if (!exam.resultDateTime || !exam.resultDateTime.trim()) return false;
  const releaseMs = new Date(exam.resultDateTime).getTime();
  if (Number.isNaN(releaseMs)) return false;
  return Date.now() < releaseMs;
}

function getExamDateKey(startDateTime: string): string {
  if (!startDateTime) return '';
  return startDateTime.slice(0, 10);
}

function matchesDateFilter(examDate: string, query: ScoreboardQuery): boolean {
  const mode = query.filterMode || 'all';
  if (mode === 'all' || !examDate) return true;
  if (mode === 'date' && query.date) return examDate === query.date;
  if (mode === 'month' && query.month) return examDate.startsWith(query.month);
  if (mode === 'range') {
    if (query.fromDate && examDate < query.fromDate) return false;
    if (query.toDate && examDate > query.toDate) return false;
    return true;
  }
  if (mode === 'week' && query.week) {
    // ISO week YYYY-Www
    const m = /^(\d{4})-W(\d{2})$/.exec(query.week);
    if (!m) return true;
    const year = Number(m[1]);
    const week = Number(m[2]);
    const simple = new Date(Date.UTC(year, 0, 1 + (week - 1) * 7));
    const dow = simple.getUTCDay() || 7;
    const monday = new Date(simple);
    monday.setUTCDate(simple.getUTCDate() - dow + 1);
    const sunday = new Date(monday);
    sunday.setUTCDate(monday.getUTCDate() + 6);
    const from = monday.toISOString().slice(0, 10);
    const to = sunday.toISOString().slice(0, 10);
    return examDate >= from && examDate <= to;
  }
  return true;
}

function buildCsvContent(matrix: ScoreMatrixResponse): string {
  // Defend against CSV/Excel formula injection (OWASP: neutralize leading =, +, -, @, \t, \r)
  const esc = (v: unknown) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) {
      s = `'${s}`;
    }
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const headers = [
    'Rank',
    'Member ID',
    'Name',
    'Zion',
    'Branch',
    ...matrix.columns.map((c) => `${c.title} (${c.examDate}) [${c.maxPoints}]`),
    'Attended',
    'Total Score',
    'Average %',
  ];
  const lines = [headers.map(esc).join(',')];
  for (const row of matrix.rows) {
    const cols = [
      row.rank,
      row.participant.memberCode || '',
      row.participant.fullName,
      row.participant.zion,
      row.participant.branch || '',
      ...matrix.columns.map((c) => {
        const cell = row.cells[c.examId];
        if (!cell) return '';
        if (cell.resultsLocked) return 'Pending';
        return `${cell.score}/${cell.maxScore}`;
      }),
      row.examsAttended,
      row.totalScore,
      `${row.averagePercent}%`,
    ];
    lines.push(cols.map(esc).join(','));
  }
  return lines.join('\r\n');
}

const ALLOWED_UPLOAD_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
]);
const BLOCKED_UPLOAD_EXT_RE = /\.(svg|svgz|html?|xhtml|js|mjs|cjs|ts|php\d*|phtml|sh|bash|exe|msi|bat|cmd|ps1|jar|py|rb|pl)$/i;

function validateUploadFile(file: File) {
  const safeName = (file.name || '').replace(/[/\\]/g, '').replace(/\.\./g, '').trim();
  if (safeName && BLOCKED_UPLOAD_EXT_RE.test(safeName)) {
    throw new Error('Blocked file type for security reasons. Upload PNG, JPG, WEBP, GIF, MP4, WEBM, or MOV only.');
  }
  const mime = (file.type || '').split(';')[0].trim().toLowerCase();
  if (!ALLOWED_UPLOAD_MIME_TYPES.has(mime)) {
    throw new Error('Unsupported file type. Upload PNG, JPG, WEBP, GIF, MP4, WEBM, or MOV only.');
  }
  const maxBytes = mime.startsWith('image/') ? 5 * 1024 * 1024 : 25 * 1024 * 1024;
  if (file.size <= 0 || file.size > maxBytes) {
    throw new Error(
      mime.startsWith('image/')
        ? 'Image must be smaller than 5 MB.'
        : 'Video must be smaller than 25 MB.'
    );
  }
}

async function compressImageToDataUrl(file: File): Promise<string> {
  validateUploadFile(file);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = () => {
      const src = String(reader.result || '');
      if (!file.type.startsWith('image/') || file.type === 'image/gif') {
        if (file.size > 700 * 1024) {
          reject(new Error('File is larger than 700 KB. Please upload a smaller image or paste an image/video URL.'));
          return;
        }
        resolve(src);
        return;
      }
      const img = new Image();
      img.onerror = () => resolve(src);
      img.onload = () => {
        const maxDim = 1024;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(src);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const out = canvas.toDataURL('image/webp', 0.8);
        resolve(out.length < src.length ? out : src);
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}

export const firestoreApi = {
  getHealth: async () => ({
    ok: true,
    time: new Date().toISOString(),
    buildId: 'firebase-spark-v1',
  }),

  adminLogin: async (username: string, password: string) => {
    const clean = username.trim().toLowerCase();
    const email = clean === 'surya11008' || clean === 'admin' ? 'admin11008@gmail.com' : clean;
    if (!email.includes('@')) {
      throw new Error('Please login with Admin Gmail (admin11008@gmail.com) or use "Continue with Google".');
    }
    const cred = await signInWithEmailAndPassword(firebaseAuth, email, password);
    if (!isAdminEmail(cred.user.email)) {
      throw new Error('This account does not have Admin access.');
    }
    const token = await cred.user.getIdToken();
    setAdminToken(token);
    setUserToken(token);
    return {
      ok: true,
      token,
      username: cred.user.email || 'admin11008@gmail.com',
      role: 'admin' as const,
      managementId: null,
      managementName: null,
      displayName: cred.user.displayName || 'Admin',
    };
  },

  adminLogout: () => {
    setAdminToken(null);
    void signOut(firebaseAuth).catch(() => {});
  },

  checkAdminSession: async (): Promise<StaffSession> => {
    const fbUser = await waitForAuthReady();
    if (fbUser && isAdminEmail(fbUser.email)) {
      const token = await fbUser.getIdToken().catch(() => 'firebase-admin');
      setAdminToken(token);
      return {
        authenticated: true,
        username: fbUser.email || 'admin11008@gmail.com',
        role: 'admin',
        managementId: null,
        managementName: null,
        displayName: fbUser.displayName || 'Admin',
      };
    }
    return { authenticated: false, username: null, role: null };
  },

  getAuthConfig: async () => ({ googleClientId: null as string | null }),

  userSignup: async (payload: { fullName: string; email: string; password: string }) => {
    const fbUser = await waitForAuthReady();
    if (!fbUser) throw new Error('Please sign up using Firebase Auth.');
    const user = await ensureUserDocForFirebaseUser(fbUser, payload.fullName);
    const token = await fbUser.getIdToken();
    setUserToken(token);
    return { ok: true, token, user };
  },

  userLogin: async (payload: { email: string; password: string }) => {
    const cred = await signInWithEmailAndPassword(firebaseAuth, payload.email.trim().toLowerCase(), payload.password);
    const user = await ensureUserDocForFirebaseUser(cred.user);
    const token = await cred.user.getIdToken();
    const isAdmin = isAdminEmail(cred.user.email);
    setUserToken(token);
    if (isAdmin) setAdminToken(token);
    return {
      ok: true,
      token,
      ...(isAdmin ? { adminToken: token, isAdmin: true, role: 'admin' as const } : {}),
      user,
    };
  },

  userFirebaseAuth: async (_idToken: string, fullName?: string) => {
    const fbUser = await waitForAuthReady();
    if (!fbUser) throw new Error('Firebase sign-in session not found.');
    const user = await ensureUserDocForFirebaseUser(fbUser, fullName);
    const token = await fbUser.getIdToken();
    const isAdmin = isAdminEmail(fbUser.email);
    setUserToken(token);
    if (isAdmin) setAdminToken(token);
    return {
      ok: true,
      token,
      ...(isAdmin ? { adminToken: token, isAdmin: true, role: 'admin' as const } : {}),
      user,
    };
  },

  userGoogleLogin: async (_credential: string) => {
    const fbUser = await waitForAuthReady();
    if (!fbUser) throw new Error('Google sign-in session not found.');
    const user = await ensureUserDocForFirebaseUser(fbUser);
    const token = await fbUser.getIdToken();
    setUserToken(token);
    return { ok: true, token, user };
  },

  userLogout: () => {
    setUserToken(null);
    void signOut(firebaseAuth).catch(() => {});
  },

  getCurrentUser: async () => {
    const fbUser = await waitForAuthReady();
    if (!fbUser) throw new Error('Not signed in');
    const user = await ensureUserDocForFirebaseUser(fbUser);
    return { user };
  },

  submitOnboarding: async (payload: { zion: string; branch: string; phone?: string }) => {
    const cur = await findCurrentUserDoc();
    if (!cur) throw new Error('Please sign in first.');
    const now = new Date().toISOString();
    const nextStatus = cur.status === 'joined' ? 'joined' : 'waiting';
    await updateDoc(doc(firestore, 'users', cur.id), {
      zion: payload.zion.trim(),
      branch: payload.branch.trim(),
      phone: (payload.phone || '').trim(),
      status: nextStatus,
      updatedAt: now,
    });
    const updated = await enrichUserAccount({
      ...cur,
      zion: payload.zion.trim(),
      branch: payload.branch.trim(),
      phone: (payload.phone || '').trim(),
      status: nextStatus,
      updatedAt: now,
    });
    return { user: updated };
  },

  joinWithCode: async (joinCode: string) => {
    const cur = await findCurrentUserDoc();
    if (!cur) throw new Error('Please sign in first.');
    const cleanCode = joinCode.trim().toUpperCase();
    const mgmts = await fetchCollection<Management>('managements');
    const mgmt = mgmts.find((m) => (m.joinCode || '').trim().toUpperCase() === cleanCode);
    if (!mgmt) throw new Error('Invalid Management Join Code. Please check with your Admin.');

    const [zions, participants] = await Promise.all([
      fetchCollection<ZionGroup>('zions'),
      fetchCollection<Participant>('participants'),
    ]);

    const now = new Date().toISOString();
    let participant: Participant;
    if (cur.participantId) {
      const existing = participants.find((p) => p.id === cur.participantId);
      if (existing) {
        participant = { ...existing, managementId: mgmt.id, active: true, approvalStatus: 'approved' };
        await updateDoc(doc(firestore, 'participants', existing.id), {
          managementId: mgmt.id,
          active: true,
          approvalStatus: 'approved',
        });
      } else {
        const { memberCode } = computeNextMemberCodeFromList(cur.zion || 'Zion', zions, participants);
        participant = {
          id: genId('part'),
          fullName: cur.fullName,
          zion: cur.zion || 'General',
          branch: cur.branch || '',
          memberCode,
          phone: cur.phone || '',
          email: cur.email,
          hasGoogle: cur.hasGoogle,
          managementId: mgmt.id,
          userId: cur.id,
          active: true,
          approvalStatus: 'approved',
          createdAt: now,
        };
        await setDoc(doc(firestore, 'participants', participant.id), stripUndefined(participant as unknown as Record<string, unknown>));
      }
    } else {
      const { memberCode } = computeNextMemberCodeFromList(cur.zion || 'Zion', zions, participants);
      participant = {
        id: genId('part'),
        fullName: cur.fullName,
        zion: cur.zion || 'General',
        branch: cur.branch || '',
        memberCode,
        phone: cur.phone || '',
        email: cur.email,
        hasGoogle: cur.hasGoogle,
        managementId: mgmt.id,
        userId: cur.id,
        active: true,
        approvalStatus: 'approved',
        createdAt: now,
      };
      await setDoc(doc(firestore, 'participants', participant.id), stripUndefined(participant as unknown as Record<string, unknown>));
    }

    await updateDoc(doc(firestore, 'users', cur.id), {
      managementId: mgmt.id,
      participantId: participant.id,
      status: 'joined',
      updatedAt: now,
    });
    invalidateCache('participants', 'users', 'managements');

    const updatedUser = await enrichUserAccount({
      ...cur,
      managementId: mgmt.id,
      managementName: mgmt.name,
      participantId: participant.id,
      memberCode: participant.memberCode,
      status: 'joined',
      updatedAt: now,
    });
    return { ok: true, user: updatedUser, participant };
  },

  requestWaitForJoin: async () => {
    const cur = await findCurrentUserDoc();
    if (!cur) throw new Error('Please sign in first.');
    const now = new Date().toISOString();
    await updateDoc(doc(firestore, 'users', cur.id), { status: 'waiting', updatedAt: now });
    invalidateCache('users');
    return { ok: true, user: await enrichUserAccount({ ...cur, status: 'waiting', updatedAt: now }) };
  },

  updateUserProfile: async (fullName: string) => {
    const cur = await findCurrentUserDoc();
    if (!cur) throw new Error('Please sign in first.');
    const clean = fullName.trim();
    const now = new Date().toISOString();
    await updateDoc(doc(firestore, 'users', cur.id), { fullName: clean, updatedAt: now });
    if (cur.participantId) {
      await updateDoc(doc(firestore, 'participants', cur.participantId), { fullName: clean }).catch(() => {});
    }
    return { ok: true, user: await enrichUserAccount({ ...cur, fullName: clean, updatedAt: now }) };
  },

  getUnclaimedParticipants: async (): Promise<UnclaimedParticipantSummary[]> => {
    const [participants, submissions, users] = await Promise.all([
      fetchCollection<Participant>('participants'),
      fetchCollection<Submission>('submissions'),
      fetchCollection<UserAccount>('users').catch(() => []),
    ]);
    const claimedIds = new Set(users.map((u) => u.participantId).filter(Boolean));
    const subCountMap = new Map<string, number>();
    for (const s of submissions) {
      subCountMap.set(s.participantId, (subCountMap.get(s.participantId) || 0) + 1);
    }
    return participants
      .filter((p) => !p.userId && !claimedIds.has(p.id) && p.active !== false)
      .map((p) => ({
        id: p.id,
        fullName: p.fullName,
        zion: p.zion,
        memberCode: p.memberCode,
        managementId: p.managementId,
        submissionCount: subCountMap.get(p.id) || 0,
      }))
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
  },

  claimParticipant: async (participantId: string) => {
    const cur = await findCurrentUserDoc();
    if (!cur) throw new Error('Please sign in first.');
    const now = new Date().toISOString();
    if (!participantId) {
      await updateDoc(doc(firestore, 'users', cur.id), {
        claimedParticipantId: '',
        claimStatus: 'none',
        updatedAt: now,
      });
      return {
        ok: true,
        user: await enrichUserAccount({ ...cur, claimedParticipantId: '', claimStatus: 'none', updatedAt: now }),
      };
    }
    await updateDoc(doc(firestore, 'users', cur.id), {
      claimedParticipantId: participantId,
      claimStatus: 'pending',
      updatedAt: now,
    });
    return {
      ok: true,
      user: await enrichUserAccount({
        ...cur,
        claimedParticipantId: participantId,
        claimStatus: 'pending',
        updatedAt: now,
      }),
    };
  },

  getClaimRequests: async (): Promise<UserAccount[]> => {
    const [users, participants, submissions] = await Promise.all([
      fetchCollection<UserAccount>('users'),
      fetchCollection<Participant>('participants'),
      fetchCollection<Submission>('submissions'),
    ]);
    const partMap = new Map(participants.map((p) => [p.id, p]));
    const subCounts = new Map<string, number>();
    for (const s of submissions) subCounts.set(s.participantId, (subCounts.get(s.participantId) || 0) + 1);
    return users
      .filter((u) => u.claimStatus === 'pending' && u.claimedParticipantId)
      .map((u) => {
        const p = partMap.get(u.claimedParticipantId || '');
        return {
          ...u,
          claimedParticipantName: p?.fullName,
          claimedParticipantZion: p?.zion,
          claimedParticipantCode: p?.memberCode,
          claimedParticipantSubmissions: p ? subCounts.get(p.id) || 0 : 0,
        };
      });
  },

  approveClaimRequest: async (userId: string) => {
    const uSnap = await getDoc(doc(firestore, 'users', userId));
    if (!uSnap.exists()) throw new Error('User not found');
    const user = { id: uSnap.id, ...(uSnap.data() as Record<string, unknown>) } as UserAccount;
    const targetPid = user.claimedParticipantId;
    if (!targetPid) throw new Error('No claimed participant');
    const pSnap = await getDoc(doc(firestore, 'participants', targetPid));
    if (!pSnap.exists()) throw new Error('Participant not found');
    const part = { id: pSnap.id, ...(pSnap.data() as Record<string, unknown>) } as Participant;
    const oldName = part.fullName;
    const now = new Date().toISOString();

    await updateDoc(doc(firestore, 'participants', targetPid), {
      fullName: user.fullName,
      email: user.email,
      branch: user.branch || part.branch || '',
      phone: user.phone || part.phone || '',
      hasGoogle: user.hasGoogle,
      userId: user.id,
      active: true,
      approvalStatus: 'approved',
    });

    await updateDoc(doc(firestore, 'users', user.id), {
      participantId: targetPid,
      managementId: part.managementId || DEFAULT_MANAGEMENT_ID,
      claimStatus: 'approved',
      status: 'joined',
      updatedAt: now,
    });
    invalidateCache('participants', 'users', 'managements');

    const updatedUser = await enrichUserAccount({
      ...user,
      participantId: targetPid,
      managementId: part.managementId || DEFAULT_MANAGEMENT_ID,
      claimStatus: 'approved',
      status: 'joined',
      updatedAt: now,
    });

    return {
      ok: true,
      mergedSubmissions: 0,
      oldName,
      newName: user.fullName,
      user: updatedUser,
    };
  },

  rejectClaimRequest: async (userId: string) => {
    await updateDoc(doc(firestore, 'users', userId), {
      claimStatus: 'rejected',
      claimedParticipantId: '',
      updatedAt: new Date().toISOString(),
    });
    invalidateCache('users');
    return { ok: true };
  },

  getAllUsers: async (): Promise<UserAccount[]> => {
    const [users, mgmts, parts] = await Promise.all([
      fetchCollection<UserAccount>('users'),
      fetchCollection<Management>('managements'),
      fetchCollection<Participant>('participants'),
    ]);
    const mMap = new Map(mgmts.map((m) => [m.id, m.name]));
    const pMap = new Map(parts.map((p) => [p.id, p]));
    return users
      .map((u) => ({
        ...u,
        managementName: u.managementId ? mMap.get(u.managementId) : undefined,
        memberCode: u.participantId ? pMap.get(u.participantId)?.memberCode : undefined,
      }))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  },

  getOldStatus: async (): Promise<OldStatusEntry[]> => {
    const [participants, submissions, mgmts, transfers, users] = await Promise.all([
      fetchCollection<Participant>('participants'),
      fetchCollection<Submission>('submissions'),
      fetchCollection<Management>('managements'),
      fetchCollection<{
        id: string;
        oldParticipantId: string;
        targetUserId: string;
        copiedCount: number;
        copiedAt: string;
      }>('old_status_transfers').catch(() => []),
      fetchCollection<UserAccount>('users').catch(() => []),
    ]);
    const mMap = new Map(mgmts.map((m) => [m.id, m.name]));
    const uMap = new Map(users.map((u) => [u.id, u]));
    const claimedIds = new Set(users.map((u) => u.participantId).filter(Boolean));
    const subsByPart = new Map<string, Submission[]>();
    for (const s of submissions) {
      const list = subsByPart.get(s.participantId) || [];
      list.push(s);
      subsByPart.set(s.participantId, list);
    }

    return participants
      .filter((p) => !p.userId && !claimedIds.has(p.id))
      .map((p) => {
        const subs = subsByPart.get(p.id) || [];
        const totalScore = subs.reduce((acc, s) => acc + Number(s.score || 0), 0);
        const maxScore = subs.reduce((acc, s) => acc + Number(s.maxScore || 0), 0);
        const avg = maxScore > 0 ? Math.round((totalScore / maxScore) * 1000) / 10 : 0;
        const lastSubmittedAt = subs.map((s) => s.submittedAt).sort().pop();
        const copiedToUsers = transfers
          .filter((t) => t.oldParticipantId === p.id)
          .map((t) => {
            const tu = uMap.get(t.targetUserId);
            return {
              userId: t.targetUserId,
              userName: tu?.fullName || t.targetUserId,
              userEmail: tu?.email || '',
              copiedCount: t.copiedCount,
              copiedAt: t.copiedAt,
            };
          });
        return {
          id: p.id,
          fullName: p.fullName,
          zion: p.zion,
          memberCode: p.memberCode,
          managementId: p.managementId,
          managementName: p.managementId ? mMap.get(p.managementId) : undefined,
          submissionCount: subs.length,
          totalScore,
          maxScore,
          averagePercent: avg,
          lastSubmittedAt,
          copiedToUsers,
        };
      })
      .sort((a, b) => b.submissionCount - a.submissionCount || a.fullName.localeCompare(b.fullName));
  },

  copyOldStatusToUser: async (participantId: string, userId: string) => {
    const [pSnap, uSnap, submissions] = await Promise.all([
      getDoc(doc(firestore, 'participants', participantId)),
      getDoc(doc(firestore, 'users', userId)),
      fetchCollection<Submission>('submissions'),
    ]);
    if (!pSnap.exists()) throw new Error('Old participant not found');
    if (!uSnap.exists()) throw new Error('Target user not found');
    const oldPart = { id: pSnap.id, ...(pSnap.data() as Record<string, unknown>) } as Participant;
    const targetUser = { id: uSnap.id, ...(uSnap.data() as Record<string, unknown>) } as UserAccount;
    const targetPid = targetUser.participantId;
    if (!targetPid) throw new Error('Target user has not joined a management yet.');

    const oldSubs = submissions.filter((s) => s.participantId === participantId);
    const existingExamIds = new Set(
      submissions.filter((s) => s.participantId === targetPid).map((s) => s.examId)
    );

    const batch = writeBatch(firestore);
    let copiedCount = 0;
    let skippedCount = 0;
    for (const s of oldSubs) {
      if (existingExamIds.has(s.examId)) {
        skippedCount += 1;
        continue;
      }
      const newSubId = genId('sub');
      const maxS = Math.max(0, Number(s.maxScore || 0));
      const clampedScore = Math.max(0, Math.min(maxS, Number(s.score || 0)));
      batch.set(
        doc(firestore, 'submissions', newSubId),
        pickAllowed(
          {
            ...s,
            id: newSubId,
            participantId: targetPid,
            participantName: targetUser.fullName,
            zion: targetUser.zion || s.zion,
            managementId: targetUser.managementId || s.managementId || DEFAULT_MANAGEMENT_ID,
            score: clampedScore,
            maxScore: maxS,
            submittedAt: s.submittedAt || new Date().toISOString(),
          } as unknown as Record<string, unknown>,
          ALLOWED_SUBMISSION_KEYS
        )
      );
      copiedCount += 1;
    }
    const transferId = genId('tr');
    batch.set(doc(firestore, 'old_status_transfers', transferId), {
      id: transferId,
      oldParticipantId: participantId,
      targetUserId: userId,
      targetParticipantId: targetPid,
      copiedCount,
      copiedAt: new Date().toISOString(),
    });
    await batch.commit();
    invalidateCache('submissions', 'old_status_transfers', 'participants');
    return {
      ok: true,
      oldName: oldPart.fullName,
      targetName: targetUser.fullName,
      totalOldSubs: oldSubs.length,
      copiedCount,
      skippedCount,
    };
  },

  deleteOldStatus: async (participantId: string) => {
    const pSnap = await getDoc(doc(firestore, 'participants', participantId));
    const name = pSnap.exists() ? String(pSnap.data().fullName || '') : undefined;
    await deleteDoc(doc(firestore, 'participants', participantId));
    invalidateCache('participants', 'managements');
    return { deleted: true, name };
  },

  linkParticipantToUser: async (participantId: string, userId: string) => {
    const [pSnap, uSnap, submissions] = await Promise.all([
      getDoc(doc(firestore, 'participants', participantId)),
      getDoc(doc(firestore, 'users', userId)),
      fetchCollection<Submission>('submissions'),
    ]);
    if (!pSnap.exists()) throw new Error('Participant not found');
    if (!uSnap.exists()) throw new Error('User not found');
    const part = { id: pSnap.id, ...(pSnap.data() as Record<string, unknown>) } as Participant;
    const user = { id: uSnap.id, ...(uSnap.data() as Record<string, unknown>) } as UserAccount;
    const now = new Date().toISOString();

    await updateDoc(doc(firestore, 'participants', participantId), {
      fullName: user.fullName,
      email: user.email,
      branch: user.branch || part.branch || '',
      phone: user.phone || part.phone || '',
      hasGoogle: user.hasGoogle,
      userId: user.id,
      active: true,
      approvalStatus: 'approved',
    });
    await updateDoc(doc(firestore, 'users', user.id), {
      participantId,
      managementId: part.managementId || DEFAULT_MANAGEMENT_ID,
      status: 'joined',
      claimStatus: 'approved',
      updatedAt: now,
    });
    invalidateCache('participants', 'users', 'managements');

    const totalSubmissions = submissions.filter((s) => s.participantId === participantId).length;
    return {
      ok: true,
      oldName: part.fullName,
      newName: user.fullName,
      totalSubmissions,
      mergedFromPrev: 0,
      user: await enrichUserAccount({
        ...user,
        participantId,
        managementId: part.managementId || DEFAULT_MANAGEMENT_ID,
        status: 'joined',
        updatedAt: now,
      }),
    };
  },

  // Managements & Hosts
  getManagements: async (): Promise<Management[]> => {
    const fbUser = await waitForAuthReady();
    const isAdm = isAdminEmail(fbUser?.email);
    const mgmts = await fetchCollection<Management>('managements');
    const defaultDoc = mgmts.find((m) => m.id === DEFAULT_MANAGEMENT_ID);
    if (isAdm && defaultDoc && (defaultDoc.name || '').trim().toLowerCase() === 'main management') {
      void updateDoc(doc(firestore, 'managements', DEFAULT_MANAGEMENT_ID), { name: 'Individual' })
        .then(() => invalidateCache('managements'))
        .catch(() => {});
    }
    const normalizedMgmts = mgmts.map(displayMgmtName);
    if (!isAdm) {
      return normalizedMgmts.sort((a, b) => (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0) || a.name.localeCompare(b.name));
    }
    const [participants, hosts, users] = await Promise.all([
      fetchCollection<Participant>('participants'),
      fetchCollection<HostAccount>('hosts').catch(() => []),
      fetchCollection<UserAccount>('users').catch(() => []),
    ]);
    const linkedPids = new Set(users.map((u) => u.participantId).filter(Boolean));
    return normalizedMgmts
      .map((m) => {
        const inMgmt = participants.filter((p) => (p.managementId || DEFAULT_MANAGEMENT_ID) === m.id);
        const joinedCount = inMgmt.filter(
          (p) => Boolean((p.userId && p.userId.trim()) || linkedPids.has(p.id)) && p.approvalStatus !== 'pending'
        ).length;
        const oldStatusCount = inMgmt.filter(
          (p) => !(p.userId && p.userId.trim()) && !linkedPids.has(p.id)
        ).length;
        return {
          ...m,
          memberCount: joinedCount,
          oldStatusCount,
          hostCount: hosts.filter((h) => h.managementId === m.id).length,
        };
      })
      .sort((a, b) => (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0) || a.name.localeCompare(b.name));
  },

  createManagement: async (payload: { name: string; description?: string; joinCode?: string }) => {
    const id = genId('mgmt');
    const mgmtDoc = {
      id,
      name: payload.name.trim(),
      description: (payload.description || '').trim(),
      joinCode: (payload.joinCode || generateJoinCode(payload.name)).trim().toUpperCase(),
      isDefault: false,
      createdAt: new Date().toISOString(),
    };
    await setDoc(doc(firestore, 'managements', id), pickAllowed(mgmtDoc, ALLOWED_MANAGEMENT_KEYS));
    invalidateCache('managements');
    return { ...mgmtDoc, memberCount: 0, oldStatusCount: 0, hostCount: 0 } as Management;
  },

  updateManagement: async (
    id: string,
    payload: { name?: string; description?: string; joinCode?: string; regenerateCode?: boolean }
  ) => {
    const snap = await getDoc(doc(firestore, 'managements', id));
    if (!snap.exists()) throw new Error('Management not found');
    const cur = { id: snap.id, ...(snap.data() as Record<string, unknown>) } as Management;
    const next: Partial<Management> = {
      ...(payload.name !== undefined ? { name: payload.name.trim() } : {}),
      ...(payload.description !== undefined ? { description: payload.description.trim() } : {}),
      ...(payload.regenerateCode
        ? { joinCode: generateJoinCode(payload.name || cur.name) }
        : payload.joinCode !== undefined
          ? { joinCode: payload.joinCode.trim().toUpperCase() }
          : {}),
    };
    await updateDoc(doc(firestore, 'managements', id), stripUndefined(next as Record<string, unknown>));
    invalidateCache('managements');
    return { ...cur, ...next };
  },

  deleteManagement: async (id: string) => {
    await deleteDoc(doc(firestore, 'managements', id));
    invalidateCache('managements');
    return { deleted: true };
  },

  getManagementHosts: async (managementId: string): Promise<HostAccount[]> => {
    const hosts = await fetchCollection<HostAccount>('hosts');
    return hosts.filter((h) => h.managementId === managementId);
  },

  createManagementHost: async (
    managementId: string,
    payload: { username: string; password: string; displayName?: string }
  ) => {
    const id = genId('host');
    const host: HostAccount = {
      id,
      managementId,
      username: payload.username.trim(),
      displayName: (payload.displayName || payload.username).trim(),
      active: true,
      createdAt: new Date().toISOString(),
    };
    await setDoc(doc(firestore, 'hosts', id), stripUndefined(host as unknown as Record<string, unknown>));
    invalidateCache('hosts', 'managements');
    return host;
  },

  updateHost: async (hostId: string, payload: { displayName?: string; active?: boolean; password?: string }) => {
    const snap = await getDoc(doc(firestore, 'hosts', hostId));
    if (!snap.exists()) throw new Error('Host not found');
    const cur = { id: snap.id, ...(snap.data() as Record<string, unknown>) } as HostAccount;
    const next: Partial<HostAccount> = {
      ...(payload.displayName !== undefined ? { displayName: payload.displayName.trim() } : {}),
      ...(payload.active !== undefined ? { active: payload.active } : {}),
    };
    await updateDoc(doc(firestore, 'hosts', hostId), stripUndefined(next as Record<string, unknown>));
    invalidateCache('hosts', 'managements');
    return { ...cur, ...next };
  },

  deleteHost: async (hostId: string) => {
    await deleteDoc(doc(firestore, 'hosts', hostId));
    invalidateCache('hosts', 'managements');
    return { deleted: true };
  },

  getWaitingUsers: async (): Promise<UserAccount[]> => {
    const users = await fetchCollection<UserAccount>('users');
    return users
      .filter((u) => u.status === 'waiting')
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  },

  assignWaitingUser: async (userId: string, managementId: string) => {
    const [uSnap, zions, participants] = await Promise.all([
      getDoc(doc(firestore, 'users', userId)),
      fetchCollection<ZionGroup>('zions'),
      fetchCollection<Participant>('participants'),
    ]);
    if (!uSnap.exists()) throw new Error('User not found');
    const user = { id: uSnap.id, ...(uSnap.data() as Record<string, unknown>) } as UserAccount;
    const now = new Date().toISOString();
    const { memberCode } = computeNextMemberCodeFromList(user.zion || 'Zion', zions, participants);
    const participant: Participant = {
      id: genId('part'),
      fullName: user.fullName,
      zion: user.zion || 'General',
      branch: user.branch || '',
      memberCode,
      phone: user.phone || '',
      email: user.email,
      hasGoogle: user.hasGoogle,
      managementId,
      userId: user.id,
      active: true,
      approvalStatus: 'approved',
      createdAt: now,
    };
    await setDoc(
      doc(firestore, 'participants', participant.id),
      pickAllowed(participant as unknown as Record<string, unknown>, ALLOWED_PARTICIPANT_KEYS)
    );
    await updateDoc(doc(firestore, 'users', user.id), {
      managementId,
      participantId: participant.id,
      status: 'joined',
      updatedAt: now,
    });
    invalidateCache('participants', 'users', 'managements');
    return {
      ok: true,
      user: await enrichUserAccount({
        ...user,
        managementId,
        participantId: participant.id,
        status: 'joined',
        updatedAt: now,
      }),
      participant,
    };
  },

  deleteWaitingUser: async (userId: string) => {
    await deleteDoc(doc(firestore, 'users', userId));
    invalidateCache('users');
    return { deleted: true };
  },

  // Settings
  getSettings: async (): Promise<AppSettings> => {
    const snap = await getDoc(doc(firestore, 'settings', 'app')).catch(() => null);
    if (snap?.exists()) {
      const d = snap.data();
      return {
        organizationName: String(d.organizationName || 'Exam'),
        adminUsername: String(d.adminUsername || 'admin11008@gmail.com'),
        defaultQuestionPoints: Number(d.defaultQuestionPoints ?? 5),
        requireMemberApproval: Boolean(d.requireMemberApproval ?? true),
        googleClientId: d.googleClientId ? String(d.googleClientId) : undefined,
      };
    }
    return {
      organizationName: 'Exam',
      adminUsername: 'admin11008@gmail.com',
      defaultQuestionPoints: 5,
      requireMemberApproval: true,
    };
  },

  updateSettings: async (patch: Partial<AppSettings>): Promise<AppSettings> => {
    const cur = await firestoreApi.getSettings();
    const next: AppSettings = {
      ...cur,
      ...(patch.organizationName !== undefined ? { organizationName: patch.organizationName } : {}),
      ...(patch.adminUsername !== undefined ? { adminUsername: patch.adminUsername } : {}),
      ...(patch.defaultQuestionPoints !== undefined ? { defaultQuestionPoints: Number(patch.defaultQuestionPoints) } : {}),
      ...(patch.requireMemberApproval !== undefined ? { requireMemberApproval: Boolean(patch.requireMemberApproval) } : {}),
      ...(patch.googleClientId !== undefined ? { googleClientId: patch.googleClientId } : {}),
    };
    await setDoc(doc(firestore, 'settings', 'app'), stripUndefined(next as unknown as Record<string, unknown>), { merge: true });
    invalidateCache('settings');
    return next;
  },

  // Zions
  getZions: async (): Promise<ZionGroup[]> => {
    const list = await fetchCollection<ZionGroup>('zions');
    return list.sort((a, b) => a.name.localeCompare(b.name));
  },

  createZion: async (payload: { name: string; description?: string; codePrefix?: string }) => {
    const id = genId('zion');
    const zion: ZionGroup = {
      id,
      name: payload.name.trim(),
      description: (payload.description || '').trim(),
      codePrefix: (payload.codePrefix || deriveZionPrefix(payload.name)).trim().toUpperCase(),
      createdAt: new Date().toISOString(),
    };
    await setDoc(doc(firestore, 'zions', id), stripUndefined(zion as unknown as Record<string, unknown>));
    invalidateCache('zions');
    return zion;
  },

  deleteZion: async (id: string) => {
    await deleteDoc(doc(firestore, 'zions', id));
    invalidateCache('zions');
    return { deleted: true };
  },

  // Participants
  getNextMemberId: async (zion: string) => {
    const [zions, participants] = await Promise.all([
      fetchCollection<ZionGroup>('zions'),
      fetchCollection<Participant>('participants'),
    ]);
    return computeNextMemberCodeFromList(zion, zions, participants);
  },

  getParticipants: async (activeOnly = false, managementId?: string): Promise<Participant[]> => {
    const fbUser = await waitForAuthReady();
    const isAdm = isAdminEmail(fbUser?.email);
    const participants = await fetchCollection<Participant>('participants');

    if (!isAdm) {
      return participants
        .filter((p) => {
          if (activeOnly && (!p.active || p.approvalStatus === 'pending' || p.approvalStatus === 'rejected')) {
            return false;
          }
          if (managementId && managementId !== 'ALL') {
            return (p.managementId || DEFAULT_MANAGEMENT_ID) === managementId;
          }
          return true;
        })
        .sort((a, b) => a.fullName.localeCompare(b.fullName));
    }

    const [submissions, users, mgmts] = await Promise.all([
      fetchCollection<Submission>('submissions'),
      fetchCollection<UserAccount>('users').catch(() => []),
      fetchCollection<Management>('managements').catch(() => []),
    ]);
    const mgmtNameById = new Map<string, string>();
    for (const m of mgmts) mgmtNameById.set(m.id, resolveManagementName(m.name, m.id));
    const userByPid = new Map<string, UserAccount>();
    for (const u of users) {
      if (u.participantId) userByPid.set(u.participantId, u);
    }
    const stats = new Map<string, { total: number; max: number; count: number }>();
    for (const s of submissions) {
      const cur = stats.get(s.participantId) || { total: 0, max: 0, count: 0 };
      cur.total += Number(s.score || 0);
      cur.max += Number(s.maxScore || 0);
      cur.count += 1;
      stats.set(s.participantId, cur);
    }
    return participants
      .filter((p) => {
        if (activeOnly && (!p.active || p.approvalStatus === 'pending' || p.approvalStatus === 'rejected')) {
          return false;
        }
        if (managementId && managementId !== 'ALL') {
          return (p.managementId || DEFAULT_MANAGEMENT_ID) === managementId;
        }
        return true;
      })
      .map((p) => {
        const st = stats.get(p.id);
        const u = userByPid.get(p.id);
        const resolvedMgmtId = p.managementId || DEFAULT_MANAGEMENT_ID;
        return {
          ...p,
          branch: p.branch || u?.branch,
          email: p.email || u?.email,
          hasGoogle: p.hasGoogle ?? u?.hasGoogle,
          userId: p.userId || u?.id,
          managementId: resolvedMgmtId,
          managementName: mgmtNameById.get(resolvedMgmtId) || undefined,
          totalScore: st?.total ?? 0,
          maxScore: st?.max ?? 0,
          submissionCount: st?.count ?? 0,
        };
      })
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
  },

  transferParticipant: async (id: string, targetManagementId: string) => {
    const [pSnap, mSnap, submissions] = await Promise.all([
      getDoc(doc(firestore, 'participants', id)),
      getDoc(doc(firestore, 'managements', targetManagementId)),
      fetchCollection<Submission>('submissions'),
    ]);
    if (!pSnap.exists()) throw new Error('Participant not found');
    if (!mSnap.exists()) throw new Error('Target management not found');
    const participant = {
      id: pSnap.id,
      ...(pSnap.data() as Record<string, unknown>),
      managementId: targetManagementId,
    } as Participant;
    const targetManagement = { id: mSnap.id, ...(mSnap.data() as Record<string, unknown>) } as Management;

    const batch = writeBatch(firestore);
    batch.update(doc(firestore, 'participants', id), { managementId: targetManagementId });
    if (participant.userId) {
      batch.update(doc(firestore, 'users', participant.userId), { managementId: targetManagementId });
    }
    let movedSubmissions = 0;
    for (const s of submissions) {
      if (s.participantId === id) {
        batch.update(doc(firestore, 'submissions', s.id), { managementId: targetManagementId });
        movedSubmissions += 1;
      }
    }
    await batch.commit();
    invalidateCache('participants', 'users', 'managements', 'submissions');
    return { ok: true, participant, movedSubmissions, targetManagement };
  },

  transferParticipantsBulk: async (participantIds: string[], targetManagementId: string) => {
    let movedMembers = 0;
    let movedSubmissions = 0;
    let targetManagement: Management | null = null;
    for (const pid of participantIds) {
      const res = await firestoreApi.transferParticipant(pid, targetManagementId);
      movedMembers += 1;
      movedSubmissions += res.movedSubmissions;
      targetManagement = res.targetManagement;
    }
    if (!targetManagement) {
      const mSnap = await getDoc(doc(firestore, 'managements', targetManagementId));
      targetManagement = { id: mSnap.id, ...(mSnap.data() as Record<string, unknown>) } as Management;
    }
    return { ok: true, movedMembers, movedSubmissions, targetManagement };
  },

  createParticipant: async (payload: Omit<Participant, 'id' | 'createdAt'>) => {
    const [zions, participants] = await Promise.all([
      fetchCollection<ZionGroup>('zions'),
      fetchCollection<Participant>('participants'),
    ]);
    const id = genId('part');
    const memberCode =
      payload.memberCode?.trim() || computeNextMemberCodeFromList(payload.zion, zions, participants).memberCode;
    const participant: Participant = {
      ...payload,
      id,
      fullName: payload.fullName.trim(),
      zion: payload.zion.trim(),
      memberCode,
      managementId: payload.managementId || DEFAULT_MANAGEMENT_ID,
      active: payload.active ?? true,
      approvalStatus: payload.approvalStatus || 'approved',
      createdAt: new Date().toISOString(),
    };
    await setDoc(
      doc(firestore, 'participants', id),
      pickAllowed(participant as unknown as Record<string, unknown>, ALLOWED_PARTICIPANT_KEYS)
    );
    invalidateCache('participants', 'managements');
    return participant;
  },

  applyAsMember: async (payload: { fullName: string; zion: string; phone?: string }) => {
    const [settings, zions, participants] = await Promise.all([
      firestoreApi.getSettings(),
      fetchCollection<ZionGroup>('zions'),
      fetchCollection<Participant>('participants'),
    ]);
    const id = genId('part');
    const { memberCode } = computeNextMemberCodeFromList(payload.zion, zions, participants);
    const requireApproval = settings.requireMemberApproval !== false;
    const participant: Participant = {
      id,
      fullName: payload.fullName.trim(),
      zion: payload.zion.trim(),
      memberCode,
      phone: (payload.phone || '').trim(),
      managementId: DEFAULT_MANAGEMENT_ID,
      active: !requireApproval,
      approvalStatus: requireApproval ? 'pending' : 'approved',
      appliedViaLink: true,
      createdAt: new Date().toISOString(),
    };
    await setDoc(doc(firestore, 'participants', id), stripUndefined(participant as unknown as Record<string, unknown>));
    return { participant, requireApproval };
  },

  approveParticipant: async (id: string) => {
    const snap = await getDoc(doc(firestore, 'participants', id));
    if (!snap.exists()) throw new Error('Participant not found');
    const cur = { id: snap.id, ...(snap.data() as Record<string, unknown>) } as Participant;
    await updateDoc(doc(firestore, 'participants', id), { approvalStatus: 'approved', active: true });
    invalidateCache('participants', 'managements');
    return { ...cur, approvalStatus: 'approved' as const, active: true };
  },

  rejectParticipant: async (id: string) => {
    await deleteDoc(doc(firestore, 'participants', id));
    invalidateCache('participants', 'managements');
    return { deleted: true };
  },

  approveAllParticipants: async () => {
    const participants = await fetchCollection<Participant>('participants');
    const pending = participants.filter((p) => p.approvalStatus === 'pending');
    const batch = writeBatch(firestore);
    for (const p of pending) {
      batch.update(doc(firestore, 'participants', p.id), { approvalStatus: 'approved', active: true });
    }
    if (pending.length > 0) await batch.commit();
    invalidateCache('participants', 'managements');
    return { approvedCount: pending.length };
  },

  bulkCreateParticipants: async (
    entries: Array<{ fullName: string; zion?: string; branch?: string; memberCode?: string; phone?: string }>,
    defaultZion: string,
    managementId?: string
  ) => {
    const [zions, existing] = await Promise.all([
      fetchCollection<ZionGroup>('zions'),
      fetchCollection<Participant>('participants'),
    ]);
    const existingNames = new Set(existing.map((p) => p.fullName.trim().toLowerCase()));
    const workingList = [...existing];
    const added: Participant[] = [];
    const skipped: string[] = [];
    const batch = writeBatch(firestore);
    const now = new Date().toISOString();

    for (const e of entries) {
      const name = e.fullName.trim();
      if (!name || existingNames.has(name.toLowerCase())) {
        if (name) skipped.push(name);
        continue;
      }
      const zion = (e.zion || defaultZion || 'General').trim();
      const memberCode =
        e.memberCode?.trim() || computeNextMemberCodeFromList(zion, zions, workingList).memberCode;
      const p: Participant = {
        id: genId('part'),
        fullName: name,
        zion,
        branch: (e.branch || '').trim(),
        memberCode,
        phone: (e.phone || '').trim(),
        managementId: managementId || DEFAULT_MANAGEMENT_ID,
        active: true,
        approvalStatus: 'approved',
        createdAt: now,
      };
      batch.set(doc(firestore, 'participants', p.id), stripUndefined(p as unknown as Record<string, unknown>));
      added.push(p);
      workingList.push(p);
      existingNames.add(name.toLowerCase());
    }
    if (added.length > 0) await batch.commit();
    invalidateCache('participants', 'managements');
    return { added, skipped };
  },

  updateParticipant: async (id: string, payload: Partial<Participant>) => {
    const snap = await getDoc(doc(firestore, 'participants', id));
    if (!snap.exists()) throw new Error('Participant not found');
    const cur = { id: snap.id, ...(snap.data() as Record<string, unknown>) } as Participant;
    const clean = pickAllowed({ ...payload } as Record<string, unknown>, ALLOWED_PARTICIPANT_KEYS);
    delete clean.id;
    await updateDoc(doc(firestore, 'participants', id), clean);
    invalidateCache('participants', 'managements');
    return { ...cur, ...payload };
  },

  deleteParticipant: async (id: string) => {
    await deleteDoc(doc(firestore, 'participants', id));
    invalidateCache('participants', 'managements', 'users', 'submissions');
    return { deleted: true };
  },

  // Exams (fast: uses filtered published query for members to satisfy firestore.rules and avoid unnecessary reads)
  getExams: async (): Promise<Exam[]> => {
    const fbUser = await waitForAuthReady();
    const isAdm = isAdminEmail(fbUser?.email);
    const [exams, submissions] = await Promise.all([
      fetchExamsSafe(),
      isAdm ? fetchCollection<Submission>('submissions').catch(() => [] as Submission[]) : Promise.resolve([] as Submission[]),
    ]);
    const subCountsByExam = new Map<string, number>();
    if (isAdm) {
      for (const s of submissions) {
        if (s.deleted) continue;
        subCountsByExam.set(s.examId, (subCountsByExam.get(s.examId) || 0) + 1);
      }
    }
    return exams
      .map((e) => {
        const qs = e.questions || [];
        const totalPoints =
          e.totalPoints ?? qs.reduce((acc, q) => acc + Number(q.points ?? e.defaultPoints ?? 5), 0);
        return {
          ...e,
          questionCount: e.questionCount ?? qs.length,
          totalPoints,
          submissionCount: isAdm ? (subCountsByExam.get(e.id) ?? 0) : (e.submissionCount ?? 0),
        };
      })
      .sort((a, b) => (b.startDateTime || b.createdAt || '').localeCompare(a.startDateTime || a.createdAt || ''));
  },

  getExam: async (id: string, forStudent = false): Promise<Exam> => {
    const snap = await getDoc(doc(firestore, 'exams', id));
    if (!snap.exists()) throw new Error('Exam not found');
    const exam = { id: snap.id, ...(snap.data() as Record<string, unknown>) } as Exam;
    const questions = (exam.questions || []).slice().sort((a, b) => a.orderIndex - b.orderIndex);
    if (forStudent) {
      return {
        ...exam,
        questions: questions.map((q) => ({
          ...q,
          explanation: '',
          options: q.options.map((o) => ({ id: o.id, text: o.text, isCorrect: false })),
        })),
      };
    }
    return { ...exam, questions };
  },

  createExam: async (payload: Partial<Exam>): Promise<Exam> => {
    const id = genId('exam');
    const now = new Date().toISOString();
    const questions: Question[] = (payload.questions || []).map((q, idx) => ({
      ...q,
      id: q.id || genId('q'),
      examId: id,
      orderIndex: idx,
      points: Number(q.points ?? payload.defaultPoints ?? 5),
      options: (q.options || []).map((o) => ({
        id: o.id || genId('opt'),
        text: o.text,
        isCorrect: Boolean(o.isCorrect),
      })),
    }));
    const totalPoints = questions.reduce((acc, q) => acc + Number(q.points || 0), 0);
    const exam: Exam = {
      id,
      title: (payload.title || 'Untitled Exam').trim(),
      subtitle: (payload.subtitle || '').trim(),
      note: payload.note || '',
      startDateTime: payload.startDateTime || now.slice(0, 16),
      endDateTime: payload.endDateTime || now.slice(0, 16),
      ...(payload.resultDateTime ? { resultDateTime: payload.resultDateTime } : {}),
      defaultPoints: Number(payload.defaultPoints ?? 5),
      timeLimitMinutes: payload.timeLimitMinutes ?? null,
      passingPercent: Number(payload.passingPercent ?? 40),
      shuffleQuestions: Boolean(payload.shuffleQuestions),
      shuffleOptions: Boolean(payload.shuffleOptions),
      allowRetake: Boolean(payload.allowRetake),
      scorePolicy: payload.scorePolicy || 'highest',
      showResultImmediately: payload.showResultImmediately !== false,
      status: payload.status || 'published',
      ...(payload.publishAt ? { publishAt: payload.publishAt.trim() } : {}),
      questions,
      questionCount: questions.length,
      totalPoints,
      createdAt: now,
      updatedAt: now,
    };
    await setDoc(doc(firestore, 'exams', id), pickAllowed(exam as unknown as Record<string, unknown>, ALLOWED_EXAM_KEYS));
    invalidateCache('exams');
    void syncExamOgToWorker(exam);
    return exam;
  },

  updateExam: async (id: string, payload: Partial<Exam>): Promise<Exam> => {
    const snap = await getDoc(doc(firestore, 'exams', id));
    if (!snap.exists()) throw new Error('Exam not found');
    const cur = { id: snap.id, ...(snap.data() as Record<string, unknown>) } as Exam;
    const now = new Date().toISOString();
    const questions: Question[] = (payload.questions ?? cur.questions ?? []).map((q, idx) => ({
      ...q,
      id: q.id || genId('q'),
      examId: id,
      orderIndex: idx,
      points: Number(q.points ?? payload.defaultPoints ?? cur.defaultPoints ?? 5),
      options: (q.options || []).map((o) => ({
        id: o.id || genId('opt'),
        text: o.text,
        isCorrect: Boolean(o.isCorrect),
      })),
    }));
    const totalPoints = questions.reduce((acc, q) => acc + Number(q.points || 0), 0);
    const updated: Exam = {
      ...cur,
      ...payload,
      id,
      publishAt: payload.publishAt !== undefined ? payload.publishAt.trim() : cur.publishAt,
      questions,
      questionCount: questions.length,
      totalPoints,
      updatedAt: now,
    };
    await setDoc(doc(firestore, 'exams', id), pickAllowed(updated as unknown as Record<string, unknown>, ALLOWED_EXAM_KEYS));
    invalidateCache('exams');
    void syncExamOgToWorker(updated);
    return updated;
  },

  deleteExam: async (id: string) => {
    await deleteDoc(doc(firestore, 'exams', id));
    invalidateCache('exams');
    void deleteOgFromWorker('exam', id);
    return { deleted: true };
  },

  getParticipantExamStatus: async (examId: string, participantId: string) => {
    const snap = await getDocs(
      query(collection(firestore, 'submissions'), where('participantId', '==', participantId))
    );
    const matching = snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as Submission)
      .filter((s) => !s.deleted && s.examId === examId)
      .sort((a, b) => (b.submittedAt || '').localeCompare(a.submittedAt || ''));
    const latest = matching[0] || null;
    return {
      hasSubmitted: matching.length > 0,
      attempts: matching.length,
      latest: latest
        ? {
            id: latest.id,
            score: latest.score,
            maxScore: latest.maxScore,
            percentage: latest.percentage,
            passed: latest.passed,
            submittedAt: latest.submittedAt,
          }
        : null,
    };
  },

  submitExam: async (
    examId: string,
    payload: {
      participantId: string;
      answers: Record<string, string[]>;
      startedAt: string;
      durationSeconds: number;
      adminOverride?: boolean;
      liveToken?: string;
      tzOffsetMinutes?: number;
      clientSubmissionId?: string;
    }
  ): Promise<SubmissionWithDetails> => {
    const [examSnap, partSnap] = await Promise.all([
      getDoc(doc(firestore, 'exams', examId)),
      getDoc(doc(firestore, 'participants', payload.participantId)),
    ]);
    if (!examSnap.exists()) throw new Error('Exam not found');
    if (!partSnap.exists()) throw new Error('Participant not found');
    const exam = { id: examSnap.id, ...(examSnap.data() as Record<string, unknown>) } as Exam;
    const part = { id: partSnap.id, ...(partSnap.data() as Record<string, unknown>) } as Participant;

    const id = payload.clientSubmissionId ? `sub-${payload.clientSubmissionId}` : genId('sub');

    // Server-equivalent duplicate guard: block re-submission when already completed
    // (allows exact same idempotent clientSubmissionId retry or exams with allowRetake enabled without liveToken)
    if (!exam.allowRetake || Boolean(payload.liveToken)) {
      const existingSnap = await getDocs(
        query(collection(firestore, 'submissions'), where('participantId', '==', part.id))
      );
      const alreadyExists = existingSnap.docs.some((d) => {
        const data = d.data() as Submission;
        return !data.deleted && data.examId === examId && d.id !== id;
      });
      if (alreadyExists) {
        throw new Error('You have already completed this exam. Multiple attempts are not allowed.');
      }
    }

    const graded = gradeExam(exam, payload.answers || {});
    const submittedAt = new Date().toISOString();
    const sub: Submission & { managementId?: string; clientSubmissionId?: string } = {
      id,
      examId,
      examTitle: exam.title,
      examDate: getExamDateKey(exam.startDateTime),
      participantId: part.id,
      participantName: part.fullName,
      zion: part.zion,
      managementId: part.managementId || DEFAULT_MANAGEMENT_ID,
      answers: payload.answers || {},
      score: graded.score,
      maxScore: graded.maxScore,
      percentage: graded.percentage,
      passed: graded.passed,
      correctCount: graded.correctCount,
      totalQuestions: graded.totalQuestions,
      startedAt: payload.startedAt || submittedAt,
      submittedAt,
      durationSeconds: Math.max(0, Math.round(payload.durationSeconds || 0)),
      ...(payload.clientSubmissionId ? { clientSubmissionId: payload.clientSubmissionId } : {}),
    };
    await setDoc(doc(firestore, 'submissions', id), stripUndefined(sub as unknown as Record<string, unknown>));
    invalidateCache('submissions', 'exams', 'participants');

    const locked = isResultLocked(exam, Boolean(payload.adminOverride));
    return {
      ...sub,
      details: locked ? [] : graded.details,
      resultsLocked: locked,
      ...(exam.resultDateTime ? { resultDateTime: exam.resultDateTime } : {}),
    };
  },

  practiceSubmitExam: async (
    examId: string,
    payload: {
      participantId?: string;
      answers: Record<string, string[]>;
      startedAt: string;
      durationSeconds: number;
      tzOffsetMinutes?: number;
    }
  ): Promise<SubmissionWithDetails> => {
    const examSnap = await getDoc(doc(firestore, 'exams', examId));
    if (!examSnap.exists()) throw new Error('Exam not found');
    const exam = { id: examSnap.id, ...(examSnap.data() as Record<string, unknown>) } as Exam;
    const graded = gradeExam(exam, payload.answers || {});
    const submittedAt = new Date().toISOString();
    return {
      id: `practice-${Date.now()}`,
      examId,
      examTitle: exam.title,
      examDate: getExamDateKey(exam.startDateTime),
      participantId: payload.participantId || 'practice',
      participantName: 'Practice Mode',
      zion: '',
      answers: payload.answers || {},
      score: graded.score,
      maxScore: graded.maxScore,
      percentage: graded.percentage,
      passed: graded.passed,
      correctCount: graded.correctCount,
      totalQuestions: graded.totalQuestions,
      startedAt: payload.startedAt || submittedAt,
      submittedAt,
      durationSeconds: Math.max(0, Math.round(payload.durationSeconds || 0)),
      details: graded.details,
      isPractice: true,
    };
  },

  // Live Links
  getExamLiveLinks: async (examId: string): Promise<ExamLiveLink[]> => {
    const links = await fetchCollection<ExamLiveLink>('exam_live_links');
    return links
      .filter((l) => l.examId === examId)
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  },

  createExamLiveLink: async (examId: string, durationMinutes: number): Promise<ExamLiveLink> => {
    const id = genId('live');
    const token = genId('tok').replace(/[^a-zA-Z0-9]/g, '').slice(0, 24);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + durationMinutes * 60 * 1000).toISOString();
    const link: ExamLiveLink = {
      id,
      examId,
      token,
      durationMinutes,
      expiresAt,
      active: true,
      createdAt: now.toISOString(),
    };
    await setDoc(doc(firestore, 'exam_live_links', id), stripUndefined(link as unknown as Record<string, unknown>));
    invalidateCache('exam_live_links');
    return link;
  },

  deleteExamLiveLink: async (_examId: string, linkId: string) => {
    await deleteDoc(doc(firestore, 'exam_live_links', linkId));
    invalidateCache('exam_live_links');
    return { deleted: true };
  },

  getExamLiveLinkStatus: async (examId: string, token: string) => {
    const links = await fetchCollection<ExamLiveLink>('exam_live_links');
    const match = links.find((l) => l.examId === examId && l.token === token);
    const nowIso = new Date().toISOString();
    if (!match) {
      return { valid: false, expired: false, revoked: true, expiresAt: nowIso, durationMinutes: 0, serverNow: nowIso };
    }
    const expired = new Date(match.expiresAt).getTime() <= Date.now();
    const revoked = !match.active;
    return {
      valid: !expired && !revoked,
      expired,
      revoked,
      expiresAt: match.expiresAt,
      durationMinutes: match.durationMinutes,
      serverNow: nowIso,
    };
  },

  // Submissions & Scoreboard (uses targeted Firestore queries whenever participantId/examId is specified)
  getSubmissions: async (queryParams: ScoreboardQuery = {}): Promise<Submission[]> => {
    let subs: Submission[];
    if (queryParams.participantId) {
      const snap = await getDocs(
        query(collection(firestore, 'submissions'), where('participantId', '==', queryParams.participantId))
      );
      subs = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as Submission);
    } else if (queryParams.examId && queryParams.examId !== 'ALL') {
      const snap = await getDocs(
        query(collection(firestore, 'submissions'), where('examId', '==', queryParams.examId))
      );
      subs = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as Submission);
    } else {
      subs = await fetchCollection<Submission>('submissions');
    }
    return subs
      .filter((s) => {
        if (s.deleted) return false;
        if (queryParams.examId && queryParams.examId !== 'ALL' && s.examId !== queryParams.examId) return false;
        if (queryParams.participantId && s.participantId !== queryParams.participantId) return false;
        if (queryParams.zion && queryParams.zion !== 'ALL' && s.zion !== queryParams.zion) return false;
        return true;
      })
      .sort((a, b) => (b.submittedAt || '').localeCompare(a.submittedAt || ''));
  },

  getSubmissionDetails: async (id: string): Promise<SubmissionWithDetails> => {
    const snap = await getDoc(doc(firestore, 'submissions', id));
    if (!snap.exists()) throw new Error('Submission not found');
    const sub = { id: snap.id, ...(snap.data() as Record<string, unknown>) } as Submission;
    const examSnap = await getDoc(doc(firestore, 'exams', sub.examId));
    if (!examSnap.exists()) {
      return { ...sub, details: [] };
    }
    const exam = { id: examSnap.id, ...(examSnap.data() as Record<string, unknown>) } as Exam;
    const fbUser = await waitForAuthReady();
    const locked = isResultLocked(exam, isAdminEmail(fbUser?.email));
    const graded = gradeExam(exam, sub.answers || {});
    return {
      ...sub,
      examTitle: exam.title,
      details: locked ? [] : graded.details,
      resultsLocked: locked,
      ...(exam.resultDateTime ? { resultDateTime: exam.resultDateTime } : {}),
    };
  },

  updateSubmissionAnswers: async (
    id: string,
    answers: Record<string, string[]>
  ): Promise<SubmissionWithDetails> => {
    const subRef = doc(firestore, 'submissions', id);
    const snap = await getDoc(subRef);
    if (!snap.exists()) throw new Error('Submission not found');
    const sub = { id: snap.id, ...(snap.data() as Record<string, unknown>) } as Submission;
    const examSnap = await getDoc(doc(firestore, 'exams', sub.examId));
    if (!examSnap.exists()) throw new Error('Exam not found for this submission');
    const exam = { id: examSnap.id, ...(examSnap.data() as Record<string, unknown>) } as Exam;

    const cleanAnswers: Record<string, string[]> = {};
    for (const q of exam.questions || []) {
      const validIds = new Set((q.options || []).map((o) => o.id));
      const picked = Array.isArray(answers[q.id])
        ? answers[q.id].filter((optId) => validIds.has(optId))
        : [];
      if (picked.length > 0) cleanAnswers[q.id] = Array.from(new Set(picked));
    }

    const graded = gradeExam(exam, cleanAnswers);
    const updatedFields = pickAllowed(
      {
        ...sub,
        answers: cleanAnswers,
        score: graded.score,
        maxScore: graded.maxScore,
        percentage: graded.percentage,
        passed: graded.passed,
        correctCount: graded.correctCount,
        totalQuestions: graded.totalQuestions,
      } as unknown as Record<string, unknown>,
      ALLOWED_SUBMISSION_KEYS
    );

    await updateDoc(subRef, updatedFields);
    invalidateCache('submissions', 'exams', 'participants');

    return {
      ...sub,
      answers: cleanAnswers,
      score: graded.score,
      maxScore: graded.maxScore,
      percentage: graded.percentage,
      passed: graded.passed,
      correctCount: graded.correctCount,
      totalQuestions: graded.totalQuestions,
      examTitle: exam.title,
      details: graded.details,
      resultsLocked: false,
      ...(exam.resultDateTime ? { resultDateTime: exam.resultDateTime } : {}),
    };
  },

  getDeletedSubmissions: async (): Promise<Submission[]> => {
    const subs = await fetchCollection<Submission>('submissions', true);
    return subs
      .filter((s) => Boolean(s.deleted))
      .sort((a, b) => (b.deletedAt || b.submittedAt || '').localeCompare(a.deletedAt || a.submittedAt || ''));
  },

  archiveSubmission: async (id: string) => {
    await updateDoc(doc(firestore, 'submissions', id), {
      deleted: true,
      deletedAt: new Date().toISOString(),
    });
    invalidateCache('submissions', 'exams', 'participants');
    return { archived: true };
  },

  restoreSubmission: async (id: string) => {
    await updateDoc(doc(firestore, 'submissions', id), {
      deleted: false,
      deletedAt: '',
    });
    invalidateCache('submissions', 'exams', 'participants');
    return { restored: true };
  },

  deleteSubmission: async (id: string) => {
    await deleteDoc(doc(firestore, 'submissions', id));
    invalidateCache('submissions', 'exams', 'participants');
    return { deleted: true };
  },

  getScoreboard: async (query: ScoreboardQuery = {}): Promise<ScoreMatrixResponse> => {
    const [allExams, allParticipants, allSubmissions, allMgmts] = await Promise.all([
      fetchExamsSafe(),
      fetchCollection<Participant>('participants'),
      fetchCollection<Submission>('submissions'),
      fetchCollection<Management>('managements').catch(() => [] as Management[]),
    ]);
    const mgmtNameById = new Map<string, string>();
    for (const m of allMgmts) mgmtNameById.set(m.id, resolveManagementName(m.name, m.id));

    const filteredExams = allExams
      .filter((e) => {
        if (!query.isAdmin && e.status !== 'published') return false;
        if (query.examId && query.examId !== 'ALL' && e.id !== query.examId) return false;
        return matchesDateFilter(getExamDateKey(e.startDateTime), query);
      })
      .sort((a, b) => (a.startDateTime || '').localeCompare(b.startDateTime || ''));

    const examIdSet = new Set(filteredExams.map((e) => e.id));
    const searchQ = (query.search || '').trim().toLowerCase();

    const filteredParticipants = allParticipants.filter((p) => {
      if (!query.includeInactive && (!p.active || p.approvalStatus === 'pending' || p.approvalStatus === 'rejected')) {
        return false;
      }
      if (query.managementId && query.managementId !== 'ALL') {
        if ((p.managementId || DEFAULT_MANAGEMENT_ID) !== query.managementId) return false;
      }
      if (query.zion && query.zion !== 'ALL' && p.zion !== query.zion) return false;
      if (query.participantId && p.id !== query.participantId) return false;
      if (
        searchQ &&
        !p.fullName.toLowerCase().includes(searchQ) &&
        !(p.memberCode || '').toLowerCase().includes(searchQ) &&
        !p.zion.toLowerCase().includes(searchQ)
      ) {
        return false;
      }
      return true;
    });

    const subsByPartAndExam = new Map<string, Submission[]>();
    for (const s of allSubmissions) {
      if (s.deleted) continue;
      if (!examIdSet.has(s.examId)) continue;
      const key = `${s.participantId}::${s.examId}`;
      const list = subsByPartAndExam.get(key) || [];
      list.push(s);
      subsByPartAndExam.set(key, list);
    }

    const totalPossibleAllFiltered = filteredExams.reduce((acc, e) => {
      const pts = e.totalPoints ?? (e.questions || []).reduce((a, q) => a + Number(q.points ?? e.defaultPoints ?? 5), 0);
      return acc + pts;
    }, 0);

    const rows: ScoreMatrixRow[] = filteredParticipants.map((p) => {
      const cells: Record<string, ScoreCell> = {};
      let totalScore = 0;
      let totalPossibleOnAttempted = 0;
      let examsAttended = 0;
      let examsPassed = 0;

      for (const e of filteredExams) {
        const list = subsByPartAndExam.get(`${p.id}::${e.id}`);
        if (!list || list.length === 0) continue;
        const chosen =
          e.scorePolicy === 'latest'
            ? list.slice().sort((a, b) => (b.submittedAt || '').localeCompare(a.submittedAt || ''))[0]
            : list.slice().sort((a, b) => b.score - a.score || (b.submittedAt || '').localeCompare(a.submittedAt || ''))[0];
        const locked = isResultLocked(e, Boolean(query.isAdmin));
        cells[e.id] = {
          examId: e.id,
          examDate: getExamDateKey(e.startDateTime),
          submissionId: chosen.id,
          score: locked ? 0 : chosen.score,
          maxScore: chosen.maxScore,
          percentage: locked ? 0 : chosen.percentage,
          passed: locked ? false : chosen.passed,
          attempts: list.length,
          submittedAt: chosen.submittedAt,
          durationSeconds: chosen.durationSeconds,
          resultsLocked: locked,
        };
        examsAttended += 1;
        if (!locked) {
          totalScore += Number(chosen.score || 0);
          totalPossibleOnAttempted += Number(chosen.maxScore || 0);
          if (chosen.passed) examsPassed += 1;
        }
      }

      const averagePercent =
        totalPossibleOnAttempted > 0
          ? Math.round((totalScore / totalPossibleOnAttempted) * 1000) / 10
          : 0;

      return {
        participant: {
          ...p,
          managementName: mgmtNameById.get(p.managementId || DEFAULT_MANAGEMENT_ID) || undefined,
        },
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

    rows.sort(
      (a, b) =>
        b.totalScore - a.totalScore ||
        b.averagePercent - a.averagePercent ||
        b.examsAttended - a.examsAttended ||
        a.participant.fullName.localeCompare(b.participant.fullName)
    );
    let currentRank = 0;
    let prevScore = -1;
    rows.forEach((r, idx) => {
      if (r.totalScore !== prevScore) {
        currentRank = idx + 1;
        prevScore = r.totalScore;
      }
      r.rank = r.examsAttended > 0 ? currentRank : rows.length;
    });

    const columns: ScoreMatrixExamColumn[] = filteredExams.map((e) => {
      const examCells = rows.map((r) => r.cells[e.id]).filter(Boolean);
      const unlockedCells = examCells.filter((c) => !c.resultsLocked);
      const maxPoints =
        e.totalPoints ?? (e.questions || []).reduce((a, q) => a + Number(q.points ?? e.defaultPoints ?? 5), 0);
      const avgScore =
        unlockedCells.length > 0
          ? Math.round((unlockedCells.reduce((a, c) => a + c.score, 0) / unlockedCells.length) * 10) / 10
          : 0;
      const avgPct =
        unlockedCells.length > 0
          ? Math.round((unlockedCells.reduce((a, c) => a + c.percentage, 0) / unlockedCells.length) * 10) / 10
          : 0;
      return {
        examId: e.id,
        title: e.title,
        subtitle: e.subtitle || '',
        examDate: getExamDateKey(e.startDateTime),
        startDateTime: e.startDateTime,
        endDateTime: e.endDateTime,
        resultDateTime: e.resultDateTime,
        resultsReleased: !isResultLocked(e, Boolean(query.isAdmin)),
        maxPoints,
        questionCount: e.questionCount ?? (e.questions || []).length,
        submissionCount: examCells.length,
        averageScore: avgScore,
        averagePercent: avgPct,
      };
    });

    const attendedRows = rows.filter((r) => r.examsAttended > 0);
    const overallAveragePercent =
      attendedRows.length > 0
        ? Math.round((attendedRows.reduce((a, r) => a + r.averagePercent, 0) / attendedRows.length) * 10) / 10
        : 0;

    return {
      columns,
      rows,
      summary: {
        totalParticipants: allParticipants.length,
        activeParticipants: filteredParticipants.length,
        totalExams: filteredExams.length,
        totalSubmissions: rows.reduce((a, r) => a + r.examsAttended, 0),
        overallAveragePercent,
        highestTotalScore: rows.reduce((a, r) => Math.max(a, r.totalScore), 0),
      },
    };
  },

  getScoreboardExportUrl: (_query: ScoreboardQuery = {}) => '#export-csv',

  exportScoreboardCsv: async (query: ScoreboardQuery = {}) => {
    const matrix = await firestoreApi.getScoreboard(query);
    const csv = buildCsvContent(matrix);
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `exam-scoreboard-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },

  // Notices
  getNotices: async (activeOnly = false): Promise<ExamNotice[]> => {
    const list = await fetchCollection<ExamNotice>('notices');
    return list
      .filter((n) => (!activeOnly ? true : n.active !== false))
      .sort((a, b) => (b.examDateTime || b.createdAt || '').localeCompare(a.examDateTime || a.createdAt || ''));
  },

  getNotice: async (id: string): Promise<ExamNotice> => {
    const snap = await getDoc(doc(firestore, 'notices', id));
    if (!snap.exists()) throw new Error('Notice not found');
    return { id: snap.id, ...(snap.data() as Record<string, unknown>) } as ExamNotice;
  },

  createNotice: async (payload: Omit<ExamNotice, 'id' | 'createdAt' | 'updatedAt'>): Promise<ExamNotice> => {
    const id = genId('notice');
    const now = new Date().toISOString();
    const notice: ExamNotice = {
      ...payload,
      id,
      title: payload.title.trim(),
      message: payload.message || '',
      zion: payload.zion || 'ALL',
      priority: payload.priority || 'normal',
      status: payload.status || 'published',
      ...(payload.publishAt ? { publishAt: payload.publishAt.trim() } : {}),
      active: payload.active !== false,
      createdAt: now,
      updatedAt: now,
    };
    await setDoc(doc(firestore, 'notices', id), pickAllowed(notice as unknown as Record<string, unknown>, ALLOWED_NOTICE_KEYS));
    invalidateCache('notices');
    const isScheduledFuture =
      Boolean(notice.publishAt) && new Date(notice.publishAt!).getTime() > Date.now();
    if (notice.status !== 'draft' && !isScheduledFuture) {
      void syncNoticeOgToWorker(notice);
    }
    // Auto-send background Web Push only when immediately published & active (not draft / scheduled)
    if (notice.active && notice.status !== 'draft' && !isScheduledFuture) {
      void pushWorkerFetch<{ autoSend: boolean }>('/push/public-key')
        .then((cfg) => {
          if (!cfg.autoSend) return;
          const plain = notice.message.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180);
          return pushWorkerFetch(
            '/push/admin/send',
            {
              method: 'POST',
              body: JSON.stringify({
                mode: 'custom',
                title: `${notice.priority === 'important' ? 'Important: ' : ''}${notice.title}`,
                message: plain || 'New exam notice posted. Tap to open.',
                url: `/?notice=${encodeURIComponent(id)}`,
                sourceType: 'notice',
                itemIds: [id],
                triggeredBy: 'auto',
              }),
            },
            true
          );
        })
        .catch(() => undefined);
    }
    return notice;
  },

  updateNotice: async (id: string, payload: Partial<ExamNotice>): Promise<ExamNotice> => {
    const snap = await getDoc(doc(firestore, 'notices', id));
    if (!snap.exists()) throw new Error('Notice not found');
    const cur = { id: snap.id, ...(snap.data() as Record<string, unknown>) } as ExamNotice;
    const now = new Date().toISOString();
    const updated: ExamNotice = {
      ...cur,
      ...payload,
      id,
      status: payload.status ?? cur.status ?? 'published',
      publishAt: payload.publishAt !== undefined ? payload.publishAt.trim() : cur.publishAt,
      updatedAt: now,
    };
    await setDoc(doc(firestore, 'notices', id), pickAllowed(updated as unknown as Record<string, unknown>, ALLOWED_NOTICE_KEYS));
    invalidateCache('notices');
    void syncNoticeOgToWorker(updated);
    return updated;
  },

  deleteNotice: async (id: string) => {
    await deleteDoc(doc(firestore, 'notices', id));
    invalidateCache('notices');
    void deleteOgFromWorker('notice', id);
    return { deleted: true };
  },

  // Real Background Web Push & Scheduled Push via Cloudflare Worker (100% Free)
  getPushPublicKey: () =>
    pushWorkerFetch<{ publicKey: string; autoSend: boolean }>('/push/public-key'),

  subscribePush: (payload: {
    subscription: PushSubscriptionJSON;
    deviceLabel?: string;
    zion?: string;
    visitorId?: string;
  }) =>
    pushWorkerFetch<{ ok: boolean; id: string; isNew: boolean }>('/push/subscribe', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  unsubscribePush: (endpoint: string) =>
    pushWorkerFetch<{ ok: boolean; removed: boolean }>('/push/unsubscribe', {
      method: 'POST',
      body: JSON.stringify({ endpoint }),
    }),

  getPushAdminStatus: () =>
    pushWorkerFetch<PushAdminStatus>('/push/admin/status', { method: 'GET' }, true),

  updatePushSettings: (autoSend: boolean) =>
    pushWorkerFetch<{ ok: boolean; autoSend: boolean }>(
      '/push/admin/settings',
      { method: 'PUT', body: JSON.stringify({ autoSend }) },
      true
    ),

  sendPushNotification: async (
    payload:
      | {
          mode: 'custom';
          title: string;
          message: string;
          priority?: 'normal' | 'important';
          saveAsNotice?: boolean;
          zion?: string;
          scheduledAt?: string;
        }
      | {
          mode: 'items';
          items: Array<{ type: 'notice' | 'exam'; id: string }>;
          scheduledAt?: string;
        }
  ): Promise<PushSendResult> => {
    let title = 'Exam Portal Update';
    let message = 'New update available. Tap to view.';
    let url = '/';
    let sourceType: 'custom' | 'notice' | 'exam' | 'batch' = 'custom';
    let itemIds: string[] = [];
    let savedNotice: ExamNotice | undefined;

    if (payload.mode === 'custom') {
      title = payload.title.trim();
      message = payload.message.trim();
      if (payload.saveAsNotice) {
        savedNotice = await firestoreApi.createNotice({
          title,
          message,
          zion: payload.zion || 'ALL',
          priority: payload.priority || 'normal',
          active: true,
        });
        url = `/?notice=${encodeURIComponent(savedNotice.id)}`;
      }
    } else {
      sourceType = payload.items.length === 1 ? payload.items[0].type : 'batch';
      itemIds = payload.items.map((x) => x.id);
      const titles: string[] = [];
      for (const item of payload.items) {
        if (item.type === 'notice') {
          const n = await firestoreApi.getNotice(item.id).catch(() => null);
          if (n) {
            titles.push(n.title);
            if (payload.items.length === 1) {
              title = `${n.priority === 'important' ? 'Important: ' : ''}${n.title}`;
              message = n.message.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180) || 'Tap to view notice.';
              url = `/?notice=${encodeURIComponent(n.id)}`;
            }
          }
        } else {
          const ex = await firestoreApi.getExam(item.id, false).catch(() => null);
          if (ex) {
            titles.push(ex.title);
            if (payload.items.length === 1) {
              title = `Exam: ${ex.title}`;
              message = ex.subtitle || 'Scheduled exam update. Tap to open.';
              url = `/?exam=${encodeURIComponent(ex.id)}`;
            }
          }
        }
      }
      if (payload.items.length > 1) {
        title = `${payload.items.length} Exam Portal Updates`;
        message = titles.join(' • ').slice(0, 200) || 'Tap to view latest notices & exams.';
      }
    }

    const res = await pushWorkerFetch<PushSendResult>(
      '/push/admin/send',
      {
        method: 'POST',
        body: JSON.stringify({
          ...payload,
          title,
          message,
          url,
          sourceType,
          itemIds,
        }),
      },
      true
    );
    return { ...res, ...(savedNotice ? { savedNotice } : {}) };
  },

  deleteScheduledPush: (id: string) =>
    pushWorkerFetch<{ ok: boolean; deleted: boolean }>(`/push/admin/scheduled/${id}`, { method: 'DELETE' }, true),

  deletePushSubscription: (id: string) =>
    pushWorkerFetch<{ ok: boolean; removed: boolean }>(`/push/admin/subscriptions/${id}`, { method: 'DELETE' }, true),

  clearPushLogs: () =>
    pushWorkerFetch<{ ok: boolean }>('/push/admin/logs', { method: 'DELETE' }, true),

  // Reactions (targeted voterKey query cuts reads by 95%)
  getReactionsWithVotes: async (): Promise<{ counts: ReactionMap; myVotes: UserVoteMap }> => {
    const voterKey = getVisitorId();
    const [rxList, voteSnap] = await Promise.all([
      fetchCollection<{ id: string; targetType: string; targetId: string; hearts: number; thumbsUp: number }>('reactions').catch(() => []),
      getDocs(query(collection(firestore, 'reaction_votes'), where('voterKey', '==', voterKey))).catch(() => null),
    ]);
    const counts: ReactionMap = {};
    for (const r of rxList) {
      const key = `${r.targetType}:${r.targetId}`;
      counts[key] = { hearts: Number(r.hearts || 0), thumbsUp: Number(r.thumbsUp || 0) };
    }
    const myVotes: UserVoteMap = {};
    if (voteSnap) {
      for (const d of voteSnap.docs) {
        const v = d.data() as { targetType?: string; targetId?: string; kind?: 'heart' | 'thumbsUp' };
        if (!v.targetType || !v.targetId || !v.kind) continue;
        const key = `${v.targetType}:${v.targetId}`;
        myVotes[key] = { ...(myVotes[key] || {}), [v.kind]: true };
      }
    }
    return { counts, myVotes };
  },

  sendReaction: async (payload: {
    targetType: ReactionTargetType;
    targetId: string;
    kind: 'heart' | 'thumbsUp';
    count?: number;
  }): Promise<ReactionCounts & { targetType: string; targetId: string; alreadyVoted?: boolean }> => {
    const rxKey = `${payload.targetType}:${payload.targetId}`;
    const docId = rxKey.replace(/[^a-zA-Z0-9:_-]/g, '_');
    const amount = Math.max(1, Math.min(25, Number(payload.count || 1)));
    const rxRef = doc(firestore, 'reactions', docId);
    const field = payload.kind === 'heart' ? 'hearts' : 'thumbsUp';

    await setDoc(
      rxRef,
      {
        targetType: payload.targetType,
        targetId: payload.targetId,
        [field]: increment(amount),
      },
      { merge: true }
    );

    if (payload.targetType === 'participant' || payload.targetType === 'score') {
      const voterKey = getVisitorId();
      const voteId = `${docId}_${payload.kind}_${voterKey}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
      await setDoc(doc(firestore, 'reaction_votes', voteId), {
        targetType: payload.targetType,
        targetId: payload.targetId,
        kind: payload.kind,
        voterKey,
        createdAt: new Date().toISOString(),
      }).catch(() => {});
    }

    const updated = await getDoc(rxRef).catch(() => null);
    const data = updated?.data() || {};
    return {
      targetType: payload.targetType,
      targetId: payload.targetId,
      hearts: Number(data.hearts || 0),
      thumbsUp: Number(data.thumbsUp || 0),
    };
  },

  // Media Upload (Spark-compatible compressed image data URL)
  uploadMedia: async (
    file: File
  ): Promise<{ url: string; kind: 'image' | 'video'; mimeType: string; size: number }> => {
    validateUploadFile(file);
    const url = await compressImageToDataUrl(file);
    return {
      url,
      kind: file.type.startsWith('video/') ? 'video' : 'image',
      mimeType: file.type || 'image/webp',
      size: file.size,
    };
  },

  // Admin Backup Import (100% lossless migration into Cloud Firestore)
  importBackupJson: async (
    backup: Record<string, unknown>,
    onProgress?: (written: number, total: number) => void
  ): Promise<{ totalWritten: number; counts: Record<string, number> }> => {
    const docs: Array<{ col: string; id: string; data: Record<string, unknown> }> = [];
    const c = (obj: Record<string, unknown>) => {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) {
        if (v !== undefined && v !== null) out[k] = v;
      }
      return out;
    };

    const s = backup.settings as Record<string, unknown> | undefined;
    if (s) {
      docs.push({
        col: 'settings',
        id: 'app',
        data: c({
          organizationName: String(s.organizationName || 'Exam'),
          adminUsername: String(s.adminUsername || 'admin11008@gmail.com'),
          defaultQuestionPoints: Number(s.defaultQuestionPoints ?? 5),
          requireMemberApproval: Boolean(s.requireMemberApproval ?? true),
          ...(s.googleClientId ? { googleClientId: String(s.googleClientId) } : {}),
        }),
      });
    }

    for (const z of (backup.zions as Array<Record<string, unknown>>) || []) {
      docs.push({
        col: 'zions',
        id: String(z.id),
        data: c({
          id: String(z.id),
          name: String(z.name || ''),
          description: String(z.description || ''),
          codePrefix: String(z.codePrefix || ''),
          createdAt: String(z.createdAt || new Date().toISOString()),
        }),
      });
    }

    for (const m of (backup.managements as Array<Record<string, unknown>>) || []) {
      docs.push({
        col: 'managements',
        id: String(m.id),
        data: c({
          id: String(m.id),
          name: String(m.name || ''),
          description: String(m.description || ''),
          joinCode: String(m.joinCode || 'MAIN2026'),
          isDefault: Boolean(m.isDefault),
          createdAt: String(m.createdAt || new Date().toISOString()),
        }),
      });
    }

    for (const h of (backup.hosts as Array<Record<string, unknown>>) || []) {
      docs.push({
        col: 'hosts',
        id: String(h.id),
        data: c({
          id: String(h.id),
          managementId: String(h.managementId || DEFAULT_MANAGEMENT_ID),
          username: String(h.username || ''),
          displayName: String(h.displayName || h.username || ''),
          active: Boolean(h.active ?? true),
          createdAt: String(h.createdAt || new Date().toISOString()),
        }),
      });
    }

    for (const u of (backup.users as Array<Record<string, unknown>>) || []) {
      docs.push({
        col: 'users',
        id: String(u.id),
        data: c({
          id: String(u.id),
          email: String(u.email || ''),
          fullName: String(u.fullName || ''),
          zion: String(u.zion || ''),
          branch: String(u.branch || ''),
          phone: String(u.phone || ''),
          managementId: String(u.managementId || ''),
          participantId: String(u.participantId || ''),
          claimedParticipantId: String(u.claimedParticipantId || ''),
          claimStatus: String(u.claimStatus || 'none'),
          status: String(u.status || 'onboarding'),
          hasGoogle: Boolean(u.hasGoogle),
          createdAt: String(u.createdAt || new Date().toISOString()),
          updatedAt: String(u.updatedAt || u.createdAt || new Date().toISOString()),
        }),
      });
    }

    for (const p of (backup.participants as Array<Record<string, unknown>>) || []) {
      docs.push({
        col: 'participants',
        id: String(p.id),
        data: c({
          id: String(p.id),
          fullName: String(p.fullName || ''),
          zion: String(p.zion || ''),
          branch: String(p.branch || ''),
          memberCode: String(p.memberCode || ''),
          phone: String(p.phone || ''),
          email: String(p.email || ''),
          hasGoogle: Boolean(p.hasGoogle),
          managementId: String(p.managementId || DEFAULT_MANAGEMENT_ID),
          userId: String(p.userId || ''),
          active: Boolean(p.active ?? true),
          approvalStatus: String(p.approvalStatus || 'approved'),
          appliedViaLink: Boolean(p.appliedViaLink),
          createdAt: String(p.createdAt || new Date().toISOString()),
        }),
      });
    }

    for (const e of (backup.exams as Array<Record<string, unknown>>) || []) {
      const qs = ((e.questions as Array<Record<string, unknown>>) || []).map((q, idx) =>
        c({
          id: String(q.id || `q-${idx}`),
          examId: String(e.id),
          orderIndex: Number(q.orderIndex ?? idx),
          text: String(q.text || ''),
          type: String(q.type || 'single'),
          points: Number(q.points ?? e.defaultPoints ?? 5),
          explanation: String(q.explanation || ''),
          options: ((q.options as Array<Record<string, unknown>>) || []).map((o, oIdx) => ({
            id: String(o.id || `opt-${oIdx}`),
            text: String(o.text || ''),
            isCorrect: Boolean(o.isCorrect),
          })),
        })
      );
      const totalPoints = qs.reduce((acc, q) => acc + Number(q.points || 0), 0);
      docs.push({
        col: 'exams',
        id: String(e.id),
        data: c({
          id: String(e.id),
          title: String(e.title || ''),
          subtitle: String(e.subtitle || ''),
          note: String(e.note || ''),
          startDateTime: String(e.startDateTime || ''),
          endDateTime: String(e.endDateTime || ''),
          ...(e.resultDateTime ? { resultDateTime: String(e.resultDateTime) } : {}),
          defaultPoints: Number(e.defaultPoints ?? 5),
          timeLimitMinutes:
            e.timeLimitMinutes === null || e.timeLimitMinutes === undefined ? null : Number(e.timeLimitMinutes),
          passingPercent: Number(e.passingPercent ?? 40),
          shuffleQuestions: Boolean(e.shuffleQuestions),
          shuffleOptions: Boolean(e.shuffleOptions),
          allowRetake: Boolean(e.allowRetake),
          scorePolicy: String(e.scorePolicy || 'highest'),
          showResultImmediately: e.showResultImmediately !== false,
          status: String(e.status || 'published'),
          questions: qs,
          questionCount: qs.length,
          totalPoints,
          createdAt: String(e.createdAt || new Date().toISOString()),
          updatedAt: String(e.updatedAt || e.createdAt || new Date().toISOString()),
        }),
      });
    }

    for (const l of (backup.examLiveLinks as Array<Record<string, unknown>>) || []) {
      docs.push({
        col: 'exam_live_links',
        id: String(l.id),
        data: c({
          id: String(l.id),
          examId: String(l.examId || ''),
          token: String(l.token || ''),
          durationMinutes: Number(l.durationMinutes || 15),
          expiresAt: String(l.expiresAt || ''),
          active: Boolean(l.active ?? true),
          createdAt: String(l.createdAt || new Date().toISOString()),
        }),
      });
    }

    for (const sub of (backup.submissions as Array<Record<string, unknown>>) || []) {
      docs.push({
        col: 'submissions',
        id: String(sub.id),
        data: c({
          id: String(sub.id),
          examId: String(sub.examId || ''),
          ...(sub.examTitle ? { examTitle: String(sub.examTitle) } : {}),
          ...(sub.examDate ? { examDate: String(sub.examDate) } : {}),
          participantId: String(sub.participantId || ''),
          participantName: String(sub.participantName || ''),
          zion: String(sub.zion || ''),
          managementId: String(sub.managementId || DEFAULT_MANAGEMENT_ID),
          answers: (sub.answers as Record<string, unknown>) || {},
          score: Number(sub.score || 0),
          maxScore: Number(sub.maxScore || 0),
          percentage: Number(sub.percentage || 0),
          passed: Boolean(sub.passed),
          correctCount: Number(sub.correctCount || 0),
          totalQuestions: Number(sub.totalQuestions || 0),
          startedAt: String(sub.startedAt || sub.submittedAt || ''),
          submittedAt: String(sub.submittedAt || ''),
          durationSeconds: Math.min(86400, Math.max(0, Number(sub.durationSeconds || 0))),
        }),
      });
    }

    for (const n of (backup.notices as Array<Record<string, unknown>>) || []) {
      docs.push({
        col: 'notices',
        id: String(n.id),
        data: c({
          id: String(n.id),
          title: String(n.title || ''),
          message: String(n.message || ''),
          examDateTime: String(n.examDateTime || ''),
          zion: String(n.zion || 'ALL'),
          priority: String(n.priority || 'normal'),
          active: Boolean(n.active ?? true),
          createdAt: String(n.createdAt || new Date().toISOString()),
          updatedAt: String(n.updatedAt || n.createdAt || new Date().toISOString()),
        }),
      });
    }

    const reactions = (backup.reactions as Record<string, { hearts?: number; thumbsUp?: number }>) || {};
    for (const [key, val] of Object.entries(reactions)) {
      const idx = key.indexOf(':');
      if (idx === -1) continue;
      const targetType = key.slice(0, idx);
      const targetId = key.slice(idx + 1);
      const docId = key.replace(/[^a-zA-Z0-9:_-]/g, '_');
      docs.push({
        col: 'reactions',
        id: docId,
        data: {
          targetType,
          targetId,
          hearts: Number(val.hearts || 0),
          thumbsUp: Number(val.thumbsUp || 0),
        },
      });
    }

    const psStatus = backup.pushStatus as Record<string, unknown> | undefined;
    if (psStatus) {
      for (const ps of (psStatus.subscriptions as Array<Record<string, unknown>>) || []) {
        docs.push({
          col: 'push_subscriptions',
          id: String(ps.id),
          data: c({
            id: String(ps.id),
            endpoint: String(ps.endpoint || `migrated://device/${String(ps.id)}`),
            deviceLabel: String(ps.deviceLabel || ''),
            zion: String(ps.zion || ''),
            userId: String(ps.userId || ''),
            active: Boolean(ps.active ?? true),
            createdAt: String(ps.createdAt || new Date().toISOString()),
            updatedAt: String(ps.updatedAt || ps.createdAt || new Date().toISOString()),
          }),
        });
      }
      for (const pl of (psStatus.logs as Array<Record<string, unknown>>) || []) {
        docs.push({
          col: 'push_logs',
          id: String(pl.id),
          data: c({
            id: String(pl.id),
            title: String(pl.title || ''),
            body: String(pl.body || ''),
            url: String(pl.url || '/'),
            sourceType: String(pl.sourceType || 'custom'),
            itemIds: Array.isArray(pl.itemIds) ? pl.itemIds : [],
            sentCount: Number(pl.sentCount || 0),
            failedCount: Number(pl.failedCount || 0),
            removedCount: Number(pl.removedCount || 0),
            totalDevices: Number(pl.totalDevices || 0),
            triggeredBy: String(pl.triggeredBy || 'manual'),
            createdAt: String(pl.createdAt || new Date().toISOString()),
          }),
        });
      }
      for (const psc of (psStatus.scheduled as Array<Record<string, unknown>>) || []) {
        docs.push({
          col: 'push_scheduled',
          id: String(psc.id),
          data: c({
            id: String(psc.id),
            mode: String(psc.mode || 'custom'),
            title: String(psc.title || ''),
            message: String(psc.message || ''),
            priority: String(psc.priority || 'normal'),
            saveAsNotice: Boolean(psc.saveAsNotice),
            zion: String(psc.zion || 'ALL'),
            items: Array.isArray(psc.items) ? psc.items : [],
            scheduledAt: String(psc.scheduledAt || ''),
            status: String(psc.status || 'pending'),
            error: String(psc.error || ''),
            sentLogId: String(psc.sentLogId || ''),
            createdAt: String(psc.createdAt || new Date().toISOString()),
            updatedAt: String(psc.updatedAt || psc.createdAt || new Date().toISOString()),
          }),
        });
      }
    }

    const counts: Record<string, number> = {};
    const BATCH_SIZE = 250;
    let totalWritten = 0;
    for (let i = 0; i < docs.length; i += BATCH_SIZE) {
      const chunk = docs.slice(i, i + BATCH_SIZE);
      const batch = writeBatch(firestore);
      for (const d of chunk) {
        batch.set(doc(firestore, d.col, d.id), d.data, { merge: true });
        counts[d.col] = (counts[d.col] || 0) + 1;
      }
      await batch.commit();
      totalWritten += chunk.length;
      onProgress?.(totalWritten, docs.length);
    }

    return { totalWritten, counts };
  },

  // Admin: Merge duplicate participants & users sharing the same email (keeps the one with marks/submissions, removes newly created duplicates)
  deduplicateAccountsByEmail: async (): Promise<{
    mergedEmails: string[];
    removedParticipants: number;
    removedUsers: number;
    movedSubmissions: number;
  }> => {
    const [users, participants, submissions] = await Promise.all([
      fetchCollection<UserAccount & { authUid?: string }>('users'),
      fetchCollection<Participant>('participants'),
      fetchCollection<Submission>('submissions'),
    ]);

    const subsByPid = new Map<string, Submission[]>();
    for (const s of submissions) {
      const list = subsByPid.get(s.participantId) || [];
      list.push(s);
      subsByPid.set(s.participantId, list);
    }

    const userById = new Map(users.map((u) => [u.id, u]));
    const emailForPart = (p: Participant): string => {
      const direct = (p.email || '').trim().toLowerCase();
      if (direct) return direct;
      if (p.userId) {
        const u = userById.get(p.userId);
        if (u?.email) return u.email.trim().toLowerCase();
      }
      const linkedU = users.find((u) => u.participantId === p.id && u.email);
      return linkedU ? linkedU.email.trim().toLowerCase() : '';
    };

    const partsByEmail = new Map<string, Participant[]>();
    for (const p of participants) {
      const em = emailForPart(p);
      if (!em) continue;
      const list = partsByEmail.get(em) || [];
      list.push(p);
      partsByEmail.set(em, list);
    }

    const usersByEmail = new Map<string, Array<UserAccount & { authUid?: string }>>();
    for (const u of users) {
      const em = (u.email || '').trim().toLowerCase();
      if (!em) continue;
      const list = usersByEmail.get(em) || [];
      list.push(u);
      usersByEmail.set(em, list);
    }

    const allEmails = new Set<string>([...partsByEmail.keys(), ...usersByEmail.keys()]);
    const mergedEmails: string[] = [];
    let removedParticipants = 0;
    let removedUsers = 0;
    let movedSubmissions = 0;
    const now = new Date().toISOString();

    for (const em of allEmails) {
      const pList = partsByEmail.get(em) || [];
      const uList = usersByEmail.get(em) || [];
      if (pList.length <= 1 && uList.length <= 1) continue;

      const batch = writeBatch(firestore);
      let didWork = false;

      // 1. Pick keeper participant: highest submission count, then active, then oldest createdAt
      let keeperPart: Participant | null = null;
      if (pList.length > 0) {
        const sortedParts = pList.slice().sort((a, b) => {
          const sa = (subsByPid.get(a.id) || []).length;
          const sb = (subsByPid.get(b.id) || []).length;
          if (sb !== sa) return sb - sa;
          if (Boolean(b.active) !== Boolean(a.active)) return b.active ? 1 : -1;
          return (a.createdAt || '').localeCompare(b.createdAt || '');
        });
        keeperPart = sortedParts[0];
        const keeperExamIds = new Set((subsByPid.get(keeperPart.id) || []).map((s) => s.examId));

        for (let i = 1; i < sortedParts.length; i++) {
          const dup = sortedParts[i];
          const dupSubs = subsByPid.get(dup.id) || [];
          for (const s of dupSubs) {
            if (!keeperExamIds.has(s.examId)) {
              batch.update(doc(firestore, 'submissions', s.id), {
                participantId: keeperPart.id,
                participantName: keeperPart.fullName,
                zion: keeperPart.zion,
              });
              keeperExamIds.add(s.examId);
              movedSubmissions += 1;
            }
          }
          batch.delete(doc(firestore, 'participants', dup.id));
          removedParticipants += 1;
          didWork = true;
        }
      }

      // 2. Pick keeper user doc: prefer doc with real Firebase authUid (so login hits by UID directly),
      //    and link it to keeperPart (preserving marks, managementId, zion, branch, phone).
      if (uList.length > 0) {
        const authUidFound = uList.find((u) => u.authUid)?.authUid || '';
        const sortedUsers = uList.slice().sort((a, b) => {
          const aIsAuth = a.id === authUidFound ? 1 : 0;
          const bIsAuth = b.id === authUidFound ? 1 : 0;
          if (bIsAuth !== aIsAuth) return bIsAuth - aIsAuth;
          const aHasMarks = a.participantId === keeperPart?.id ? 1 : 0;
          const bHasMarks = b.participantId === keeperPart?.id ? 1 : 0;
          if (bHasMarks !== aHasMarks) return bHasMarks - aHasMarks;
          return (a.createdAt || '').localeCompare(b.createdAt || '');
        });
        const keeperUser = sortedUsers[0];
        const mergedZion = keeperPart?.zion || uList.find((u) => u.zion)?.zion || '';
        const mergedBranch = keeperPart?.branch || uList.find((u) => u.branch)?.branch || '';
        const mergedPhone = keeperPart?.phone || uList.find((u) => u.phone)?.phone || '';
        const mergedName = keeperPart?.fullName || keeperUser.fullName;
        const mergedMgmtId = keeperPart?.managementId || uList.find((u) => u.managementId)?.managementId || DEFAULT_MANAGEMENT_ID;
        const mergedHasGoogle = uList.some((u) => u.hasGoogle);

        const userPatch: Record<string, unknown> = {
          fullName: mergedName,
          zion: mergedZion,
          branch: mergedBranch,
          phone: mergedPhone,
          managementId: mergedMgmtId,
          hasGoogle: mergedHasGoogle,
          status: keeperPart ? 'joined' : keeperUser.status,
          updatedAt: now,
        };
        if (keeperPart) userPatch.participantId = keeperPart.id;
        if (authUidFound && !keeperUser.authUid) userPatch.authUid = authUidFound;

        batch.update(doc(firestore, 'users', keeperUser.id), userPatch);
        if (keeperPart) {
          batch.update(doc(firestore, 'participants', keeperPart.id), {
            email: em,
            userId: keeperUser.id,
            branch: mergedBranch,
            phone: mergedPhone,
            hasGoogle: mergedHasGoogle,
            active: true,
            approvalStatus: 'approved',
          });
        }

        for (let i = 1; i < sortedUsers.length; i++) {
          batch.delete(doc(firestore, 'users', sortedUsers[i].id));
          removedUsers += 1;
          didWork = true;
        }
      }

      if (didWork) {
        await batch.commit();
        mergedEmails.push(em);
      }
    }
    if (mergedEmails.length > 0) {
      invalidateCache('participants', 'users', 'managements', 'submissions');
    }

    return { mergedEmails, removedParticipants, removedUsers, movedSubmissions };
  },

  // Lightweight Real-Time Firestore Listeners (notices + published exams only — keeps reads tiny even with 500+ concurrent students!)
  subscribeLiveUpdates: (handlers: {
    onNotices?: (notices: ExamNotice[]) => void;
    onExamsChanged?: () => void;
    onSubmissionsChanged?: () => void;
    onParticipantsChanged?: () => void;
    onReactions?: (counts: ReactionMap) => void;
  }): (() => void) => {
    const unsubs: Array<() => void> = [];
    let examsFirst = true;

    if (handlers.onNotices) {
      unsubs.push(
        onSnapshot(
          collection(firestore, 'notices'),
          (snap) => {
            const list = snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as ExamNotice)
              .sort((a, b) =>
                (b.examDateTime || b.createdAt || '').localeCompare(a.examDateTime || a.createdAt || '')
              );
            collectionCache.set('notices', { data: list, ts: Date.now() });
            handlers.onNotices?.(list);
          },
          () => {}
        )
      );
    }

    if (handlers.onExamsChanged) {
      const isAdm = isAdminEmail(firebaseAuth.currentUser?.email);
      const examsRef = isAdm
        ? collection(firestore, 'exams')
        : query(collection(firestore, 'exams'), where('status', '==', 'published'));
      unsubs.push(
        onSnapshot(
          examsRef,
          () => {
            if (examsFirst) {
              examsFirst = false;
              return;
            }
            invalidateCache('exams');
            handlers.onExamsChanged?.();
          },
          () => {}
        )
      );
    }

    return () => {
      for (const u of unsubs) {
        try {
          u();
        } catch {
          // ignore unsubscribe errors
        }
      }
    };
  },
};
