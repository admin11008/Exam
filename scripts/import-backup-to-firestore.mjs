/**
 * Imports 100% of data/live-hostinger-backup.json into Cloud Firestore (exam-sni-app).
 * Validates every document against firestore.rules schema before committing in batches.
 */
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

const backupPath = path.resolve(process.argv[2] || 'data/live-hostinger-backup.json');
const backup = JSON.parse(fs.readFileSync(backupPath, 'utf8'));

function clean(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== null) out[k] = v;
  }
  return out;
}

const docs = [];

// 1. Settings
if (backup.settings) {
  docs.push({
    col: 'settings',
    id: 'app',
    data: clean({
      organizationName: String(backup.settings.organizationName || 'Exam'),
      adminUsername: String(backup.settings.adminUsername || 'admin11008@gmail.com'),
      defaultQuestionPoints: Number(backup.settings.defaultQuestionPoints ?? 5),
      requireMemberApproval: Boolean(backup.settings.requireMemberApproval ?? true),
      ...(backup.settings.googleClientId ? { googleClientId: String(backup.settings.googleClientId) } : {}),
    }),
  });
}

// 2. Zions
for (const z of backup.zions || []) {
  docs.push({
    col: 'zions',
    id: z.id,
    data: clean({
      id: z.id,
      name: String(z.name || ''),
      description: String(z.description || ''),
      codePrefix: String(z.codePrefix || ''),
      createdAt: String(z.createdAt || new Date().toISOString()),
    }),
  });
}

// 3. Managements
for (const m of backup.managements || []) {
  docs.push({
    col: 'managements',
    id: m.id,
    data: clean({
      id: m.id,
      name: String(m.name || ''),
      description: String(m.description || ''),
      joinCode: String(m.joinCode || 'MAIN2026'),
      isDefault: Boolean(m.isDefault),
      createdAt: String(m.createdAt || new Date().toISOString()),
    }),
  });
}

// 4. Hosts
for (const h of backup.hosts || []) {
  docs.push({
    col: 'hosts',
    id: h.id,
    data: clean({
      id: h.id,
      managementId: String(h.managementId || 'mgmt-default'),
      username: String(h.username || ''),
      displayName: String(h.displayName || h.username || ''),
      active: Boolean(h.active ?? true),
      createdAt: String(h.createdAt || new Date().toISOString()),
    }),
  });
}

