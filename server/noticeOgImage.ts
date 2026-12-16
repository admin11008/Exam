import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';

export interface NoticeOgInput {
  id: string;
  title: string;
  message: string;
  examDateTime?: string;
  zion: string;
  priority: 'normal' | 'important';
  updatedAt?: string;
}

interface InlineStyle {
  color?: string;
  backgroundColor?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  fontSize?: number;
}

type InlinePiece =
  | { kind: 'text'; text: string; style: InlineStyle }
  | { kind: 'emoji'; emoji: string; style: InlineStyle };

type DocBlock =
  | { type: 'line'; pieces: InlinePiece[]; isBlank?: boolean; align?: 'left' | 'center' | 'right' }
  | { type: 'youtube'; videoId: string; title?: string }
  | { type: 'image'; src: string }
  | { type: 'video'; src: string };

const CARD_WIDTH = 1200;
const CARD_PAD = 18;
const INNER_PAD_X = 36;
const CONTENT_X = CARD_PAD + INNER_PAD_X; // 54
const CONTENT_WIDTH = CARD_WIDTH - CONTENT_X * 2; // 1092
const BASE_FONT_SIZE = 22;

const fontFiles = (() => {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), 'server/fonts'),
    path.resolve(currentDir, 'fonts'),
  ];
  const dir = candidates.find((d) => fs.existsSync(d)) || candidates[0];
  const names = [
    'NotoSans-400.ttf',
    'NotoSans-700.ttf',
    'NotoSans-400italic.ttf',
    'NotoSans-700italic.ttf',
    'NotoSansTelugu-400.ttf',
    'NotoSansTelugu-700.ttf',
  ];
  return names.map((n) => path.join(dir, n)).filter((p) => fs.existsSync(p));
})();

const RESVG_FONT_OPTS = {
  font: {
    fontFiles,
    loadSystemFonts: false,
    defaultFontFamily: 'Noto Sans',
  },
};

const widthCache = new Map<string, number>();
const remoteAssetCache = new Map<string, string | null>();
const renderedNoticeCache = new Map<
  string,
  { jpeg: Buffer; png: Buffer; width: number; height: number; createdAt: number }
