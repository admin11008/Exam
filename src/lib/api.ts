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
  PushSendResult,
  ReactionCounts,
  ReactionMap,
  ReactionTargetType,
  ScoreMatrixResponse,
  StaffSession,
  Submission,
  SubmissionWithDetails,
  UnclaimedParticipantSummary,
  UserAccount,
  UserVoteMap,
  ZionGroup,
} from '../../shared/types';

const VISITOR_ID_KEY = 'exam_visitor_id';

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

const ADMIN_TOKEN_KEY = 'exam_admin_token';
const USER_TOKEN_KEY = 'exam_user_token';

export function getAdminToken(): string | null {
  try {
    return localStorage.getItem(ADMIN_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAdminToken(token: string | null) {
  try {
    if (token) {
      localStorage.setItem(ADMIN_TOKEN_KEY, token);
    } else {
      localStorage.removeItem(ADMIN_TOKEN_KEY);
    }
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
    if (token) {
      localStorage.setItem(USER_TOKEN_KEY, token);
    } else {
      localStorage.removeItem(USER_TOKEN_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

interface RequestOptions extends RequestInit {
  retries?: number;
  timeoutMs?: number;
}

function isTransientNetworkError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (err instanceof TypeError) return true; // Browser "Failed to fetch" / network drop
  const msg = err instanceof Error ? err.message : String(err);
  return /failed to fetch|networkerror|load failed|network request failed|timed out|abort/i.test(msg);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function request<T>(url: string, options?: RequestOptions): Promise<T> {
  const token = getAdminToken();
  const userToken = getUserToken();
  const method = (options?.method || 'GET').toUpperCase();
  const maxRetries = options?.retries ?? (method === 'GET' ? 2 : 0);
  const timeoutMs = options?.timeoutMs ?? 25000;

  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        ...options,
        signal: options?.signal ?? controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'x-admin-token': token } : {}),
          ...(userToken ? { 'x-user-token': userToken } : {}),
          ...(options?.headers || {}),
        },
      });
      window.clearTimeout(timer);

      if (!res.ok) {
        if (res.status === 401 && token && !url.includes('/api/admin/login')) {
          setAdminToken(null);
        }
        // Retry on transient server overload / gateway errors
        if ((res.status === 502 || res.status === 503 || res.status === 504 || res.status === 429) && attempt < maxRetries) {
          const retryAfterSec = Number(res.headers.get('Retry-After'));
          const baseDelay = Number.isFinite(retryAfterSec) && retryAfterSec > 0
            ? Math.min(retryAfterSec * 1000, 5000)
            : 400 * Math.pow(2, attempt);
          const jitter = Math.floor(Math.random() * 350);
          await sleep(baseDelay + jitter);
          continue;
        }
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Request failed (${res.status})`);
      }
      return res.json();
    } catch (err) {
      window.clearTimeout(timer);
      lastError = err;
      if (attempt < maxRetries && isTransientNetworkError(err)) {
        const baseDelay = 450 * Math.pow(2, attempt);
        const jitter = Math.floor(Math.random() * 400);
        await sleep(baseDelay + jitter);
        continue;
      }
      if (isTransientNetworkError(err)) {
        const isSubmit = url.includes('/submit');
        throw new Error(
          isSubmit
            ? 'Network connection is slow or temporarily unavailable. Please check your internet and tap Submit again — your answers are saved.'
            : 'Connection took too long or internet dropped. Please try again.'
        );
      }
      throw err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Unable to reach server right now. Please try again.');
}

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

function toQueryString(params: Record<string, string | boolean | undefined>) {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== '') {
      sp.set(k, String(v));
    }
  });
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export const api = {
  getHealth: () => request<{ ok: boolean; time: string; buildId?: string }>('/api/health'),
  adminLogin: async (username: string, password: string) => {
    const res = await request<{
      ok: boolean;
      token: string;
      username: string;
      role: 'admin' | 'host';
      managementId?: string | null;
      managementName?: string | null;
      displayName?: string | null;
    }>('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    setAdminToken(res.token);
    return res;
  },
  adminLogout: () => {
    setAdminToken(null);
  },
  checkAdminSession: () => request<StaffSession>('/api/admin/session'),

  // Member user auth (Signup, Login, Google, Onboarding, Join Code, Waiting)
  getAuthConfig: () => request<{ googleClientId: string | null }>('/api/auth/config'),
  userSignup: async (payload: { fullName: string; email: string; password: string }) => {
    const res = await request<{ ok: boolean; token: string; user: UserAccount }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setUserToken(res.token);
    return res;
  },
  userLogin: async (payload: { email: string; password: string }) => {
    const res = await request<{
      ok: boolean;
      token: string;
      adminToken?: string;
      isAdmin?: boolean;
      role?: 'admin' | 'host';
      user: UserAccount;
    }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
      retries: 2,
      timeoutMs: 25000,
    });
    setUserToken(res.token);
    if (res.adminToken) setAdminToken(res.adminToken);
    return res;
  },
  userFirebaseAuth: async (idToken: string, fullName?: string) => {
    const res = await request<{
      ok: boolean;
      token: string;
      adminToken?: string;
      isAdmin?: boolean;
      role?: 'admin' | 'host';
      user: UserAccount;
    }>('/api/auth/firebase', {
      method: 'POST',
      body: JSON.stringify({ idToken, ...(fullName ? { fullName } : {}) }),
      retries: 2,
      timeoutMs: 25000,
    });
    setUserToken(res.token);
    if (res.adminToken) setAdminToken(res.adminToken);
    return res;
  },
  userGoogleLogin: async (credential: string) => {
    const res = await request<{ ok: boolean; token: string; user: UserAccount }>('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ credential }),
    });
    setUserToken(res.token);
    return res;
  },
  userLogout: () => {
    setUserToken(null);
  },
  getCurrentUser: () => request<{ user: UserAccount }>('/api/auth/me'),
  submitOnboarding: (payload: { zion: string; branch: string; phone?: string }) =>
    request<{ user: UserAccount }>('/api/auth/onboarding', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  joinWithCode: (joinCode: string) =>
    request<{ ok: boolean; user: UserAccount; participant: Participant }>('/api/auth/join-code', {
      method: 'POST',
      body: JSON.stringify({ joinCode }),
    }),
  requestWaitForJoin: () =>
    request<{ ok: boolean; user: UserAccount }>('/api/auth/request-wait', { method: 'POST' }),
  updateUserProfile: (fullName: string) =>
    request<{ ok: boolean; user: UserAccount }>('/api/auth/profile', {
      method: 'PUT',
      body: JSON.stringify({ fullName }),
    }),
  getUnclaimedParticipants: () =>
    request<UnclaimedParticipantSummary[]>('/api/auth/unclaimed-participants'),
  claimParticipant: (participantId: string) =>
    request<{ ok: boolean; user: UserAccount }>('/api/auth/claim-participant', {
      method: 'POST',
      body: JSON.stringify({ participantId }),
    }),

  // Admin Name Claim approval requests
  getClaimRequests: () => request<UserAccount[]>('/api/admin/claim-requests'),
  approveClaimRequest: (userId: string) =>
    request<{ ok: boolean; mergedSubmissions: number; oldName: string; newName: string; user: UserAccount }>(
      `/api/admin/claim-requests/${userId}/approve`,
      { method: 'POST' }
    ),
  rejectClaimRequest: (userId: string) =>
    request<{ ok: boolean }>(`/api/admin/claim-requests/${userId}/reject`, { method: 'POST' }),
  getAllUsers: () => request<UserAccount[]>('/api/admin/users'),
  getOldStatus: () => request<OldStatusEntry[]>('/api/admin/old-status'),
  copyOldStatusToUser: (participantId: string, userId: string) =>
    request<{
      ok: boolean;
      oldName: string;
      targetName: string;
      totalOldSubs: number;
      copiedCount: number;
      skippedCount: number;
    }>(`/api/admin/old-status/${participantId}/copy-to-user`, {
      method: 'POST',
      body: JSON.stringify({ userId }),
    }),
  deleteOldStatus: (participantId: string) =>
    request<{ deleted: boolean; name?: string }>(`/api/admin/old-status/${participantId}`, {
      method: 'DELETE',
    }),
  linkParticipantToUser: (participantId: string, userId: string) =>
    request<{
      ok: boolean;
      oldName: string;
      newName: string;
      totalSubmissions: number;
      mergedFromPrev: number;
      user: UserAccount;
    }>(`/api/admin/participants/${participantId}/link-user`, {
      method: 'POST',
      body: JSON.stringify({ userId }),
    }),

  // Managements & Hosts
  getManagements: () => request<Management[]>('/api/managements'),
  createManagement: (payload: { name: string; description?: string; joinCode?: string }) =>
    request<Management>('/api/managements', { method: 'POST', body: JSON.stringify(payload) }),
  updateManagement: (id: string, payload: { name?: string; description?: string; joinCode?: string; regenerateCode?: boolean }) =>
    request<Management>(`/api/managements/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteManagement: (id: string) =>
    request<{ deleted: boolean }>(`/api/managements/${id}`, { method: 'DELETE' }),
  getManagementHosts: (managementId: string) =>
    request<HostAccount[]>(`/api/managements/${managementId}/hosts`),
  createManagementHost: (managementId: string, payload: { username: string; password: string; displayName?: string }) =>
    request<HostAccount>(`/api/managements/${managementId}/hosts`, { method: 'POST', body: JSON.stringify(payload) }),
  updateHost: (hostId: string, payload: { displayName?: string; active?: boolean; password?: string }) =>
    request<HostAccount>(`/api/hosts/${hostId}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteHost: (hostId: string) =>
    request<{ deleted: boolean }>(`/api/hosts/${hostId}`, { method: 'DELETE' }),

  // Admin Waiting for Join queue
  getWaitingUsers: () => request<UserAccount[]>('/api/admin/waiting-users'),
  assignWaitingUser: (userId: string, managementId: string) =>
    request<{ ok: boolean; user: UserAccount; participant: Participant }>(`/api/admin/waiting-users/${userId}/assign`, {
      method: 'POST',
      body: JSON.stringify({ managementId }),
    }),
  deleteWaitingUser: (userId: string) =>
    request<{ deleted: boolean }>(`/api/admin/waiting-users/${userId}`, { method: 'DELETE' }),

  getSettings: () => request<AppSettings>('/api/settings'),
  updateSettings: (patch: Partial<AppSettings>) =>
    request<AppSettings>('/api/settings', { method: 'PUT', body: JSON.stringify(patch) }),

  getZions: () => request<ZionGroup[]>('/api/zions'),
  createZion: (payload: { name: string; description?: string; codePrefix?: string }) =>
    request<ZionGroup>('/api/zions', { method: 'POST', body: JSON.stringify(payload) }),
  deleteZion: (id: string) => request<{ deleted: boolean }>(`/api/zions/${id}`, { method: 'DELETE' }),

  getNextMemberId: (zion: string) =>
    request<{ prefix: string; memberCode: string }>(`/api/participants/next-id?zion=${encodeURIComponent(zion)}`),
  getParticipants: (activeOnly = false, managementId?: string) => {
    const sp = new URLSearchParams();
    if (activeOnly) sp.set('activeOnly', 'true');
    if (managementId && managementId !== 'ALL') sp.set('managementId', managementId);
    const qs = sp.toString();
    return request<Participant[]>(`/api/participants${qs ? `?${qs}` : ''}`);
  },
  transferParticipant: (id: string, targetManagementId: string) =>
    request<{ ok: boolean; participant: Participant; movedSubmissions: number; targetManagement: Management }>(
      `/api/participants/${id}/transfer`,
      { method: 'POST', body: JSON.stringify({ targetManagementId }) }
    ),
  transferParticipantsBulk: (participantIds: string[], targetManagementId: string) =>
    request<{ ok: boolean; movedMembers: number; movedSubmissions: number; targetManagement: Management }>(
      '/api/participants/transfer-bulk',
      { method: 'POST', body: JSON.stringify({ participantIds, targetManagementId }) }
    ),
  createParticipant: (payload: Omit<Participant, 'id' | 'createdAt'>) =>
    request<Participant>('/api/participants', { method: 'POST', body: JSON.stringify(payload) }),
  applyAsMember: (payload: { fullName: string; zion: string; phone?: string }) =>
    request<{ participant: Participant; requireApproval: boolean }>('/api/participants/apply', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  approveParticipant: (id: string) =>
    request<Participant>(`/api/participants/${id}/approve`, { method: 'POST' }),
  rejectParticipant: (id: string) =>
    request<{ deleted: boolean }>(`/api/participants/${id}/reject`, { method: 'POST' }),
  approveAllParticipants: () =>
    request<{ approvedCount: number }>('/api/participants/approve-all', { method: 'POST' }),
  bulkCreateParticipants: (
    entries: Array<{ fullName: string; zion?: string; branch?: string; memberCode?: string; phone?: string }>,
    defaultZion: string,
    managementId?: string
  ) =>
    request<{ added: Participant[]; skipped: string[] }>('/api/participants/bulk', {
      method: 'POST',
      body: JSON.stringify({ entries, defaultZion, ...(managementId ? { managementId } : {}) }),
    }),
  updateParticipant: (id: string, payload: Partial<Participant>) =>
    request<Participant>(`/api/participants/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteParticipant: (id: string) => request<{ deleted: boolean }>(`/api/participants/${id}`, { method: 'DELETE' }),

  getExams: () => request<Exam[]>('/api/exams'),
  getExam: (id: string, forStudent = false) =>
    request<Exam>(`/api/exams/${id}${forStudent ? '?forStudent=true' : ''}`),
  createExam: (payload: Partial<Exam>) =>
    request<Exam>('/api/exams', { method: 'POST', body: JSON.stringify(payload) }),
  updateExam: (id: string, payload: Partial<Exam>) =>
    request<Exam>(`/api/exams/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteExam: (id: string) => request<{ deleted: boolean }>(`/api/exams/${id}`, { method: 'DELETE' }),

  getParticipantExamStatus: (examId: string, participantId: string) =>
    request<{
      hasSubmitted: boolean;
      attempts: number;
      latest: { id: string; score: number; maxScore: number; percentage: number; passed: boolean; submittedAt: string } | null;
    }>(`/api/exams/${examId}/participant-status/${participantId}`),

  submitExam: (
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
  ) =>
    request<SubmissionWithDetails>(`/api/exams/${examId}/submit`, {
      method: 'POST',
      body: JSON.stringify(payload),
      retries: 4,
      timeoutMs: 25000,
    }),

  getExamLiveLinks: (examId: string) =>
    request<ExamLiveLink[]>(`/api/exams/${examId}/live-links`),
  createExamLiveLink: (examId: string, durationMinutes: number) =>
    request<ExamLiveLink>(`/api/exams/${examId}/live-link`, {
      method: 'POST',
      body: JSON.stringify({ durationMinutes }),
    }),
  deleteExamLiveLink: (examId: string, linkId: string) =>
    request<{ deleted: boolean }>(`/api/exams/${examId}/live-links/${linkId}`, {
      method: 'DELETE',
    }),
  getExamLiveLinkStatus: (examId: string, token: string) =>
    request<{
      valid: boolean;
      expired: boolean;
      revoked: boolean;
      expiresAt: string;
      durationMinutes: number;
      serverNow: string;
    }>(`/api/exams/${examId}/live-link-status?token=${encodeURIComponent(token)}`),

  practiceSubmitExam: (
    examId: string,
    payload: {
      participantId?: string;
      answers: Record<string, string[]>;
      startedAt: string;
      durationSeconds: number;
      tzOffsetMinutes?: number;
    }
  ) =>
    request<SubmissionWithDetails>(`/api/exams/${examId}/practice-submit`, {
      method: 'POST',
      body: JSON.stringify(payload),
      retries: 3,
      timeoutMs: 20000,
    }),

  getSubmissions: (query: ScoreboardQuery = {}) =>
    request<Submission[]>(`/api/submissions${toQueryString(query as Record<string, string | boolean | undefined>)}`),
  getSubmissionDetails: (id: string) => request<SubmissionWithDetails>(`/api/submissions/${id}`),
  deleteSubmission: (id: string) => request<{ deleted: boolean }>(`/api/submissions/${id}`, { method: 'DELETE' }),

  getScoreboard: (query: ScoreboardQuery = {}) =>
    request<ScoreMatrixResponse>(`/api/scoreboard${toQueryString(query as Record<string, string | boolean | undefined>)}`),
  getScoreboardExportUrl: (query: ScoreboardQuery = {}) =>
    `/api/scoreboard/export${toQueryString(query as Record<string, string | boolean | undefined>)}`,

  getNotices: (activeOnly = false) =>
    request<ExamNotice[]>(`/api/notices${activeOnly ? '?activeOnly=true' : ''}`),
  getNotice: (id: string) => request<ExamNotice>(`/api/notices/${id}`),
  createNotice: (payload: Omit<ExamNotice, 'id' | 'createdAt' | 'updatedAt'>) =>
    request<ExamNotice>('/api/notices', { method: 'POST', body: JSON.stringify(payload) }),
  updateNotice: (id: string, payload: Partial<ExamNotice>) =>
    request<ExamNotice>(`/api/notices/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteNotice: (id: string) => request<{ deleted: boolean }>(`/api/notices/${id}`, { method: 'DELETE' }),

  // Web Push (VAPID) notifications
  getPushPublicKey: () => request<{ publicKey: string; autoSend: boolean }>('/api/push/public-key'),
  subscribePush: (payload: {
    subscription: PushSubscriptionJSON;
    deviceLabel?: string;
    zion?: string;
    visitorId?: string;
  }) =>
    request<{ ok: boolean; id: string; isNew: boolean }>('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  unsubscribePush: (endpoint: string) =>
    request<{ ok: boolean; removed: boolean }>('/api/push/unsubscribe', {
      method: 'POST',
      body: JSON.stringify({ endpoint }),
    }),
  getPushAdminStatus: () => request<PushAdminStatus>('/api/push/admin/status'),
  updatePushSettings: (autoSend: boolean) =>
    request<{ ok: boolean; autoSend: boolean }>('/api/push/admin/settings', {
      method: 'PUT',
      body: JSON.stringify({ autoSend }),
    }),
  sendPushNotification: (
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
  ) =>
    request<PushSendResult>('/api/push/admin/send', {
      method: 'POST',
      body: JSON.stringify(payload),
      timeoutMs: 60000,
    }),
  deleteScheduledPush: (id: string) =>
    request<{ ok: boolean; deleted: boolean }>(`/api/push/admin/scheduled/${id}`, {
      method: 'DELETE',
    }),
  deletePushSubscription: (id: string) =>
    request<{ ok: boolean; removed: boolean }>(`/api/push/admin/subscriptions/${id}`, {
      method: 'DELETE',
    }),
  clearPushLogs: () => request<{ ok: boolean }>('/api/push/admin/logs', { method: 'DELETE' }),

  getReactionsWithVotes: () =>
    request<{ counts: ReactionMap; myVotes: UserVoteMap }>(
      `/api/reactions?withVotes=1&voterKey=${encodeURIComponent(getVisitorId())}`
    ),
  sendReaction: (payload: {
    targetType: ReactionTargetType;
    targetId: string;
    kind: 'heart' | 'thumbsUp';
    count?: number;
  }) =>
    request<ReactionCounts & { targetType: string; targetId: string; alreadyVoted?: boolean }>('/api/reactions', {
      method: 'POST',
      body: JSON.stringify({ ...payload, voterKey: getVisitorId() }),
    }),

  uploadMedia: async (
    file: File
  ): Promise<{ url: string; kind: 'image' | 'video'; mimeType: string; size: number }> => {
    const token = getAdminToken();
    const res = await fetch('/api/media/upload', {
      method: 'POST',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        ...(token ? { 'x-admin-token': token } : {}),
      },
      body: file,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Upload failed (${res.status})`);
    }
    return res.json();
  },
};