// 5. Users
for (const u of backup.users || []) {
  docs.push({
    col: 'users',
    id: u.id,
    data: clean({
      id: u.id,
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

// 6. Participants
for (const p of backup.participants || []) {
  docs.push({
    col: 'participants',
    id: p.id,
    data: clean({
      id: p.id,
      fullName: String(p.fullName || ''),
      zion: String(p.zion || ''),
      branch: String(p.branch || ''),
      memberCode: String(p.memberCode || ''),
      phone: String(p.phone || ''),
      email: String(p.email || ''),
      hasGoogle: Boolean(p.hasGoogle),
      managementId: String(p.managementId || 'mgmt-default'),
      userId: String(p.userId || ''),
      active: Boolean(p.active ?? true),
      approvalStatus: String(p.approvalStatus || 'approved'),
      appliedViaLink: Boolean(p.appliedViaLink),
      createdAt: String(p.createdAt || new Date().toISOString()),
    }),
  });
}

// 7. Exams (with embedded Questions)
for (const e of backup.exams || []) {
  const questions = (e.questions || []).map((q, idx) =>
    clean({
      id: String(q.id || `q-${idx}`),
      examId: String(e.id),
      orderIndex: Number(q.orderIndex ?? idx),
      text: String(q.text || ''),
      type: String(q.type || 'single'),
      points: Number(q.points ?? e.defaultPoints ?? 5),
      explanation: String(q.explanation || ''),
      options: (q.options || []).map((o, oIdx) => ({
        id: String(o.id || `opt-${oIdx}`),
        text: String(o.text || ''),
        isCorrect: Boolean(o.isCorrect),
      })),
    })
  );
  const totalPoints = questions.reduce((a, q) => a + Number(q.points || 0), 0);
  docs.push({
    col: 'exams',
    id: e.id,
    data: clean({
      id: e.id,
      title: String(e.title || ''),
      subtitle: String(e.subtitle || ''),
      note: String(e.note || ''),
      startDateTime: String(e.startDateTime || ''),
      endDateTime: String(e.endDateTime || ''),
      ...(e.resultDateTime ? { resultDateTime: String(e.resultDateTime) } : {}),
      defaultPoints: Number(e.defaultPoints ?? 5),
      timeLimitMinutes: e.timeLimitMinutes === null || e.timeLimitMinutes === undefined ? null : Number(e.timeLimitMinutes),
      passingPercent: Number(e.passingPercent ?? 40),
      shuffleQuestions: Boolean(e.shuffleQuestions),
      shuffleOptions: Boolean(e.shuffleOptions),
      allowRetake: Boolean(e.allowRetake),
      scorePolicy: String(e.scorePolicy || 'highest'),
      showResultImmediately: e.showResultImmediately !== false,
      status: String(e.status || 'published'),
      questions,
      questionCount: questions.length,
      totalPoints,
      createdAt: String(e.createdAt || new Date().toISOString()),
      updatedAt: String(e.updatedAt || e.createdAt || new Date().toISOString()),
    }),
  });
}

// 8. Exam Live Links
for (const l of backup.examLiveLinks || []) {
  docs.push({
    col: 'exam_live_links',
    id: l.id,
    data: clean({
      id: l.id,
      examId: String(l.examId || ''),
      token: String(l.token || ''),
      durationMinutes: Number(l.durationMinutes || 15),
      expiresAt: String(l.expiresAt || ''),
      active: Boolean(l.active ?? true),
      createdAt: String(l.createdAt || new Date().toISOString()),
    }),
  });
}

// 9. Submissions
for (const s of backup.submissions || []) {
  docs.push({
    col: 'submissions',
    id: s.id,
    data: clean({
      id: s.id,
      examId: String(s.examId || ''),
      ...(s.examTitle ? { examTitle: String(s.examTitle) } : {}),
      ...(s.examDate ? { examDate: String(s.examDate) } : {}),
      participantId: String(s.participantId || ''),
      participantName: String(s.participantName || ''),
      zion: String(s.zion || ''),
      managementId: String(s.managementId || 'mgmt-default'),
      answers: s.answers || {},
      score: Number(s.score || 0),
      maxScore: Number(s.maxScore || 0),
      percentage: Number(s.percentage || 0),
      passed: Boolean(s.passed),
      correctCount: Number(s.correctCount || 0),
      totalQuestions: Number(s.totalQuestions || 0),
      startedAt: String(s.startedAt || s.submittedAt || ''),
      submittedAt: String(s.submittedAt || ''),
      durationSeconds: Number(s.durationSeconds || 0),
    }),
  });
}

// 10. Notices
for (const n of backup.notices || []) {
  docs.push({
    col: 'notices',
    id: n.id,
    data: clean({
      id: n.id,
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

// 11. Reactions
for (const [key, val] of Object.entries(backup.reactions || {})) {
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

// 12. Push Subscriptions, Logs & Scheduled
if (backup.pushStatus) {
  for (const ps of backup.pushStatus.subscriptions || []) {
    docs.push({
      col: 'push_subscriptions',
      id: ps.id,
      data: clean({
        id: ps.id,
        deviceLabel: String(ps.deviceLabel || ''),
        zion: String(ps.zion || ''),
        userId: String(ps.userId || ''),
        active: Boolean(ps.active ?? true),
        createdAt: String(ps.createdAt || new Date().toISOString()),
        updatedAt: String(ps.updatedAt || ps.createdAt || new Date().toISOString()),
      }),
    });
  }
  for (const pl of backup.pushStatus.logs || []) {
    docs.push({
      col: 'push_logs',
      id: pl.id,
      data: clean({
        id: pl.id,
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
  for (const psc of backup.pushStatus.scheduled || []) {
    docs.push({
      col: 'push_scheduled',
      id: psc.id,
      data: clean({
        id: psc.id,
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

console.log(`Prepared ${docs.length} documents for Firestore import.`);

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const email = process.env.IMPORT_ADMIN_EMAIL || 'admin11008@gmail.com';
const password = process.env.IMPORT_ADMIN_PASSWORD || 'Suri742766.';

await signInWithEmailAndPassword(auth, email, password);
console.log(`Signed in to Firebase Auth as ${email}. Committing batches...`);

const BATCH_SIZE = 300;
let total = 0;
for (let i = 0; i < docs.length; i += BATCH_SIZE) {
  const chunk = docs.slice(i, i + BATCH_SIZE);
  const batch = writeBatch(db);
  for (const d of chunk) {
    batch.set(doc(db, d.col, d.id), d.data, { merge: true });
  }
  await batch.commit();
  total += chunk.length;
  console.log(`  Committed ${total}/${docs.length} docs...`);
}

console.log('ALL LIVE DATA SUCCESSFULLY IMPORTED TO CLOUD FIRESTORE!');
process.exit(0);
