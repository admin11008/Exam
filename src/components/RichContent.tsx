import { useEffect, useMemo, useState } from 'react';
import { Bell, Calendar, ExternalLink, Megaphone } from 'lucide-react';
import type { ExamNotice } from '../../shared/types';
import { api } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { isHtmlContent, sanitizeRichHtml } from '../lib/richText';
import { ZionBadge } from './Badge';

interface RichContentProps {
  html?: string | null;
  className?: string;
  disableNoticeHydration?: boolean;
}

type ContentSegment =
  | { type: 'html'; html: string }
  | { type: 'notice'; noticeId: string; fallbackHtml: string };

function InlineNoticeEmbed({ noticeId, fallbackHtml }: { noticeId: string; fallbackHtml: string }) {
  const [notice, setNotice] = useState<ExamNotice | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .getNotice(noticeId)
      .then((res) => {
        if (active) setNotice(res);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [noticeId]);

  if (failed) {
    return <div className="rich-content" dangerouslySetInnerHTML={{ __html: fallbackHtml }} />;
  }

  if (!notice) {
    return <div className="rich-content" dangerouslySetInnerHTML={{ __html: fallbackHtml }} />;
  }

  return (
    <div className="my-2 rounded-xl border border-amber-300 bg-gradient-to-br from-amber-50/70 via-white to-white p-4 shadow-2xs space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {notice.priority === 'important' ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-700 border border-rose-200">
              <Bell className="h-3 w-3" />
              Important Notice
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
              <Megaphone className="h-3 w-3" />
              Exam Notice
            </span>
          )}
          {notice.zion !== 'ALL' ? (
            <ZionBadge zion={notice.zion} />
          ) : (
            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
              All Zions
            </span>
          )}
        </div>

        <a
          href={`/?notice=${encodeURIComponent(notice.id)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 rounded-lg bg-amber-100/80 px-2.5 py-1 text-[11px] font-bold text-amber-900 hover:bg-amber-200/80 no-underline"
        >
          Open Notice
          <ExternalLink className="h-3 w-3" />
        </a>
      </div>

      <div className="text-sm font-bold text-slate-900">{notice.title}</div>

      {notice.examDateTime && (
        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
          <Calendar className="h-3.5 w-3.5 text-amber-600" />
          <span>{formatDateTime(notice.examDateTime)}</span>
        </div>
      )}

      {notice.message && (
        <div className="border-t border-amber-100 pt-2">
          <RichContent html={notice.message} className="text-xs text-slate-700" disableNoticeHydration />
        </div>
      )}
    </div>
  );
}

export function RichContent({ html, className = '', disableNoticeHydration = false }: RichContentProps) {
  const value = (html || '').trim();
  const isHtml = useMemo(() => isHtmlContent(value), [value]);
  const safeHtml = useMemo(() => (isHtml ? sanitizeRichHtml(value) : ''), [isHtml, value]);

  const segments = useMemo<ContentSegment[] | null>(() => {
    if (!isHtml || disableNoticeHydration || !safeHtml.includes('data-notice-id')) {
      return null;
    }
    if (typeof DOMParser === 'undefined') return null;
    const doc = new DOMParser().parseFromString(safeHtml, 'text/html');
    const out: ContentSegment[] = [];
    let htmlBuf = '';

    const flush = () => {
      if (htmlBuf.trim()) {
        out.push({ type: 'html', html: htmlBuf });
      }
      htmlBuf = '';
    };

    for (const node of Array.from(doc.body.childNodes)) {
      if (node instanceof HTMLElement) {
        const noticeId = node.getAttribute('data-notice-id');
        if (noticeId) {
          flush();
          out.push({ type: 'notice', noticeId, fallbackHtml: node.outerHTML });
          continue;
        }
        htmlBuf += node.outerHTML;
      } else if (node.textContent) {
        htmlBuf += node.textContent;
      }
    }
    flush();
    return out;
  }, [isHtml, safeHtml, disableNoticeHydration]);

  if (!value) return null;

  if (!isHtml) {
    return <div className={`whitespace-pre-line break-words leading-relaxed ${className}`}>{value}</div>;
  }

  if (segments) {
    return (
      <div className={className}>
        {segments.map((seg, idx) =>
          seg.type === 'notice' ? (
            <InlineNoticeEmbed key={`${seg.noticeId}-${idx}`} noticeId={seg.noticeId} fallbackHtml={seg.fallbackHtml} />
          ) : (
            <div key={idx} className="rich-content" dangerouslySetInnerHTML={{ __html: seg.html }} />
          )
        )}
      </div>
    );
  }

  return <div className={`rich-content ${className}`} dangerouslySetInnerHTML={{ __html: safeHtml }} />;
}
