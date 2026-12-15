import React, { useEffect, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Check,
  ChevronDown,
  Highlighter,
  ImagePlus,
  Indent,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Loader2,
  MessageSquarePlus,
  Minus,
  Outdent,
  Plus,
  RemoveFormatting,
  SlidersHorizontal,
  Sparkles,
  Underline,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  buildEmbedHtml,
  extractSingleUrl,
  isHtmlContent,
  normalizeUrl,
  parseEmbedInfo,
  sanitizeRichHtml,
  type ParsedEmbedInfo,
} from '../lib/richText';

interface RichTextEditorProps {
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
  minHeightClass?: string;
  variant?: 'full' | 'compact';
}

const FONT_FAMILIES = [
  { label: 'Arial', value: 'Arial, sans-serif' },
  { label: 'Inter', value: 'Inter, system-ui, sans-serif' },
  { label: 'Georgia', value: 'Georgia, serif' },
  { label: 'Times New Roman', value: '"Times New Roman", serif' },
  { label: 'Verdana', value: 'Verdana, sans-serif' },
  { label: 'Courier New', value: '"Courier New", monospace' },
];

const TEXT_COLORS = [
  '#0f172a',
  '#475569',
  '#dc2626',
  '#ea580c',
  '#d97706',
  '#16a34a',
  '#0d9488',
  '#2563eb',
  '#4f46e5',
  '#9333ea',
  '#db2777',
];

const HIGHLIGHT_COLORS = [
  'transparent',
  '#fef08a',
  '#bbf7d0',
  '#bae6fd',
  '#fbcfe8',
  '#ddd6fe',
  '#fed7aa',
];

type ActivePopover = 'textColor' | 'highlight' | 'link' | 'photo' | 'video' | 'align' | 'spacing' | null;

function plainTextToHtml(text: string): string {
  if (!text) return '';
  if (isHtmlContent(text)) return text;
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return escaped
    .split(/\n/)
    .map((line) => (line.trim() ? `<p>${line}</p>` : '<p><br /></p>'))
    .join('');
}

