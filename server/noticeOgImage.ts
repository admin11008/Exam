import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Resvg } from '@resvg/resvg-js';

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

const CARD_WIDTH = 960;
const CARD_PAD = 24;
const INNER_X = CARD_PAD + 40;
const INNER_WIDTH = CARD_WIDTH - (CARD_PAD + 40) * 2; // 832px
const DEFAULT_FONT_SIZE = 22;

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
  { png: Buffer; width: number; height: number; createdAt: number }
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
  // Trailing spaces don't contribute to SVG bbox width; measure trimmed + count trailing spaces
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
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="120"><text x="10" y="60" font-family="Noto Sans, Noto Sans Telugu" font-size="${fontSize}" font-weight="${bold ? 700 : 400}" font-style="${italic ? 'italic' : 'normal'}">${escapeXml(trimmed)}</text></svg>`;
      try {
        const bbox = new Resvg(svg, RESVG_FONT_OPTS).getBBox();
        baseWidth = bbox ? bbox.width : trimmed.length * fontSize * 0.55;
      } catch {
        baseWidth = trimmed.length * fontSize * 0.55;
      }
      if (widthCache.size > 4000) widthCache.clear();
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
        // Scale browser 14..32px cleanly onto 960px OG canvas
        out.fontSize = Math.round(Math.max(19, Math.min(38, px * 1.25)));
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
  // Match emoji grapheme clusters (including ZWJ / variation selectors / skin tones)
  const emojiRe = /(?:\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?)*|\p{Regional_Indicator}{2})/gu;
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
    { tag: 'root', style: { color: '#1e293b', fontSize: DEFAULT_FONT_SIZE } },
  ];

  const mergedStyle = (): InlineStyle => {
    const res: InlineStyle = { color: '#1e293b', fontSize: DEFAULT_FONT_SIZE };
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
      // Collapse consecutive blank lines to at most 1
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
      // Ignore pure whitespace when no pieces on current line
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
      if (currentPieces.length > 0) {
        flushLine(false);
      } else {
        flushLine(true);
      }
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

    const blockTags = ['div', 'p', 'h1', 'h2', 'h3', 'h4', 'li', 'blockquote', 'section'];
    if (blockTags.includes(tag)) {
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
      nextStyle.fontSize = 32;
    } else if (tag === 'h2') {
      nextStyle.bold = true;
      nextStyle.fontSize = 28;
    } else if (tag === 'h3' || tag === 'h4') {
      nextStyle.bold = true;
      nextStyle.fontSize = 24;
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

  // Trim trailing blank lines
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
  // Twemoji drops FE0F when there is no ZWJ (200d)
  const filtered = cps.includes('200d') ? cps : cps.filter((c) => c !== 'fe0f');
  return filtered.join('-').toLowerCase();
}

async function fetchAsDataUri(url: string, mimeOverride?: string, timeoutMs = 2500): Promise<string | null> {
  if (remoteAssetCache.has(url)) return remoteAssetCache.get(url) ?? null;

  // Handle local uploaded media directly from disk if path is /uploads/...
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
  // Parse naive YYYY-MM-DDTHH:mm in IST (+05:30) cleanly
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
  const totalMins = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMins / (60 * 24));
  const hours = Math.floor((totalMins % (60 * 24)) / 60);
  const mins = totalMins % 60;
  let countdownLabel = '';
  if (days > 0) countdownLabel = `In ${days}d ${hours}h`;
  else if (hours > 0) countdownLabel = `In ${hours}h ${mins}m`;
  else countdownLabel = `In ${Math.max(1, mins)}m`;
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
  align?: 'left' | 'center' | 'right'
): WrappedRow[] {
  // Expand into word/emoji tokens so highlights and colors stay attached to each token
  const tokens: WrappedSegment[] = [];
  for (const p of pieces) {
    const fs = p.style.fontSize || DEFAULT_FONT_SIZE;
    if (p.kind === 'emoji') {
      const uri = emojiUris.get(p.emoji) ?? null;
      if (!uri) continue;
      const w = fs * 1.05;
      tokens.push({ kind: 'emoji', emojiUri: uri, style: p.style, width: w, fontSize: fs });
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
    // Strip trailing space on wrapped line
    while (cur.length > 0 && cur[cur.length - 1].kind === 'text' && !(cur[cur.length - 1].text || '').trim()) {
      cur.pop();
    }
    if (cur.length === 0) return;
    const maxFs = cur.reduce((m, s) => Math.max(m, s.fontSize), DEFAULT_FONT_SIZE);
    rows.push({ segments: cur, maxFontSize: maxFs, lineHeight: Math.round(maxFs * 1.48), align });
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
): Promise<{ png: Buffer; width: number; height: number }> {
  const bucket = Math.floor(Date.now() / (5 * 60 * 1000));
  const cacheKey = `${notice.id}|${notice.updatedAt || ''}|${orgName}|${bucket}`;
  const cached = renderedNoticeCache.get(cacheKey);
  if (cached) return { png: cached.png, width: cached.width, height: cached.height };

  const blocks = parseNoticeHtmlToBlocks(notice.message || '');

  // Pre-fetch any emojis and media in parallel
  const emojiSet = new Set<string>();
  const ytSet = new Set<string>();
  const imgSet = new Set<string>();

  for (const b of blocks) {
    if (b.type === 'line') {
      for (const p of b.pieces) {
        if (p.kind === 'emoji') emojiSet.add(p.emoji);
      }
    } else if (b.type === 'youtube') {
      ytSet.add(b.videoId);
    } else if (b.type === 'image') {
      imgSet.add(b.src);
    }
  }
  for (const p of splitTextAndEmojis(notice.title, { fontSize: 22 })) {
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
    ...[...ytSet].map(async (id) => {
      let uri = await fetchAsDataUri(`https://i.ytimg.com/vi/${id}/hqdefault.jpg`, 'image/jpeg', 2500);
      if (!uri) uri = await fetchAsDataUri(`https://i.ytimg.com/vi/${id}/mqdefault.jpg`, 'image/jpeg', 2000);
      ytUris.set(id, uri);
    }),
    ...[...imgSet].map(async (src) => {
      imgUris.set(src, await fetchAsDataUri(src, undefined, 2500));
    }),
  ]);

  const { formattedDate, countdownLabel, isPassed } = formatExamDateBanner(notice.examDateTime);

  // Measure title lines cleanly
  const titlePieces = splitTextAndEmojis(notice.title, { bold: true, color: '#0f172a', fontSize: 28 });
  const titleRows = wrapLinePieces(titlePieces, emojiUris, INNER_WIDTH);

  // Check if message already starts with exact same heading text as notice.title
  const firstLineText =
    blocks[0]?.type === 'line'
      ? blocks[0].pieces.map((p) => (p.kind === 'text' ? p.text : p.emoji)).join('').trim()
      : '';
  const messageRepeatsTitle =
    firstLineText.length > 0 &&
    firstLineText.toLowerCase() === (notice.title || '').trim().toLowerCase();

  // Build layout items
  type LayoutItem =
    | { kind: 'row'; row: WrappedRow; y: number }
    | { kind: 'youtube'; videoId: string; uri: string | null; y: number; h: number }
    | { kind: 'image'; uri: string; y: number; h: number }
    | { kind: 'video'; y: number; h: number };

  let curY = CARD_PAD + 34;

  // Header badge row (height ~42)
  const badgeRowY = curY;
  curY += 56;

  // Title section (skip small subtitle title if message itself starts with big styled title, or keep subtle)
  const titleStartY = curY;
  if (messageRepeatsTitle) {
    // Subtle dark kicker like the card in UI
    curY += 12;
  } else {
    for (const r of titleRows) {
      curY += r.lineHeight;
    }
    curY += 16;
  }

  const items: LayoutItem[] = [];
  const MAX_BODY_HEIGHT = 1320;
  let truncated = false;

  for (const b of blocks) {
    if (curY - CARD_PAD > MAX_BODY_HEIGHT) {
      truncated = true;
      break;
    }
    if (b.type === 'line') {
      if (b.isBlank) {
        curY += 16;
        continue;
      }
      const wrapped = wrapLinePieces(b.pieces, emojiUris, INNER_WIDTH, b.align);
      for (const r of wrapped) {
        if (curY - CARD_PAD > MAX_BODY_HEIGHT) {
          truncated = true;
          break;
        }
        items.push({ kind: 'row', row: r, y: curY });
        curY += r.lineHeight;
      }
      curY += 4;
    } else if (b.type === 'youtube') {
      const mediaH = 380;
      items.push({ kind: 'youtube', videoId: b.videoId, uri: ytUris.get(b.videoId) ?? null, y: curY + 8, h: mediaH });
      curY += mediaH + 24;
    } else if (b.type === 'image') {
      const uri = imgUris.get(b.src);
      if (uri) {
        const mediaH = 340;
        items.push({ kind: 'image', uri, y: curY + 8, h: mediaH });
        curY += mediaH + 22;
      }
    } else if (b.type === 'video') {
      const mediaH = 120;
      items.push({ kind: 'video', y: curY + 8, h: mediaH });
      curY += mediaH + 20;
    }
  }

  if (truncated) {
    items.push({
      kind: 'row',
      y: curY,
      row: {
        segments: [
          {
            kind: 'text',
            text: 'Open notice link to read full details...',
            style: { color: '#64748b', italic: true, fontSize: 19 },
            width: 380,
            fontSize: 19,
          },
        ],
        maxFontSize: 19,
        lineHeight: 28,
      },
    });
    curY += 32;
  }

  const footerY = curY + 26;
  const totalHeight = Math.max(520, footerY + 64 + CARD_PAD);
  const cardHeight = totalHeight - CARD_PAD * 2;

  const isImportant = notice.priority === 'important';
  const cardStroke = isImportant ? '#fde047' : '#cbd5e1';

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${CARD_WIDTH}" height="${totalHeight}" viewBox="0 0 ${CARD_WIDTH} ${totalHeight}">`
  );
  parts.push(`<defs>`);
  parts.push(
    `<linearGradient id="ytShade" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#0f172a" stop-opacity="0.72"/><stop offset="45%" stop-color="#0f172a" stop-opacity="0.12"/><stop offset="100%" stop-color="#0f172a" stop-opacity="0.75"/></linearGradient>`
  );
  parts.push(`</defs>`);

  // Outer canvas & main card
  parts.push(`<rect width="${CARD_WIDTH}" height="${totalHeight}" fill="#f8fafc"/>`);
  parts.push(
    `<rect x="${CARD_PAD}" y="${CARD_PAD}" width="${CARD_WIDTH - CARD_PAD * 2}" height="${cardHeight}" rx="28" fill="#ffffff" stroke="${cardStroke}" stroke-width="3"/>`
  );

  // Header Badges
  let badgeX = INNER_X;
  const pLabel = isImportant ? 'Important' : 'Notice';
  const pW = measureTextWidth(pLabel, 18, true) + 46;
  parts.push(
    `<rect x="${badgeX}" y="${badgeRowY}" width="${pW}" height="38" rx="19" fill="${isImportant ? '#fff1f2' : '#fef3c7'}" stroke="${isImportant ? '#fecdd3' : '#fde68a'}" stroke-width="1.5"/>`
  );
  // Bell icon
  parts.push(
    `<path d="M${badgeX + 18} ${badgeRowY + 23}h12l-1.5-2.5v-4a4.5 4.5 0 0 0-9 0v4L${badgeX + 18} ${badgeRowY + 23}zm4.2 2.5a2 2 0 0 0 3.6 0" fill="none" stroke="${isImportant ? '#be123c' : '#b45309'}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
  );
  parts.push(
    `<text x="${badgeX + 36}" y="${badgeRowY + 25}" font-family="Noto Sans, Noto Sans Telugu" font-size="18" font-weight="700" fill="${isImportant ? '#be123c' : '#b45309'}">${escapeXml(pLabel)}</text>`
  );
  badgeX += pW + 12;

  const zionLabel = notice.zion === 'ALL' ? 'All Zions' : notice.zion;
  const zW = measureTextWidth(zionLabel, 18, true) + 28;
  parts.push(
    `<rect x="${badgeX}" y="${badgeRowY}" width="${zW}" height="38" rx="19" fill="#f1f5f9" stroke="#e2e8f0" stroke-width="1.5"/>`
  );
  parts.push(
    `<text x="${badgeX + 14}" y="${badgeRowY + 25}" font-family="Noto Sans, Noto Sans Telugu" font-size="18" font-weight="700" fill="#475569">${escapeXml(zionLabel)}</text>`
  );

  if (countdownLabel) {
    const cW = measureTextWidth(countdownLabel, 18, true) + 44;
    const cX = INNER_X + INNER_WIDTH - cW;
    parts.push(
      `<rect x="${cX}" y="${badgeRowY}" width="${cW}" height="38" rx="19" fill="${isPassed ? '#f1f5f9' : '#fefce8'}" stroke="${isPassed ? '#cbd5e1' : '#fde68a'}" stroke-width="1.5"/>`
    );
    parts.push(
      `<circle cx="${cX + 20}" cy="${badgeRowY + 19}" r="7.5" fill="none" stroke="${isPassed ? '#64748b' : '#b45309'}" stroke-width="1.8"/>`
    );
    parts.push(
      `<path d="M${cX + 20} ${badgeRowY + 14.5}v4.8l3 1.8" fill="none" stroke="${isPassed ? '#64748b' : '#b45309'}" stroke-width="1.8" stroke-linecap="round"/>`
    );
    parts.push(
      `<text x="${cX + 34}" y="${badgeRowY + 25}" font-family="Noto Sans, Noto Sans Telugu" font-size="18" font-weight="700" fill="${isPassed ? '#475569' : '#92400e'}">${escapeXml(countdownLabel)}</text>`
    );
  }

  // Render Row helper
  const renderRow = (row: WrappedRow, topY: number) => {
    const totalRowW = row.segments.reduce((s, seg) => s + seg.width, 0);
    let drawX = INNER_X;
    if (row.align === 'center') drawX = INNER_X + Math.max(0, (INNER_WIDTH - totalRowW) / 2);
    else if (row.align === 'right') drawX = INNER_X + Math.max(0, INNER_WIDTH - totalRowW);

    const baselineY = topY + Math.round(row.maxFontSize * 1.05);

    // Pass 1: highlights (merge contiguous segments with identical backgroundColor into one pill)
    const highlightSpans: Array<{ x: number; w: number; bg: string; top: number; h: number }> = [];
    let hx = drawX;
    for (const seg of row.segments) {
      const bg = seg.style.backgroundColor;
      const hasVisible = seg.kind === 'emoji' || (seg.text || '').trim().length > 0;
      const bgTop = baselineY - Math.round(seg.fontSize * 0.92);
      const bgH = Math.round(seg.fontSize * 1.24);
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
        `<rect x="${Math.round(span.x - 4)}" y="${span.top}" width="${Math.round(span.w + 8)}" height="${span.h}" rx="6" fill="${escapeXml(span.bg)}"/>`
      );
    }

    // Pass 2: text & emojis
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

  if (!messageRepeatsTitle) {
    let ty = titleStartY;
    for (const r of titleRows) {
      renderRow(r, ty);
      ty += r.lineHeight;
    }
  }

  // Render body items
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.kind === 'row') {
      renderRow(it.row, it.y);
    } else if (it.kind === 'youtube') {
      const clipId = `ytclip-${i}`;
      const mediaW = Math.min(INNER_WIDTH, 760);
      const mediaX = INNER_X + Math.round((INNER_WIDTH - mediaW) / 2);
      parts.push(`<clipPath id="${clipId}"><rect x="${mediaX}" y="${it.y}" width="${mediaW}" height="${it.h}" rx="20"/></clipPath>`);
      parts.push(`<g clip-path="url(#${clipId})">`);
      parts.push(`<rect x="${mediaX}" y="${it.y}" width="${mediaW}" height="${it.h}" fill="#0f172a"/>`);
      if (it.uri) {
        parts.push(
          `<image x="${mediaX}" y="${it.y}" width="${mediaW}" height="${it.h}" preserveAspectRatio="xMidYMid slice" href="${it.uri}"/>`
        );
      }
      parts.push(`<rect x="${mediaX}" y="${it.y}" width="${mediaW}" height="${it.h}" fill="url(#ytShade)"/>`);
      // Play button
      const cx = mediaX + mediaW / 2;
      const cy = it.y + it.h / 2;
      parts.push(`<rect x="${cx - 46}" y="${cy - 32}" width="92" height="64" rx="18" fill="#ef4444"/>`);
      parts.push(`<polygon points="${cx - 12},${cy - 16} ${cx - 12},${cy + 16} ${cx + 18},${cy}" fill="#ffffff"/>`);
      // Watch on YouTube badge
      parts.push(
        `<rect x="${mediaX + mediaW - 210}" y="${it.y + it.h - 48}" width="190" height="34" rx="8" fill="#0f172a" fill-opacity="0.82"/>`
      );
      parts.push(
        `<text x="${mediaX + mediaW - 194}" y="${it.y + it.h - 25}" font-family="Noto Sans" font-size="16" font-weight="700" fill="#ffffff">Watch on YouTube</text>`
      );
      parts.push(`</g>`);
    } else if (it.kind === 'image') {
      const clipId = `imgclip-${i}`;
      parts.push(`<clipPath id="${clipId}"><rect x="${INNER_X}" y="${it.y}" width="${INNER_WIDTH}" height="${it.h}" rx="18"/></clipPath>`);
      parts.push(
        `<image x="${INNER_X}" y="${it.y}" width="${INNER_WIDTH}" height="${it.h}" preserveAspectRatio="xMidYMid meet" clip-path="url(#${clipId})" href="${it.uri}"/>`
      );
    } else if (it.kind === 'video') {
      parts.push(
        `<rect x="${INNER_X}" y="${it.y}" width="${INNER_WIDTH}" height="${it.h}" rx="18" fill="#0f172a"/>`
      );
      parts.push(
        `<text x="${INNER_X + 28}" y="${it.y + 68}" font-family="Noto Sans" font-size="22" font-weight="700" fill="#ffffff">Video Attachment — Open Notice to Watch</text>`
      );
    }
  }

  // Footer Bar
  parts.push(`<line x1="${INNER_X}" y1="${footerY}" x2="${INNER_X + INNER_WIDTH}" y2="${footerY}" stroke="#f1f5f9" stroke-width="2"/>`);
  if (formattedDate) {
    const fTextY = footerY + 38;
    // Calendar icon
    parts.push(
      `<rect x="${INNER_X}" y="${footerY + 21}" width="18" height="17" rx="3" fill="none" stroke="#d97706" stroke-width="2"/>`
    );
    parts.push(
      `<line x1="${INNER_X + 5}" y1="${footerY + 18}" x2="${INNER_X + 5}" y2="${footerY + 23}" stroke="#d97706" stroke-width="2" stroke-linecap="round"/>`
    );
    parts.push(
      `<line x1="${INNER_X + 13}" y1="${footerY + 18}" x2="${INNER_X + 13}" y2="${footerY + 23}" stroke="#d97706" stroke-width="2" stroke-linecap="round"/>`
    );
    parts.push(
      `<text x="${INNER_X + 28}" y="${fTextY}" font-family="Noto Sans, Noto Sans Telugu" font-size="18" font-weight="600" fill="#475569">${escapeXml(formattedDate)}</text>`
    );
  }

  const brandText = `${orgName || 'Exam'} · ${hostDomain}`;
  const brandW = measureTextWidth(brandText, 17, true);
  parts.push(
    `<text x="${INNER_X + INNER_WIDTH - brandW}" y="${footerY + 38}" font-family="Noto Sans, Noto Sans Telugu" font-size="17" font-weight="700" fill="#4f46e5">${escapeXml(brandText)}</text>`
  );

  parts.push(`</svg>`);

  const png = new Resvg(parts.join(''), RESVG_FONT_OPTS).render().asPng();
  if (renderedNoticeCache.size > 100) renderedNoticeCache.clear();
  renderedNoticeCache.set(cacheKey, { png, width: CARD_WIDTH, height: totalHeight, createdAt: Date.now() });

  return { png, width: CARD_WIDTH, height: totalHeight };
}
