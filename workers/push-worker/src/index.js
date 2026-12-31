/**
 * 100% Free Cloudflare Worker for Real Background Web Push (RFC 8291 + RFC 8292)
 * & Scheduled Push Cron for Exam Portal (exam.sni.org.in / exam-sni-app).
 */

const ALLOWED_ORIGINS = new Set([
  'https://exam.sni.org.in',
  'https://exam-sni-app.web.app',
  'https://exam-sni-app.firebaseapp.com',
  'http://localhost:5173',
  'http://localhost:3001',
]);

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  const allowOrigin = ALLOWED_ORIGINS.has(origin) ? origin : 'https://exam.sni.org.in';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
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

// Strict allowlist of official Web Push service domains to prevent SSRF
const ALLOWED_PUSH_HOST_PATTERNS = [
  /^fcm\.googleapis\.com$/i,
  /^android\.googleapis\.com$/i,
  /^updates\.push\.services\.mozilla\.com$/i,
  /\.push\.services\.mozilla\.com$/i,
  /\.notify\.windows\.com$/i,
  /^web\.push\.apple\.com$/i,
  /\.push\.apple\.com$/i,
  /^jmt17\.google\.com$/i,
];

function isValidPushEndpoint(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    if (u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;
    const host = u.hostname.toLowerCase();
    return ALLOWED_PUSH_HOST_PATTERNS.some((re) => re.test(host));
  } catch {
    return false;
  }
}

// Best-effort per-isolate rate limiter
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

// Base64URL helpers
function b64uEncode(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function b64uDecode(str) {
  const clean = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = '='.repeat((4 - (clean.length % 4)) % 4);
  const bin = atob(clean + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concatBytes(...arrays) {
  const total = arrays.reduce((a, b) => a + b.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

// HKDF-SHA-256 (RFC 5869)
async function hmacSha256(keyBytes, dataBytes) {
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, dataBytes));
}

async function hkdfExtract(salt, ikm) {
  return hmacSha256(salt, ikm);
}

async function hkdfExpand(prk, info, length) {
  // Single block (length <= 32)
  const input = concatBytes(info, new Uint8Array([1]));
  const full = await hmacSha256(prk, input);
  return full.slice(0, length);
}

// VAPID key management in KV
async function getOrCreateVapid(env) {
  const stored = await env.PUSH_KV.get('vapid', 'json');
  if (stored && stored.publicKey && stored.privateJwk) {
    return stored;
  }
  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', keyPair.publicKey));
  const privateJwk = await crypto.subtle.exportKey('jwk', keyPair.privateKey);
  const vapid = {
    publicKey: b64uEncode(rawPub),
    privateJwk,
    createdAt: new Date().toISOString(),
  };
  await env.PUSH_KV.put('vapid', JSON.stringify(vapid));
  return vapid;
}

// Sign VAPID JWT (RFC 8292)
async function createVapidAuthHeader(endpoint, vapid, subject) {
  const url = new URL(endpoint);
  const aud = `${url.protocol}//${url.host}`;
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const header = b64uEncode(new TextEncoder().encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payload = b64uEncode(new TextEncoder().encode(JSON.stringify({ aud, exp, sub: subject })));
  const unsigned = `${header}.${payload}`;
  const privKey = await crypto.subtle.importKey(
    'jwk',
    vapid.privateJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      privKey,
      new TextEncoder().encode(unsigned)
    )
  );
  const jwt = `${unsigned}.${b64uEncode(sig)}`;
  return `vapid t=${jwt}, k=${vapid.publicKey}`;
}

// Encrypt Web Push payload using RFC 8291 (aes128gcm)
async function encryptWebPushPayload(p256dhB64, authB64, payloadObj) {
  const uaPub = b64uDecode(p256dhB64);
  const authSecret = b64uDecode(authB64);
  const salt = crypto.getRandomValues(new Uint8Array(16));

  const asKeyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', asKeyPair.publicKey));
  const uaCryptoKey = await crypto.subtle.importKey(
    'raw',
    uaPub,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'ECDH', public: uaCryptoKey },
      asKeyPair.privateKey,
      256
    )
  );

  const enc = new TextEncoder();
  const prkKey = await hkdfExtract(authSecret, ecdhSecret);
  const keyInfo = concatBytes(enc.encode('WebPush: info\0'), uaPub, asPub);
  const ikm = await hkdfExpand(prkKey, keyInfo, 32);

  const prk = await hkdfExtract(salt, ikm);
  const cek = await hkdfExpand(prk, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdfExpand(prk, enc.encode('Content-Encoding: nonce\0'), 12);

  const plaintext = concatBytes(enc.encode(JSON.stringify(payloadObj)), new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, plaintext)
  );

  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096, false);
  return concatBytes(salt, rs, new Uint8Array([asPub.length]), asPub, ciphertext);
}

