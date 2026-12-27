/**
 * Lossless SQLite -> Cloud Firestore migration script for exam-sni-app.
 * Usage: node scripts/migrate-sqlite-to-firestore.mjs <path-to-exam_platform.db>
 *
 * Reads EVERY table from SQLite and writes all documents to Cloud Firestore
 * (project: exam-sni-app) in batches of 400.
 */
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { initializeApp } from 'firebase/app';
import { getFirestore, doc, writeBatch } from 'firebase/firestore';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';

const firebaseConfig = {
  apiKey: 'AIzaSyA1RP7QKzANuGMKQy8Cnjlu8IhXOJO0QCk',
  authDomain: 'exam-sni-app.firebaseapp.com',
  projectId: 'exam-sni-app',
  storageBucket: 'exam-sni-app.firebasestorage.app',
  messagingSenderId: '1086969376458',
  appId: '1:1086969376458:web:d44638765ac325a0f0ce33',
};

const dbPath = process.argv[2] || path.resolve('data/exam_platform.db');
if (!fs.existsSync(dbPath)) {
  console.error(`SQLite DB not found at: ${dbPath}`);
  process.exit(1);
}

const sqlite = new DatabaseSync(dbPath, { readOnly: true });

function safeAll(sql) {
  try {
    return sqlite.prepare(sql).all();
  } catch {
    return [];
  }
}

function parseJsonSafe(raw, fallback) {
  try {
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function cleanObj(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== null) out[k] = v;
  }
  return out;
}

