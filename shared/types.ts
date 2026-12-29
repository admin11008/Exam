export type QuestionType = 'single' | 'multiple' | 'boolean';
export type ExamStatus = 'draft' | 'published' | 'archived';
export type ScorePolicy = 'highest' | 'latest';
export type ApprovalStatus = 'approved' | 'pending' | 'rejected';

export interface QuestionOption {
  id: string;
  text: string;
  isCorrect: boolean;
}

export interface Question {
  id: string;
  examId?: string;
  orderIndex: number;
  text: string;
  type: QuestionType;
  points: number;
  explanation?: string;
  options: QuestionOption[];
}

export interface Exam {
  id: string;
  title: string;
  subtitle: string;
  note: string;
  startDateTime: string; // YYYY-MM-DDTHH:mm
  endDateTime: string;   // YYYY-MM-DDTHH:mm
  resultDateTime?: string; // YYYY-MM-DDTHH:mm (optional)
  defaultPoints: number;
  timeLimitMinutes: number | null;
  passingPercent: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  allowRetake: boolean;
  scorePolicy: ScorePolicy;
  showResultImmediately: boolean;
  status: ExamStatus;
  publishAt?: string; // YYYY-MM-DDTHH:mm (optional scheduled release from draft to members)
  createdAt: string;
  updatedAt: string;
  questions?: Question[];
  questionCount?: number;
  totalPoints?: number;
  submissionCount?: number;
}

export type StaffRole = 'admin' | 'host';
export type UserAccountStatus = 'onboarding' | 'waiting' | 'joined';

export interface Management {
  id: string;
  name: string;
  description?: string;
  joinCode: string;
  isDefault: boolean;
  memberCount?: number;
  oldStatusCount?: number;
  hostCount?: number;
  createdAt: string;
}

export interface HostAccount {
  id: string;
  managementId: string;
  username: string;
  displayName?: string;
  active: boolean;
  createdAt: string;
}