export function RichTextEditor({
  value,
  onChange,
  placeholder = 'Write details here...',
  minHeightClass = 'min-h-[180px]',
  variant = 'full',
}: RichTextEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const lastEmittedRef = useRef<string>('');

  const [showFullToolbar, setShowFullToolbar] = useState(variant === 'full');
  const [blockStyle, setBlockStyle] = useState('p');
  const [fontFamily, setFontFamily] = useState('Arial, sans-serif');
  const [fontSize, setFontSize] = useState(14);
  const [activePopover, setActivePopover] = useState<ActivePopover>(null);
  const [textColor, setTextColor] = useState('#0f172a');
  const [highlightColor, setHighlightColor] = useState('#fef08a');

  // Media / link inputs
  const [linkUrl, setLinkUrl] = useState('');
  const [linkText, setLinkText] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [mediaError, setMediaError] = useState('');

  // Pasted-link quick embed prompt
  const [pastedLinkPrompt, setPastedLinkPrompt] = useState<{
    pasteId: string;
    info: ParsedEmbedInfo;
  } | null>(null);

  useEffect(() => {
    setShowFullToolbar(variant === 'full');
  }, [variant]);

  // Sync external value changes without breaking cursor during typing
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    if (value === lastEmittedRef.current) return;
    const normalized = value ? sanitizeRichHtml(plainTextToHtml(value)) : '';
    if (el.innerHTML !== normalized) {
      el.innerHTML = normalized;
    }
    lastEmittedRef.current = value;
  }, [value]);

  // Track cursor selection inside the editor
  useEffect(() => {
    const onSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      if (editorRef.current && editorRef.current.contains(range.commonAncestorContainer)) {
        savedRangeRef.current = range.cloneRange();
      }
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => document.removeEventListener('selectionchange', onSelectionChange);
  }, []);

  function emitChange() {
    const el = editorRef.current;
    if (!el) return;
    const raw = el.innerHTML;
    const clean = raw === '<br>' || raw === '<p><br></p>' ? '' : sanitizeRichHtml(raw);
    lastEmittedRef.current = clean;
    onChange(clean);
  }

  function restoreSelection() {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    const sel = window.getSelection();
    if (!sel) return;
    if (savedRangeRef.current) {
      sel.removeAllRanges();
      sel.addRange(savedRangeRef.current);
    } else {
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }

  function execCmd(command: string, val?: string) {
    restoreSelection();
    document.execCommand(command, false, val);
    emitChange();
  }

  function insertHtmlAtCursor(html: string) {
    restoreSelection();
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) {
      if (editorRef.current) {
        editorRef.current.insertAdjacentHTML('beforeend', html);
        emitChange();
      }
      return;
    }
    const range = sel.getRangeAt(0);
    range.deleteContents();
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    const frag = tpl.content;
    const lastNode = frag.lastChild;
    range.insertNode(frag);
    if (lastNode) {
      const nextRange = document.createRange();
      nextRange.setStartAfter(lastNode);
      nextRange.collapse(true);
      sel.removeAllRanges();
      sel.addRange(nextRange);
      savedRangeRef.current = nextRange.cloneRange();
    }
    emitChange();
  }

  function applyStyleOption(styleKey: string) {
    setBlockStyle(styleKey);
    restoreSelection();
    if (styleKey === 'title') {
      document.execCommand('formatBlock', false, 'h1');
      applyFontSizePx(24);
      return;
    }
    if (styleKey === 'subtitle') {
      document.execCommand('formatBlock', false, 'p');
      applyFontSizePx(16);
      document.execCommand('foreColor', false, '#64748b');
      emitChange();
      return;
    }
    if (styleKey === 'h1' || styleKey === 'h2' || styleKey === 'h3' || styleKey === 'p' || styleKey === 'blockquote') {
      document.execCommand('formatBlock', false, styleKey);
      emitChange();
    }
  }

  function applyFontFamily(family: string) {
    setFontFamily(family);
    execCmd('fontName', family);
  }

  function applyFontSizePx(nextPx: number) {
    const clamped = Math.min(40, Math.max(10, nextPx));
    setFontSize(clamped);
    restoreSelection();
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (range.collapsed) {
      const span = document.createElement('span');
      span.style.fontSize = `${clamped}px`;
      span.innerHTML = '&#8203;';
      range.insertNode(span);
      const r = document.createRange();
      r.selectNodeContents(span);
      r.collapse(false);
      sel.removeAllRanges();
      sel.addRange(r);
      savedRangeRef.current = r.cloneRange();
    } else {
      const span = document.createElement('span');
      span.style.fontSize = `${clamped}px`;
      span.appendChild(range.extractContents());
      range.insertNode(span);
      const r = document.createRange();
      r.selectNodeContents(span);
      sel.removeAllRanges();
      sel.addRange(r);
      savedRangeRef.current = r.cloneRange();
    }
    emitChange();
  }

  function applyLineHeight(lh: string) {
    restoreSelection();
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      let node: Node | null = sel.getRangeAt(0).commonAncestorContainer;
      while (node && node !== editorRef.current) {
        if (node instanceof HTMLElement && /^(P|DIV|H1|H2|H3|H4|LI|BLOCKQUOTE)$/i.test(node.tagName)) {
          node.style.lineHeight = lh;
          break;
        }
        node = node.parentNode;
      }
    }
    setActivePopover(null);
    emitChange();
  }

  function insertChecklist() {
    insertHtmlAtCursor(
      '<ul class="rt-checklist"><li data-checked="false">Checklist item</li></ul><p><br /></p>'
    );
  }

  function insertCalloutNote() {
    insertHtmlAtCursor('<blockquote>Note: Write important highlight here...</blockquote><p><br /></p>');
  }

  async function uploadAndInsertFile(file: File, expectedKind?: 'image' | 'video') {
    setMediaError('');
    const isImg = file.type.startsWith('image/');
    const isVid = file.type.startsWith('video/');
    if (!isImg && !isVid) {
      setMediaError('Please choose an image or video file.');
      return;
    }
    if (expectedKind === 'image' && !isImg) {
      setMediaError('Please select a valid image file (PNG, JPG, GIF, WEBP).');
      return;
    }
    if (expectedKind === 'video' && !isVid) {
      setMediaError('Please select a valid video file (MP4, WEBM, MOV).');
      return;
    }

    setUploading(true);
    try {
      const uploaded = await api.uploadMedia(file);
      const escUrl = uploaded.url.replace(/"/g, '&quot;');
      if (uploaded.kind === 'image') {
        insertHtmlAtCursor(`<p><img src="${escUrl}" alt="Inserted photo" class="rt-media-img" /></p><p><br /></p>`);
      } else {
        insertHtmlAtCursor(
          `<div class="rt-video-wrap" contenteditable="false"><video controls playsinline preload="metadata" src="${escUrl}" class="rt-media-video"></video></div><p><br /></p>`
        );
      }
      setActivePopover(null);
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : 'Media upload failed');
    } finally {
      setUploading(false);
    }
  }

  function handleInsertLink(asEmbed: boolean) {
    setMediaError('');
    const normalized = normalizeUrl(linkUrl);
    if (!normalized) {
      setMediaError('Enter a valid https:// or http:// URL');
      return;
    }
    if (asEmbed) {
      const info = parseEmbedInfo(normalized);
      if (info) {
        insertHtmlAtCursor(buildEmbedHtml(info));
      }
    } else {
      const label = (linkText.trim() || normalized)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
      const href = normalized.replace(/"/g, '&quot;');
      insertHtmlAtCursor(`<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a> `);
    }
    setLinkUrl('');
    setLinkText('');
    setActivePopover(null);
  }

  function handleInsertPhotoUrl() {
    setMediaError('');
    const normalized = normalizeUrl(photoUrl);
    if (!normalized) {
      setMediaError('Enter a valid image URL');
      return;
    }
    const esc = normalized.replace(/"/g, '&quot;');
    insertHtmlAtCursor(`<p><img src="${esc}" alt="Photo" class="rt-media-img" /></p><p><br /></p>`);
    setPhotoUrl('');
    setActivePopover(null);
  }

  function handleInsertVideoUrl() {
    setMediaError('');
    const normalized = normalizeUrl(videoUrl);
    if (!normalized) {
      setMediaError('Enter a valid YouTube, Vimeo, Google Drive, or MP4 video URL');
      return;
    }
    const info = parseEmbedInfo(normalized);
    if (!info) return;
    if (info.kind === 'link') {
      // Force HTML5 video if pasted into Video dialog as direct link
      const esc = normalized.replace(/"/g, '&quot;');
      insertHtmlAtCursor(
        `<div class="rt-video-wrap" contenteditable="false"><video controls playsinline preload="metadata" src="${esc}" class="rt-media-video"></video></div><p><br /></p>`
      );
    } else {
      insertHtmlAtCursor(buildEmbedHtml(info));
    }
    setVideoUrl('');
    setActivePopover(null);
  }

  function handlePaste(e: React.ClipboardEvent<HTMLDivElement>) {
    const files = e.clipboardData?.files;
    if (files && files.length > 0) {
      const mediaFile = Array.from(files).find((f) => f.type.startsWith('image/') || f.type.startsWith('video/'));
      if (mediaFile) {
        e.preventDefault();
        void uploadAndInsertFile(mediaFile);
        return;
      }
    }

    const plain = e.clipboardData?.getData('text/plain') || '';
    const pastedUrl = extractSingleUrl(plain);
    if (pastedUrl) {
      const info = parseEmbedInfo(pastedUrl);
      if (info) {
        e.preventDefault();
        const pasteId = `paste-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const escUrl = pastedUrl.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        insertHtmlAtCursor(
          `<a href="${escUrl}" target="_blank" rel="noopener noreferrer" data-paste-id="${pasteId}">${escUrl}</a> `
        );
        setPastedLinkPrompt({ pasteId, info });
      }
    }
  }

  function handleConvertPastedToEmbed() {
    if (!pastedLinkPrompt) return;
    const el = editorRef.current;
    if (el) {
      const anchor = el.querySelector(`a[data-paste-id="${pastedLinkPrompt.pasteId}"]`);
      const embedHtml = buildEmbedHtml(pastedLinkPrompt.info);
      if (anchor) {
        const tpl = document.createElement('template');
        tpl.innerHTML = embedHtml;
        anchor.replaceWith(tpl.content);
        emitChange();
      } else {
        insertHtmlAtCursor(embedHtml);
      }
    }
    setPastedLinkPrompt(null);
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      const mediaFile = Array.from(files).find((f) => f.type.startsWith('image/') || f.type.startsWith('video/'));
      if (mediaFile) {
        e.preventDefault();
        void uploadAndInsertFile(mediaFile);
      }
    }
  }

  function handleEditorClick(e: React.MouseEvent<HTMLDivElement>) {
    const target = e.target;
    if (target instanceof HTMLElement && target.tagName === 'LI' && target.parentElement?.classList.contains('rt-checklist')) {
      const rect = target.getBoundingClientRect();
      // Clicking the left checkbox zone toggles checked state
      if (e.clientX - rect.left <= 28) {
        const next = target.getAttribute('data-checked') !== 'true';
        target.setAttribute('data-checked', next ? 'true' : 'false');
        emitChange();
      }
    }
  }

  const togglePopover = (name: ActivePopover) => {
    setMediaError('');
    setActivePopover((prev) => (prev === name ? null : name));
  };

  return (
    <div className="rounded-xl border border-slate-300 bg-white focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/15 overflow-visible">
      {/* Hidden File Pickers */}
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void uploadAndInsertFile(f, 'image');
          e.target.value = '';
        }}
      />
      <input
        ref={videoInputRef}
        type="file"
        accept="video/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void uploadAndInsertFile(f, 'video');
          e.target.value = '';
        }}
      />

      {/* Google Docs-Style Formatting & Media Toolbar */}
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 bg-slate-50/90 px-2 py-1.5 rounded-t-xl">
        {showFullToolbar && (
          <>
            {/* Text Style Dropdown */}
            <select
              value={blockStyle}
              onChange={(e) => applyStyleOption(e.target.value)}
              onMouseDown={(e) => e.stopPropagation()}
              title="Text style"
              className="h-7 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 hover:bg-slate-100 focus:outline-none cursor-pointer"
            >
              <option value="p">Normal text</option>
              <option value="title">Title</option>
              <option value="subtitle">Subtitle</option>
              <option value="h1">Heading 1</option>
              <option value="h2">Heading 2</option>
              <option value="h3">Heading 3</option>
              <option value="blockquote">Quote / Note</option>
            </select>

            {/* Font Family Dropdown */}
            <select
              value={fontFamily}
              onChange={(e) => applyFontFamily(e.target.value)}
              title="Font"
              className="h-7 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 hover:bg-slate-100 focus:outline-none cursor-pointer max-w-[110px]"
            >
              {FONT_FAMILIES.map((f) => (
                <option key={f.label} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>

            {/* Font Size - / + */}
            <div className="inline-flex items-center rounded-md border border-slate-200 bg-white h-7">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyFontSizePx(fontSize - 1)}
                title="Decrease font size"
                className="px-1.5 h-full text-slate-600 hover:bg-slate-100 rounded-l-md cursor-pointer"
              >
                <Minus className="h-3 w-3" />
              </button>
              <span className="px-1.5 text-xs font-mono-num font-semibold text-slate-700 border-x border-slate-200 min-w-[26px] text-center">
                {fontSize}
              </span>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyFontSizePx(fontSize + 1)}
                title="Increase font size"
                className="px-1.5 h-full text-slate-600 hover:bg-slate-100 rounded-r-md cursor-pointer"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>

            <div className="h-4 w-px bg-slate-300 mx-0.5" />
          </>
        )}

        {/* B I U */}
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => execCmd('bold')}
          title="Bold"
          className="h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-700 hover:bg-slate-200/70 cursor-pointer"
        >
          <Bold className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => execCmd('italic')}
          title="Italic"
          className="h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-700 hover:bg-slate-200/70 cursor-pointer"
        >
          <Italic className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => execCmd('underline')}
          title="Underline"
          className="h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-700 hover:bg-slate-200/70 cursor-pointer"
        >
          <Underline className="h-3.5 w-3.5" />
        </button>

        {/* Text Color */}
        <div className="relative">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => togglePopover('textColor')}
            title="Text color"
            className={`h-7 w-7 inline-flex flex-col items-center justify-center rounded-md hover:bg-slate-200/70 cursor-pointer ${
              activePopover === 'textColor' ? 'bg-slate-200' : ''
            }`}
          >
            <span className="text-xs font-bold leading-none text-slate-800">A</span>
            <span className="h-1 w-4 rounded-xs mt-0.5" style={{ backgroundColor: textColor }} />
          </button>
          {activePopover === 'textColor' && (
            <div className="absolute left-0 top-full z-40 mt-1 rounded-xl border border-slate-200 bg-white p-2 shadow-lg w-44">
              <div className="text-[10px] font-semibold text-slate-500 mb-1.5">Text Color</div>
              <div className="grid grid-cols-6 gap-1.5">
                {TEXT_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setTextColor(c);
                      execCmd('foreColor', c);
                      setActivePopover(null);
                    }}
                    className="h-5 w-5 rounded-full border border-slate-200 cursor-pointer hover:scale-110 transition"
                    style={{ backgroundColor: c }}
                    title={c}
                  />
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Highlight Color */}
        <div className="relative">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => togglePopover('highlight')}
            title="Highlight color"
            className={`h-7 w-7 inline-flex flex-col items-center justify-center rounded-md text-slate-700 hover:bg-slate-200/70 cursor-pointer ${
              activePopover === 'highlight' ? 'bg-slate-200' : ''
            }`}
          >
            <Highlighter className="h-3.5 w-3.5" />
            <span
              className="h-1 w-4 rounded-xs mt-0.5"
              style={{ backgroundColor: highlightColor === 'transparent' ? '#cbd5e1' : highlightColor }}
            />
          </button>
          {activePopover === 'highlight' && (
            <div className="absolute left-0 top-full z-40 mt-1 rounded-xl border border-slate-200 bg-white p-2 shadow-lg w-40">
              <div className="text-[10px] font-semibold text-slate-500 mb-1.5">Highlight</div>
              <div className="grid grid-cols-4 gap-1.5">
                {HIGHLIGHT_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setHighlightColor(c);
                      execCmd('hiliteColor', c);
                      setActivePopover(null);
                    }}
                    className="h-5 w-5 rounded-md border border-slate-300 cursor-pointer hover:scale-110 transition text-[9px] flex items-center justify-center"
                    style={{ backgroundColor: c === 'transparent' ? '#ffffff' : c }}
                    title={c === 'transparent' ? 'None' : c}
                  >
                    {c === 'transparent' ? '∅' : ''}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="h-4 w-px bg-slate-300 mx-0.5" />

        {/* Insert Link / Embed */}
        <div className="relative">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => togglePopover('link')}
            title="Insert link or embed"
            className={`h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-700 hover:bg-slate-200/70 cursor-pointer ${
              activePopover === 'link' ? 'bg-slate-200 text-indigo-700' : ''
            }`}
          >
            <Link2 className="h-3.5 w-3.5" />
          </button>
          {activePopover === 'link' && (
            <div className="absolute left-0 sm:left-auto sm:right-0 top-full z-40 mt-1 rounded-xl border border-slate-200 bg-white p-3 shadow-xl w-72 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">Insert Link / Embed</span>
                <button type="button" onClick={() => setActivePopover(null)} className="text-slate-400 cursor-pointer">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {mediaError && <div className="text-[11px] text-red-600">{mediaError}</div>}
              <input
                type="url"
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                placeholder="https://youtube.com/... or website link"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
              />
              <input
                type="text"
                value={linkText}
                onChange={(e) => setLinkText(e.target.value)}
                placeholder="Display text (optional for link)"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
              />
              <div className="flex items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => handleInsertLink(false)}
                  className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Insert Link
                </button>
                <button
                  type="button"
                  onClick={() => handleInsertLink(true)}
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                >
                  <Sparkles className="h-3 w-3" />
                  Embed
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Insert Comment / Callout Note */}
        {showFullToolbar && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={insertCalloutNote}
            title="Insert highlighted note / callout"
            className="h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-700 hover:bg-slate-200/70 cursor-pointer"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
          </button>
        )}

        {/* Insert Photo */}
        <div className="relative">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => togglePopover('photo')}
            title="Insert photo (Upload or URL)"
            className={`h-7 px-1.5 inline-flex items-center gap-1 rounded-md text-slate-700 hover:bg-slate-200/70 cursor-pointer text-xs ${
              activePopover === 'photo' ? 'bg-slate-200 text-indigo-700' : ''
            }`}
          >
            <ImagePlus className="h-3.5 w-3.5" />
            {!showFullToolbar && <span className="hidden sm:inline text-[11px] font-medium">Photo</span>}
          </button>
          {activePopover === 'photo' && (
            <div className="absolute left-0 sm:left-auto sm:right-0 top-full z-40 mt-1 rounded-xl border border-slate-200 bg-white p-3 shadow-xl w-72 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">Insert Photo</span>
                <button type="button" onClick={() => setActivePopover(null)} className="text-slate-400 cursor-pointer">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {mediaError && <div className="text-[11px] text-red-600">{mediaError}</div>}
              <button
                type="button"
                disabled={uploading}
                onClick={() => photoInputRef.current?.click()}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
              >
                {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                {uploading ? 'Uploading photo...' : 'Upload Photo from Device'}
              </button>
              <div className="text-[10px] text-center text-slate-400">or paste image link</div>
              <div className="flex items-center gap-1.5">
                <input
                  type="url"
                  value={photoUrl}
                  onChange={(e) => setPhotoUrl(e.target.value)}
                  placeholder="https://.../photo.jpg"
                  className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleInsertPhotoUrl}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Add
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Insert Video */}
        <div className="relative">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => togglePopover('video')}
            title="Insert video (Upload or YouTube / Drive URL)"
            className={`h-7 px-1.5 inline-flex items-center gap-1 rounded-md text-slate-700 hover:bg-slate-200/70 cursor-pointer text-xs ${
              activePopover === 'video' ? 'bg-slate-200 text-indigo-700' : ''
            }`}
          >
            <Video className="h-3.5 w-3.5" />
            {!showFullToolbar && <span className="hidden sm:inline text-[11px] font-medium">Video</span>}
          </button>
          {activePopover === 'video' && (
            <div className="absolute right-0 top-full z-40 mt-1 rounded-xl border border-slate-200 bg-white p-3 shadow-xl w-72 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">Insert Video</span>
                <button type="button" onClick={() => setActivePopover(null)} className="text-slate-400 cursor-pointer">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {mediaError && <div className="text-[11px] text-red-600">{mediaError}</div>}
              <button
                type="button"
                disabled={uploading}
                onClick={() => videoInputRef.current?.click()}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
              >
                {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                {uploading ? 'Uploading video...' : 'Upload Video File (MP4/MOV)'}
              </button>
              <div className="text-[10px] text-center text-slate-400">or paste YouTube / Vimeo / Video URL</div>
              <div className="flex items-center gap-1.5">
                <input
                  type="url"
                  value={videoUrl}
                  onChange={(e) => setVideoUrl(e.target.value)}
                  placeholder="https://youtube.com/watch?v=..."
                  className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleInsertVideoUrl}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Add
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="h-4 w-px bg-slate-300 mx-0.5" />

        {showFullToolbar && (
          <>
            {/* Alignment Menu */}
            <div className="relative">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => togglePopover('align')}
                title="Align"
                className={`h-7 px-1.5 inline-flex items-center gap-0.5 rounded-md text-slate-700 hover:bg-slate-200/70 cursor-pointer ${
                  activePopover === 'align' ? 'bg-slate-200' : ''
                }`}
              >
                <AlignLeft className="h-3.5 w-3.5" />
                <ChevronDown className="h-2.5 w-2.5 text-slate-500" />
              </button>
              {activePopover === 'align' && (
                <div className="absolute left-0 top-full z-40 mt-1 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg flex items-center gap-1">
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      execCmd('justifyLeft');
                      setActivePopover(null);
                    }}
                    title="Align left"
                    className="p-1.5 rounded hover:bg-slate-100 cursor-pointer"
                  >
                    <AlignLeft className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      execCmd('justifyCenter');
                      setActivePopover(null);
                    }}
                    title="Align center"
                    className="p-1.5 rounded hover:bg-slate-100 cursor-pointer"
                  >
                    <AlignCenter className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      execCmd('justifyRight');
                      setActivePopover(null);
                    }}
                    title="Align right"
                    className="p-1.5 rounded hover:bg-slate-100 cursor-pointer"
                  >
                    <AlignRight className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      execCmd('justifyFull');
                      setActivePopover(null);
                    }}
                    title="Justify"
                    className="p-1.5 rounded hover:bg-slate-100 cursor-pointer"
                  >
                    <AlignJustify className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>

            {/* Line Spacing */}
            <div className="relative">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => togglePopover('spacing')}
                title="Line spacing"
                className={`h-7 px-1.5 inline-flex items-center gap-0.5 rounded-md text-slate-700 hover:bg-slate-200/70 cursor-pointer text-[11px] font-semibold ${
                  activePopover === 'spacing' ? 'bg-slate-200' : ''
                }`}
              >
                ↕
                <ChevronDown className="h-2.5 w-2.5 text-slate-500" />
              </button>
              {activePopover === 'spacing' && (
                <div className="absolute left-0 top-full z-40 mt-1 rounded-xl border border-slate-200 bg-white p-1 shadow-lg w-24 space-y-0.5">
                  {['1.0', '1.15', '1.5', '2.0'].map((lh) => (
                    <button
                      key={lh}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => applyLineHeight(lh)}
                      className="w-full text-left px-2.5 py-1 text-xs rounded hover:bg-indigo-50 hover:text-indigo-700 cursor-pointer"
                    >
                      {lh}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Checklist */}
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={insertChecklist}
              title="Checklist"
              className="h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-700 hover:bg-slate-200/70 cursor-pointer"
            >
              <ListChecks className="h-3.5 w-3.5" />
            </button>
          </>
        )}

        {/* Bulleted & Numbered Lists */}
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => execCmd('insertUnorderedList')}
          title="Bulleted list"
          className="h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-700 hover:bg-slate-200/70 cursor-pointer"
        >
          <List className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => execCmd('insertOrderedList')}
          title="Numbered list"
          className="h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-700 hover:bg-slate-200/70 cursor-pointer"
        >
          <ListOrdered className="h-3.5 w-3.5" />
        </button>

        {showFullToolbar && (
          <>
            {/* Decrease / Increase Indent */}
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => execCmd('outdent')}
              title="Decrease indent"
              className="h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-700 hover:bg-slate-200/70 cursor-pointer"
            >
              <Outdent className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => execCmd('indent')}
              title="Increase indent"
              className="h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-700 hover:bg-slate-200/70 cursor-pointer"
            >
              <Indent className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => execCmd('removeFormat')}
              title="Clear formatting"
              className="h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-600 hover:bg-slate-200/70 cursor-pointer"
            >
              <RemoveFormatting className="h-3.5 w-3.5" />
            </button>
          </>
        )}

        {variant === 'compact' && (
          <button
            type="button"
            onClick={() => setShowFullToolbar((s) => !s)}
            title={showFullToolbar ? 'Fewer text options' : 'More text options (Font, Size, Heading, Align, Indent)'}
            className={`ml-auto h-7 px-2 inline-flex items-center gap-1 rounded-md text-[11px] font-medium cursor-pointer ${
              showFullToolbar ? 'bg-indigo-100 text-indigo-700' : 'text-slate-600 hover:bg-slate-200/70'
            }`}
          >
            <SlidersHorizontal className="h-3 w-3" />
            <span>{showFullToolbar ? 'Less' : 'More'}</span>
          </button>
        )}
      </div>

      {/* Paste Link -> Embed Option Prompt */}
      {pastedLinkPrompt && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-200 bg-indigo-50 px-3 py-2 text-xs">
          <div className="flex items-center gap-1.5 text-indigo-950 min-w-0">
            <Sparkles className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
            <span className="font-semibold shrink-0">Pasted {pastedLinkPrompt.info.label}:</span>
            <span className="truncate text-indigo-700 max-w-[200px] sm:max-w-xs">
              {pastedLinkPrompt.info.originalUrl}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleConvertPastedToEmbed}
              className="inline-flex items-center gap-1 rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-indigo-700 cursor-pointer"
            >
              <Sparkles className="h-3 w-3" />
              Embed
            </button>
            <button
              type="button"
              onClick={() => setPastedLinkPrompt(null)}
              className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Check className="h-3 w-3 text-emerald-600" />
              Keep Link
            </button>
            <button
              type="button"
              onClick={() => setPastedLinkPrompt(null)}
              className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              aria-label="Dismiss"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {uploading && (
        <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-800">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Uploading photo/video...
        </div>
      )}

      {/* Editable Rich Surface */}
      <div
        ref={editorRef}
        contentEditable
        suppressContentEditableWarning
        onInput={emitChange}
        onPaste={handlePaste}
        onDrop={handleDrop}
        onClick={handleEditorClick}
        data-placeholder={placeholder}
        className={`rich-editor-surface rich-content p-3.5 text-sm text-slate-900 focus:outline-none overflow-y-auto max-h-[420px] ${minHeightClass}`}
      />
    </div>
  );
}
