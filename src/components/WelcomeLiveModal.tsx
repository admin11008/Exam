import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Bell,
  Calendar,
  CheckCircle2,
  Clock,
  FileText,
  Megaphone,
  Play,
  Sparkles,
  X,
} from 'lucide-react';
import type { Exam, ExamNotice, ReactionMap, ReactionTargetType } from '../../shared/types';
import { formatDateTime, formatTargetCountdown, getExamWindowState } from '../lib/format';
import { isNoticeTodayOrUpcoming } from '../lib/dateTracking';
import { ExamStateBadge, ZionBadge } from './Badge';
import { ReactionBar } from './ReactionBar';

interface WelcomeLiveModalProps {
  organizationName: string;
  notices: ExamNotice[];
  exams: Exam[];
  reactions: ReactionMap;
  completedExamIds?: Set<string>;
  onReact: (targetType: ReactionTargetType, targetId: string, kind: 'heart' | 'thumbsUp') => void;
  onOpenNotice: (notice: ExamNotice) => void;
  onOpenExam: (exam: Exam) => void;
  onGoToTab: (tab: 'notices' | 'exams') => void;
  onClose: () => void;
}

export function WelcomeLiveModal({
  organizationName,
  notices,
  exams,
  reactions,
  completedExamIds,
  onReact,
  onOpenNotice,
  onOpenExam,
  onGoToTab,
  onClose,
}: WelcomeLiveModalProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const todayAndUpcomingNotices = useMemo(() => {
    return notices
      .filter((n) => isNoticeTodayOrUpcoming(n, nowMs))
      .sort((a, b) => {
        const aMs = a.examDateTime ? new Date(a.examDateTime).getTime() : new Date(a.createdAt).getTime();
        const bMs = b.examDateTime ? new Date(b.examDateTime).getTime() : new Date(b.createdAt).getTime();
        return aMs - bMs;
      });
  }, [notices, nowMs]);

  const liveAndUpcomingExams = useMemo(() => {
    const now = new Date(nowMs);
    return exams
      .filter((e) => {
        if (e.status !== 'published') return false;
        const st = getExamWindowState(e, now);
        return st === 'live' || st === 'upcoming';
      })
      .sort((a, b) => {
        const stA = getExamWindowState(a, now);
        const stB = getExamWindowState(b, now);
        if (stA !== stB) return stA === 'live' ? -1 : 1;
        return new Date(a.startDateTime).getTime() - new Date(b.startDateTime).getTime();
      });
  }, [exams, nowMs]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Today & Upcoming Updates"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 sm:p-4 backdrop-blur-sm animate-modal-fade"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-3xl bg-white shadow-[0_24px_64px_rgba(10,15,31,0.38)] border border-amber-300/70 overflow-hidden animate-modal-pop"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Royal Imperial Navy & Burnished Gold Header */}
        <div className="relative bg-gradient-to-r from-[#0e1836] via-[#1c2f63] to-[#2e1b52] px-5 py-4 text-amber-50 border-b-2 border-amber-400/70">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl royal-crest">
                <Sparkles className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h2 className="font-royal text-base sm:text-lg font-bold truncate leading-tight text-amber-100">
                  {organizationName} · Live &amp; Upcoming
                </h2>
                <p className="text-[11px] sm:text-xs text-amber-200/80">
                  Today &amp; upcoming notices and scheduled exams
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl royal-btn-glass p-2 cursor-pointer shrink-0"
              aria-label="Close popup"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="max-h-[70vh] overflow-y-auto p-4 sm:p-5 space-y-5 bg-slate-50/70">
          {/* Live & Upcoming Exams */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-indigo-700">
                <FileText className="h-4 w-4" />
                <span>Live &amp; Upcoming Exams</span>
                <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-mono-num text-indigo-700">
                  {liveAndUpcomingExams.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onGoToTab('exams');
                }}
                className="inline-flex items-center gap-1 text-xs font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer"
              >
                All Exams
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {liveAndUpcomingExams.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-200 bg-white px-4 py-5 text-center text-xs text-slate-400">
                No live or upcoming exams scheduled right now.
              </div>
            ) : (
              <div className="space-y-2.5">
                {liveAndUpcomingExams.map((exam, idx) => {
                  const st = getExamWindowState(exam, new Date(nowMs));
                  const isCompleted = Boolean(completedExamIds?.has(exam.id));
                  const startsIn = st === 'upcoming' ? formatTargetCountdown(exam.startDateTime, nowMs) : null;
                  const endsIn = st === 'live' && !isCompleted ? formatTargetCountdown(exam.endDateTime, nowMs) : null;
                  return (
                    <div
                      key={exam.id}
                      style={{ animationDelay: `${idx * 65}ms` }}
                      className={`rounded-2xl border p-3.5 sm:p-4 shadow-2xs space-y-2.5 animate-slide-card transition hover:shadow-sm ${
                        isCompleted
                          ? 'border-emerald-200/80 bg-emerald-50/40'
                          : st === 'live'
                          ? 'border-emerald-300 bg-white ring-1 ring-emerald-200'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {isCompleted ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Completed
                            </span>
                          ) : (
                            <ExamStateBadge state={st} />
                          )}
                          {startsIn && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold text-indigo-700 font-mono-num">
                              <Clock className="h-3 w-3" />
                              Starts in {startsIn}
                            </span>
                          )}
                          {endsIn && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 font-mono-num">
                              <Clock className="h-3 w-3" />
                              Ends in {endsIn}
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] font-bold text-slate-500 font-mono-num">
                          {exam.questionCount ?? 0} Qs · {exam.totalPoints ?? 0} pts
                        </span>
                      </div>

                      <div>
                        <h3 className={`text-sm sm:text-base font-extrabold ${isCompleted ? 'text-slate-700' : 'text-slate-900'}`}>
                          {exam.title}
                        </h3>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <ReactionBar
                            targetType="exam"
                            targetId={exam.id}
                            counts={reactions[`exam:${exam.id}`]}
                            onReact={onReact}
                            compact
                          />
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
                            <Calendar className="h-3 w-3 text-indigo-500" />
                            {formatDateTime(exam.startDateTime)}
                          </span>
                        </div>

                        {isCompleted ? (
                          <span className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-100 px-3.5 py-1.5 text-xs font-bold text-emerald-800">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Completed
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenExam(exam);
                            }}
                            className={`inline-flex items-center gap-1 rounded-xl px-3.5 py-1.5 text-xs font-bold text-white shadow-xs cursor-pointer ${
                              st === 'live'
                                ? 'bg-emerald-600 hover:bg-emerald-700'
                                : 'bg-indigo-600 hover:bg-indigo-700'
                            }`}
                          >
                            <Play className="h-3 w-3" />
                            {st === 'live' ? 'Take Exam' : 'Open'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Today & Upcoming Notices */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-amber-700">
                <Megaphone className="h-4 w-4" />
                <span>Today &amp; Upcoming Notices</span>
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-mono-num text-amber-800">
                  {todayAndUpcomingNotices.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onGoToTab('notices');
                }}
                className="inline-flex items-center gap-1 text-xs font-bold text-amber-700 hover:text-amber-900 cursor-pointer"
              >
                All Notices
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {todayAndUpcomingNotices.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-200 bg-white px-4 py-5 text-center text-xs text-slate-400">
                No notices for today or upcoming dates yet.
              </div>
            ) : (
              <div className="space-y-2.5">
                {todayAndUpcomingNotices.map((n, idx) => {
                  const countdown = n.examDateTime ? formatTargetCountdown(n.examDateTime, nowMs) : null;
                  return (
                    <div
                      key={n.id}
                      style={{ animationDelay: `${(liveAndUpcomingExams.length + idx) * 65}ms` }}
                      className={`rounded-2xl border bg-white p-3.5 sm:p-4 shadow-2xs space-y-2 animate-slide-card transition hover:shadow-sm ${
                        n.priority === 'important' ? 'border-amber-300 ring-1 ring-amber-200/70' : 'border-slate-200'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {n.priority === 'important' ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-700 border border-rose-200">
                              <Bell className="h-3 w-3" />
                              Important
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 border border-indigo-200">
                              Notice
                            </span>
                          )}
                          {n.zion !== 'ALL' ? (
                            <ZionBadge zion={n.zion} />
                          ) : (
                            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                              All Zions
                            </span>
                          )}
                        </div>

                        {countdown && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 border border-amber-200 font-mono-num">
                            <Clock className="h-3 w-3" />
                            In {countdown}
                          </span>
                        )}
                      </div>

                      <div>
                        <h3 className="text-sm font-extrabold text-slate-900">{n.title}</h3>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <ReactionBar
                            targetType="notice"
                            targetId={n.id}
                            counts={reactions[`notice:${n.id}`]}
                            onReact={onReact}
                            compact
                          />
                          {n.examDateTime && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
                              <Calendar className="h-3 w-3 text-amber-600" />
                              {formatDateTime(n.examDateTime)}
                            </span>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenNotice(n);
                          }}
                          className="inline-flex items-center gap-1 rounded-xl bg-amber-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-amber-700 cursor-pointer"
                        >
                          Open Notice
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Footer */}
        <div className="border-t border-slate-200 bg-white px-5 py-3 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-slate-900 px-5 py-2 text-xs font-bold text-white hover:bg-slate-800 cursor-pointer transition"
          >
            Continue
          </button>
        </div>
      </div>
    </div>
  );
}
