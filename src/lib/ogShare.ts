import { firebaseAuth } from './firebase';
import type { Exam, ExamNotice } from '../../shared/types';

export const OG_WORKER_URL = 'https://exam-sni.admin11008.workers.dev';
const HOST_DOMAIN = 'exam.sni.org.in';

export function buildNoticeShareUrl(noticeId: string): string {
  return `${OG_WORKER_URL}/n/${encodeURIComponent(noticeId)}`;
}

export function buildExamShareUrl(
  examId: string,
  liveToken?: string,
  durationMinutes?: number
): string {
  const base = `${OG_WORKER_URL}/e/${encodeURIComponent(examId)}`;
  if (!liveToken) return base;
  const params = new URLSearchParams({ live: liveToken });
  if (durationMinutes && durationMinutes > 0) params.set('m', String(durationMinutes));
  return `${base}?${params.toString()}`;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function stripHtmlPlain(raw?: string): string {
  if (!raw) return '';
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(raw, 'text/html');
    return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
  }
  return raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function extractYouTubeId(html: string): string | null {
  const m =
    html.match(/youtube(?:-nocookie)?\.com\/embed\/([A-Za-z0-9_-]{6,})/i) ||
    html.match(/youtube\.com\/watch\?[^"'\s]*v=([A-Za-z0-9_-]{6,})/i) ||
    html.match(/youtu\.be\/([A-Za-z0-9_-]{6,})/i) ||
    html.match(/youtube\.com\/shorts\/([A-Za-z0-9_-]{6,})/i);
  return m ? m[1] : null;
}

function extractFirstImgSrc(html: string): string | null {
  const m = html.match(/<img[^>]+src=["']([^"']+)["']/i);
  return m ? m[1] : null;
}

async function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => resolve(null), 3000);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}

function formatDateBanner(raw?: string): { formattedDate: string; countdownLabel: string; isPassed: boolean } {
  if (!raw) return { formattedDate: '', countdownLabel: '', isPassed: false };
  const isIsoWithZone = /([zZ]|[+-]\d{2}:?\d{2})$/.test(raw);
  const dt = new Date(isIsoWithZone ? raw : `${raw}:00+05:30`);
  if (Number.isNaN(dt.getTime())) return { formattedDate: raw, countdownLabel: '', isPassed: false };
  const formattedDate = dt.toLocaleString('en-US', {
    timeZone: 'Asia/Kolkata',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  const diffMs = dt.getTime() - Date.now();
  if (diffMs <= 0) return { formattedDate, countdownLabel: 'Passed', isPassed: true };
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

function formatExamDateRange(startRaw?: string, endRaw?: string): { dateLabel: string; timeLabel: string } {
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

interface StyledRun {
  text: string;
  color: string;
  bg?: string;
  bold: boolean;
  italic: boolean;
  fontSize: number;
}

function parseNoticeHtmlLines(html: string): StyledRun[][] {
  if (typeof DOMParser === 'undefined') return [];
  const doc = new DOMParser().parseFromString(html || '', 'text/html');
  const root = doc.body;

  const lines: StyledRun[][] = [];
  let curLine: StyledRun[] = [];

  const flush = (keepBlank = false) => {
    const hasText = curLine.some((r) => r.text.trim().length > 0);
    if (hasText) {
      lines.push(curLine);
    } else if (keepBlank && lines.length > 0 && lines[lines.length - 1].length > 0) {
      lines.push([]);
    }
    curLine = [];
  };

  type StyleState = { color: string; bg?: string; bold: boolean; italic: boolean; fontSize: number };
  const baseStyle: StyleState = { color: '#1e293b', bold: false, italic: false, fontSize: 22 };

  const walk = (node: Node, st: StyleState) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = (node.textContent || '').replace(/\u200B/g, '').replace(/\r?\n/g, ' ');
      if (txt) {
        if (curLine.length === 0 && !txt.trim()) return;
        curLine.push({ text: txt, ...st });
      }
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    if (tag === 'iframe' || tag === 'img' || tag === 'video' || tag === 'script' || tag === 'style') return;
    if (tag === 'br') {
      flush(curLine.length === 0);
      return;
    }

    const isBlock = ['div', 'p', 'h1', 'h2', 'h3', 'h4', 'li', 'blockquote', 'section'].includes(tag);
    if (isBlock && curLine.length > 0) flush(false);

    const next: StyleState = { ...st };
    if (tag === 'b' || tag === 'strong') next.bold = true;
    if (tag === 'i' || tag === 'em') next.italic = true;
    if (tag === 'h1') {
      next.bold = true;
      next.fontSize = 30;
    } else if (tag === 'h2') {
      next.bold = true;
      next.fontSize = 26;
    } else if (tag === 'h3' || tag === 'h4') {
      next.bold = true;
      next.fontSize = 23;
    }
    if (tag === 'font' && el.getAttribute('color')) {
      next.color = el.getAttribute('color') || next.color;
    }
    if (el.style?.color) next.color = el.style.color;
    const bg = el.style?.backgroundColor;
    if (bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'rgb(255, 255, 255)' && bg !== '#ffffff') {
      next.bg = bg;
    }
    if (el.style?.fontWeight) {
      const fw = el.style.fontWeight;
      if (fw === 'bold' || fw === 'bolder' || Number(fw) >= 600) next.bold = true;
    }
    if (el.style?.fontStyle === 'italic') next.italic = true;
    if (el.style?.fontSize) {
      const px = parseFloat(el.style.fontSize);
      if (Number.isFinite(px) && px > 0) next.fontSize = Math.round(Math.max(18, Math.min(34, px * 1.18)));
    }

    if (tag === 'li') {
      curLine.push({ text: '• ', ...next });
    }

    for (const child of Array.from(el.childNodes)) {
      walk(child, next);
    }

    if (isBlock) flush(false);
  };

  for (const child of Array.from(root.childNodes)) {
    walk(child, baseStyle);
  }
  flush(false);
  return lines;
}

function wrapCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines = 2): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(next).width <= maxWidth || !cur) {
      cur = next;
    } else {
      lines.push(cur);
      cur = w;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  const used = lines.join(' ').split(/\s+/).length;
  if (used < words.length && lines.length > 0) {
    let last = lines[lines.length - 1];
    while (last.length > 4 && ctx.measureText(`${last}…`).width > maxWidth) {
      last = last.slice(0, -1).trimEnd();
    }
    lines[lines.length - 1] = `${last}…`;
  }
  return lines;
}

export async function renderNoticeOgCanvasJpeg(
  notice: Pick<ExamNotice, 'id' | 'title' | 'message' | 'examDateTime' | 'zion' | 'priority'>,
  orgName = 'Exam'
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  if (typeof document === 'undefined') return null;

  const ytId = extractYouTubeId(notice.message || '');
  const imgSrc = !ytId ? extractFirstImgSrc(notice.message || '') : null;

  let mediaImg: HTMLImageElement | null = null;
  if (ytId) {
    mediaImg =
      (await loadImage(`https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`)) ||
      (await loadImage(`https://i.ytimg.com/vi/${ytId}/mqdefault.jpg`));
  } else if (imgSrc) {
    mediaImg = await loadImage(imgSrc);
  }

  const hasMedia = Boolean(ytId || mediaImg);
  const W = 1200;
  const H = hasMedia ? 750 : 675;
  const PAD = 18;
  const CONTENT_X = 54;
  const CONTENT_W = W - CONTENT_X * 2;
  const HEADER_Y = 42;
  const FOOTER_Y = H - PAD - 52;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const isImportant = notice.priority === 'important';
  const fontStack = 'Inter, "Noto Sans", "Noto Sans Telugu", system-ui, sans-serif';

  // Background + Card
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, W, H);
  roundRectPath(ctx, PAD, PAD, W - PAD * 2, H - PAD * 2, 26);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = isImportant ? '#fde047' : '#cbd5e1';
  ctx.stroke();

  // Header Badges
  let bx = CONTENT_X;
  const drawPill = (label: string, bg: string, border: string, color: string, x: number) => {
    ctx.font = `700 17px ${fontStack}`;
    const tw = ctx.measureText(label).width;
    const pw = tw + 34;
    roundRectPath(ctx, x, HEADER_Y, pw, 36, 18);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = border;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fillText(label, x + 17, HEADER_Y + 24);
    return pw;
  };

  bx +=
    drawPill(
      isImportant ? 'Important' : 'Notice',
      isImportant ? '#fff1f2' : '#fef3c7',
      isImportant ? '#fecdd3' : '#fde68a',
      isImportant ? '#be123c' : '#b45309',
      bx
    ) + 12;

  const zionLabel = notice.zion && notice.zion !== 'ALL' ? notice.zion : 'All Zions';
  drawPill(zionLabel, '#f1f5f9', '#e2e8f0', '#475569', bx);

  const { formattedDate, countdownLabel, isPassed } = formatDateBanner(notice.examDateTime);
  if (countdownLabel) {
    ctx.font = `700 17px ${fontStack}`;
    const cw = ctx.measureText(countdownLabel).width + 34;
    drawPill(
      countdownLabel,
      isPassed ? '#f1f5f9' : '#fefce8',
      isPassed ? '#cbd5e1' : '#fde68a',
      isPassed ? '#475569' : '#92400e',
      CONTENT_X + CONTENT_W - cw
    );
  }

  // Title
  ctx.font = `700 32px ${fontStack}`;
  ctx.fillStyle = '#4f46e5';
  const titleLines = wrapCanvasText(ctx, notice.title || 'Exam Notice', CONTENT_W, 2);
  let ty = HEADER_Y + 84;
  for (const l of titleLines) {
    ctx.fillText(l, CONTENT_X, ty);
    ty += 44;
  }

  // Divider
  ctx.strokeStyle = '#f1f5f9';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(CONTENT_X, ty - 14);
  ctx.lineTo(CONTENT_X + CONTENT_W, ty - 14);
  ctx.stroke();

  const bodyTopY = ty + 8;
  const textColW = hasMedia ? 576 : CONTENT_W;
  const mediaColX = CONTENT_X + 604;
  const mediaColW = CONTENT_W - 604;

  // Body lines (skip first line if identical to title)
  const parsedLines = parseNoticeHtmlLines(notice.message || '');
  const firstPlain = parsedLines[0]?.map((r) => r.text).join('').trim().toLowerCase() || '';
  const bodyLines =
    firstPlain && firstPlain === (notice.title || '').trim().toLowerCase()
      ? parsedLines.slice(1)
      : parsedLines;

  let curY = bodyTopY;
  const scale = bodyLines.length > 13 ? 0.8 : 0.94;
  for (const lineRuns of bodyLines) {
    if (curY > FOOTER_Y - 24) break;
    if (lineRuns.length === 0) {
      curY += Math.round(14 * scale);
      continue;
    }
    let curX = CONTENT_X;
    let maxFs = Math.round(22 * scale);
    for (const run of lineRuns) {
      const fs = Math.max(15, Math.round(run.fontSize * scale));
      maxFs = Math.max(maxFs, fs);
      ctx.font = `${run.italic ? 'italic ' : ''}${run.bold ? '700' : '400'} ${fs}px ${fontStack}`;
      const tokens = run.text.split(/( +)/);
      for (const tok of tokens) {
        if (!tok) continue;
        const tw = ctx.measureText(tok).width;
        if (curX + tw > CONTENT_X + textColW && curX > CONTENT_X && tok.trim()) {
          curY += Math.round(maxFs * 1.42);
          curX = CONTENT_X;
          if (curY > FOOTER_Y - 24) break;
        }
        if (run.bg && tok.trim()) {
          roundRectPath(ctx, curX - 4, curY - Math.round(fs * 0.88), tw + 8, Math.round(fs * 1.22), 6);
          ctx.fillStyle = run.bg;
          ctx.fill();
        }
        ctx.fillStyle = run.color || '#1e293b';
        ctx.fillText(tok, curX, curY);
        curX += tw;
      }
    }
    curY += Math.round(maxFs * 1.46);
  }

  // Right media column
  if (hasMedia) {
    let my = bodyTopY - 12;
    const mediaH = 290;
    ctx.save();
    roundRectPath(ctx, mediaColX, my, mediaColW, mediaH, 18);
    ctx.clip();
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(mediaColX, my, mediaColW, mediaH);
    if (mediaImg) {
      const imgRatio = mediaImg.width / Math.max(1, mediaImg.height);
      const boxRatio = mediaColW / mediaH;
      let dw = mediaColW;
      let dh = mediaH;
      let dx = mediaColX;
      let dy = my;
      if (imgRatio > boxRatio) {
        dh = mediaH;
        dw = mediaH * imgRatio;
        dx = mediaColX - (dw - mediaColW) / 2;
      } else {
        dw = mediaColW;
        dh = mediaColW / imgRatio;
        dy = my - (dh - mediaH) / 2;
      }
      ctx.drawImage(mediaImg, dx, dy, dw, dh);
    }
    if (ytId) {
      const grad = ctx.createLinearGradient(0, my, 0, my + mediaH);
      grad.addColorStop(0, 'rgba(15,23,42,0.55)');
      grad.addColorStop(0.5, 'rgba(15,23,42,0.1)');
      grad.addColorStop(1, 'rgba(15,23,42,0.72)');
      ctx.fillStyle = grad;
      ctx.fillRect(mediaColX, my, mediaColW, mediaH);
      // Red YouTube play button
      const cx = mediaColX + mediaColW / 2;
      const cy = my + mediaH / 2;
      roundRectPath(ctx, cx - 38, cy - 26, 76, 52, 14);
      ctx.fillStyle = '#ef4444';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(cx - 10, cy - 13);
      ctx.lineTo(cx - 10, cy + 13);
      ctx.lineTo(cx + 15, cy);
      ctx.closePath();
      ctx.fill();
      // Watch on YouTube badge
      roundRectPath(ctx, mediaColX + mediaColW - 186, my + mediaH - 42, 172, 30, 7);
      ctx.fillStyle = 'rgba(15,23,42,0.85)';
      ctx.fill();
      ctx.font = `700 14px ${fontStack}`;
      ctx.fillStyle = '#ffffff';
      ctx.fillText('Watch on YouTube', mediaColX + mediaColW - 172, my + mediaH - 22);
    }
    ctx.restore();
    my += mediaH + 18;

    const cardH = Math.min(130, FOOTER_Y - 14 - my);
    if (cardH >= 96) {
      roundRectPath(ctx, mediaColX, my, mediaColW, cardH, 16);
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#e2e8f0';
      ctx.stroke();
      ctx.font = `700 14px ${fontStack}`;
      ctx.fillStyle = '#64748b';
      ctx.fillText('EXAM SCHEDULE', mediaColX + 20, my + 34);
      ctx.font = `700 21px ${fontStack}`;
      ctx.fillStyle = '#0f172a';
      ctx.fillText(formattedDate || 'Open Notice for Details', mediaColX + 20, my + 66);
      ctx.font = `600 15px ${fontStack}`;
      ctx.fillStyle = '#4f46e5';
      ctx.fillText('Tap link to view full notice & video', mediaColX + 20, my + 96);
    }
  }

  // Footer
  ctx.strokeStyle = '#f1f5f9';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(CONTENT_X, FOOTER_Y);
  ctx.lineTo(CONTENT_X + CONTENT_W, FOOTER_Y);
  ctx.stroke();

  if (formattedDate) {
    ctx.font = `600 18px ${fontStack}`;
    ctx.fillStyle = '#475569';
    ctx.fillText(formattedDate, CONTENT_X, FOOTER_Y + 34);
  }
  const brand = `${orgName || 'Exam'} · ${HOST_DOMAIN}`;
  ctx.font = `700 17px ${fontStack}`;
  ctx.fillStyle = '#4f46e5';
  const bw = ctx.measureText(brand).width;
  ctx.fillText(brand, CONTENT_X + CONTENT_W - bw, FOOTER_Y + 34);

  return { dataUrl: canvas.toDataURL('image/jpeg', 0.86), width: W, height: H };
}

export async function renderExamOgCanvasJpeg(
  exam: Pick<Exam, 'id' | 'title' | 'subtitle' | 'note' | 'startDateTime' | 'endDateTime' | 'questions' | 'questionCount'>,
  orgName = 'Exam'
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  if (typeof document === 'undefined') return null;

  const W = 1200;
  const H = 630;
  const PAD = 20;
  const INNER_X = 64;
  const CONTENT_W = W - INNER_X * 2;
  const fontStack = 'Inter, "Noto Sans", "Noto Sans Telugu", system-ui, sans-serif';

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Outer canvas + Royal Navy card
  ctx.fillStyle = '#0b1329';
  ctx.fillRect(0, 0, W, H);

  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, '#0f1b38');
  bgGrad.addColorStop(0.55, '#172752');
  bgGrad.addColorStop(1, '#1e1b4b');
  roundRectPath(ctx, PAD, PAD, W - PAD * 2, H - PAD * 2, 28);
  ctx.fillStyle = bgGrad;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
  ctx.stroke();

  // Top gold accent bar
  const goldGrad = ctx.createLinearGradient(INNER_X, 0, INNER_X + 220, 0);
  goldGrad.addColorStop(0, '#f59e0b');
  goldGrad.addColorStop(0.5, '#fcd34d');
  goldGrad.addColorStop(1, '#d97706');
  roundRectPath(ctx, INNER_X, PAD + 2, 220, 5, 2.5);
  ctx.fillStyle = goldGrad;
  ctx.fill();

  // Top Badges
  const badgeY = 66;
  let bx = INNER_X;

  ctx.font = `700 16px ${fontStack}`;
  const b1W = ctx.measureText('ONLINE EXAM').width + 42;
  roundRectPath(ctx, bx, badgeY, b1W, 38, 19);
  ctx.fillStyle = 'rgba(245, 158, 11, 0.18)';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.65)';
  ctx.stroke();
  ctx.fillStyle = '#fbbf24';
  ctx.beginPath();
  ctx.arc(bx + 20, badgeY + 19, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fde68a';
  ctx.fillText('ONLINE EXAM', bx + 34, badgeY + 25);
  bx += b1W + 14;

  const subtitle = (exam.subtitle || '').trim();
  if (subtitle) {
    ctx.font = `700 17px ${fontStack}`;
    const b2W = ctx.measureText(subtitle).width + 32;
    roundRectPath(ctx, bx, badgeY, b2W, 38, 19);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.stroke();
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(subtitle, bx + 16, badgeY + 25);
  }

  const qCount = exam.questions?.length || exam.questionCount || 0;
  if (qCount > 0) {
    const qLabel = `${qCount} Questions`;
    ctx.font = `700 17px ${fontStack}`;
    const qW = ctx.measureText(qLabel).width + 34;
    const qX = W - INNER_X - qW;
    roundRectPath(ctx, qX, badgeY, qW, 38, 19);
    ctx.fillStyle = 'rgba(79, 70, 229, 0.35)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(129, 140, 248, 0.55)';
    ctx.stroke();
    ctx.fillStyle = '#e0e7ff';
    ctx.fillText(qLabel, qX + 17, badgeY + 25);
  }

  // Exam Title
  let titleSize = 54;
  ctx.font = `700 ${titleSize}px ${fontStack}`;
  let titleLines = wrapCanvasText(ctx, exam.title || 'Online Exam', CONTENT_W - 20, 2);
  if (titleLines.length > 1 && ctx.measureText(exam.title || '').width > CONTENT_W * 1.85) {
    titleSize = 44;
    ctx.font = `700 ${titleSize}px ${fontStack}`;
    titleLines = wrapCanvasText(ctx, exam.title || 'Online Exam', CONTENT_W - 20, 2);
  }
  ctx.fillStyle = '#ffffff';
  let ty = 178;
  for (const l of titleLines) {
    ctx.fillText(l, INNER_X, ty);
    ty += Math.round(titleSize * 1.32);
  }

  const noteText = stripHtmlPlain(exam.note);
  if (noteText) {
    ctx.font = `400 22px ${fontStack}`;
    const nLine = wrapCanvasText(ctx, noteText, CONTENT_W - 40, 1)[0];
    if (nLine) {
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(nLine, INNER_X, ty + 6);
      ty += 42;
    }
  }

  // Info Cards Row
  const infoY = Math.max(ty + 22, 354);
  const infoH = 128;
  const leftCardW = 670;
  const rightCardX = INNER_X + leftCardW + 24;
  const rightCardW = CONTENT_W - leftCardW - 24;

  const { dateLabel, timeLabel } = formatExamDateRange(exam.startDateTime, exam.endDateTime);
  roundRectPath(ctx, INNER_X, infoY, leftCardW, infoH, 20);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.stroke();

  ctx.font = `700 14px ${fontStack}`;
  ctx.fillStyle = '#fbbf24';
  ctx.fillText('EXAM SCHEDULE', INNER_X + 28, infoY + 38);
  ctx.font = `700 27px ${fontStack}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(dateLabel, INNER_X + 28, infoY + 76);
  if (timeLabel) {
    ctx.font = `600 19px ${fontStack}`;
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(timeLabel, INNER_X + 28, infoY + 108);
  }

  // CTA Gold Card
  const ctaGrad = ctx.createLinearGradient(rightCardX, infoY, rightCardX + rightCardW, infoY);
  ctaGrad.addColorStop(0, '#f59e0b');
  ctaGrad.addColorStop(0.5, '#fcd34d');
  ctaGrad.addColorStop(1, '#d97706');
  roundRectPath(ctx, rightCardX, infoY, rightCardW, infoH, 20);
  ctx.fillStyle = ctaGrad;
  ctx.fill();

  ctx.font = `700 15px ${fontStack}`;
  ctx.fillStyle = '#78350f';
  ctx.fillText('OFFICIAL EXAM PORTAL', rightCardX + 28, infoY + 52);
  ctx.font = `700 28px ${fontStack}`;
  ctx.fillStyle = '#0f172a';
  ctx.fillText('Start Exam →', rightCardX + 28, infoY + 92);

  // Footer
  const footerY = H - PAD - 56;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(INNER_X, footerY);
  ctx.lineTo(W - INNER_X, footerY);
  ctx.stroke();

  ctx.font = `600 18px ${fontStack}`;
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('Tap link to open exam & view instructions', INNER_X, footerY + 36);

  const brand = `${orgName || 'Exam'} · ${HOST_DOMAIN}`;
  ctx.font = `700 19px ${fontStack}`;
  ctx.fillStyle = '#fcd34d';
  const bw = ctx.measureText(brand).width;
  ctx.fillText(brand, W - INNER_X - bw, footerY + 36);

  return { dataUrl: canvas.toDataURL('image/jpeg', 0.88), width: W, height: H };
}

async function getAdminIdToken(): Promise<string | null> {
  try {
    const user = firebaseAuth.currentUser;
    if (!user) return null;
    return await user.getIdToken();
  } catch {
    return null;
  }
}

export async function syncNoticeOgToWorker(
  notice: Pick<ExamNotice, 'id' | 'title' | 'message' | 'examDateTime' | 'zion' | 'priority' | 'updatedAt'>,
  orgName = 'Exam',
  opts?: { ifMissing?: boolean }
): Promise<void> {
  const token = await getAdminIdToken();
  if (!token || !notice.id) return;
  try {
    const rendered = await renderNoticeOgCanvasJpeg(notice, orgName);
    await fetch(`${OG_WORKER_URL}/og/admin/notice/${encodeURIComponent(notice.id)}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        ifMissing: Boolean(opts?.ifMissing),
        meta: {
          title: notice.title,
          examDateTime: notice.examDateTime || '',
          zion: notice.zion || 'ALL',
          priority: notice.priority || 'normal',
          orgName,
          width: rendered?.width || 1200,
          height: rendered?.height || 750,
          updatedAt: notice.updatedAt || new Date().toISOString(),
        },
        imageBase64: rendered?.dataUrl || '',
      }),
    });
  } catch {
    // Non-blocking background sync
  }
}

