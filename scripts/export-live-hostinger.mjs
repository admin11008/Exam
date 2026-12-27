/**
 * Exports 100% of live data from https://exam.sni.org.in/ using admin API
 * and saves a complete JSON snapshot to data/live-hostinger-backup.json.
 */
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'https://exam.sni.org.in';
const ADMIN_USER = process.env.EXPORT_ADMIN_USER || 'surya11008';
const ADMIN_PASS = process.env.EXPORT_ADMIN_PASS || 'Suri742766.';

async function apiFetch(ep, opts = {}, token = null) {
  const res = await fetch(`${BASE}${ep}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { 'x-admin-token': token } : {}),
      ...(opts.headers || {}),
    },
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`${ep} -> HTTP ${res.status}: ${txt.slice(0, 200)}`);
  }
  return res.json();
}

const login = await apiFetch('/api/admin/login', {
  method: 'POST',
  body: JSON.stringify({ username: ADMIN_USER, password: ADMIN_PASS }),
});
const token = login.token;
console.log(`Logged into live Hostinger server as ${login.username} (${login.role})`);

const [settings, zions, managements, participants, users, examSummaries, submissions, notices, reactionsObj, pushStatus] =
  await Promise.all([
    apiFetch('/api/settings', {}, token),
    apiFetch('/api/zions', {}, token),
    apiFetch('/api/managements', {}, token),
    apiFetch('/api/participants', {}, token),
    apiFetch('/api/admin/users', {}, token).catch(() => []),
    apiFetch('/api/exams', {}, token),
    apiFetch('/api/submissions', {}, token),
    apiFetch('/api/notices', {}, token),
    apiFetch('/api/reactions', {}, token),
    apiFetch('/api/push/admin/status', {}, token).catch(() => null),
  ]);

// Fetch full exam details (with questions + isCorrect + explanations) and live links
const exams = [];
const examLiveLinks = [];
for (const ex of examSummaries) {
  const full = await apiFetch(`/api/exams/${ex.id}`, {}, token);
  exams.push(full);
  const links = await apiFetch(`/api/exams/${ex.id}/live-links`, {}, token).catch(() => []);
  examLiveLinks.push(...links);
}

// Fetch hosts for each management
const hosts = [];
for (const m of managements) {
  const mHosts = await apiFetch(`/api/managements/${m.id}/hosts`, {}, token).catch(() => []);
  hosts.push(...mHosts);
}

// Verify answer keys are present
let totalQuestions = 0;
let questionsWithCorrectKey = 0;
for (const ex of exams) {
  for (const q of ex.questions || []) {
    totalQuestions += 1;
    if ((q.options || []).some((o) => o.isCorrect)) questionsWithCorrectKey += 1;
  }
}

const backup = {
  exportedAt: new Date().toISOString(),
  source: BASE,
  settings,
  zions,
  managements,
  hosts,
  users,
  participants,
  exams,
  examLiveLinks,
  submissions,
  notices,
  reactions: reactionsObj,
  pushStatus,
};

const outPath = path.resolve('data/live-hostinger-backup.json');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(backup, null, 2), 'utf8');

console.log('\nSaved 100% live backup to:', outPath);
console.table({
  settings: 1,
  zions: zions.length,
  managements: managements.length,
  hosts: hosts.length,
  users: users.length,
  participants: participants.length,
  exams: exams.length,
  totalQuestions,
  questionsWithCorrectKey,
  examLiveLinks: examLiveLinks.length,
  submissions: submissions.length,
  notices: notices.length,
  reactions: Object.keys(reactionsObj || {}).length,
  pushSubscriptions: pushStatus?.subscriptions?.length ?? 0,
  pushLogs: pushStatus?.logs?.length ?? 0,
  pushScheduled: pushStatus?.scheduled?.length ?? 0,
});
