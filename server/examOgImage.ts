import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';

export interface ExamOgInput {
  id: string;
  title: string;
  subtitle?: string;
  note?: string;
  startDateTime?: string;
  endDateTime?: string;
  questionCount?: number;
  totalPoints?: number;
  updatedAt?: string;
}

const CARD_WIDTH = 1200;
const CARD_HEIGHT = 630;
const CARD_PAD = 20;
const INNER_X = 64;
const CONTENT_W = CARD_WIDTH - INNER_X * 2; // 1072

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

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripHtml(raw?: string): string {
  return String(raw || '')
    .replace(/<br\s*\/?>/gi, ' · ')
    .replace(/<\/(p|div|li|h[1-4])>/gi, ' · ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/(\s*·\s*)+/g, ' · ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s·]+|[\s·]+$/g, '')
    .trim();
}

function measureTextWidth(text: string, fontSize: number, bold = false): number {
  if (!text) return 0;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="160"><text x="10" y="90" font-family="Noto Sans, Noto Sans Telugu" font-size="${fontSize}" font-weight="${bold ? 700 : 400}">${escapeXml(text)}</text></svg>`;
  try {
    const bbox = new Resvg(svg, RESVG_FONT_OPTS).getBBox();
    return bbox ? bbox.width : text.length * fontSize * 0.56;
  } catch {
    return text.length * fontSize * 0.56;
  }
}

function wrapText(text: string, fontSize: number, maxWidth: number, bold = false, maxLines = 2): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let cur = '';

  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (measureTextWidth(next, fontSize, bold) <= maxWidth || !cur) {
      cur = next;
    } else {
      lines.push(cur);
      cur = w;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (cur && lines.length < maxLines) {
    lines.push(cur);
  }
  // Handle ellipsis if truncated
  const usedWords = lines.join(' ').split(/\s+/).length;
  if (usedWords < words.length && lines.length > 0) {
    let last = lines[lines.length - 1];
    while (last.length > 4 && measureTextWidth(`${last}…`, fontSize, bold) > maxWidth) {
      last = last.slice(0, -1).trimEnd();
    }
    lines[lines.length - 1] = `${last}…`;
  }
  return lines;
}

function formatDateRange(startRaw?: string, endRaw?: string): { dateLabel: string; timeLabel: string } {
  if (!startRaw) return { dateLabel: 'Online Exam', timeLabel: 'Tap link to begin' };
  const parse = (raw: string) => {
    const hasZone = /([zZ]|[+-]\d{2}:?\d{2})$/.test(raw);
    return new Date(hasZone ? raw : `${raw}:00+05:30`);
  };
  const startDt = parse(startRaw);
  if (Number.isNaN(startDt.getTime())) {
    return { dateLabel: startRaw.replace('T', ' '), timeLabel: '' };
  }
  const dateLabel = startDt.toLocaleDateString('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const startTime = startDt.toLocaleTimeString('en-US', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
  });
  let timeLabel = startTime;
  if (endRaw) {
    const endDt = parse(endRaw);
    if (!Number.isNaN(endDt.getTime())) {
      const endTime = endDt.toLocaleTimeString('en-US', {
        timeZone: 'Asia/Kolkata',
        hour: 'numeric',
        minute: '2-digit',
      });
      timeLabel = `${startTime} – ${endTime}`;
    }
  }
  return { dateLabel, timeLabel };
}

export async function renderExamOgImage(
  exam: ExamOgInput,
  orgName = 'Exam',
  hostDomain = 'exam.sni.org.in'
): Promise<{ jpeg: Buffer; png: Buffer; width: number; height: number }> {
  const { dateLabel, timeLabel } = formatDateRange(exam.startDateTime, exam.endDateTime);
  const subtitle = (exam.subtitle || '').trim();
  const qCount = Number(exam.questionCount || 0);
  const noteText = stripHtml(exam.note);

  // Pick optimal title font size so 1-2 lines look bold and regal
  let titleSize = 54;
  let titleLines = wrapText(exam.title || 'Online Exam', titleSize, CONTENT_W - 20, true, 2);
  if (titleLines.length > 1 && measureTextWidth(exam.title || '', 54, true) > CONTENT_W * 1.85) {
    titleSize = 44;
    titleLines = wrapText(exam.title || 'Online Exam', titleSize, CONTENT_W - 20, true, 2);
  }

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}">`
  );
  parts.push(`<defs>`);
  parts.push(
    `<linearGradient id="royalBg" x1="0" y1="0" x2="1" y2="1">` +
      `<stop offset="0%" stop-color="#0f1b38"/>` +
      `<stop offset="55%" stop-color="#172752"/>` +
      `<stop offset="100%" stop-color="#1e1b4b"/>` +
    `</linearGradient>`
  );
  parts.push(
    `<linearGradient id="goldBar" x1="0" y1="0" x2="1" y2="0">` +
      `<stop offset="0%" stop-color="#f59e0b"/>` +
      `<stop offset="50%" stop-color="#fcd34d"/>` +
      `<stop offset="100%" stop-color="#d97706"/>` +
    `</linearGradient>`
  );
  parts.push(
    `<radialGradient id="glow1" cx="88%" cy="18%" r="48%">` +
      `<stop offset="0%" stop-color="#f59e0b" stop-opacity="0.22"/>` +
      `<stop offset="100%" stop-color="#f59e0b" stop-opacity="0"/>` +
    `</radialGradient>`
  );
  parts.push(
    `<radialGradient id="glow2" cx="12%" cy="92%" r="42%">` +
      `<stop offset="0%" stop-color="#6366f1" stop-opacity="0.26"/>` +
      `<stop offset="100%" stop-color="#6366f1" stop-opacity="0"/>` +
    `</radialGradient>`
  );
  parts.push(`</defs>`);

  // Canvas & Royal Navy Card
  parts.push(`<rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="#0b1329"/>`);
  parts.push(
    `<rect x="${CARD_PAD}" y="${CARD_PAD}" width="${CARD_WIDTH - CARD_PAD * 2}" height="${CARD_HEIGHT - CARD_PAD * 2}" rx="28" fill="url(#royalBg)" stroke="#f59e0b" stroke-opacity="0.45" stroke-width="2.5"/>`
  );
  parts.push(
    `<rect x="${CARD_PAD}" y="${CARD_PAD}" width="${CARD_WIDTH - CARD_PAD * 2}" height="${CARD_HEIGHT - CARD_PAD * 2}" rx="28" fill="url(#glow1)"/>`
  );
  parts.push(
    `<rect x="${CARD_PAD}" y="${CARD_PAD}" width="${CARD_WIDTH - CARD_PAD * 2}" height="${CARD_HEIGHT - CARD_PAD * 2}" rx="28" fill="url(#glow2)"/>`
  );
  // Subtle top gold accent line
  parts.push(`<rect x="${INNER_X}" y="${CARD_PAD + 2}" width="220" height="5" rx="2.5" fill="url(#goldBar)"/>`);

  // Top Badges Row
  const badgeY = 66;
  let bx = INNER_X;

  const badge1 = 'ONLINE EXAM';
  const b1W = measureTextWidth(badge1, 16, true) + 42;
  parts.push(
    `<rect x="${bx}" y="${badgeY}" width="${b1W}" height="38" rx="19" fill="#f59e0b" fill-opacity="0.18" stroke="#fbbf24" stroke-opacity="0.65" stroke-width="1.5"/>`
  );
  parts.push(`<circle cx="${bx + 20}" cy="${badgeY + 19}" r="5" fill="#fbbf24"/>`);
  parts.push(
    `<text x="${bx + 34}" y="${badgeY + 25}" font-family="Noto Sans" font-size="16" font-weight="700" fill="#fde68a">${badge1}</text>`
  );
  bx += b1W + 14;

  if (subtitle) {
    const b2W = measureTextWidth(subtitle, 17, true) + 32;
    parts.push(
      `<rect x="${bx}" y="${badgeY}" width="${b2W}" height="38" rx="19" fill="#ffffff" fill-opacity="0.10" stroke="#ffffff" stroke-opacity="0.22" stroke-width="1.5"/>`
    );
    parts.push(
      `<text x="${bx + 16}" y="${badgeY + 25}" font-family="Noto Sans, Noto Sans Telugu" font-size="17" font-weight="700" fill="#e2e8f0">${escapeXml(subtitle)}</text>`
    );
    bx += b2W + 14;
  }

  if (qCount > 0) {
    const qLabel = `${qCount} Questions`;
    const qW = measureTextWidth(qLabel, 17, true) + 34;
    const qX = CARD_WIDTH - INNER_X - qW;
    parts.push(
      `<rect x="${qX}" y="${badgeY}" width="${qW}" height="38" rx="19" fill="#4f46e5" fill-opacity="0.35" stroke="#818cf8" stroke-opacity="0.55" stroke-width="1.5"/>`
    );
    parts.push(
      `<text x="${qX + 17}" y="${badgeY + 25}" font-family="Noto Sans" font-size="17" font-weight="700" fill="#e0e7ff">${escapeXml(qLabel)}</text>`
    );
  }

  // Exam Title (Big & Crisp)
  let ty = 178;
  for (const line of titleLines) {
    parts.push(
      `<text x="${INNER_X}" y="${ty}" font-family="Noto Sans, Noto Sans Telugu" font-size="${titleSize}" font-weight="700" fill="#ffffff">${escapeXml(line)}</text>`
    );
    ty += Math.round(titleSize * 1.32);
  }

  // Optional brief note line
  if (noteText) {
    const noteLines = wrapText(noteText, 22, CONTENT_W - 40, false, 1);
    if (noteLines[0]) {
      parts.push(
        `<text x="${INNER_X}" y="${ty + 6}" font-family="Noto Sans, Noto Sans Telugu" font-size="22" font-weight="400" fill="#cbd5e1">${escapeXml(noteLines[0])}</text>`
      );
      ty += 42;
    }
  }

  // Info Cards Row (Schedule + CTA)
  const infoY = Math.max(ty + 22, 354);
  const infoH = 128;
  const leftCardW = 670;
  const rightCardX = INNER_X + leftCardW + 24;
  const rightCardW = CONTENT_W - leftCardW - 24;

  // Schedule Card
  parts.push(
    `<rect x="${INNER_X}" y="${infoY}" width="${leftCardW}" height="${infoH}" rx="20" fill="#ffffff" fill-opacity="0.07" stroke="#ffffff" stroke-opacity="0.16" stroke-width="1.5"/>`
  );
  parts.push(
    `<text x="${INNER_X + 28}" y="${infoY + 38}" font-family="Noto Sans" font-size="14" font-weight="700" fill="#fbbf24" letter-spacing="1.2">EXAM SCHEDULE</text>`
  );
  parts.push(
    `<text x="${INNER_X + 28}" y="${infoY + 76}" font-family="Noto Sans, Noto Sans Telugu" font-size="27" font-weight="700" fill="#ffffff">${escapeXml(dateLabel)}</text>`
  );
  if (timeLabel) {
    parts.push(
      `<text x="${INNER_X + 28}" y="${infoY + 108}" font-family="Noto Sans" font-size="19" font-weight="600" fill="#cbd5e1">${escapeXml(timeLabel)}</text>`
    );
  }

  // Right CTA Card
  parts.push(
    `<rect x="${rightCardX}" y="${infoY}" width="${rightCardW}" height="${infoH}" rx="20" fill="url(#goldBar)"/>`
  );
  parts.push(
    `<text x="${rightCardX + 28}" y="${infoY + 52}" font-family="Noto Sans" font-size="15" font-weight="700" fill="#78350f">OFFICIAL EXAM PORTAL</text>`
  );
  parts.push(
    `<text x="${rightCardX + 28}" y="${infoY + 92}" font-family="Noto Sans" font-size="28" font-weight="700" fill="#0f172a">Start Exam</text>`
  );
  parts.push(
    `<path d="M${rightCardX + 206} ${infoY + 83}h22m-8-8 8 8-8 8" fill="none" stroke="#0f172a" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>`
  );

  // Footer Bar
  const footerY = CARD_HEIGHT - CARD_PAD - 56;
  parts.push(
    `<line x1="${INNER_X}" y1="${footerY}" x2="${CARD_WIDTH - INNER_X}" y2="${footerY}" stroke="#ffffff" stroke-opacity="0.14" stroke-width="1.5"/>`
  );
  parts.push(
    `<text x="${INNER_X}" y="${footerY + 36}" font-family="Noto Sans" font-size="18" font-weight="600" fill="#94a3b8">Tap link to open exam &amp; view instructions</text>`
  );

  const brandText = `${orgName || 'Exam'} · ${hostDomain}`;
  const brandW = measureTextWidth(brandText, 19, true);
  parts.push(
    `<text x="${CARD_WIDTH - INNER_X - brandW}" y="${footerY + 36}" font-family="Noto Sans, Noto Sans Telugu" font-size="19" font-weight="700" fill="#fcd34d">${escapeXml(brandText)}</text>`
  );

  parts.push(`</svg>`);

  const png = new Resvg(parts.join(''), RESVG_FONT_OPTS).render().asPng();
  const jpeg = await sharp(png).jpeg({ quality: 88, mozjpeg: true }).toBuffer();

  return { jpeg, png, width: CARD_WIDTH, height: CARD_HEIGHT };
}
