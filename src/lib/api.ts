import type {
  AppSettings,
  Exam,
  ExamLiveLink,
  ExamNotice,
  Participant,
  ReactionCounts,
  ReactionMap,
  ReactionTargetType,
  ScoreMatrixResponse,
  Submission,
  SubmissionWithDetails,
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

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const token = getAdminToken();
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { 'x-admin-token': token } : {}),
      ...(options?.headers || {}),
    },
    ...options,
  });
  if (!res.ok) {
    if (res.status === 401 && token && !url.includes('/api/admin/login')) {
      setAdminToken(null);
    }
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return res.json();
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
    const res = await request<{ ok: boolean; token: string; username: string }>('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    setAdminToken(res.token);
    return res;
  },
  adminLogout: () => {
    setAdminToken(null);
  },
  checkAdminSession: () => request<{ authenticated: boolean; username: string | null }>('/api/admin/session'),

  getSettings: () => request<AppSettings>('/api/settings'),
  updateSettings: (patch: Partial<AppSettings>) =>
    request<AppSettings>('/api/settings', { method: 'PUT', body: JSON.stringify(patch) }),

  getZions: () => request<ZionGroup[]>('/api/zions'),
  createZion: (payload: { name: string; description?: string; codePrefix?: string }) =>
    request<ZionGroup>('/api/zions', { method: 'POST', body: JSON.stringify(payload) }),
  deleteZion: (id: string) => request<{ deleted: boolean }>(`/api/zions/${id}`, { method: 'DELETE' }),

  getNextMemberId: (zion: string) =>
    request<{ prefix: string; memberCode: string }>(`/api/participants/next-id?zion=${encodeURIComponent(zion)}`),
  getParticipants: (activeOnly = false) =>
    request<Participant[]>(`/api/participants${activeOnly ? '?activeOnly=true' : ''}`),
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
  bulkCreateParticipants: (entries: Array<{ fullName: string; zion?: string; memberCode?: string; phone?: string }>, defaultZion: string) =>
    request<{ added: Participant[]; skipped: string[] }>('/api/participants/bulk', {
      method: 'POST',
      body: JSON.stringify({ entries, defaultZion }),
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
    }
  ) =>
    request<SubmissionWithDetails>(`/api/exams/${examId}/submit`, {
      method: 'POST',
      body: JSON.stringify(payload),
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
