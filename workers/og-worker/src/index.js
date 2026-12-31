/**
 * Dynamic Open Graph Embed & Share Link Worker for Exam Portal (exam.sni.org.in).
 * Serves rich WhatsApp/Telegram/Facebook/Twitter link previews for Notices & Exams
 * from Cloudflare D1 (5M reads/day & 100k writes/day free, zero Firestore reads on crawl)
 * with Firestore fallback, and redirects human visitors directly to https://exam.sni.org.in/.
 */

const SITE_ORIGIN = 'https://exam.sni.org.in';

const ALLOWED_ORIGINS = new Set([
  'https://exam.sni.org.in',
  'https://exam-sni-app.web.app',
  'https://exam-sni-app.firebaseapp.com',
  'http://localhost:5173',
  'http://localhost:3001',
]);

const BOT_UA_RE =
  /whatsapp|telegram|facebookexternalhit|facebot|twitterbot|discordbot|slackbot|linkedinbot|pinterest|skypeuripreview|googlebot|applebot|bingbot|embedly|quora|outbrain|vkshare|w3c_validator|preview|crawler|spider|bot\b/i;

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  const allowOrigin = ALLOWED_ORIGINS.has(origin) ? origin : SITE_ORIGIN;
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(data, request, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
      ...corsHeaders(request),
    },
  });
}

// Best-effort per-isolate sliding-window rate limiter
const rateBuckets = new Map();
function checkRateLimit(key, maxReqs, windowMs) {
  const now = Date.now();
  const entry = rateBuckets.get(key);
  if (!entry || now > entry.resetAt) {
    if (rateBuckets.size > 5000) rateBuckets.clear();
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxReqs) return false;
  entry.count += 1;
  return true;
}

