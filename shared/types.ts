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
  createdAt: string;
  updatedAt: string;
  questions?: Question[];
  questionCount?: number;
  totalPoints?: number;
  submissionCount?: number;
}

export interface Participant {
  id: string;
  fullName: string;
  zion: string;
  memberCode?: string;
  phone?: string;
  active: boolean;
  approvalStatus?: ApprovalStatus;
  appliedViaLink?: boolean;
  createdAt: string;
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