>();

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_m, d) => {
      const code = Number(d);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => {
      const code = parseInt(h, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/\u200B/g, '');
}

function measureTextWidth(text: string, fontSize: number, bold?: boolean, italic?: boolean): number {
  if (!text) return 0;
  const trimmed = text.replace(/ +$/, '');
  const trailingSpaces = text.length - trimmed.length;
  const leadingSpaces = text.length - text.replace(/^ +/, '').length;

  let baseWidth = 0;
  if (trimmed.length > 0) {
    const key = `${fontSize}|${bold ? 1 : 0}|${italic ? 1 : 0}|${trimmed}`;
    const cached = widthCache.get(key);
    if (cached !== undefined) {
      baseWidth = cached;
    } else {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="140"><text x="10" y="70" font-family="Noto Sans, Noto Sans Telugu" font-size="${fontSize}" font-weight="${bold ? 700 : 400}" font-style="${italic ? 'italic' : 'normal'}">${escapeXml(trimmed)}</text></svg>`;
      try {
        const bbox = new Resvg(svg, RESVG_FONT_OPTS).getBBox();
        baseWidth = bbox ? bbox.width : trimmed.length * fontSize * 0.55;
      } catch {
        baseWidth = trimmed.length * fontSize * 0.55;
      }
      if (widthCache.size > 5000) widthCache.clear();
      widthCache.set(key, baseWidth);
    }
  }

  const spaceW = fontSize * 0.28;
  return baseWidth + (trailingSpaces + leadingSpaces) * spaceW;
}

function normalizeColor(raw?: string): string | undefined {
  if (!raw) return undefined;
  const c = raw.trim();
  if (!c || c === 'transparent' || c === 'inherit' || c === 'initial') return undefined;
  const rgbMatch = c.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgbMatch) {
    const hex = (n: string) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0');
    return `#${hex(rgbMatch[1])}${hex(rgbMatch[2])}${hex(rgbMatch[3])}`;
  }
  if (/^#[0-9a-f]{3,8}$/i.test(c) || /^[a-z]+$/i.test(c)) return c;
  return undefined;
}

function parseStyleAttr(styleStr: string): Partial<InlineStyle> & { align?: 'left' | 'center' | 'right' } {
  const out: Partial<InlineStyle> & { align?: 'left' | 'center' | 'right' } = {};
  for (const decl of styleStr.split(';')) {
    const colon = decl.indexOf(':');
    if (colon === -1) continue;
    const prop = decl.slice(0, colon).trim().toLowerCase();
    const val = decl.slice(colon + 1).trim();
    if (!val) continue;
    if (prop === 'color') {
      const c = normalizeColor(val);
      if (c) out.color = c;
    } else if (prop === 'background-color' || prop === 'background') {
      const bg = normalizeColor(val);
      if (bg && bg !== '#ffffff' && bg !== 'white') out.backgroundColor = bg;
    } else if (prop === 'font-size') {
      const px = parseFloat(val);
      if (Number.isFinite(px) && px > 0) {
        out.fontSize = Math.round(Math.max(19, Math.min(34, px * 1.18)));
      }
    } else if (prop === 'font-weight') {
      if (val === 'bold' || val === 'bolder' || Number(val) >= 600) out.bold = true;
    } else if (prop === 'font-style') {
      if (val === 'italic' || val === 'oblique') out.italic = true;
    } else if (prop === 'text-decoration' || prop === 'text-decoration-line') {
      if (val.includes('underline')) out.underline = true;
      if (val.includes('line-through')) out.strike = true;
    } else if (prop === 'text-align') {
      if (val === 'center' || val === 'right' || val === 'left') out.align = val;
    }
  }
  return out;
}

function extractYouTubeId(url: string): string | null {
  const m =
    url.match(/youtube(?:-nocookie)?\.com\/embed\/([A-Za-z0-9_-]{6,})/i) ||
    url.match(/youtube\.com\/watch\?[^"'\s]*v=([A-Za-z0-9_-]{6,})/i) ||
    url.match(/youtu\.be\/([A-Za-z0-9_-]{6,})/i) ||
    url.match(/youtube\.com\/shorts\/([A-Za-z0-9_-]{6,})/i);
  return m ? m[1] : null;
}

function splitTextAndEmojis(text: string, style: InlineStyle): InlinePiece[] {
  if (!text) return [];
  const pieces: InlinePiece[] = [];
  const emojiRe =
    /(?:\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?)*|\p{Regional_Indicator}{2})/gu;
  let lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = emojiRe.exec(text)) !== null) {
    if (m.index > lastIndex) {
      pieces.push({ kind: 'text', text: text.slice(lastIndex, m.index), style });
    }
    pieces.push({ kind: 'emoji', emoji: m[0], style });
    lastIndex = m.index + m[0].length;
  }
  if (lastIndex < text.length) {
    pieces.push({ kind: 'text', text: text.slice(lastIndex), style });
  }
  return pieces;
}

function parseNoticeHtmlToBlocks(rawHtml: string): DocBlock[] {
  const html = (rawHtml || '').trim();
  if (!html) return [];

  const blocks: DocBlock[] = [];
  let currentPieces: InlinePiece[] = [];
  let currentAlign: 'left' | 'center' | 'right' | undefined;
  const styleStack: Array<{ tag: string; style: InlineStyle }> = [
    { tag: 'root', style: { color: '#1e293b', fontSize: BASE_FONT_SIZE } },
  ];

  const mergedStyle = (): InlineStyle => {
    const res: InlineStyle = { color: '#1e293b', fontSize: BASE_FONT_SIZE };
    for (const entry of styleStack) {
      Object.assign(res, entry.style);
    }
    return res;
  };

  const flushLine = (forceBlank = false) => {
    const hasContent = currentPieces.some((p) =>
      p.kind === 'emoji' ? true : p.text.replace(/\s+/g, '').length > 0
    );
    if (hasContent) {
      blocks.push({ type: 'line', pieces: currentPieces, align: currentAlign });
    } else if (forceBlank) {
      const prev = blocks[blocks.length - 1];
      if (prev && !(prev.type === 'line' && prev.isBlank)) {
        blocks.push({ type: 'line', pieces: [], isBlank: true });
      }
    }
    currentPieces = [];
    currentAlign = undefined;
  };

  const tokenRe = /<[^>]+>|[^<]+/g;
  const tokens = html.match(tokenRe) || [];

  for (const tok of tokens) {
    if (!tok.startsWith('<')) {
      const decoded = decodeHtmlEntities(tok).replace(/\r?\n/g, ' ');
      if (!decoded) continue;
      if (currentPieces.length === 0 && !decoded.trim()) continue;
      currentPieces.push(...splitTextAndEmojis(decoded, mergedStyle()));
      continue;
    }

    const closeMatch = tok.match(/^<\/\s*([a-z0-9]+)/i);
    if (closeMatch) {
      const tag = closeMatch[1].toLowerCase();
      for (let i = styleStack.length - 1; i >= 1; i--) {
        if (styleStack[i].tag === tag) {
          styleStack.splice(i, 1);
          break;
        }
      }
      if (['div', 'p', 'h1', 'h2', 'h3', 'h4', 'li', 'blockquote', 'section'].includes(tag)) {
        flushLine(false);
      }
      continue;
    }

    const openMatch = tok.match(/^<\s*([a-z0-9]+)([\s\S]*?)(\/?)>$/i);
    if (!openMatch) continue;
    const tag = openMatch[1].toLowerCase();
    const attrs = openMatch[2] || '';
    const selfClosing = Boolean(openMatch[3]);

    const getAttr = (name: string): string => {
      const m =
        attrs.match(new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i')) ||
        attrs.match(new RegExp(`\\b${name}\\s*=\\s*'([^']*)'`, 'i')) ||
        attrs.match(new RegExp(`\\b${name}\\s*=\\s*([^\\s>]+)`, 'i'));
      return m ? decodeHtmlEntities(m[1]) : '';
    };

    if (tag === 'br') {
      if (currentPieces.length > 0) flushLine(false);
      else flushLine(true);
      continue;
    }

    if (tag === 'iframe') {
      const src = getAttr('src');
      const ytId = extractYouTubeId(src);
      if (ytId) {
        flushLine(false);
        blocks.push({ type: 'youtube', videoId: ytId, title: getAttr('title') || 'YouTube Video' });
      }
      continue;
    }

    if (tag === 'img') {
      const src = getAttr('src');
      if (src) {
        flushLine(false);
        blocks.push({ type: 'image', src });
      }
      continue;
    }

    if (tag === 'video') {
      const src = getAttr('src');
      if (src) {
        flushLine(false);
        blocks.push({ type: 'video', src });
      }
      continue;
    }

    if (tag === 'source') {
      const src = getAttr('src');
      if (src && blocks[blocks.length - 1]?.type !== 'video') {
        flushLine(false);
        blocks.push({ type: 'video', src });
      }
      continue;
    }

    if (['div', 'p', 'h1', 'h2', 'h3', 'h4', 'li', 'blockquote', 'section'].includes(tag)) {
      if (currentPieces.length > 0) flushLine(false);
      if (tag === 'li') {
        currentPieces.push({ kind: 'text', text: '• ', style: mergedStyle() });
      }
    }

    if (selfClosing) continue;

    const nextStyle: InlineStyle = {};
    if (tag === 'b' || tag === 'strong') nextStyle.bold = true;
    if (tag === 'i' || tag === 'em') nextStyle.italic = true;
    if (tag === 'u') nextStyle.underline = true;
    if (tag === 's' || tag === 'del' || tag === 'strike') nextStyle.strike = true;
    if (tag === 'h1') {
      nextStyle.bold = true;
      nextStyle.fontSize = 30;
    } else if (tag === 'h2') {
      nextStyle.bold = true;
      nextStyle.fontSize = 26;
    } else if (tag === 'h3' || tag === 'h4') {
      nextStyle.bold = true;
      nextStyle.fontSize = 23;
    } else if (tag === 'a') {
      nextStyle.color = '#4f46e5';
      nextStyle.underline = true;
    }

    const fontColor = tag === 'font' ? normalizeColor(getAttr('color')) : undefined;
    if (fontColor) nextStyle.color = fontColor;

    const styleAttr = getAttr('style');
    if (styleAttr) {
      const parsed = parseStyleAttr(styleAttr);
      const { align, ...styleRest } = parsed;
      Object.assign(nextStyle, styleRest);
      if (align) currentAlign = align;
    }

    styleStack.push({ tag, style: nextStyle });
  }

  flushLine(false);

  while (blocks.length > 0 && blocks[blocks.length - 1].type === 'line' && (blocks[blocks.length - 1] as { isBlank?: boolean }).isBlank) {
    blocks.pop();
  }
  while (blocks.length > 0 && blocks[0].type === 'line' && (blocks[0] as { isBlank?: boolean }).isBlank) {
    blocks.shift();
  }
  return blocks;
}

function emojiToTwemojiCode(emoji: string): string {
  const cps = Array.from(emoji).map((ch) => ch.codePointAt(0)!.toString(16));
  const filtered = cps.includes('200d') ? cps : cps.filter((c) => c !== 'fe0f');
  return filtered.join('-').toLowerCase();
}

async function fetchAsDataUri(url: string, mimeOverride?: string, timeoutMs = 2500): Promise<string | null> {
  if (remoteAssetCache.has(url)) return remoteAssetCache.get(url) ?? null;

  if (url.startsWith('/uploads/')) {
    const safeName = path.basename(url.split('?')[0]);
    const localPath = path.resolve(process.cwd(), 'data/uploads', safeName);
    try {
      if (fs.existsSync(localPath)) {
        const buf = fs.readFileSync(localPath);
        const ext = path.extname(safeName).toLowerCase();
        const mime =
          mimeOverride ||
          (ext === '.png'
            ? 'image/png'
            : ext === '.webp'
              ? 'image/webp'
              : ext === '.gif'
                ? 'image/gif'
                : ext === '.svg'
                  ? 'image/svg+xml'
                  : 'image/jpeg');
        const uri = `data:${mime};base64,${buf.toString('base64')}`;
        remoteAssetCache.set(url, uri);
        return uri;
      }
    } catch {
      remoteAssetCache.set(url, null);
      return null;
    }
  }

  if (!/^https?:\/\//i.test(url)) {
    remoteAssetCache.set(url, null);
    return null;
  }

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ac.signal });
    if (!res.ok) {
      remoteAssetCache.set(url, null);
      return null;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const ct = mimeOverride || res.headers.get('content-type')?.split(';')[0] || 'image/png';
    const uri = `data:${ct};base64,${buf.toString('base64')}`;
    if (remoteAssetCache.size > 400) remoteAssetCache.clear();
    remoteAssetCache.set(url, uri);
    return uri;
  } catch {
    remoteAssetCache.set(url, null);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function formatExamDateBanner(raw?: string): { formattedDate: string; countdownLabel: string; isPassed: boolean } {
  if (!raw) return { formattedDate: '', countdownLabel: '', isPassed: false };
  const isIsoWithZone = /([zZ]|[+-]\d{2}:?\d{2})$/.test(raw);
  const dt = new Date(isIsoWithZone ? raw : `${raw}:00+05:30`);
  if (Number.isNaN(dt.getTime())) {
    return { formattedDate: raw, countdownLabel: '', isPassed: false };
  }
  const formattedDate = dt.toLocaleString('en-US', {
    timeZone: 'Asia/Kolkata',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  const diffMs = dt.getTime() - Date.now();
  if (diffMs <= 0) {
    return { formattedDate, countdownLabel: 'Passed', isPassed: true };
  }
  const totalSecs = Math.max(1, Math.floor(diffMs / 1000));
  const days = Math.floor(totalSecs / 86400);
  const hours = Math.floor((totalSecs % 86400) / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  let countdownLabel = '';
  if (days > 0) countdownLabel = `In ${days}d ${hours}h ${pad(mins)}m ${pad(secs)}s`;
  else if (hours > 0) countdownLabel = `In ${hours}h ${pad(mins)}m ${pad(secs)}s`;
  else if (mins > 0) countdownLabel = `In ${mins}m ${pad(secs)}s`;
  else countdownLabel = `In ${secs}s`;
  return { formattedDate, countdownLabel, isPassed: false };
}

interface WrappedSegment {
  kind: 'text' | 'emoji';
  text?: string;
  emojiUri?: string;
  style: InlineStyle;
  width: number;
  fontSize: number;
}

interface WrappedRow {
  segments: WrappedSegment[];
  maxFontSize: number;
  lineHeight: number;
  align?: 'left' | 'center' | 'right';
}

function wrapLinePieces(
  pieces: InlinePiece[],
  emojiUris: Map<string, string | null>,
  maxWidth: number,
  fontScale: number,
  align?: 'left' | 'center' | 'right'
): WrappedRow[] {
  const tokens: WrappedSegment[] = [];
  for (const p of pieces) {
    const fs = Math.max(14, Math.round((p.style.fontSize || BASE_FONT_SIZE) * fontScale));
    if (p.kind === 'emoji') {
      const uri = emojiUris.get(p.emoji) ?? null;
      if (!uri) continue;
      tokens.push({ kind: 'emoji', emojiUri: uri, style: p.style, width: fs * 1.05, fontSize: fs });
    } else {
      const parts = p.text.split(/( +)/);
      for (const part of parts) {
        if (!part) continue;
        const w = measureTextWidth(part, fs, p.style.bold, p.style.italic);
        tokens.push({ kind: 'text', text: part, style: p.style, width: w, fontSize: fs });
      }
    }
  }

  const rows: WrappedRow[] = [];
  let cur: WrappedSegment[] = [];
  let curW = 0;

  const pushRow = () => {
    while (cur.length > 0 && cur[cur.length - 1].kind === 'text' && !(cur[cur.length - 1].text || '').trim()) {
      cur.pop();
    }
    if (cur.length === 0) return;
    const maxFs = cur.reduce((m, s) => Math.max(m, s.fontSize), Math.round(BASE_FONT_SIZE * fontScale));
    rows.push({ segments: cur, maxFontSize: maxFs, lineHeight: Math.round(maxFs * 1.42), align });
    cur = [];
    curW = 0;
  };

  for (const tok of tokens) {
    const isSpaceOnly = tok.kind === 'text' && !(tok.text || '').trim();
    if (cur.length === 0 && isSpaceOnly) continue;
    if (curW + tok.width > maxWidth && cur.length > 0 && !isSpaceOnly) {
      pushRow();
    }
    cur.push(tok);
    curW += tok.width;
  }
  pushRow();

  return rows;
}

export async function renderNoticeOgImage(
  notice: NoticeOgInput,
  orgName: string,
  hostDomain = 'exam.sni.org.in'
): Promise<{ jpeg: Buffer; png: Buffer; width: number; height: number }> {
  const bucket = Math.floor(Date.now() / (5 * 60 * 1000));
  const cacheKey = `${notice.id}|${notice.updatedAt || ''}|${orgName}|${bucket}`;
  const cached = renderedNoticeCache.get(cacheKey);
  if (cached) {
    return { jpeg: cached.jpeg, png: cached.png, width: cached.width, height: cached.height };
  }

  const blocks = parseNoticeHtmlToBlocks(notice.message || '');

  // Pre-fetch emojis and media in parallel
  const emojiSet = new Set<string>();
  const ytIds: string[] = [];
  const imgSrcs: string[] = [];
  const videoSrcs: string[] = [];

  for (const b of blocks) {
    if (b.type === 'line') {
      for (const p of b.pieces) {
        if (p.kind === 'emoji') emojiSet.add(p.emoji);
      }
    } else if (b.type === 'youtube' && !ytIds.includes(b.videoId)) {
      ytIds.push(b.videoId);
    } else if (b.type === 'image' && !imgSrcs.includes(b.src)) {
      imgSrcs.push(b.src);
    } else if (b.type === 'video' && !videoSrcs.includes(b.src)) {
      videoSrcs.push(b.src);
    }
  }
  for (const p of splitTextAndEmojis(notice.title, { fontSize: 28 })) {
    if (p.kind === 'emoji') emojiSet.add(p.emoji);
  }

  const emojiUris = new Map<string, string | null>();
  const ytUris = new Map<string, string | null>();
  const imgUris = new Map<string, string | null>();

  await Promise.all([
    ...[...emojiSet].map(async (em) => {
      const code = emojiToTwemojiCode(em);
      const url = `https://cdn.jsdelivr.net/gh/jdecked/twemoji@latest/assets/svg/${code}.svg`;
      emojiUris.set(em, await fetchAsDataUri(url, 'image/svg+xml', 2000));
    }),
    ...ytIds.map(async (id) => {
      let uri = await fetchAsDataUri(`https://i.ytimg.com/vi/${id}/hqdefault.jpg`, 'image/jpeg', 2500);
      if (!uri) uri = await fetchAsDataUri(`https://i.ytimg.com/vi/${id}/mqdefault.jpg`, 'image/jpeg', 2000);
      ytUris.set(id, uri);
    }),
    ...imgSrcs.map(async (src) => {
      imgUris.set(src, await fetchAsDataUri(src, undefined, 2500));
    }),
  ]);

  const { formattedDate, countdownLabel, isPassed } = formatExamDateBanner(notice.examDateTime);

  const hasMedia =
    ytIds.length > 0 ||
    imgSrcs.some((s) => Boolean(imgUris.get(s))) ||
    videoSrcs.length > 0;

  // Landscape card dimensions tailored for WhatsApp/Telegram large link preview (< 300KB, width > height, 1.6:1 / 16:9)
  const CARD_HEIGHT = hasMedia ? 750 : 675;
  const HEADER_Y = CARD_PAD + 24; // 42
  const FOOTER_Y = CARD_HEIGHT - CARD_PAD - 52; // bottom footer divider

  const lineBlocks = blocks.filter((b): b is Extract<DocBlock, { type: 'line' }> => b.type === 'line');
  const firstLineText =
    lineBlocks[0] && !lineBlocks[0].isBlank
      ? lineBlocks[0].pieces.map((p) => (p.kind === 'text' ? p.text : p.emoji)).join('').trim()
      : '';
  const messageRepeatsTitle =
    firstLineText.length > 0 &&
    firstLineText.toLowerCase() === (notice.title || '').trim().toLowerCase();

  // If message starts with big title line, render that cleanly at top spanning full width, then split remaining body!
  const topTitleBlock = messageRepeatsTitle ? lineBlocks[0] : null;
  const bodyBlocks = messageRepeatsTitle ? lineBlocks.slice(1) : lineBlocks;

  // Trim leading blank lines after extracted title
  while (bodyBlocks.length > 0 && bodyBlocks[0].isBlank) {
    bodyBlocks.shift();
  }

  // Top title row layout
  const titlePieces = topTitleBlock
    ? topTitleBlock.pieces.map((p) => ({
        ...p,
        style: { ...p.style, fontSize: Math.max(28, Math.min(34, p.style.fontSize || 32)) },
      }))
    : splitTextAndEmojis(notice.title, { bold: true, color: '#4f46e5', fontSize: 32 });
  const titleRows = wrapLinePieces(titlePieces, emojiUris, CONTENT_WIDTH, 1.0);
  const titleStartY = HEADER_Y + 52; // 94
  let titleEndY = titleStartY;
  for (const r of titleRows) titleEndY += r.lineHeight;

  const bodyTopY = titleEndY + 12;
  const bodyAvailH = FOOTER_Y - 14 - bodyTopY;

  // Text column geometry: 2-column if media exists, or wide single column if text-only
  const textColX = CONTENT_X;
  const textColW = hasMedia ? 576 : CONTENT_WIDTH;
  const mediaColX = CONTENT_X + 604;
  const mediaColW = CONTENT_WIDTH - 604; // 488

  // Auto-scale text lines so 100% of body fits comfortably inside bodyAvailH without clipping!
  const layoutBody = (scale: number) => {
    const items: Array<{ row: WrappedRow; y: number }> = [];
    let y = bodyTopY;
    for (const b of bodyBlocks) {
      if (b.isBlank) {
        y += Math.round(12 * scale);
        continue;
      }
      const wrapped = wrapLinePieces(b.pieces, emojiUris, textColW, scale, b.align);
      for (const r of wrapped) {
        items.push({ row: r, y });
        y += r.lineHeight;
      }
      y += Math.round(3 * scale);
    }
    return { items, usedH: y - bodyTopY };
  };

  let bestLayout = layoutBody(1.0);
  if (bestLayout.usedH > bodyAvailH) {
    const scales = [0.92, 0.85, 0.78, 0.72, 0.66, 0.60];
    for (const s of scales) {
      const attempt = layoutBody(s);
      bestLayout = attempt;
      if (attempt.usedH <= bodyAvailH) break;
    }
  }

  // Filter any overflow only as an extreme safety guard on 30-paragraph notices
  const visibleRows = bestLayout.items.filter((it) => it.y + it.row.lineHeight <= FOOTER_Y - 6);

  const isImportant = notice.priority === 'important';
  const cardStroke = isImportant ? '#fde047' : '#cbd5e1';

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}">`
  );
  parts.push(`<defs>`);
  parts.push(
    `<linearGradient id="ytShade" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#0f172a" stop-opacity="0.65"/><stop offset="45%" stop-color="#0f172a" stop-opacity="0.1"/><stop offset="100%" stop-color="#0f172a" stop-opacity="0.72"/></linearGradient>`
  );
  parts.push(`</defs>`);

  // Outer frame + main card
  parts.push(`<rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="#f8fafc"/>`);
  parts.push(
    `<rect x="${CARD_PAD}" y="${CARD_PAD}" width="${CARD_WIDTH - CARD_PAD * 2}" height="${CARD_HEIGHT - CARD_PAD * 2}" rx="26" fill="#ffffff" stroke="${cardStroke}" stroke-width="3"/>`
  );

  // Header Badges
  let badgeX = CONTENT_X;
  const pLabel = isImportant ? 'Important' : 'Notice';
  const pW = measureTextWidth(pLabel, 17, true) + 44;
  parts.push(
    `<rect x="${badgeX}" y="${HEADER_Y}" width="${pW}" height="36" rx="18" fill="${isImportant ? '#fff1f2' : '#fef3c7'}" stroke="${isImportant ? '#fecdd3' : '#fde68a'}" stroke-width="1.5"/>`
  );
  parts.push(
    `<path d="M${badgeX + 17} ${HEADER_Y + 22}h11l-1.4-2.3v-3.8a4.2 4.2 0 0 0-8.2 0v3.8L${badgeX + 17} ${HEADER_Y + 22}zm4 2.4a1.8 1.8 0 0 0 3.2 0" fill="none" stroke="${isImportant ? '#be123c' : '#b45309'}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
  );
  parts.push(
    `<text x="${badgeX + 34}" y="${HEADER_Y + 24}" font-family="Noto Sans, Noto Sans Telugu" font-size="17" font-weight="700" fill="${isImportant ? '#be123c' : '#b45309'}">${escapeXml(pLabel)}</text>`
  );
  badgeX += pW + 12;

  const zionLabel = notice.zion === 'ALL' ? 'All Zions' : notice.zion;
  const zW = measureTextWidth(zionLabel, 17, true) + 28;
  parts.push(
    `<rect x="${badgeX}" y="${HEADER_Y}" width="${zW}" height="36" rx="18" fill="#f1f5f9" stroke="#e2e8f0" stroke-width="1.5"/>`
  );
  parts.push(
    `<text x="${badgeX + 14}" y="${HEADER_Y + 24}" font-family="Noto Sans, Noto Sans Telugu" font-size="17" font-weight="700" fill="#475569">${escapeXml(zionLabel)}</text>`
  );

  if (countdownLabel) {
    const cW = measureTextWidth(countdownLabel, 17, true) + 42;
    const cX = CONTENT_X + CONTENT_WIDTH - cW;
    parts.push(
      `<rect x="${cX}" y="${HEADER_Y}" width="${cW}" height="36" rx="18" fill="${isPassed ? '#f1f5f9' : '#fefce8'}" stroke="${isPassed ? '#cbd5e1' : '#fde68a'}" stroke-width="1.5"/>`
    );
    parts.push(
      `<circle cx="${cX + 19}" cy="${HEADER_Y + 18}" r="7" fill="none" stroke="${isPassed ? '#64748b' : '#b45309'}" stroke-width="1.8"/>`
    );
    parts.push(
      `<path d="M${cX + 19} ${HEADER_Y + 13.8}v4.5l2.8 1.6" fill="none" stroke="${isPassed ? '#64748b' : '#b45309'}" stroke-width="1.8" stroke-linecap="round"/>`
    );
    parts.push(
      `<text x="${cX + 32}" y="${HEADER_Y + 24}" font-family="Noto Sans, Noto Sans Telugu" font-size="17" font-weight="700" fill="${isPassed ? '#475569' : '#92400e'}">${escapeXml(countdownLabel)}</text>`
    );
  }

  const renderRow = (row: WrappedRow, topY: number, colX: number, colW: number) => {
    const totalRowW = row.segments.reduce((s, seg) => s + seg.width, 0);
    let drawX = colX;
    if (row.align === 'center') drawX = colX + Math.max(0, (colW - totalRowW) / 2);
    else if (row.align === 'right') drawX = colX + Math.max(0, colW - totalRowW);

    const baselineY = topY + Math.round(row.maxFontSize * 1.02);

    // Highlight background pills (merged seamlessly across contiguous tokens with same bg color)
    const highlightSpans: Array<{ x: number; w: number; bg: string; top: number; h: number }> = [];
    let hx = drawX;
    for (const seg of row.segments) {
      const bg = seg.style.backgroundColor;
      const hasVisible = seg.kind === 'emoji' || (seg.text || '').trim().length > 0;
      const bgTop = baselineY - Math.round(seg.fontSize * 0.9);
      const bgH = Math.round(seg.fontSize * 1.22);
      const last = highlightSpans[highlightSpans.length - 1];
      if (bg) {
        if (last && last.bg === bg && Math.abs(hx - (last.x + last.w)) <= 1.5) {
          last.w += seg.width;
          last.top = Math.min(last.top, bgTop);
          last.h = Math.max(last.h, bgH);
        } else if (hasVisible) {
          highlightSpans.push({ x: hx, w: seg.width, bg, top: bgTop, h: bgH });
        }
      }
      hx += seg.width;
    }
    for (const span of highlightSpans) {
      parts.push(
        `<rect x="${Math.round(span.x - 5)}" y="${span.top}" width="${Math.round(span.w + 10)}" height="${span.h}" rx="6" fill="${escapeXml(span.bg)}"/>`
      );
    }

    // Text & inline Twemoji SVG icons
    let tx = drawX;
    for (const seg of row.segments) {
      if (seg.kind === 'emoji' && seg.emojiUri) {
        const emSize = Math.round(seg.fontSize * 0.98);
        const emY = baselineY - Math.round(seg.fontSize * 0.82);
        parts.push(`<image x="${Math.round(tx)}" y="${emY}" width="${emSize}" height="${emSize}" href="${seg.emojiUri}"/>`);
      } else if (seg.kind === 'text' && seg.text) {
        const weight = seg.style.bold ? 700 : 400;
        const fStyle = seg.style.italic ? 'italic' : 'normal';
        const color = seg.style.color || '#1e293b';
        const deco =
          seg.style.underline && seg.style.strike
            ? 'underline line-through'
            : seg.style.underline
              ? 'underline'
              : seg.style.strike
                ? 'line-through'
                : 'none';
        parts.push(
          `<text x="${Math.round(tx)}" y="${baselineY}" font-family="Noto Sans, Noto Sans Telugu" font-size="${seg.fontSize}" font-weight="${weight}" font-style="${fStyle}" fill="${escapeXml(color)}"${deco !== 'none' ? ` text-decoration="${deco}"` : ''}>${escapeXml(seg.text)}</text>`
        );
      }
      tx += seg.width;
    }
  };

  // Render Title
  let ty = titleStartY;
  for (const r of titleRows) {
    renderRow(r, ty, CONTENT_X, CONTENT_WIDTH);
    ty += r.lineHeight;
  }

  // Subtle divider under Title
  parts.push(`<line x1="${CONTENT_X}" y1="${bodyTopY - 6}" x2="${CONTENT_X + CONTENT_WIDTH}" y2="${bodyTopY - 6}" stroke="#f1f5f9" stroke-width="2"/>`);

  // Render Left / Body Text
  for (const it of visibleRows) {
    renderRow(it.row, it.y, textColX, textColW);
  }

  // Render Right Column Media (when notice includes YouTube / uploaded image / video)
  if (hasMedia) {
    let my = bodyTopY + 4;
    if (ytIds.length > 0) {
      const vidId = ytIds[0];
      const uri = ytUris.get(vidId) ?? null;
      const mediaH = 290;
      const clipId = 'ytclip-main';
      parts.push(`<clipPath id="${clipId}"><rect x="${mediaColX}" y="${my}" width="${mediaColW}" height="${mediaH}" rx="18"/></clipPath>`);
      parts.push(`<g clip-path="url(#${clipId})">`);
      parts.push(`<rect x="${mediaColX}" y="${my}" width="${mediaColW}" height="${mediaH}" fill="#0f172a"/>`);
      if (uri) {
        parts.push(
          `<image x="${mediaColX}" y="${my}" width="${mediaColW}" height="${mediaH}" preserveAspectRatio="xMidYMid slice" href="${uri}"/>`
        );
      }
      parts.push(`<rect x="${mediaColX}" y="${my}" width="${mediaColW}" height="${mediaH}" fill="url(#ytShade)"/>`);
      const cx = mediaColX + mediaColW / 2;
      const cy = my + mediaH / 2;
      parts.push(`<rect x="${cx - 38}" y="${cy - 26}" width="76" height="52" rx="14" fill="#ef4444"/>`);
      parts.push(`<polygon points="${cx - 10},${cy - 13} ${cx - 10},${cy + 13} ${cx + 15},${cy}" fill="#ffffff"/>`);
      parts.push(
        `<rect x="${mediaColX + mediaColW - 186}" y="${my + mediaH - 42}" width="172" height="30" rx="7" fill="#0f172a" fill-opacity="0.85"/>`
      );
      parts.push(
        `<text x="${mediaColX + mediaColW - 172}" y="${my + mediaH - 21}" font-family="Noto Sans" font-size="14" font-weight="700" fill="#ffffff">Watch on YouTube</text>`
      );
      parts.push(`</g>`);
      my += mediaH + 18;
    } else if (imgSrcs.length > 0) {
      const firstImg = imgSrcs.map((s) => imgUris.get(s)).find(Boolean);
      if (firstImg) {
        const mediaH = 310;
        const clipId = 'imgclip-main';
        parts.push(`<clipPath id="${clipId}"><rect x="${mediaColX}" y="${my}" width="${mediaColW}" height="${mediaH}" rx="18"/></clipPath>`);
        parts.push(`<rect x="${mediaColX}" y="${my}" width="${mediaColW}" height="${mediaH}" rx="18" fill="#f8fafc" stroke="#e2e8f0" stroke-width="1.5"/>`);
        parts.push(
          `<image x="${mediaColX}" y="${my}" width="${mediaColW}" height="${mediaH}" preserveAspectRatio="xMidYMid meet" clip-path="url(#${clipId})" href="${firstImg}"/>`
        );
        my += mediaH + 18;
      }
    } else if (videoSrcs.length > 0) {
      const mediaH = 180;
      parts.push(`<rect x="${mediaColX}" y="${my}" width="${mediaColW}" height="${mediaH}" rx="18" fill="#0f172a"/>`);
      parts.push(
        `<text x="${mediaColX + 28}" y="${my + 96}" font-family="Noto Sans" font-size="20" font-weight="700" fill="#ffffff">Video Included · Open Notice</text>`
      );
      my += mediaH + 18;
    }

    // Schedule / Open Notice info card below media inside right column
    const cardRemH = FOOTER_Y - 14 - my;
    if (cardRemH >= 96) {
      parts.push(
        `<rect x="${mediaColX}" y="${my}" width="${mediaColW}" height="${Math.min(130, cardRemH)}" rx="16" fill="#f8fafc" stroke="#e2e8f0" stroke-width="1.5"/>`
      );
      parts.push(
        `<text x="${mediaColX + 20}" y="${my + 34}" font-family="Noto Sans" font-size="14" font-weight="700" fill="#64748b">EXAM SCHEDULE</text>`
      );
      parts.push(
        `<text x="${mediaColX + 20}" y="${my + 66}" font-family="Noto Sans, Noto Sans Telugu" font-size="21" font-weight="700" fill="#0f172a">${escapeXml(formattedDate || 'Open Notice for Details')}</text>`
      );
      parts.push(
        `<text x="${mediaColX + 20}" y="${my + 96}" font-family="Noto Sans" font-size="15" font-weight="600" fill="#4f46e5">Tap link to view full notice &amp; video</text>`
      );
    }
  }

  // Footer Bar
  parts.push(`<line x1="${CONTENT_X}" y1="${FOOTER_Y}" x2="${CONTENT_X + CONTENT_WIDTH}" y2="${FOOTER_Y}" stroke="#f1f5f9" stroke-width="2"/>`);
  if (formattedDate) {
    const fTextY = FOOTER_Y + 34;
    parts.push(
      `<rect x="${CONTENT_X}" y="${FOOTER_Y + 17}" width="18" height="17" rx="3" fill="none" stroke="#d97706" stroke-width="2"/>`
    );
    parts.push(
      `<line x1="${CONTENT_X + 5}" y1="${FOOTER_Y + 14}" x2="${CONTENT_X + 5}" y2="${FOOTER_Y + 19}" stroke="#d97706" stroke-width="2" stroke-linecap="round"/>`
    );
    parts.push(
      `<line x1="${CONTENT_X + 13}" y1="${FOOTER_Y + 14}" x2="${CONTENT_X + 13}" y2="${FOOTER_Y + 19}" stroke="#d97706" stroke-width="2" stroke-linecap="round"/>`
    );
    parts.push(
      `<text x="${CONTENT_X + 28}" y="${fTextY}" font-family="Noto Sans, Noto Sans Telugu" font-size="18" font-weight="600" fill="#475569">${escapeXml(formattedDate)}</text>`
    );
  }

  const brandText = `${orgName || 'Exam'} · ${hostDomain}`;
  const brandW = measureTextWidth(brandText, 17, true);
  parts.push(
    `<text x="${CONTENT_X + CONTENT_WIDTH - brandW}" y="${FOOTER_Y + 34}" font-family="Noto Sans, Noto Sans Telugu" font-size="17" font-weight="700" fill="#4f46e5">${escapeXml(brandText)}</text>`
  );

  parts.push(`</svg>`);

  const png = new Resvg(parts.join(''), RESVG_FONT_OPTS).render().asPng();
  const jpeg = await sharp(png).jpeg({ quality: 86, mozjpeg: true }).toBuffer();

  if (renderedNoticeCache.size > 100) renderedNoticeCache.clear();
  renderedNoticeCache.set(cacheKey, { jpeg, png, width: CARD_WIDTH, height: CARD_HEIGHT, createdAt: Date.now() });

  return { jpeg, png, width: CARD_WIDTH, height: CARD_HEIGHT };
}
