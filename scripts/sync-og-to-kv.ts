import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { renderNoticeOgImage } from '../server/noticeOgImage.js';
import { renderExamOgImage } from '../server/examOgImage.js';

const BACKUP_PATH = path.resolve(process.cwd(), 'data/live-hostinger-backup.json');
const OUT_DIR = path.resolve(process.cwd(), 'data/og-cache');
const WORKER_DIR = path.resolve(process.cwd(), 'workers/og-worker');

function sqlStr(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

function buildInsertSql(kind: string, id: string, meta: string, b64: string, updatedAt: string): string[] {
  const CHUNK = 45000;
  const first = b64.slice(0, CHUNK);
  const stmts = [
    `INSERT OR REPLACE INTO og_items (kind, id, meta, image_b64, updated_at) VALUES (${sqlStr(kind)}, ${sqlStr(id)}, ${sqlStr(meta)}, ${sqlStr(first)}, ${sqlStr(updatedAt)});`,
  ];
  for (let off = CHUNK; off < b64.length; off += CHUNK) {
    const part = b64.slice(off, off + CHUNK);
    stmts.push(
      `UPDATE og_items SET image_b64 = image_b64 || ${sqlStr(part)} WHERE kind = ${sqlStr(kind)} AND id = ${sqlStr(id)};`
    );
  }
  return stmts;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const raw = JSON.parse(fs.readFileSync(BACKUP_PATH, 'utf8'));
  const orgName = raw.settings?.organizationName || 'Exam';
  const notices = Array.isArray(raw.notices) ? raw.notices : [];
  const exams = Array.isArray(raw.exams) ? raw.exams : [];

  const statements: string[] = [
    `CREATE TABLE IF NOT EXISTS og_items (
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  meta TEXT NOT NULL,
  image_b64 TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (kind, id)
);`,
  ];

  console.log(`Preparing ${notices.length} notices...`);
  for (const n of notices) {
    if (!n?.id || !n?.title) continue;
    const cachedJpgPath = path.join(OUT_DIR, `notice-${n.id}.jpg`);
    let jpeg: Buffer;
    let width = 1200;
    let height = 750;
    if (fs.existsSync(cachedJpgPath)) {
      jpeg = fs.readFileSync(cachedJpgPath);
      const hasMedia = /youtube|youtu\.be|<img|<video/i.test(n.message || '');
      height = hasMedia ? 750 : 675;
    } else {
      const rendered = await renderNoticeOgImage(
        {
          id: n.id,
          title: n.title,
          message: n.message || '',
          examDateTime: n.examDateTime || '',
          zion: n.zion || 'ALL',
          priority: n.priority === 'important' ? 'important' : 'normal',
          updatedAt: n.updatedAt || '',
        },
        orgName,
        'exam.sni.org.in'
      );
      jpeg = rendered.jpeg;
      width = rendered.width;
      height = rendered.height;
      fs.writeFileSync(cachedJpgPath, jpeg);
    }

    const updatedAt = n.updatedAt || new Date().toISOString();
    const meta = JSON.stringify({
      id: n.id,
      title: n.title,
      examDateTime: n.examDateTime || '',
      zion: n.zion || 'ALL',
      priority: n.priority === 'important' ? 'important' : 'normal',
      orgName,
      width,
      height,
      hasImage: true,
      updatedAt,
    });
    statements.push(...buildInsertSql('notice', n.id, meta, jpeg.toString('base64'), updatedAt));
    console.log(`  [Notice] ${n.id} (${Math.round(jpeg.length / 1024)} KB)`);
  }

  console.log(`Preparing ${exams.length} exams...`);
  for (const e of exams) {
    if (!e?.id || !e?.title) continue;
    const qCount = Array.isArray(e.questions) ? e.questions.length : Number(e.questionCount || 0);
    const cachedExamPath = path.join(OUT_DIR, `exam-${e.id}.jpg`);
    let jpeg: Buffer;
    let width = 1200;
    let height = 630;
    if (fs.existsSync(cachedExamPath)) {
      jpeg = fs.readFileSync(cachedExamPath);
    } else {
      const rendered = await renderExamOgImage(
        {
          id: e.id,
          title: e.title,
          subtitle: e.subtitle || '',
          note: e.note || '',
          startDateTime: e.startDateTime || '',
          endDateTime: e.endDateTime || '',
          questionCount: qCount,
          totalPoints: Number(e.totalPoints || 0),
          updatedAt: e.updatedAt || '',
        },
        orgName,
        'exam.sni.org.in'
      );
      jpeg = rendered.jpeg;
      width = rendered.width;
      height = rendered.height;
      fs.writeFileSync(cachedExamPath, jpeg);
    }
    const updatedAt = e.updatedAt || new Date().toISOString();
    const meta = JSON.stringify({
      id: e.id,
      title: e.title,
      subtitle: e.subtitle || '',
      startDateTime: e.startDateTime || '',
      endDateTime: e.endDateTime || '',
      questionCount: qCount,
      orgName,
      width,
      height,
      hasImage: true,
      updatedAt,
    });
    statements.push(...buildInsertSql('exam', e.id, meta, jpeg.toString('base64'), updatedAt));
    console.log(`  [Exam]   ${e.id} -> ${width}x${height} (${Math.round(jpeg.length / 1024)} KB)`);
  }

  const sqlPath = path.join(OUT_DIR, 'seed.sql');
  fs.writeFileSync(sqlPath, statements.join('\n'));
  console.log(`Uploading ${statements.length - 1} OG items to Cloudflare D1 (exam-og-db)...`);

  execSync(
    `npx wrangler d1 execute exam-og-db --remote --yes --file="${sqlPath}"`,
    { cwd: WORKER_DIR, stdio: 'inherit' }
  );
  console.log('Done! All notices & exams synced to Cloudflare D1 (exam-og-db).');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