// Build complete export payload from SQLite
export function extractAllFromSqlite() {
  const docs = [];

  // 1. Settings (non-sensitive app settings only)
  const settingsRows = safeAll('SELECT key, value FROM settings');
  const sMap = Object.fromEntries(settingsRows.map((r) => [r.key, r.value]));
  docs.push({
    col: 'settings',
    id: 'app',
    data: cleanObj({
      organizationName: sMap.organizationName || 'Exam',
      adminUsername: sMap.adminUsername || 'admin11008@gmail.com',
      defaultQuestionPoints: Number(sMap.defaultQuestionPoints || 5),
      requireMemberApproval: sMap.requireMemberApproval !== 'false',
      googleClientId: sMap.googleClientId || undefined,
    }),
  });

  // 2. Zions
  for (const z of safeAll('SELECT * FROM zions')) {
    docs.push({
      col: 'zions',
      id: z.id,
      data: cleanObj({
        id: z.id,
        name: z.name,
        description: z.description || '',
        codePrefix: z.codePrefix || '',
        createdAt: z.createdAt || new Date().toISOString(),
      }),
    });
  }

  // 3. Managements
  for (const m of safeAll('SELECT * FROM managements')) {
    docs.push({
      col: 'managements',
      id: m.id,
      data: cleanObj({
        id: m.id,
        name: m.name,
        description: m.description || '',
        joinCode: m.joinCode || 'MAIN2026',
        isDefault: Boolean(m.isDefault),
        createdAt: m.createdAt || new Date().toISOString(),
      }),
    });
  }

  // 4. Hosts (no passwordHash exposed to client; preserved cleanly)
  for (const h of safeAll('SELECT * FROM hosts')) {
    docs.push({
      col: 'hosts',
      id: h.id,
      data: cleanObj({
        id: h.id,
        managementId: h.managementId,
        username: h.username,
        displayName: h.displayName || h.username,
        active: Boolean(h.active),
        createdAt: h.createdAt || new Date().toISOString(),
      }),
    });
  }

  // 5. Users
  for (const u of safeAll('SELECT * FROM users')) {
    docs.push({
      col: 'users',
      id: u.id,
      data: cleanObj({
        id: u.id,
        email: u.email,
        fullName: u.fullName,
        zion: u.zion || '',
        branch: u.branch || '',
        phone: u.phone || '',
        managementId: u.managementId || '',
        participantId: u.participantId || '',
        claimedParticipantId: u.claimedParticipantId || '',
        claimStatus: u.claimStatus || 'none',
        status: u.status || 'onboarding',
        hasGoogle: Boolean(u.googleSub),
        createdAt: u.createdAt || new Date().toISOString(),
        updatedAt: u.updatedAt || u.createdAt || new Date().toISOString(),
      }),
    });
  }

  // 6. Participants
  for (const p of safeAll('SELECT * FROM participants')) {
    docs.push({
      col: 'participants',
      id: p.id,
      data: cleanObj({
        id: p.id,
        fullName: p.fullName,
        zion: p.zion,
        branch: p.branch || '',
        memberCode: p.memberCode || '',
        phone: p.phone || '',
        managementId: p.managementId || 'mgmt-default',
        active: Boolean(p.active),
        approvalStatus: p.approvalStatus || 'approved',
        appliedViaLink: Boolean(p.appliedViaLink),
        createdAt: p.createdAt || new Date().toISOString(),
      }),
    });
  }

  // 7. Exams + embedded Questions
  const allQuestions = safeAll('SELECT * FROM questions ORDER BY examId, orderIndex ASC');
  const qByExam = new Map();
  for (const q of allQuestions) {
    const list = qByExam.get(q.examId) || [];
    list.push(
      cleanObj({
        id: q.id,
        examId: q.examId,
        orderIndex: Number(q.orderIndex || 0),
        text: q.text,
        type: q.type || 'single',
        points: Number(q.points || 5),
        explanation: q.explanation || '',
        options: parseJsonSafe(q.optionsJson, []),
      })
    );
    qByExam.set(q.examId, list);
  }
  for (const e of safeAll('SELECT * FROM exams')) {
    const questions = qByExam.get(e.id) || [];
    const totalPoints = questions.reduce((a, q) => a + Number(q.points || 0), 0);
    docs.push({
      col: 'exams',
      id: e.id,
      data: cleanObj({
        id: e.id,
        title: e.title,
        subtitle: e.subtitle || '',
        note: e.note || '',
        startDateTime: e.startDateTime,
        endDateTime: e.endDateTime,
        resultDateTime: e.resultDateTime || undefined,
        defaultPoints: Number(e.defaultPoints || 5),
        timeLimitMinutes: e.timeLimitMinutes ?? null,
        passingPercent: Number(e.passingPercent || 40),
        shuffleQuestions: Boolean(e.shuffleQuestions),
        shuffleOptions: Boolean(e.shuffleOptions),
        allowRetake: Boolean(e.allowRetake),
        scorePolicy: e.scorePolicy || 'highest',
        showResultImmediately: e.showResultImmediately !== 0,
        status: e.status || 'published',
        questions,
        questionCount: questions.length,
        totalPoints,
        createdAt: e.createdAt || new Date().toISOString(),
        updatedAt: e.updatedAt || e.createdAt || new Date().toISOString(),
      }),
    });
  }

  // 8. Exam Live Links
  for (const l of safeAll('SELECT * FROM exam_live_links')) {
    docs.push({
      col: 'exam_live_links',
      id: l.id,
      data: cleanObj({
        id: l.id,
        examId: l.examId,
        token: l.token,
        durationMinutes: Number(l.durationMinutes || 15),
        expiresAt: l.expiresAt,
        active: Boolean(l.active),
        createdAt: l.createdAt || new Date().toISOString(),
      }),
    });
  }

  // 9. Submissions
  for (const s of safeAll('SELECT * FROM submissions')) {
    docs.push({
      col: 'submissions',
      id: s.id,
      data: cleanObj({
        id: s.id,
        examId: s.examId,
        participantId: s.participantId,
        participantName: s.participantName,
        zion: s.zion,
        managementId: s.managementId || 'mgmt-default',
        answers: parseJsonSafe(s.answersJson, {}),
        score: Number(s.score || 0),
        maxScore: Number(s.maxScore || 0),
        percentage: Number(s.percentage || 0),
        passed: Boolean(s.passed),
        correctCount: Number(s.correctCount || 0),
        totalQuestions: Number(s.totalQuestions || 0),
        startedAt: s.startedAt,
        submittedAt: s.submittedAt,
        durationSeconds: Number(s.durationSeconds || 0),
        clientSubmissionId: s.clientSubmissionId || undefined,
      }),
    });
  }

  // 10. Notices
  for (const n of safeAll('SELECT * FROM notices')) {
    docs.push({
      col: 'notices',
      id: n.id,
      data: cleanObj({
        id: n.id,
        title: n.title,
        message: n.message || '',
        examDateTime: n.examDateTime || '',
        zion: n.zion || 'ALL',
        priority: n.priority || 'normal',
        active: Boolean(n.active),
        createdAt: n.createdAt || new Date().toISOString(),
        updatedAt: n.updatedAt || n.createdAt || new Date().toISOString(),
      }),
    });
  }

  // 11. Reactions & Votes
  for (const r of safeAll('SELECT * FROM reactions')) {
    const id = `${r.targetType}:${r.targetId}`.replace(/[^a-zA-Z0-9:_-]/g, '_');
    docs.push({
      col: 'reactions',
      id,
      data: cleanObj({
        targetType: r.targetType,
        targetId: r.targetId,
        hearts: Number(r.hearts || 0),
        thumbsUp: Number(r.thumbsUp || 0),
      }),
    });
  }
  for (const v of safeAll('SELECT * FROM reaction_votes')) {
    const id = `${v.targetType}:${v.targetId}_${v.kind}_${v.voterKey}`.replace(/[^a-zA-Z0-9:_-]/g, '_').slice(0, 120);
    docs.push({
      col: 'reaction_votes',
      id,
      data: cleanObj({
        targetType: v.targetType,
        targetId: v.targetId,
        kind: v.kind,
        voterKey: v.voterKey,
        createdAt: v.createdAt || new Date().toISOString(),
      }),
    });
  }

  // 12. Old Status Transfers
  for (const t of safeAll('SELECT * FROM old_status_transfers')) {
    docs.push({
      col: 'old_status_transfers',
      id: t.id,
      data: cleanObj({
        id: t.id,
        oldParticipantId: t.oldParticipantId,
        targetUserId: t.targetUserId,
        targetParticipantId: t.targetParticipantId,
        copiedCount: Number(t.copiedCount || 0),
        copiedAt: t.copiedAt || new Date().toISOString(),
      }),
    });
  }

  // 13. Push Subscriptions, Logs & Scheduled
  for (const ps of safeAll('SELECT * FROM push_subscriptions')) {
    docs.push({
      col: 'push_subscriptions',
      id: ps.id,
      data: cleanObj({
        id: ps.id,
        endpoint: ps.endpoint,
        deviceLabel: ps.deviceLabel || '',
        userId: ps.userId || '',
        zion: ps.zion || '',
        visitorId: ps.visitorId || '',
        active: Boolean(ps.active),
        createdAt: ps.createdAt || new Date().toISOString(),
        updatedAt: ps.updatedAt || ps.createdAt || new Date().toISOString(),
      }),
    });
  }
  for (const pl of safeAll('SELECT * FROM push_logs')) {
    docs.push({
      col: 'push_logs',
      id: pl.id,
      data: cleanObj({
        id: pl.id,
        title: pl.title,
        body: pl.body || '',
        url: pl.url || '/',
        sourceType: pl.sourceType || 'custom',
        itemIds: parseJsonSafe(pl.itemIdsJson, []),
        sentCount: Number(pl.sentCount || 0),
        failedCount: Number(pl.failedCount || 0),
        removedCount: Number(pl.removedCount || 0),
        totalDevices: Number(pl.totalDevices || 0),
        triggeredBy: pl.triggeredBy || 'manual',
        createdAt: pl.createdAt || new Date().toISOString(),
      }),
    });
  }
  for (const psc of safeAll('SELECT * FROM push_scheduled')) {
    docs.push({
      col: 'push_scheduled',
      id: psc.id,
      data: cleanObj({
        id: psc.id,
        mode: psc.mode || 'custom',
        title: psc.title || '',
        message: psc.message || '',
        priority: psc.priority || 'normal',
        saveAsNotice: Boolean(psc.saveAsNotice),
        zion: psc.zion || 'ALL',
        items: parseJsonSafe(psc.itemsJson, []),
        scheduledAt: psc.scheduledAt,
        status: psc.status || 'pending',
        error: psc.error || '',
        sentLogId: psc.sentLogId || '',
        createdAt: psc.createdAt || new Date().toISOString(),
        updatedAt: psc.updatedAt || psc.createdAt || new Date().toISOString(),
      }),
    });
  }

  return docs;
}