async function sendSinglePush(sub, payloadObj, vapid, subject) {
  if (!sub.endpoint || !sub.p256dh || !sub.auth || !isValidPushEndpoint(sub.endpoint)) {
    return { ok: false, gone: false, status: 0, error: 'Invalid Web Push endpoint or keys' };
  }
  const body = await encryptWebPushPayload(sub.p256dh, sub.auth, payloadObj);
  const authHeader = await createVapidAuthHeader(sub.endpoint, vapid, subject);
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400',
      Urgency: 'high',
    },
    body,
  });
  if (res.status >= 200 && res.status < 300) {
    return { ok: true, gone: false, status: res.status };
  }
  const gone = res.status === 404 || res.status === 410;
  const errText = await res.text().catch(() => '');
  return { ok: false, gone, status: res.status, error: errText.slice(0, 180) };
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
    const verified = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      pubKey,
      b64uDecode(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
    return verified;
  } catch {
    return false;
  }
}

async function getKvJson(env, key, fallback) {
  const val = await env.PUSH_KV.get(key, 'json');
  return val ?? fallback;
}

async function broadcastToAll(env, { title, body, url, sourceType, itemIds, triggeredBy }) {
  const vapid = await getOrCreateVapid(env);
  const subs = await getKvJson(env, 'subs', []);
  const activeSubs = subs.filter((s) => s.active !== false && s.endpoint && s.p256dh && s.auth);

  const payloadObj = {
    title: title || 'Exam Portal Update',
    body: body || 'New update available. Tap to view.',
    url: url || '/',
    tag: `exam-${Date.now()}`,
    icon: '/icon-192.png?v=3',
    badge: '/icon-192.png?v=3',
  };

  let sentCount = 0;
  let failedCount = 0;
  let removedCount = 0;
  const goneIds = new Set();

  await Promise.all(
    activeSubs.map(async (sub) => {
      try {
        const r = await sendSinglePush(sub, payloadObj, vapid, env.VAPID_SUBJECT || 'mailto:admin11008@gmail.com');
        if (r.ok) {
          sentCount += 1;
        } else if (r.gone) {
          goneIds.add(sub.id);
          removedCount += 1;
        } else {
          failedCount += 1;
        }
      } catch {
        failedCount += 1;
      }
    })
  );

  if (goneIds.size > 0) {
    const remaining = subs.filter((s) => !goneIds.has(s.id));
    await env.PUSH_KV.put('subs', JSON.stringify(remaining));
  }

  const logEntry = {
    id: crypto.randomUUID(),
    title: payloadObj.title,
    body: payloadObj.body,
    url: payloadObj.url,
    sourceType: sourceType || 'custom',
    itemIds: Array.isArray(itemIds) ? itemIds : [],
    sentCount,
    failedCount,
    removedCount,
    totalDevices: activeSubs.length,
    triggeredBy: triggeredBy || 'manual',
    createdAt: new Date().toISOString(),
  };

  const logs = await getKvJson(env, 'logs', []);
  logs.unshift(logEntry);
  await env.PUSH_KV.put('logs', JSON.stringify(logs.slice(0, 100)));

  return {
    ok: true,
    sentCount,
    failedCount,
    removedCount,
    totalDevices: activeSubs.length,
    log: logEntry,
  };
}

