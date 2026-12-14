import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import type {
  AppSettings,
  Exam,
  Participant,
  Question,
  QuestionOption,
  Submission,
  ZionGroup,
} from '../shared/types.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'exam_platform.db');
export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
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

  CREATE INDEX IF NOT EXISTS idx_questions_exam ON questions(examId, orderIndex);
  CREATE INDEX IF NOT EXISTS idx_submissions_exam ON submissions(examId);
  CREATE INDEX IF NOT EXISTS idx_submissions_participant ON submissions(participantId);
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
ensureColumn('exams', 'resultDateTime', "TEXT DEFAULT ''");

export function deriveZionPrefix(zionName: string): string {
  const clean = zionName.trim();
  if (!clean) return 'M';
  // If formatted like "Zion Carmel", "Zion Bethel", use the distinctive Zion name's first letter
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

export function getSettings(): AppSettings {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    organizationName: map.get('organizationName') ?? 'Exam',
    adminPin: map.get('adminPin') ?? '',
    defaultQuestionPoints: Number(map.get('defaultQuestionPoints') ?? 5),
    requireMemberApproval: map.get('requireMemberApproval') !== 'false',
  };
}

export function updateSettings(patch: Partial<AppSettings>): AppSettings {
  const upsert = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  );
  if (patch.organizationName !== undefined) {
    upsert.run('organizationName', patch.organizationName.trim() || 'Exam');
  }
  if (patch.adminPin !== undefined) {
    upsert.run('adminPin', patch.adminPin);
  }
  if (patch.defaultQuestionPoints !== undefined) {
    const pts = Math.max(1, Math.round(Number(patch.defaultQuestionPoints) || 5));
    upsert.run('defaultQuestionPoints', String(pts));
  }
  if (patch.requireMemberApproval !== undefined) {
    upsert.run('requireMemberApproval', patch.requireMemberApproval ? 'true' : 'false');
  }
  return getSettings();
}

function toLocalDateTimeInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function addDays(base: Date, days: number, hour = 9, minute = 0): Date {
  const d = new Date(base);
  d.setDate(d.getDate() + days);
  d.setHours(hour, minute, 0, 0);
  return d;
}