export interface UserAccount {
  id: string;
  email: string;
  fullName: string;
  zion: string;
  branch: string;
  phone?: string;
  managementId?: string;
  managementName?: string;
  participantId?: string;
  memberCode?: string;
  claimedParticipantId?: string;
  claimedParticipantName?: string;
  claimedParticipantZion?: string;
  claimedParticipantCode?: string;
  claimedParticipantSubmissions?: number;
  claimStatus?: 'none' | 'pending' | 'approved' | 'rejected';
  status: UserAccountStatus;
  hasGoogle: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StaffSession {
  authenticated: boolean;
  username: string | null;
  role: StaffRole | null;
  managementId?: string | null;
  managementName?: string | null;
  displayName?: string | null;
}

export interface UnclaimedParticipantSummary {
  id: string;
  fullName: string;
  zion: string;
  memberCode?: string;
  managementId?: string;
  submissionCount: number;
}

export interface OldStatusEntry {
  id: string;
  fullName: string;
  zion: string;
  memberCode?: string;
  managementId?: string;
  managementName?: string;
  submissionCount: number;
  totalScore: number;
  maxScore: number;
  averagePercent: number;
  lastSubmittedAt?: string;
  copiedToUsers?: Array<{
    userId: string;
    userName: string;
    userEmail: string;
    copiedCount: number;
    copiedAt: string;
  }>;
}

export interface Participant {
  id: string;
  fullName: string;
  zion: string;
  branch?: string;
  memberCode?: string;
  phone?: string;
  email?: string;
  hasGoogle?: boolean;
  managementId?: string;
  managementName?: string;
  userId?: string;
  active: boolean;
  approvalStatus?: ApprovalStatus;
  appliedViaLink?: boolean;
  createdAt: string;
  totalScore?: number;
  maxScore?: number;
  submissionCount?: number;
}

export interface ZionGroup {
  id: string;
  name: string;
  description?: string;
  codePrefix?: string;
  createdAt: string;
}

export interface ExamNotice {
  id: string;
  title: string;
  message: string;
  examDateTime?: string;
  zion: string; // 'ALL' or specific Zion name
  priority: 'normal' | 'important';
  status?: 'draft' | 'published' | 'archived';
  publishAt?: string; // YYYY-MM-DDTHH:mm (optional scheduled release from draft to members)
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SubmissionAnswerDetail {
  questionId: string;
  questionText: string;
  pointsEarned: number;
  maxPoints: number;
  selectedOptionIds: string[];
  correctOptionIds: string[];
  isCorrect: boolean;
  questionType?: 'single' | 'multiple' | 'boolean';
  explanation?: string;
  options: { id: string; text: string; isCorrect: boolean }[];
}

export interface Submission {
  id: string;
  examId: string;
  examTitle?: string;
  examDate?: string;
  participantId: string;
  participantName: string;
  zion: string;
  managementId?: string;
  answers: Record<string, string[]>;
  score: number;
  maxScore: number;
  percentage: number;
  passed: boolean;
  correctCount: number;
  totalQuestions: number;
  startedAt: string;
  submittedAt: string;
  durationSeconds: number;
  deleted?: boolean;
  deletedAt?: string;
}

export interface SubmissionWithDetails extends Submission {
  details: SubmissionAnswerDetail[];
  resultsLocked?: boolean;
  resultDateTime?: string;
  isPractice?: boolean;
}

export interface ScoreCell {
  examId: string;
  examDate: string;
  submissionId: string;
  score: number;
  maxScore: number;
  percentage: number;
  passed: boolean;
  attempts: number;
  submittedAt: string;
  durationSeconds: number;
  resultsLocked?: boolean;
}

export interface ScoreMatrixRow {
  participant: Participant;
  cells: Record<string, ScoreCell>; // keyed by examId
  totalScore: number;
  totalPossibleOnAttempted: number;
  totalPossibleAllFiltered: number;
  averagePercent: number;
  examsAttended: number;
  examsPassed: number;
  rank: number;
}

export interface ScoreMatrixExamColumn {
  examId: string;
  title: string;
  subtitle: string;
  examDate: string; // YYYY-MM-DD
  startDateTime: string;
  endDateTime: string;
  resultDateTime?: string;
  resultsReleased?: boolean;
  maxPoints: number;
  questionCount: number;
  submissionCount: number;
  averageScore: number;
  averagePercent: number;
}

export interface ScoreMatrixResponse {
  columns: ScoreMatrixExamColumn[];
  rows: ScoreMatrixRow[];
  summary: {
    totalParticipants: number;
    activeParticipants: number;
    totalExams: number;
    totalSubmissions: number;
    overallAveragePercent: number;
    highestTotalScore: number;
  };
}

export interface AppSettings {
  organizationName: string;
  adminUsername: string;
  adminPassword?: string;
  defaultQuestionPoints: number;
  requireMemberApproval: boolean;
  googleClientId?: string;
}

export interface ExamLiveLink {
  id: string;
  examId: string;
  token: string;
  durationMinutes: number;
  expiresAt: string;
  active: boolean;
  createdAt: string;
}

export type ReactionTargetType = 'exam' | 'notice' | 'participant' | 'score';

export interface ReactionCounts {
  hearts: number;
  thumbsUp: number;
}

export type ReactionMap = Record<string, ReactionCounts>;

export interface UserVoteState {
  heart?: boolean;
  thumbsUp?: boolean;
}

export type UserVoteMap = Record<string, UserVoteState>;

export type PushSourceType = 'notice' | 'exam' | 'custom' | 'batch';
export type PushTriggerType = 'manual' | 'auto' | 'scheduled';
export type ScheduledPushStatus = 'pending' | 'sent' | 'failed' | 'cancelled';

export interface ScheduledPushItemRef {
  type: 'notice' | 'exam';
  id: string;
}

export interface ScheduledPushEntry {
  id: string;
  mode: 'custom' | 'items';
  title: string;
  message: string;
  priority: 'normal' | 'important';
  saveAsNotice: boolean;
  zion: string;
  items: ScheduledPushItemRef[];
  scheduledAt: string;
  status: ScheduledPushStatus;
  error?: string;
  sentLogId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PushSubscriptionSummary {
  id: string;
  deviceLabel: string;
  zion?: string;
  userId?: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PushLogEntry {
  id: string;
  title: string;
  body: string;
  url: string;
  sourceType: PushSourceType;
  itemIds: string[];
  sentCount: number;
  failedCount: number;
  removedCount: number;
  totalDevices: number;
  triggeredBy: PushTriggerType;
  createdAt: string;
}

export interface PushAdminStatus {
  configured: boolean;
  publicKey: string;
  autoSend: boolean;
  deviceCount: number;
  totalSentCount: number;
  pendingScheduledCount: number;
  subscriptions: PushSubscriptionSummary[];
  scheduled: ScheduledPushEntry[];
  logs: PushLogEntry[];
}

export interface PushSendResult {
  ok: boolean;
  scheduled?: boolean;
  scheduledPush?: ScheduledPushEntry;
  sentCount: number;
  failedCount: number;
  removedCount: number;
  totalDevices: number;
  savedNotice?: ExamNotice;
  log?: PushLogEntry;
}
