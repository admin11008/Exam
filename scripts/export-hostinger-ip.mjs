import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const HOST_IP = '92.249.46.41';
const BASE = 'https://exam.sni.org.in';
const ADMIN_USER = process.env.EXPORT_ADMIN_USER || 'surya11008';
const ADMIN_PASS = process.env.EXPORT_ADMIN_PASS || 'Suri742766.';

function curlJson(ep, opts = {}, token = null) {
  const args = [
    '-sS',
    '--fail-with-body',
    '--resolve',
    `exam.sni.org.in:443:${HOST_IP}`,
    '-H',
    'Content-Type: application/json',
  ];
  if (token) args.push('-H', `x-admin-token: ${token}`);
  if (opts.method) args.push('-X', opts.method);
  if (opts.body) args.push('--data-raw', opts.body);
  args.push(`${BASE}${ep}`);
  const out = execFileSync('curl.exe', args, { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
  return JSON.parse(out);
}

const login = curlJson('/api/admin/login', {
  method: 'POST',
  body: JSON.stringify({ username: ADMIN_USER, password: ADMIN_PASS }),
});
const token = login.token;
console.log(`Connected directly to Hostinger (${HOST_IP}) as ${login.username}`);

const settings = curlJson('/api/settings', {}, token);
const zions = curlJson('/api/zions', {}, token);
const managements = curlJson('/api/managements', {}, token);
const participants = curlJson('/api/participants', {}, token);
let users = [];
try { users = curlJson('/api/admin/users', {}, token); } catch {}
const examSummaries = curlJson('/api/exams', {}, token);
const submissions = curlJson('/api/submissions', {}, token);
const notices = curlJson('/api/notices', {}, token);
const reactionsObj = curlJson('/api/reactions', {}, token);
let pushStatus = null;
try { pushStatus = curlJson('/api/push/admin/status', {}, token); } catch {}

const exams = [];
const examLiveLinks = [];
for (const ex of examSummaries) {
  const full = curlJson(`/api/exams/${ex.id}`, {}, token);
  exams.push(full);
  try {
    const links = curlJson(`/api/exams/${ex.id}/live-links`, {}, token);
    examLiveLinks.push(...links);
  } catch {}
}

const hosts = [];
for (const m of managements) {
  try {
    const mHosts = curlJson(`/api/managements/${m.id}/hosts`, {}, token);
    hosts.push(...mHosts);
  } catch {}
}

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
  source: `${BASE} (${HOST_IP})`,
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
fs.writeFileSync(outPath, JSON.stringify(backup, null, 2), 'utf8');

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
});