function seedIfEmpty() {
  const participantCount = (db.prepare('SELECT COUNT(*) as c FROM participants').get() as { c: number }).c;
  const examCount = (db.prepare('SELECT COUNT(*) as c FROM exams').get() as { c: number }).c;
  if (participantCount > 0 || examCount > 0) return;

  const now = new Date();
  const isoNow = now.toISOString();

  // Seed Zions
  const zions: Omit<ZionGroup, 'createdAt'>[] = [
    { id: crypto.randomUUID(), name: 'Zion Central', description: 'Main Campus & Youth Wing' },
    { id: crypto.randomUUID(), name: 'Zion Bethel', description: 'North Zone Study Center' },
    { id: crypto.randomUUID(), name: 'Zion Carmel', description: 'East Zone Fellowship' },
    { id: crypto.randomUUID(), name: 'Zion Grace', description: 'South Zone Scholars' },
  ];

  const insertZion = db.prepare('INSERT INTO zions (id, name, description, createdAt) VALUES (?, ?, ?, ?)');
  for (const z of zions) {
    insertZion.run(z.id, z.name, z.description ?? '', isoNow);
  }

  // Seed Participants
  const participants: Participant[] = [
    { id: crypto.randomUUID(), fullName: 'Aarav Reddy', zion: 'Zion Central', memberCode: 'ZN-101', phone: '9848011223', active: true, createdAt: isoNow },
    { id: crypto.randomUUID(), fullName: 'Grace Sharon', zion: 'Zion Bethel', memberCode: 'ZN-102', phone: '9848022334', active: true, createdAt: isoNow },
    { id: crypto.randomUUID(), fullName: 'Daniel Kumar', zion: 'Zion Carmel', memberCode: 'ZN-103', phone: '9848033445', active: true, createdAt: isoNow },
    { id: crypto.randomUUID(), fullName: 'Mercy Priscilla', zion: 'Zion Central', memberCode: 'ZN-104', phone: '9848044556', active: true, createdAt: isoNow },
    { id: crypto.randomUUID(), fullName: 'Joshua Paul', zion: 'Zion Grace', memberCode: 'ZN-105', phone: '9848055667', active: true, createdAt: isoNow },
    { id: crypto.randomUUID(), fullName: 'Esther Rani', zion: 'Zion Bethel', memberCode: 'ZN-106', phone: '9848066778', active: true, createdAt: isoNow },
    { id: crypto.randomUUID(), fullName: 'Samuel Vivek', zion: 'Zion Carmel', memberCode: 'ZN-107', phone: '9848077889', active: true, createdAt: isoNow },
    { id: crypto.randomUUID(), fullName: 'Hannah Krupa', zion: 'Zion Grace', memberCode: 'ZN-108', phone: '9848088990', active: true, createdAt: isoNow },
  ];

  const insertParticipant = db.prepare(
    'INSERT INTO participants (id, fullName, zion, memberCode, phone, active, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  for (const p of participants) {
    insertParticipant.run(p.id, p.fullName, p.zion, p.memberCode ?? '', p.phone ?? '', p.active ? 1 : 0, p.createdAt);
  }

  const mkOpts = (items: [string, boolean][]): QuestionOption[] =>
    items.map(([text, isCorrect]) => ({ id: crypto.randomUUID(), text, isCorrect }));

  // 4 exams spanning previous month/weeks up to today (live!)
  const examDefs: Array<{
    title: string;
    subtitle: string;
    note: string;
    start: Date;
    end: Date;
    defaultPoints: number;
    timeLimitMinutes: number | null;
    questions: Array<{ text: string; type: 'single' | 'multiple' | 'boolean'; points: number; explanation: string; options: QuestionOption[] }>;
  }> = [
    {
      title: 'Weekly Foundations Quiz #1',
      subtitle: 'Core Concepts & Analytical Reasoning',
      note: 'Select your registered Full Name from the dropdown. Each question carries 5 points by default.',
      start: addDays(now, -21, 9, 0),
      end: addDays(now, -21, 21, 0),
      defaultPoints: 5,
      timeLimitMinutes: 20,
      questions: [
        {
          text: 'Which data structure operates strictly on a First-In, First-Out (FIFO) principle?',
          type: 'single',
          points: 5,
          explanation: 'A Queue processes elements in FIFO order.',
          options: mkOpts([['Stack', false], ['Queue', true], ['Binary Tree', false], ['Hash Map', false]]),
        },
        {
          text: 'What is the result of 15 × 4 + 12 ÷ 3?',
          type: 'single',
          points: 5,
          explanation: 'Following order of operations: 60 + 4 = 64.',
          options: mkOpts([['24', false], ['64', true], ['72', false], ['58', false]]),
        },
        {
          text: 'HTTP status code 200 indicates a successful request.',
          type: 'boolean',
          points: 5,
          explanation: '200 OK is the standard response for successful HTTP requests.',
          options: mkOpts([['True', true], ['False', false]]),
        },
        {
          text: 'Which of the following is NOT a primary color in the RGB light model?',
          type: 'single',
          points: 5,
          explanation: 'RGB stands for Red, Green, and Blue.',
          options: mkOpts([['Red', false], ['Green', false], ['Yellow', true], ['Blue', false]]),
        },
      ],
    },
    {
      title: 'Weekly Quiz #2 — Logic & General Knowledge',
      subtitle: 'Intermediate Assessment Series',
      note: 'Please verify your Zion before submitting. No negative marking.',
      start: addDays(now, -10, 10, 0),
      end: addDays(now, -10, 22, 0),
      defaultPoints: 5,
      timeLimitMinutes: 25,
      questions: [
        {
          text: 'If a train travels 180 km in 3 hours, what is its average speed?',
          type: 'single',
          points: 5,
          explanation: '180 km / 3 hours = 60 km/h.',
          options: mkOpts([['50 km/h', false], ['60 km/h', true], ['65 km/h', false], ['70 km/h', false]]),
        },
        {
          text: 'Which planet is known as the Red Planet?',
          type: 'single',
          points: 5,
          explanation: 'Iron oxide on Mars gives it a reddish appearance.',
          options: mkOpts([['Venus', false], ['Mars', true], ['Jupiter', false], ['Saturn', false]]),
        },
        {
          text: 'Select all prime numbers from the list below:',
          type: 'multiple',
          points: 10,
          explanation: '2 and 7 are prime numbers; 9 and 15 are composite.',
          options: mkOpts([['2', true], ['7', true], ['9', false], ['15', false]]),
        },
        {
          text: 'Which protocol secures web traffic with encryption over HTTPS?',
          type: 'single',
          points: 5,
          explanation: 'TLS (Transport Layer Security) encrypts HTTPS traffic.',
          options: mkOpts([['FTP', false], ['TLS / SSL', true], ['SMTP', false], ['SNMP', false]]),
        },
      ],
    },
    {
      title: 'Mid-Week Speed Assessment #3',
      subtitle: 'Rapid Problem Solving & Comprehension',
      note: 'Each question is 5 points. Read all options carefully before selecting.',
      start: addDays(now, -3, 8, 0),
      end: addDays(now, -3, 23, 0),
      defaultPoints: 5,
      timeLimitMinutes: 15,
      questions: [
        {
          text: 'What is the next number in the sequence: 3, 6, 12, 24, ___?',
          type: 'single',
          points: 5,
          explanation: 'Each term doubles the previous term: 24 × 2 = 48.',
          options: mkOpts([['36', false], ['42', false], ['48', true], ['54', false]]),
        },
        {
          text: 'In relational databases, a Foreign Key uniquely identifies a row inside its own table.',
          type: 'boolean',
          points: 5,
          explanation: 'A Primary Key uniquely identifies a row in its own table; a Foreign Key links to another table.',
          options: mkOpts([['True', false], ['False', true]]),
        },
        {
          text: 'Which continent has the largest land area?',
          type: 'single',
          points: 5,
          explanation: 'Asia is the largest continent by both area and population.',
          options: mkOpts([['Africa', false], ['Asia', true], ['Europe', false], ['South America', false]]),
        },
        {
          text: 'How many minutes are there in 2.5 hours?',
          type: 'single',
          points: 5,
          explanation: '2.5 × 60 = 150 minutes.',
          options: mkOpts([['120', false], ['140', false], ['150', true], ['160', false]]),
        },
        {
          text: 'Which element has the chemical symbol "O"?',
          type: 'single',
          points: 5,
          explanation: 'O stands for Oxygen.',
          options: mkOpts([['Gold', false], ['Osmium', false], ['Oxygen', true], ['Oganesson', false]]),
        },
      ],
    },
    {
      title: 'Live Assessment #4 — Comprehensive Evaluation',
      subtitle: 'Active Exam Window (Open Today)',
      note: 'Welcome! Select your Full Name from the admin-approved list, confirm your Zion, answer all questions, and click Submit at the bottom.',
      start: addDays(now, 0, 0, 0),
      end: addDays(now, 2, 23, 59),
      defaultPoints: 5,
      timeLimitMinutes: 30,
      questions: [
        {
          text: 'Which tool is best suited for viewing scores across multiple dates in columns by participant name?',
          type: 'single',
          points: 5,
          explanation: 'A Matrix / Spreadsheet table maps participants in rows and dates/exams in columns.',
          options: mkOpts([
            ['Date-by-Date Score Matrix', true],
            ['Random Log Dump', false],
            ['Single Unlinked Counter', false],
            ['Plain Text File', false],
          ]),
        },
        {
          text: 'If you score 5 points on 4 questions and 10 points on 1 bonus question, what is your total score?',
          type: 'single',
          points: 5,
          explanation: '(5 × 4) + 10 = 30 points.',
          options: mkOpts([['25', false], ['30', true], ['35', false], ['20', false]]),
        },
        {
          text: 'A percentage of 80% on a 25-point exam equals how many points?',
          type: 'single',
          points: 5,
          explanation: '0.80 × 25 = 20 points.',
          options: mkOpts([['15', false], ['18', false], ['20', true], ['22', false]]),
        },
        {
          text: 'Consistency across weekly assessments improves cumulative ranking.',
          type: 'boolean',
          points: 5,
          explanation: 'Attending every scheduled exam accumulates points on your row.',
          options: mkOpts([['True', true], ['False', false]]),
        },
      ],
    },
  ];

  const insertExam = db.prepare(`
    INSERT INTO exams (
      id, title, subtitle, note, startDateTime, endDateTime, defaultPoints,
      timeLimitMinutes, passingPercent, shuffleQuestions, shuffleOptions,
      allowRetake, scorePolicy, showResultImmediately, status, createdAt, updatedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertQuestion = db.prepare(`
    INSERT INTO questions (id, examId, orderIndex, text, type, points, explanation, optionsJson)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertSubmission = db.prepare(`
    INSERT INTO submissions (
      id, examId, participantId, participantName, zion, answersJson,
      score, maxScore, percentage, passed, correctCount, totalQuestions,
      startedAt, submittedAt, durationSeconds
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const createdExams: { exam: Exam; questions: Question[] }[] = [];

  for (const def of examDefs) {
    const examId = crypto.randomUUID();
    const startStr = toLocalDateTimeInput(def.start);
    const endStr = toLocalDateTimeInput(def.end);
    insertExam.run(
      examId,
      def.title,
      def.subtitle,
      def.note,
      startStr,
      endStr,
      def.defaultPoints,
      def.timeLimitMinutes,
      40,
      0,
      0,
      0,
      'highest',
      1,
      'published',
      isoNow,
      isoNow
    );

    const qList: Question[] = [];
    def.questions.forEach((q, idx) => {
      const qId = crypto.randomUUID();
      insertQuestion.run(qId, examId, idx, q.text, q.type, q.points, q.explanation, JSON.stringify(q.options));
      qList.push({
        id: qId,
        examId,
        orderIndex: idx,
        text: q.text,
        type: q.type,
        points: q.points,
        explanation: q.explanation,
        options: q.options,
      });
    });

    createdExams.push({
      exam: {
        id: examId,
        title: def.title,
        subtitle: def.subtitle,
        note: def.note,
        startDateTime: startStr,
        endDateTime: endStr,
        defaultPoints: def.defaultPoints,
        timeLimitMinutes: def.timeLimitMinutes,
        passingPercent: 40,
        shuffleQuestions: false,
        shuffleOptions: false,
        allowRetake: false,
        scorePolicy: 'highest',
        showResultImmediately: true,
        status: 'published',
        createdAt: isoNow,
        updatedAt: isoNow,
      },
      questions: qList,
    });
  }

  // Deterministic realistic scores across the first 3 exams + partial on exam 4 so user can also take exam 4 live!
  const accuracyMatrix: Record<number, number[]> = {
    0: [1, 1, 0.75, 1, 0.5, 0.75, 0.25, 1], // Exam 1
    1: [1, 0.8, 1, 0.6, 0.8, -1, 0.6, 0.8], // Exam 2 (-1 = absent)
    2: [0.8, 1, 0.6, 1, -1, 0.8, 0.8, 1],   // Exam 3
    3: [1, 0.75, -1, -1, -1, -1, -1, -1],   // Exam 4 (today - 2 already submitted, 6 pending!)
  };

  createdExams.forEach(({ exam, questions }, examIdx) => {
    const accRow = accuracyMatrix[examIdx] || [];
    participants.forEach((p, pIdx) => {
      const targetRatio = accRow[pIdx] ?? -1;
      if (targetRatio < 0) return;

      const answers: Record<string, string[]> = {};
      let score = 0;
      let maxScore = 0;
      let correctCount = 0;

      // Pick deterministic questions to answer right based on ratio
      const numCorrectTarget = Math.round(targetRatio * questions.length);
      questions.forEach((q, qIdx) => {
        maxScore += q.points;
        const shouldBeCorrect = qIdx < numCorrectTarget;
        if (shouldBeCorrect) {
          const correctIds = q.options.filter((o) => o.isCorrect).map((o) => o.id);
          answers[q.id] = correctIds;
          score += q.points;
          correctCount += 1;
        } else {
          const wrongOpt = q.options.find((o) => !o.isCorrect);
          answers[q.id] = wrongOpt ? [wrongOpt.id] : [];
        }
      });

      const pct = maxScore > 0 ? Math.round((score / maxScore) * 1000) / 10 : 0;
      const startTime = new Date(exam.startDateTime);
      startTime.setMinutes(startTime.getMinutes() + pIdx * 7 + 15);
      const durationSec = 210 + pIdx * 43 + examIdx * 25;
      const submitTime = new Date(startTime.getTime() + durationSec * 1000);

      insertSubmission.run(
        crypto.randomUUID(),
        exam.id,
        p.id,
        p.fullName,
        p.zion,
        JSON.stringify(answers),
        score,
        maxScore,
        pct,
        pct >= exam.passingPercent ? 1 : 0,
        correctCount,
        questions.length,
        startTime.toISOString(),
        submitTime.toISOString(),
        durationSec
      );
    });
  });
}

seedIfEmpty();
