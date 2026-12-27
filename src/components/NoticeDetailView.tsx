import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  Calendar,
  Check,
  Clock,
  Copy,
  Megaphone,
  Share2,
} from 'lucide-react';
import type { ExamNotice, ReactionMap, ReactionTargetType } from '../../shared/types';
import { api } from '../lib/api';
import { buildNoticeShareUrl } from '../lib/ogShare';
import { formatDateTime, formatTargetCountdown } from '../lib/format';
import { ZionBadge } from './Badge';
import { ReactionBar } from './ReactionBar';
import { RichContent } from './RichContent';

interface NoticeDetailViewProps {
  noticeId: string;
  notices: ExamNotice[];
  reactions: ReactionMap;
  onReact: (targetType: ReactionTargetType, targetId: string, kind: 'heart' | 'thumbsUp') => void;
  liveRevision?: number;
  onBack: () => void;
}

export function NoticeDetailView({
  noticeId,
  notices,
  reactions,
  onReact,
  liveRevision = 0,
  onBack,
}: NoticeDetailViewProps) {
  const cached = notices.find((n) => n.id === noticeId) || null;
  const [notice, setNotice] = useState<ExamNotice | null>(cached);
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (cached) {
      setNotice(cached);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setError('');
    api
      .getNotice(noticeId)
      .then((res) => {
        if (active) setNotice(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Notice not found');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [noticeId, cached]);

  useEffect(() => {
    if (!liveRevision) return;
    let active = true;
    api
      .getNotice(noticeId)
      .then((res) => {
        if (active) setNotice(res);
      })
      .catch(() => {
        // ignore transient refresh failure
      });
    return () => {
      active = false;
    };
  }, [noticeId, liveRevision]);

  const shareUrl = buildNoticeShareUrl(noticeId);

  function handleCopy() {
    navigator.clipboard?.writeText(shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleShare() {
    if (navigator.share && notice) {
      try {
        await navigator.share({
          title: notice.title,
          url: shareUrl,
        });
        return;
      } catch {
        // fallback to copy
      }
    }
    handleCopy();
  }

  if (loading) {
    return <div className="py-20 text-center text-sm text-slate-500">Loading notice...</div>;
  }

  if (error || !notice) {
    return (
      <div className="max-w-2xl mx-auto rounded-2xl border border-slate-200 bg-white p-8 text-center space-y-4">
        <Megaphone className="h-10 w-10 text-slate-300 mx-auto" />
        <h2 className="text-lg font-bold text-slate-900">Notice Unavailable</h2>
        <p className="text-sm text-slate-500">{error || 'This notice could not be found or is hidden.'}</p>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Exams
        </button>
      </div>
    );
  }

  const countdown = notice.examDateTime ? formatTargetCountdown(notice.examDateTime, nowMs) : null;

  return (
    <div className="w-full lg:max-w-5xl mx-auto space-y-5 pb-16">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Exams
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Link Copied' : 'Copy Link'}
          </button>

          <button
            type="button"
            onClick={handleShare}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700 cursor-pointer"
          >
            <Share2 className="h-3.5 w-3.5" />
            Share Notice
          </button>
        </div>
      </div>

      <article className="rounded-2xl border border-amber-200 bg-white shadow-sm overflow-hidden">
        <div
          className={`h-2 ${
            notice.priority === 'important'
              ? 'bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500'
              : 'bg-gradient-to-r from-indigo-500 to-violet-500'
          }`}
        />

        <div className="p-6 sm:p-8 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {notice.priority === 'important' ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-700 border border-rose-200">
                  <Bell className="h-3.5 w-3.5" />
                  Important Notice
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 border border-indigo-200">
                  <Megaphone className="h-3.5 w-3.5" />
                  Exam Notice
                </span>
              )}

              {notice.zion !== 'ALL' ? (
                <ZionBadge zion={notice.zion} />
              ) : (
                <span className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
                  All Zions
                </span>
              )}
            </div>

            {countdown && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-800 border border-amber-200 font-mono-num">
                <Clock className="h-3.5 w-3.5" />
                Starts in {countdown}
              </span>
            )}
          </div>

          <div className="space-y-2">
            <h1 className="text-2xl font-extrabold text-slate-900">{notice.title}</h1>
            {notice.examDateTime && (
              <div className="inline-flex items-center gap-2 rounded-xl bg-amber-50/70 border border-amber-200 px-3.5 py-2 text-xs font-semibold text-amber-950">
                <Calendar className="h-4 w-4 text-amber-600" />
                <span>Exam Date &amp; Time: {formatDateTime(notice.examDateTime)}</span>
              </div>
            )}
          </div>

          {notice.message && (
            <div className="border-t border-slate-100 pt-5">
              <RichContent html={notice.message} className="text-sm text-slate-700" />
            </div>
          )}

          <div className="border-t border-slate-100 pt-4 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-semibold text-slate-500">React to this notice</span>
            <ReactionBar
              targetType="notice"
              targetId={notice.id}
              counts={reactions[`notice:${notice.id}`]}
              onReact={onReact}
            />
          </div>
        </div>
      </article>
    </div>
  );
}
