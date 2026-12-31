export type EmbedKind = 'youtube' | 'vimeo' | 'gdrive' | 'gdocs' | 'image' | 'video' | 'link';

export interface ParsedEmbedInfo {
  kind: EmbedKind;
  label: string;
  originalUrl: string;
  embedUrl?: string;
  domain: string;
}

const ALLOWED_IFRAME_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'www.youtube-nocookie.com',
  'player.vimeo.com',
  'drive.google.com',
  'docs.google.com',
  'maps.google.com',
  'www.google.com',
  'loom.com',
  'www.loom.com',
]);

const ALLOWED_TAGS = new Set([
  'p',
  'br',
  'div',
  'span',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'strike',
  'mark',
  'h1',
  'h2',
  'h3',
  'h4',
  'blockquote',
  'ul',
  'ol',
  'li',
  'a',
  'img',
  'video',
  'source',
  'iframe',
  'hr',
  'font',
]);

const SAFE_STYLE_PROPS = new Set([
  'color',
  'background-color',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'text-decoration',
  'text-align',
  'line-height',
  'margin-left',
  'padding-left',
]);

export function isHtmlContent(value: string): boolean {
  return /<\/?[a-z][\s\S]*>/i.test(value);
}

export function normalizeUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^www\./i.test(trimmed)
      ? `https://${trimmed}`
      : trimmed;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function extractSingleUrl(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  return normalizeUrl(trimmed);
}

export function parseEmbedInfo(rawUrl: string): ParsedEmbedInfo | null {
  const normalized = normalizeUrl(rawUrl);
  if (!normalized) return null;

  let u: URL;
  try {
    u = new URL(normalized);
  } catch {
    return null;
  }

  const host = u.hostname.toLowerCase();
  const domain = host.replace(/^www\./, '');
  const pathname = u.pathname;
  const lowerPath = pathname.toLowerCase();

  // YouTube
  if (host === 'youtu.be' || host.endsWith('youtube.com')) {
    let videoId: string | null = null;
    if (host === 'youtu.be') {
      videoId = pathname.split('/').filter(Boolean)[0] || null;
    } else if (pathname.startsWith('/watch')) {
      videoId = u.searchParams.get('v');
    } else if (pathname.startsWith('/shorts/') || pathname.startsWith('/embed/') || pathname.startsWith('/live/')) {
      videoId = pathname.split('/').filter(Boolean)[1] || null;
    }
    if (videoId && /^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
      return {
        kind: 'youtube',
        label: 'YouTube Video',
        originalUrl: normalized,
        embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}`,
        domain,
      };
    }
  }

  // Vimeo
  if (host.endsWith('vimeo.com')) {
    const m = /^\/(?:video\/)?(\d+)/.exec(pathname);
    if (m?.[1]) {
      return {
        kind: 'vimeo',
        label: 'Vimeo Video',
        originalUrl: normalized,
        embedUrl: `https://player.vimeo.com/video/${m[1]}`,
        domain,
      };
    }
  }

  // Google Drive file preview
  if (host === 'drive.google.com') {
    const fileMatch = /\/file\/d\/([^/]+)/.exec(pathname);
    const idParam = u.searchParams.get('id');
    const fileId = fileMatch?.[1] || idParam;
    if (fileId) {
      return {
        kind: 'gdrive',
        label: 'Google Drive File',
        originalUrl: normalized,
        embedUrl: `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview`,
        domain,
      };
    }
  }

  // Google Docs / Sheets / Slides / Forms
  if (host === 'docs.google.com') {
    const embedUrl = normalized.includes('/forms/')
      ? normalized.replace(/\/viewform.*/, '/viewform?embedded=true')
      : normalized.replace(/\/(edit|view).*$/, '/preview');
    return {
      kind: 'gdocs',
      label: 'Google Docs Embed',
      originalUrl: normalized,
      embedUrl,
      domain,
    };
  }

  // Direct Image URL
  if (/\.(png|jpe?g|gif|webp|avif)$/i.test(lowerPath)) {
    return {
      kind: 'image',
      label: 'Image',
      originalUrl: normalized,
      embedUrl: normalized,
      domain,
    };
  }

  // Direct Video URL
  if (/\.(mp4|webm|mov|m4v|ogv|ogg)$/i.test(lowerPath)) {
    return {
      kind: 'video',
      label: 'Video',
      originalUrl: normalized,
      embedUrl: normalized,
      domain,
    };
  }

  return {
    kind: 'link',
    label: domain,
    originalUrl: normalized,
    domain,
  };
}