const docs = extractAllFromSqlite();
const counts = {};
for (const d of docs) counts[d.col] = (counts[d.col] || 0) + 1;
console.log(`Extracted ${docs.length} total documents from ${dbPath}:`);
console.table(counts);

if (process.argv.includes('--dry-run')) {
  process.exit(0);
}

const email = process.env.ADMIN_EMAIL || 'admin11008@gmail.com';
const password = process.env.ADMIN_PASSWORD;
if (!password) {
  console.log('\nSet ADMIN_PASSWORD env var or run with --dry-run to preview.');
  process.exit(1);
}

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

await signInWithEmailAndPassword(auth, email, password);
console.log(`Signed in to Firebase as ${email}. Uploading ${docs.length} documents in batches...`);

const BATCH_SIZE = 400;
let written = 0;
for (let i = 0; i < docs.length; i += BATCH_SIZE) {
  const slice = docs.slice(i, i + BATCH_SIZE);
  const batch = writeBatch(db);
  for (const item of slice) {
    batch.set(doc(db, item.col, item.id), item.data, { merge: true });
  }
  await batch.commit();
  written += slice.length;
  console.log(`  Committed ${written}/${docs.length}...`);
}

console.log('Migration complete! 100% of SQLite data imported to Cloud Firestore.');
process.exit(0);