function isAllowedTtsOrigin(request) {
  const origin = request.headers.get('Origin') || '';
  if (origin && !ALLOWED_ORIGINS.has(origin)) return false;
  const referer = request.headers.get('Referer') || '';
  if (referer) {
    try {
      const refOrigin = new URL(referer).origin;
      if (!ALLOWED_ORIGINS.has(refOrigin)) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function b64uDecode(str) {
  const clean = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = '='.repeat((4 - (clean.length % 4)) % 4);
  const bin = atob(clean + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function cleanBase64(b64) {
  return String(b64 || '').replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
}

function decodeBase64ToBytes(b64) {
  const cleaned = cleanBase64(b64);
  const bin = atob(cleaned);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Verify Firebase Auth ID Token (RS256 against Google SecureToken JWKS)
let cachedJwks = null;
let cachedJwksExp = 0;

async function getFirebaseJwks() {
  if (cachedJwks && Date.now() < cachedJwksExp) return cachedJwks;
  const res = await fetch(
    'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'
  );
  const data = await res.json();
  cachedJwks = data.keys || [];
  cachedJwksExp = Date.now() + 3600 * 1000;
  return cachedJwks;
}

async function verifyAdminFirebaseToken(request, env) {
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return false;
  const token = auth.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    const header = JSON.parse(new TextDecoder().decode(b64uDecode(parts[0])));
    const payload = JSON.parse(new TextDecoder().decode(b64uDecode(parts[1])));
    const now = Math.floor(Date.now() / 1000);
    if (payload.aud !== env.FIREBASE_PROJECT_ID) return false;
    if (payload.iss !== `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`) return false;
    if (!payload.sub || typeof payload.sub !== 'string') return false;
    if (!payload.exp || payload.exp < now) return false;
    if (payload.iat && payload.iat > now + 60) return false;
    if (payload.email_verified !== true) return false;
    const adminEmail = (env.ADMIN_EMAIL || 'admin11008@gmail.com').trim().toLowerCase();
    if ((payload.email || '').trim().toLowerCase() !== adminEmail) return false;

    const keys = await getFirebaseJwks();
    const jwk = keys.find((k) => k.kid === header.kid);
    if (!jwk) return false;

    const pubKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    return await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      pubKey,
      b64uDecode(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
  } catch {
    return false;
  }
}

function unwrapFirestoreValue(val) {
  if (!val || typeof val !== 'object') return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('arrayValue' in val) return (val.arrayValue.values || []).map(unwrapFirestoreValue);
  return undefined;
}

async function fetchFirestoreDoc(env, collection, id) {
  const projectId = env.FIREBASE_PROJECT_ID || 'exam-sni-app';
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/${collection}/${encodeURIComponent(id)}`;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const doc = await res.json();
    if (!doc || !doc.fields) return null;
    const out = { id };
    for (const [k, v] of Object.entries(doc.fields)) {
      out[k] = unwrapFirestoreValue(v);
    }
    return out;
  } catch {
    return null;
  }
}

function buildOgHtml({
  title,
  description,
  ogUrl,
  targetUrl,
  imageUrl,
  imageType = 'image/jpeg',
  width = 1200,
  height = 630,
  siteName = 'Exam',
}) {
  const safeTitle = escapeHtml(title);
  const safeDesc = escapeHtml(description);
  const safeOgUrl = escapeHtml(ogUrl);
  const safeTargetUrl = escapeHtml(targetUrl);
  const safeImg = escapeHtml(imageUrl);
  const safeSite = escapeHtml(siteName);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  <meta name="description" content="${safeDesc}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="${safeSite}" />
  <meta property="og:url" content="${safeOgUrl}" />
  <meta property="og:title" content="${safeTitle}" />
  <meta property="og:description" content="${safeDesc}" />
  <meta property="og:image" content="${safeImg}" />
  <meta property="og:image:secure_url" content="${safeImg}" />
  <meta property="og:image:type" content="${escapeHtml(imageType)}" />
  <meta property="og:image:width" content="${width}" />
  <meta property="og:image:height" content="${height}" />
  <meta property="og:image:alt" content="${safeTitle}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${safeTitle}" />
  <meta name="twitter:description" content="${safeDesc}" />
  <meta name="twitter:image" content="${safeImg}" />
</head>
<body style="font-family:system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#f8fafc;color:#1e293b;margin:0;">
  <script>window.location.replace(${JSON.stringify(targetUrl).replace(/</g, '\\u003c')});</script>
  <noscript>
    <div style="text-align:center;padding:24px;">
      <p style="font-size:16px;font-weight:600;margin:0 0 8px;">${safeTitle}</p>
      <p style="font-size:14px;color:#64748b;margin:0 0 16px;">Opening Exam Portal...</p>
      <a href="${safeTargetUrl}" style="display:inline-block;padding:10px 20px;background:#4f46e5;color:#fff;border-radius:10px;text-decoration:none;font-weight:600;font-size:14px;">Continue to Exam Portal</a>
    </div>
  </noscript>
</body>
</html>`;
}

function isCrawlerRequest(request) {
  const ua = request.headers.get('User-Agent') || '';
  if (!ua) return true;
  if (BOT_UA_RE.test(ua)) return true;
  const u = new URL(request.url);
  if (u.searchParams.get('og') === '1' || u.searchParams.get('preview') === '1') return true;
  return false;
}

function formatExamDesc(meta, isLive, liveMins) {
  if (isLive) {
    const m = liveMins || meta?.durationMinutes || 15;
    return `Instant Live Exam (${m} min) · Only for members who missed the exam.`;
  }
  const parts = [];
  if (meta?.subtitle) parts.push(meta.subtitle);
  if (meta?.questionCount) parts.push(`${meta.questionCount} Questions`);
  if (meta?.startDateTime) parts.push(String(meta.startDateTime).replace('T', ' '));
  if (parts.length > 0) return parts.join(' · ');
  return meta?.title ? `Take ${meta.title} online on Exam Portal.` : 'Take online exams on Exam Portal.';
}

function formatNoticeDesc(meta) {
  const parts = [];
  if (meta?.examDateTime) parts.push(String(meta.examDateTime).replace('T', ' '));
  const zion = meta?.zion && meta.zion !== 'ALL' ? meta.zion : 'All Zions';
  parts.push(zion);
  return parts.join(' · ');
}

async function getMetaFromDb(env, kind, id) {
  const row = await env.OG_DB.prepare(
    'SELECT meta, image_b64 IS NOT NULL AND image_b64 != "" AS has_img FROM og_items WHERE kind = ? AND id = ?'
  )
    .bind(kind, id)
    .first();
  if (!row || !row.meta) return null;
  try {
    const parsed = JSON.parse(row.meta);
    parsed.hasImage = Boolean(row.has_img);
    return parsed;
  } catch {
    return null;
  }
}

async function getImageFromDb(env, kind, id) {
  const row = await env.OG_DB.prepare('SELECT image_b64 FROM og_items WHERE kind = ? AND id = ?')
    .bind(kind, id)
    .first();
  if (!row || !row.image_b64) return null;
  return decodeBase64ToBytes(row.image_b64);
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    const workerOrigin = `${url.protocol}//${url.host}`;

    try {
      // Health check
      if (pathname === '/health') {
        return json({ ok: true, service: 'exam-sni-og', storage: 'd1', time: new Date().toISOString() }, request);
      }

      // Root redirect / query-param support
      if (pathname === '/') {
        const noticeId = url.searchParams.get('notice')?.trim();
        const examId = url.searchParams.get('exam')?.trim();
        const live = url.searchParams.get('live')?.trim();
        if (noticeId) {
          return handleNoticeShare(request, env, workerOrigin, noticeId);
        }
        if (examId) {
          return handleExamShare(request, env, workerOrigin, examId, live, url.searchParams.get('m'));
        }
        return Response.redirect(`${SITE_ORIGIN}/`, 302);
      }

      // Notice share route: /n/:id or /notice/:id
      const noticeShareMatch = pathname.match(/^\/(?:n|notice)\/([^/]+)$/);
      if (noticeShareMatch && (request.method === 'GET' || request.method === 'HEAD')) {
        const noticeId = decodeURIComponent(noticeShareMatch[1]);
        return handleNoticeShare(request, env, workerOrigin, noticeId);
      }

      // Exam share route: /e/:id or /exam/:id
      const examShareMatch = pathname.match(/^\/(?:e|exam)\/([^/]+)$/);
      if (examShareMatch && (request.method === 'GET' || request.method === 'HEAD')) {
        const examId = decodeURIComponent(examShareMatch[1]);
        const live = url.searchParams.get('live')?.trim() || '';
        const mins = url.searchParams.get('m')?.trim() || '';
        return handleExamShare(request, env, workerOrigin, examId, live, mins);
      }

      // Member registration share route: /apply
      if (pathname === '/apply' && (request.method === 'GET' || request.method === 'HEAD')) {
        const targetUrl = `${SITE_ORIGIN}/?apply=1`;
        const html = buildOgHtml({
          title: 'Member Registration — Exam',
          description: 'Select your Zion & enter your Full Name to get your official Zion Member ID.',
          ogUrl: `${workerOrigin}/apply`,
          targetUrl,
          imageUrl: `${SITE_ORIGIN}/og-apply.png`,
          imageType: 'image/png',
          width: 1200,
          height: 630,
        });
        return new Response(html, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      }

      // TTS MP3 proxy restricted to authorized origins + rate-limited
      if (pathname === '/tts' && (request.method === 'GET' || request.method === 'HEAD')) {
        if (!isAllowedTtsOrigin(request)) {
          return new Response('Forbidden origin', { status: 403 });
        }
        const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
        if (!checkRateLimit(`tts:${ip}`, 40, 60_000)) {
          return new Response('Too many requests', { status: 429 });
        }
        const langRaw = (url.searchParams.get('tl') || 'te').toLowerCase();
        const tl = langRaw === 'en' ? 'en' : 'te';
        const q = (url.searchParams.get('q') || '').trim().slice(0, 160);
        if (!q) {
          return new Response('Missing query text', { status: 400 });
        }
        const upstreamUrl = `https://translate.googleapis.com/translate_tts?ie=UTF-8&tl=${tl}&client=tw-ob&q=${encodeURIComponent(q)}`;
        const upstreamRes = await fetch(upstreamUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0',
          },
          cf: { cacheTtl: 604800, cacheEverything: true },
        });
        if (!upstreamRes.ok) {
          return new Response('TTS upstream error', { status: 502 });
        }
        const reqOrigin = request.headers.get('Origin') || '';
        const allowOrigin = ALLOWED_ORIGINS.has(reqOrigin) ? reqOrigin : SITE_ORIGIN;
        return new Response(upstreamRes.body, {
          status: 200,
          headers: {
            'Content-Type': 'audio/mpeg',
            'Cache-Control': 'public, max-age=604800',
            'Access-Control-Allow-Origin': allowOrigin,
            'Vary': 'Origin',
            'X-Content-Type-Options': 'nosniff',
            'Cross-Origin-Resource-Policy': 'cross-origin',
          },
        });
      }

      // Serve rendered Notice OG JPEG: /og/notice/:file
      const ogNoticeMatch = pathname.match(/^\/og\/notice\/([^/]+)$/);
      if (ogNoticeMatch && (request.method === 'GET' || request.method === 'HEAD')) {
        const id = decodeURIComponent(ogNoticeMatch[1]).replace(/\.(jpe?g|png)$/i, '').trim();
        const imgBytes = await getImageFromDb(env, 'notice', id);
        if (!imgBytes) {
          return Response.redirect(`${SITE_ORIGIN}/og-notice.png`, 302);
        }
        return new Response(imgBytes, {
          status: 200,
          headers: {
            'Content-Type': 'image/jpeg',
            'Cache-Control': 'public, max-age=300',
            'Access-Control-Allow-Origin': '*',
          },
        });
      }

      // Serve rendered Exam OG JPEG: /og/exam/:file
      const ogExamMatch = pathname.match(/^\/og\/exam\/([^/]+)$/);
      if (ogExamMatch && (request.method === 'GET' || request.method === 'HEAD')) {
        const id = decodeURIComponent(ogExamMatch[1]).replace(/\.(jpe?g|png)$/i, '').trim();
        const imgBytes = await getImageFromDb(env, 'exam', id);
        if (!imgBytes) {
          return Response.redirect(`${SITE_ORIGIN}/og-image.png?v=2`, 302);
        }
        return new Response(imgBytes, {
          status: 200,
          headers: {
            'Content-Type': 'image/jpeg',
            'Cache-Control': 'public, max-age=300',
            'Access-Control-Allow-Origin': '*',
          },
        });
      }

      // Admin OG upload/delete endpoints
      const adminMatch = pathname.match(/^\/og\/admin\/(notice|exam)\/([^/]+)$/);
      if (adminMatch) {
        const okAdmin = await verifyAdminFirebaseToken(request, env);
        if (!okAdmin) {
          return json({ error: 'Admin authentication required.' }, request, 401);
        }
        const kind = adminMatch[1];
        const id = decodeURIComponent(adminMatch[2]).trim();
        if (!id) return json({ error: 'Missing id.' }, request, 400);

        if (request.method === 'DELETE') {
          await env.OG_DB.prepare('DELETE FROM og_items WHERE kind = ? AND id = ?').bind(kind, id).run();
          return json({ ok: true, deleted: true }, request);
        }

        if (request.method === 'PUT' || request.method === 'POST') {
          const body = await request.json();
          if (body?.ifMissing) {
            const existing = await env.OG_DB.prepare(
              'SELECT 1 AS ok FROM og_items WHERE kind = ? AND id = ? AND image_b64 IS NOT NULL AND image_b64 != ""'
            )
              .bind(kind, id)
              .first();
            if (existing) {
              return json({ ok: true, id, kind, skipped: true }, request);
            }
          }
          const meta = body?.meta && typeof body.meta === 'object' ? body.meta : {};
          const rawB64 = typeof body?.imageBase64 === 'string' ? cleanBase64(body.imageBase64) : '';
          const imageB64 = rawB64 && rawB64.length < 1_800_000 ? rawB64 : null;
          const updatedAt = meta.updatedAt || new Date().toISOString();
          const storedMeta = {
            ...meta,
            id,
            hasImage: Boolean(imageB64),
            updatedAt,
          };

          await env.OG_DB.prepare(
            `INSERT INTO og_items (kind, id, meta, image_b64, updated_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(kind, id) DO UPDATE SET
               meta = excluded.meta,
               image_b64 = COALESCE(excluded.image_b64, og_items.image_b64),
               updated_at = excluded.updated_at`
          )
            .bind(kind, id, JSON.stringify(storedMeta), imageB64, updatedAt)
            .run();

          return json({ ok: true, id, kind, hasImage: Boolean(imageB64) }, request);
        }
      }

      return json({ error: 'Not found' }, request, 404);
    } catch {
      return json({ error: 'Internal server error.' }, request, 500);
    }
  },
};

async function handleNoticeShare(request, env, workerOrigin, noticeId) {
  const targetUrl = `${SITE_ORIGIN}/?notice=${encodeURIComponent(noticeId)}`;

  let meta = await getMetaFromDb(env, 'notice', noticeId);
  if (!meta) {
    const doc = await fetchFirestoreDoc(env, 'notices', noticeId);
    if (doc && doc.title) {
      meta = {
        id: noticeId,
        title: doc.title,
        examDateTime: doc.examDateTime || '',
        zion: doc.zion || 'ALL',
        priority: doc.priority || 'normal',
        updatedAt: doc.updatedAt || '',
        hasImage: false,
      };
    }
  }

  const orgName = meta?.orgName || 'Exam';
  const title = meta?.title ? `${meta.title} — ${orgName}` : `${orgName} — Official Exam Notice`;
  const description = meta ? formatNoticeDesc(meta) : 'Official Exam Notice on Exam Portal.';
  const ver = meta?.updatedAt ? `?v=${encodeURIComponent(meta.updatedAt)}` : '';
  const hasImage = Boolean(meta?.hasImage);
  const imageUrl = hasImage
    ? `${workerOrigin}/og/notice/${encodeURIComponent(noticeId)}.jpg${ver}`
    : `${SITE_ORIGIN}/og-notice.png`;

  const html = buildOgHtml({
    title,
    description,
    ogUrl: `${workerOrigin}/n/${encodeURIComponent(noticeId)}`,
    targetUrl,
    imageUrl,
    imageType: hasImage ? 'image/jpeg' : 'image/png',
    width: meta?.width || 1200,
    height: meta?.height || (hasImage ? 750 : 630),
    siteName: orgName,
  });

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    },
  });
}

async function handleExamShare(request, env, workerOrigin, examId, liveToken, liveMinsParam) {
  const targetUrl = liveToken
    ? `${SITE_ORIGIN}/?exam=${encodeURIComponent(examId)}&live=${encodeURIComponent(liveToken)}`
    : `${SITE_ORIGIN}/?exam=${encodeURIComponent(examId)}`;

  let meta = await getMetaFromDb(env, 'exam', examId);
  if (!meta) {
    const doc = await fetchFirestoreDoc(env, 'exams', examId);
    if (doc && doc.title) {
      meta = {
        id: examId,
        title: doc.title,
        subtitle: doc.subtitle || '',
        startDateTime: doc.startDateTime || '',
        endDateTime: doc.endDateTime || '',
        questionCount: Array.isArray(doc.questions) ? doc.questions.length : Number(doc.questionCount || 0),
        updatedAt: doc.updatedAt || '',
        hasImage: false,
      };
    }
  }

  const orgName = meta?.orgName || 'Exam';
  const isLive = Boolean(liveToken);
  const liveMins = Number(liveMinsParam) || 0;
  const title = meta?.title
    ? isLive
      ? `Live Exam: ${meta.title} — ${orgName}`
      : `${meta.title} — ${orgName}`
    : `${orgName} — Online Exam`;
  const description = formatExamDesc(meta, isLive, liveMins);
  const ver = meta?.updatedAt ? `?v=${encodeURIComponent(meta.updatedAt)}` : '';
  const hasImage = Boolean(meta?.hasImage);
  const imageUrl = hasImage
    ? `${workerOrigin}/og/exam/${encodeURIComponent(examId)}.jpg${ver}`
    : `${SITE_ORIGIN}/og-image.png?v=2`;

  const ogUrl = liveToken
    ? `${workerOrigin}/e/${encodeURIComponent(examId)}?live=${encodeURIComponent(liveToken)}${liveMins ? `&m=${liveMins}` : ''}`
    : `${workerOrigin}/e/${encodeURIComponent(examId)}`;

  const html = buildOgHtml({
    title,
    description,
    ogUrl,
    targetUrl,
    imageUrl,
    imageType: hasImage ? 'image/jpeg' : 'image/png',
    width: meta?.width || 1200,
    height: meta?.height || 630,
    siteName: orgName,
  });

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    },
  });
}