export function buildEmbedHtml(info: ParsedEmbedInfo): string {
  const esc = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  if (info.kind === 'image' && info.embedUrl) {
    return `<p><img src="${esc(info.embedUrl)}" alt="Embedded photo" class="rt-media-img" /></p><p><br /></p>`;
  }

  if (info.kind === 'video' && info.embedUrl) {
    return `<div class="rt-video-wrap" contenteditable="false"><video controls playsinline preload="metadata" src="${esc(info.embedUrl)}" class="rt-media-video"></video></div><p><br /></p>`;
  }

  if (info.embedUrl && (info.kind === 'youtube' || info.kind === 'vimeo' || info.kind === 'gdrive' || info.kind === 'gdocs')) {
    return `<div class="rt-embed-frame" contenteditable="false"><iframe src="${esc(info.embedUrl)}" title="${esc(info.label)}" loading="lazy" sandbox="allow-scripts allow-same-origin allow-presentation allow-popups" allowfullscreen></iframe></div><p><br /></p>`;
  }

  let cardTitle = info.domain;
  let cardSubtitle = info.originalUrl;
  let iconUrl = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(info.domain)}&sz=64`;
  let ctaLabel = 'Open ↗';
  let extraCardClass = '';
  let noticeDataAttr = '';

  try {
    const u = new URL(info.originalUrl);
    const isExamSite =
      u.hostname.toLowerCase() === 'exam.sni.org.in' ||
      u.hostname.toLowerCase() === 'localhost' ||
      (typeof window !== 'undefined' && u.hostname === window.location.hostname);

    if (isExamSite) {
      iconUrl = '/icon-192.png';
      const nId = u.searchParams.get('notice');
      if (nId) {
        cardTitle = 'Upcoming Exam Notice';
        cardSubtitle = 'Tap to view full notice, syllabus & media';
        ctaLabel = 'View Notice ↗';
        extraCardClass = ' rt-embed-card-notice';
        noticeDataAttr = ` data-notice-id="${esc(nId)}"`;
      } else if (u.searchParams.has('exam')) {
        cardTitle = 'Exam — Open Quiz';
        cardSubtitle = `${u.hostname} · Direct Exam Link`;
        ctaLabel = 'Start ↗';
      } else if (u.searchParams.get('apply')) {
        cardTitle = 'Member Registration — Exam';
        cardSubtitle = 'Select Zion & Full Name to get your Member ID';
        ctaLabel = 'Apply Now ↗';
        extraCardClass = ' rt-embed-card-apply';
      } else {
        cardTitle = 'Exam';
        cardSubtitle = 'Online Quizzes, Notices & Score Matrix';
      }
    } else {
      const pathPart = u.pathname && u.pathname !== '/' ? decodeURIComponent(u.pathname.replace(/\/$/, '').split('/').pop() || '') : '';
      cardTitle = pathPart ? `${info.domain} — ${pathPart.replace(/[-_]+/g, ' ')}` : info.domain;
      cardSubtitle = info.originalUrl;
    }
  } catch {
    // fallback defaults
  }

  return `<div class="rt-embed-card" contenteditable="false"${noticeDataAttr}><a href="${esc(info.originalUrl)}" target="_blank" rel="noopener noreferrer" class="rt-embed-card-link${extraCardClass}"><img src="${esc(iconUrl)}" alt="${esc(cardTitle)}" class="rt-embed-card-icon" /><span class="rt-embed-card-body"><span class="rt-embed-card-title">${esc(cardTitle)}</span><span class="rt-embed-card-url">${esc(cardSubtitle)}</span></span><span class="rt-embed-card-cta">${esc(ctaLabel)}</span></a></div><p><br /></p>`;
}

function isSafeSrc(src: string, allowDataImage = false): boolean {
  const s = src.trim();
  if (!s) return false;
  if (s.startsWith('/uploads/') || s === '/icon-192.png' || s === '/icon-512.png') return true;
  if (allowDataImage && /^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.test(s)) return true;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function isSafeIframeSrc(src: string): boolean {
  try {
    const u = new URL(src.trim());
    return u.protocol === 'https:' && ALLOWED_IFRAME_HOSTS.has(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function sanitizeStyleString(styleAttr: string): string {
  const parts = styleAttr.split(';');
  const kept: string[] = [];
  for (const part of parts) {
    const colonIdx = part.indexOf(':');
    if (colonIdx === -1) continue;
    const prop = part.slice(0, colonIdx).trim().toLowerCase();
    const val = part.slice(colonIdx + 1).trim();
    if (!SAFE_STYLE_PROPS.has(prop) || !val) continue;
    if (/url\s*\(|expression\s*\(|javascript:/i.test(val)) continue;
    kept.push(`${prop}: ${val}`);
  }
  return kept.join('; ');
}

export function sanitizeRichHtml(raw: string): string {
  if (!raw) return '';
  if (!isHtmlContent(raw)) return raw;
  if (typeof DOMParser === 'undefined') return raw;

  const doc = new DOMParser().parseFromString(raw, 'text/html');

  const cleanNode = (node: Node) => {
    const children = Array.from(node.childNodes);
    for (const child of children) {
      if (child.nodeType === Node.COMMENT_NODE) {
        child.remove();
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;

      const el = child as HTMLElement;
      const tag = el.tagName.toLowerCase();

      if (!ALLOWED_TAGS.has(tag)) {
        if (tag === 'script' || tag === 'style' || tag === 'object' || tag === 'embed' || tag === 'svg') {
          el.remove();
        } else {
          cleanNode(el);
          el.replaceWith(...Array.from(el.childNodes));
        }
        continue;
      }

      if (tag === 'iframe') {
        const src = el.getAttribute('src') || '';
        if (!isSafeIframeSrc(src)) {
          el.remove();
          continue;
        }
      }

      if (tag === 'img') {
        const src = el.getAttribute('src') || '';
        if (!isSafeSrc(src, true)) {
          el.remove();
          continue;
        }
      }

      if (tag === 'video' || tag === 'source') {
        const src = el.getAttribute('src') || '';
        if (src && !isSafeSrc(src, false)) {
          el.remove();
          continue;
        }
      }

      // Clean attributes
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        if (name.startsWith('on')) {
          el.removeAttribute(attr.name);
          continue;
        }
        if (name === 'style') {
          const safeStyle = sanitizeStyleString(attr.value);
          if (safeStyle) el.setAttribute('style', safeStyle);
          else el.removeAttribute('style');
          continue;
        }
        if (name === 'class') {
          const safeClasses = attr.value
            .split(/\s+/)
            .filter((c) => c.startsWith('rt-'))
            .join(' ');
          if (safeClasses) el.setAttribute('class', safeClasses);
          else el.removeAttribute('class');
          continue;
        }
        if (name === 'href') {
          const safeHref = normalizeUrl(attr.value);
          if (safeHref) {
            el.setAttribute('href', safeHref);
            el.setAttribute('target', '_blank');
            el.setAttribute('rel', 'noopener noreferrer');
          } else {
            el.removeAttribute('href');
          }
          continue;
        }
        if (tag === 'a' && (name === 'target' || name === 'rel')) continue;
        if ((tag === 'img' || tag === 'video' || tag === 'source') && (name === 'src' || name === 'alt' || name === 'controls' || name === 'playsinline' || name === 'preload' || name === 'type')) continue;
        if (tag === 'iframe' && (name === 'src' || name === 'title' || name === 'loading' || name === 'allowfullscreen')) continue;
        if (tag === 'font' && (name === 'face' || name === 'size' || name === 'color')) continue;
        if (name === 'data-checklist' || name === 'data-checked' || name === 'data-notice-id') continue;

        el.removeAttribute(attr.name);
      }

      if (tag === 'video') {
        el.setAttribute('controls', '');
        el.setAttribute('playsinline', '');
      }
      if (tag === 'iframe') {
        el.setAttribute('loading', 'lazy');
        el.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation allow-popups');
        el.setAttribute('allowfullscreen', '');
      }

      cleanNode(el);
    }
  };

  cleanNode(doc.body);
  return doc.body.innerHTML;
}

export function stripHtmlToText(value: string): string {
  if (!value) return '';
  if (!isHtmlContent(value)) return value.trim();
  if (typeof DOMParser === 'undefined') {
    return value.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  const doc = new DOMParser().parseFromString(value, 'text/html');
  return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
}