async function processDueScheduled(env) {
  const scheduled = await getKvJson(env, 'scheduled', []);
  const nowMs = Date.now();
  let changed = false;

  for (const item of scheduled) {
    if (item.status !== 'pending') continue;
    const dueMs = new Date(item.scheduledAt).getTime();
    if (Number.isNaN(dueMs) || dueMs > nowMs) continue;

    try {
      const res = await broadcastToAll(env, {
        title: item.title || 'Exam Portal Update',
        body: item.message || 'Scheduled exam update. Tap to view.',
        url: item.url || '/',
        sourceType: item.mode === 'items' ? 'batch' : 'custom',
        itemIds: (item.items || []).map((x) => x.id),
        triggeredBy: 'scheduled',
      });
      item.status = 'sent';
      item.sentLogId = res.log?.id || '';
      item.updatedAt = new Date().toISOString();
      changed = true;
    } catch (err) {
      item.status = 'failed';
      item.error = err instanceof Error ? err.message : 'Scheduled send failed';
      item.updatedAt = new Date().toISOString();
      changed = true;
    }
  }

  if (changed) {
    await env.PUSH_KV.put('scheduled', JSON.stringify(scheduled.slice(0, 100)));
  }
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    try {
      // Health check
      if (pathname === '/' || pathname === '/health') {
        return json({ ok: true, service: 'exam-push-worker', time: new Date().toISOString() }, request);
      }

      // Public: Get VAPID public key
      if (pathname === '/push/public-key' && request.method === 'GET') {
        const vapid = await getOrCreateVapid(env);
        const settings = await getKvJson(env, 'settings', { autoSend: true });
        return json({ publicKey: vapid.publicKey, autoSend: Boolean(settings.autoSend) }, request);
      }

      // Public: Subscribe device (strict push endpoint allowlist + rate limit)
      if (pathname === '/push/subscribe' && request.method === 'POST') {
        const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
        if (!checkRateLimit(`sub:${ip}`, 20, 60_000)) {
          return json({ error: 'Too many requests. Please try again later.' }, request, 429);
        }
        const body = await request.json();
        const sub = body?.subscription || {};
        const endpoint = String(sub.endpoint || '').trim();
        const p256dh = String(sub.keys?.p256dh || '').trim();
        const auth = String(sub.keys?.auth || '').trim();
        if (!endpoint || !p256dh || !auth || p256dh.length > 256 || auth.length > 128) {
          return json({ error: 'Valid push subscription with endpoint & keys is required.' }, request, 400);
        }
        if (!isValidPushEndpoint(endpoint)) {
          return json({ error: 'Unsupported push service endpoint.' }, request, 400);
        }

        const subs = await getKvJson(env, 'subs', []);
        const now = new Date().toISOString();
        const existingIdx = subs.findIndex((s) => s.endpoint === endpoint);
        let id;
        let isNew = false;

        if (existingIdx >= 0) {
          id = subs[existingIdx].id;
          subs[existingIdx] = {
            ...subs[existingIdx],
            endpoint,
            p256dh,
            auth,
            deviceLabel: String(body.deviceLabel || subs[existingIdx].deviceLabel || 'Web Device').slice(0, 120),
            zion: String(body.zion || subs[existingIdx].zion || '').slice(0, 100),
            visitorId: String(body.visitorId || subs[existingIdx].visitorId || '').slice(0, 120),
            active: true,
            updatedAt: now,
          };
        } else {
          id = crypto.randomUUID();
          isNew = true;
          subs.unshift({
            id,
            endpoint,
            p256dh,
            auth,
            deviceLabel: String(body.deviceLabel || 'Web Device').slice(0, 120),
            zion: String(body.zion || '').slice(0, 100),
            visitorId: String(body.visitorId || '').slice(0, 120),
            active: true,
            createdAt: now,
            updatedAt: now,
          });
        }

        await env.PUSH_KV.put('subs', JSON.stringify(subs.slice(0, 2000)));
        return json({ ok: true, id, isNew }, request);
      }

      // Public: Unsubscribe device
      if (pathname === '/push/unsubscribe' && request.method === 'POST') {
        const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
        if (!checkRateLimit(`unsub:${ip}`, 20, 60_000)) {
          return json({ error: 'Too many requests.' }, request, 429);
        }
        const body = await request.json().catch(() => ({}));
        const endpoint = String(body?.endpoint || '').trim();
        if (!endpoint) return json({ ok: true, removed: false }, request);
        const subs = await getKvJson(env, 'subs', []);
        const next = subs.filter((s) => s.endpoint !== endpoint);
        const removed = next.length !== subs.length;
        if (removed) await env.PUSH_KV.put('subs', JSON.stringify(next));
        return json({ ok: true, removed }, request);
      }

      // Admin-only routes below
      if (pathname.startsWith('/push/admin/')) {
        const okAdmin = await verifyAdminFirebaseToken(request, env);
        if (!okAdmin) {
          return json({ error: 'Admin authentication required.' }, request, 401);
        }

        if (pathname === '/push/admin/status' && request.method === 'GET') {
          const vapid = await getOrCreateVapid(env);
          const settings = await getKvJson(env, 'settings', { autoSend: true });
          const subs = await getKvJson(env, 'subs', []);
          const logs = await getKvJson(env, 'logs', []);
          const scheduled = await getKvJson(env, 'scheduled', []);

          const publicSubs = subs.map((s) => ({
            id: s.id,
            deviceLabel: s.deviceLabel || 'Web Device',
            zion: s.zion || '',
            userId: s.userId || '',
            active: s.active !== false,
            createdAt: s.createdAt,
            updatedAt: s.updatedAt,
          }));

          return json(
            {
              configured: true,
              publicKey: vapid.publicKey,
              autoSend: Boolean(settings.autoSend),
              deviceCount: publicSubs.filter((s) => s.active).length,
              totalSentCount: logs.reduce((a, l) => a + Number(l.sentCount || 0), 0),
              pendingScheduledCount: scheduled.filter((s) => s.status === 'pending').length,
              subscriptions: publicSubs,
              scheduled,
              logs,
            },
            request
          );
        }

        if (pathname === '/push/admin/settings' && request.method === 'PUT') {
          const body = await request.json();
          const autoSend = Boolean(body?.autoSend);
          await env.PUSH_KV.put('settings', JSON.stringify({ autoSend }));
          return json({ ok: true, autoSend }, request);
        }

        if (pathname === '/push/admin/send' && request.method === 'POST') {
          const body = await request.json();
          const title = String(body?.title || 'Exam Portal Update').trim();
          const message = String(body?.message || 'New update available. Tap to view.').trim();
          const targetUrl = String(body?.url || '/').trim() || '/';
          const scheduledAt = body?.scheduledAt ? String(body.scheduledAt).trim() : '';

          if (scheduledAt && new Date(scheduledAt).getTime() > Date.now() + 15000) {
            const now = new Date().toISOString();
            const entry = {
              id: crypto.randomUUID(),
              mode: body?.mode === 'items' ? 'items' : 'custom',
              title,
              message,
              url: targetUrl,
              priority: body?.priority === 'important' ? 'important' : 'normal',
              saveAsNotice: Boolean(body?.saveAsNotice),
              zion: String(body?.zion || 'ALL'),
              items: Array.isArray(body?.items) ? body.items : [],
              scheduledAt,
              status: 'pending',
              createdAt: now,
              updatedAt: now,
            };
            const scheduled = await getKvJson(env, 'scheduled', []);
            scheduled.unshift(entry);
            await env.PUSH_KV.put('scheduled', JSON.stringify(scheduled.slice(0, 100)));
            return json(
              {
                ok: true,
                scheduled: true,
                scheduledPush: entry,
                sentCount: 0,
                failedCount: 0,
                removedCount: 0,
                totalDevices: 0,
              },
              request
            );
          }

          const res = await broadcastToAll(env, {
            title,
            body: message,
            url: targetUrl,
            sourceType: body?.sourceType || (body?.mode === 'items' ? 'batch' : 'custom'),
            itemIds: Array.isArray(body?.itemIds) ? body.itemIds : [],
            triggeredBy: body?.triggeredBy || 'manual',
          });
          return json(res, request);
        }

        if (pathname.startsWith('/push/admin/scheduled/') && request.method === 'DELETE') {
          const id = pathname.split('/').pop();
          const scheduled = await getKvJson(env, 'scheduled', []);
          const next = scheduled.filter((s) => s.id !== id);
          await env.PUSH_KV.put('scheduled', JSON.stringify(next));
          return json({ ok: true, deleted: next.length !== scheduled.length }, request);
        }

        if (pathname.startsWith('/push/admin/subscriptions/') && request.method === 'DELETE') {
          const id = pathname.split('/').pop();
          const subs = await getKvJson(env, 'subs', []);
          const next = subs.filter((s) => s.id !== id);
          await env.PUSH_KV.put('subs', JSON.stringify(next));
          return json({ ok: true, removed: next.length !== subs.length }, request);
        }

        if (pathname === '/push/admin/logs' && request.method === 'DELETE') {
          await env.PUSH_KV.put('logs', JSON.stringify([]));
          return json({ ok: true }, request);
        }
      }

      return json({ error: 'Not found' }, request, 404);
    } catch {
      return json({ error: 'Internal server error.' }, request, 500);
    }
  },

  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(processDueScheduled(env));
  },
};