export async function syncExamOgToWorker(
  exam: Pick<Exam, 'id' | 'title' | 'subtitle' | 'note' | 'startDateTime' | 'endDateTime' | 'questions' | 'questionCount' | 'updatedAt'>,
  orgName = 'Exam',
  opts?: { ifMissing?: boolean }
): Promise<void> {
  const token = await getAdminIdToken();
  if (!token || !exam.id) return;
  try {
    const rendered = await renderExamOgCanvasJpeg(exam, orgName);
    await fetch(`${OG_WORKER_URL}/og/admin/exam/${encodeURIComponent(exam.id)}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        ifMissing: Boolean(opts?.ifMissing),
        meta: {
          title: exam.title,
          subtitle: exam.subtitle || '',
          startDateTime: exam.startDateTime || '',
          endDateTime: exam.endDateTime || '',
          questionCount: exam.questions?.length || exam.questionCount || 0,
          orgName,
          width: rendered?.width || 1200,
          height: rendered?.height || 630,
          updatedAt: exam.updatedAt || new Date().toISOString(),
        },
        imageBase64: rendered?.dataUrl || '',
      }),
    });
  } catch {
    // Non-blocking background sync
  }
}

export async function deleteOgFromWorker(kind: 'notice' | 'exam', id: string): Promise<void> {
  const token = await getAdminIdToken();
  if (!token || !id) return;
  try {
    await fetch(`${OG_WORKER_URL}/og/admin/${kind}/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    // ignore
  }
}
