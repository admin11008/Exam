import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  Megaphone,
  Plus,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import type { Exam, ExamNotice, Management, ReactionMap, ReactionTargetType, ZionGroup } from '../../shared/types';
import { api } from '../lib/api';
import { buildNoticeShareUrl, syncNoticeOgToWorker } from '../lib/ogShare';
import { formatDateTime, formatTargetCountdown, getExamWindowState } from '../lib/format';
import {
  formatDateGroupHeader,
  getLocalDateKey,
  getTodayKey,
  groupAndSortByDate,
  isNoticeArchived,
  isNoticeDraft,
  isNoticeVisibleToMembers,
  type DateSortOrder,
  type DateTrackedEntry,
} from '../lib/dateTracking';
import { stripHtmlToText } from '../lib/richText';
import { ZionBadge } from './Badge';
import { DateCalendarFilter, type DateMarkerInfo } from './DateCalendarFilter';
import { ReactionBar } from './ReactionBar';
import { RichContent } from './RichContent';
import { RichTextEditor } from './RichTextEditor';
import { RoyalDateTimePicker } from './RoyalDateTimePicker';
import { ConfirmDeleteModal, RestoreChoiceModal } from './TrashConfirmModals';

interface ExamNoticesSectionProps {
  exams: Exam[];
  notices: ExamNotice[];
  zions: ZionGroup[];
  managements?: Management[];
  reactions: ReactionMap;
  onReact: (targetType: ReactionTargetType, targetId: string, kind: 'heart' | 'thumbsUp') => void;
  isAdmin: boolean;
  onRefresh: () => Promise<void>;
  onOpenExam?: (exam: Exam) => void;
  onOpenNotice?: (notice: ExamNotice) => void;
}

export function ExamNoticesSection({
  exams,
  notices,
  zions,
  managements = [],
  reactions,
  onReact,
  isAdmin,
  onRefresh,
  onOpenExam,
  onOpenNotice,
}: ExamNoticesSectionProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [sortOrder, setSortOrder] = useState<DateSortOrder>('desc');
  const [expandedDates, setExpandedDates] = useState<Record<string, boolean>>({});
  const [copiedNoticeId, setCopiedNoticeId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingNotice, setEditingNotice] = useState<ExamNotice | null>(null);

  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [examDateTime, setExamDateTime] = useState('');
  const [zion, setZion] = useState('ALL');
  const [priority, setPriority] = useState<'normal' | 'important'>('normal');
  const [noticeStatus, setNoticeStatus] = useState<'published' | 'draft'>('published');
  const [publishAt, setPublishAt] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'published' | 'draft' | 'deleted'>('ALL');
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyNoticeId, setBusyNoticeId] = useState<string | null>(null);
  const [confirmDeleteNotice, setConfirmDeleteNotice] = useState<{ notice: ExamNotice; permanent: boolean } | null>(null);
  const [restoreChoiceNotice, setRestoreChoiceNotice] = useState<ExamNotice | null>(null);
  const [trashBusy, setTrashBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const upcomingExams = useMemo(
    () =>
      exams
        .filter((e) => e.status === 'published' && getExamWindowState(e, new Date(nowMs)) === 'upcoming')
        .sort((a, b) => a.startDateTime.localeCompare(b.startDateTime)),
    [exams, nowMs]
  );

  const deletedNoticesCount = useMemo(
    () => notices.filter((n) => isNoticeArchived(n)).length,
    [notices]
  );

  const visibleNotices = useMemo(() => {
    if (!isAdmin) return notices.filter((n) => isNoticeVisibleToMembers(n, nowMs));
    if (statusFilter === 'deleted') return notices.filter((n) => isNoticeArchived(n));
    if (statusFilter === 'draft') return notices.filter((n) => isNoticeDraft(n, nowMs));
    if (statusFilter === 'published') return notices.filter((n) => !isNoticeArchived(n) && !isNoticeDraft(n, nowMs));
    return notices.filter((n) => !isNoticeArchived(n));
  }, [notices, isAdmin, statusFilter, nowMs]);

  type NoticeFeedItem =
    | { kind: 'notice'; notice: ExamNotice }
    | { kind: 'upcoming-exam'; exam: Exam };

  const allEntries = useMemo<DateTrackedEntry<NoticeFeedItem>[]>(() => {
    const entries: DateTrackedEntry<NoticeFeedItem>[] = [];
    for (const n of visibleNotices) {
      const refStr = n.examDateTime || n.createdAt;
      const refMs = refStr ? new Date(refStr).getTime() : nowMs;
      const hasExplicitTarget = Boolean(n.examDateTime);
      const isPassed = hasExplicitTarget && !Number.isNaN(refMs) ? refMs < nowMs : false;
      const dateKey = getLocalDateKey(refStr);
      entries.push({
        item: { kind: 'notice', notice: n },
        dateKey,
        primaryMs: Number.isNaN(refMs) ? nowMs : refMs,
        isPassed,
        isLive: false,
      });
    }
    for (const exam of upcomingExams) {
      const startMs = new Date(exam.startDateTime).getTime();
      const endMs = new Date(exam.endDateTime).getTime();
      const isPassed = !Number.isNaN(endMs) ? endMs < nowMs : false;
      entries.push({
        item: { kind: 'upcoming-exam', exam },
        dateKey: getLocalDateKey(exam.startDateTime),
        primaryMs: Number.isNaN(startMs) ? nowMs : startMs,
        isPassed,
        isLive: false,
      });
    }
    return entries;
  }, [visibleNotices, upcomingExams, nowMs]);

  const dateMarkers = useMemo<Record<string, DateMarkerInfo>>(() => {
    const map: Record<string, DateMarkerInfo> = {};
    for (const entry of allEntries) {
      if (entry.dateKey === 'undated') continue;
      const cur = map[entry.dateKey] || { total: 0, hasLive: false, hasUpcoming: false };
      cur.total += 1;
      if (!entry.isPassed) cur.hasUpcoming = true;
      map[entry.dateKey] = cur;
    }
    return map;
  }, [allEntries]);

  const dateGroups = useMemo(() => {
    const filteredEntries = selectedDate ? allEntries.filter((e) => e.dateKey === selectedDate) : allEntries;
    return groupAndSortByDate(filteredEntries, sortOrder);
  }, [allEntries, selectedDate, sortOrder]);

  const todayKey = getTodayKey(nowMs);

  function openCreate() {
    setEditingNotice(null);
    setTitle('');
    setMessage('');
    setExamDateTime('');
    setZion('ALL');
    setPriority('important');
    setNoticeStatus('published');
    setPublishAt('');
    setActive(true);
    setError('');
    setModalOpen(true);
  }

  function openEdit(n: ExamNotice, forceRestore = false) {
    setEditingNotice(n);
    setTitle(n.title);
    setMessage(n.message || '');
    setExamDateTime(n.examDateTime || '');
    setZion(n.zion || 'ALL');
    setPriority(n.priority || 'normal');
    setNoticeStatus(forceRestore ? 'published' : n.status === 'draft' ? 'draft' : 'published');
    setPublishAt(n.publishAt || '');
    setActive(forceRestore ? true : n.active);
    setError('');
    setModalOpen(true);
  }

  async function saveWithStatus(targetStatus: 'published' | 'draft') {
    setError('');
    if (!title.trim()) {
      setError('Notice title is required');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        message: message.trim(),
        examDateTime: examDateTime.trim(),
        zion,
        priority,
        status: targetStatus,
        publishAt: publishAt.trim(),
        active,
      };
      if (editingNotice) {
        await api.updateNotice(editingNotice.id, payload);
      } else {
        await api.createNotice(payload);
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save notice');
    } finally {
      setSaving(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    await saveWithStatus(noticeStatus);
  }

  async function toggleNoticeActive(n: ExamNotice) {
    if (busyNoticeId === n.id) return;
    setBusyNoticeId(n.id);
    try {
      await api.updateNotice(n.id, { active: !n.active });
      await onRefresh();
    } finally {
      setBusyNoticeId(null);
    }
  }

  function handleDelete(n: ExamNotice) {
    setConfirmDeleteNotice({ notice: n, permanent: isNoticeArchived(n) });
  }

  async function executeConfirmDeleteNotice() {
    if (!confirmDeleteNotice) return;
    const { notice, permanent } = confirmDeleteNotice;
    setTrashBusy(true);
    try {
      if (permanent) {
        await api.deleteNotice(notice.id);
      } else {
        await api.updateNotice(notice.id, { status: 'archived', active: false });
      }
      setConfirmDeleteNotice(null);
      await onRefresh();
    } finally {
      setTrashBusy(false);
    }
  }

  async function handleSameRestoreNotice(n: ExamNotice) {
    setTrashBusy(true);
    try {
      await api.updateNotice(n.id, { status: 'published', active: true });
      setRestoreChoiceNotice(null);
      setStatusFilter('ALL');
      await onRefresh();
    } finally {
      setTrashBusy(false);
    }
  }

  async function handleCopyRestoreNotice(n: ExamNotice) {
    setTrashBusy(true);
    try {
      await api.createNotice({
        title: `${n.title} (Copy)`,
        message: n.message || '',
        examDateTime: n.examDateTime || '',
        zion: n.zion || 'ALL',
        priority: n.priority || 'normal',
        status: 'published',
        publishAt: '',
        active: true,
      });
      setRestoreChoiceNotice(null);
      setStatusFilter('ALL');
      await onRefresh();
    } finally {
      setTrashBusy(false);
    }
  }

  function copyNoticeLink(n: ExamNotice) {
    if (isAdmin) void syncNoticeOgToWorker(n, 'Exam', { ifMissing: true });
    const url = buildNoticeShareUrl(n.id);
    navigator.clipboard?.writeText(url);
    setCopiedNoticeId(n.id);
    setTimeout(() => setCopiedNoticeId(null), 2000);
  }

  async function shareNoticeLink(n: ExamNotice) {
    if (isAdmin) void syncNoticeOgToWorker(n, 'Exam', { ifMissing: true });
    const url = buildNoticeShareUrl(n.id);
    if (navigator.share) {
      try {
        await navigator.share({
          title: n.title,
          url,
        });
        return;
      } catch {
        // fallback to copy
      }
    }
    copyNoticeLink(n);
  }

  const hasContent = allEntries.length > 0;

  return (
    <div className="rounded-2xl border border-amber-200/80 bg-gradient-to-br from-amber-50/80 via-white to-indigo-50/40 p-4 shadow-xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500 text-white">
            <Megaphone className="h-4 w-4" />
          </div>
          <h2 className="text-sm font-bold text-slate-900">Upcoming Exam Notice</h2>
          {(upcomingExams.length > 0 || visibleNotices.filter((n) => n.active).length > 0) && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800 font-mono-num">
              {upcomingExams.length + visibleNotices.filter((n) => n.active).length}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              {(['ALL', 'published', 'draft', 'deleted'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold capitalize cursor-pointer transition ${
                    statusFilter === st
                      ? st === 'deleted'
                        ? 'bg-white text-rose-600 shadow-xs'
                        : 'bg-white text-indigo-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {st === 'deleted' && <Trash2 className="h-3 w-3" />}
                  {st === 'ALL' ? 'All' : st}
                  {st === 'deleted' && deletedNoticesCount > 0 && (
                    <span className="rounded-full bg-rose-100 px-1.5 py-0.2 text-[10px] font-bold text-rose-700 font-mono-num">
                      {deletedNoticesCount}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}

          <DateCalendarFilter
            selectedDate={selectedDate}
            onSelectDate={setSelectedDate}
            sortOrder={sortOrder}
            onToggleSort={() => setSortOrder((s) => (s === 'desc' ? 'asc' : 'desc'))}
            dateMarkers={dateMarkers}
          />

          {isAdmin && (
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Notice
            </button>
          )}
        </div>
      </div>

      {!hasContent ? (
        <div className="rounded-xl border border-dashed border-amber-200 bg-white/70 px-4 py-8 text-center text-xs text-slate-500">
          No upcoming exam notices yet.
        </div>
      ) : dateGroups.length === 0 ? (
        <div className="rounded-xl border border-dashed border-amber-200 bg-white/70 px-4 py-8 text-center text-xs text-slate-500">
          No notices scheduled on the selected calendar date.
        </div>
      ) : (
        <div className="space-y-3">
          {dateGroups.map((group) => {
            const isExpanded =
              selectedDate === group.dateKey
                ? true
                : expandedDates[group.dateKey] !== undefined
                  ? expandedDates[group.dateKey]
                  : group.hasActiveOrUpcoming;
            const headerInfo = formatDateGroupHeader(group.dateKey, todayKey);

            return (
              <div
                key={group.dateKey}
                className={`rounded-xl border bg-white/80 overflow-hidden transition ${
                  group.hasActiveOrUpcoming ? 'border-amber-200' : 'border-slate-200 opacity-90'
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    setExpandedDates((prev) => ({ ...prev, [group.dateKey]: !isExpanded }))
                  }
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 bg-slate-50/80 hover:bg-slate-100/70 transition cursor-pointer text-left"
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    {isExpanded ? (
                      <ChevronDown className="h-4 w-4 text-slate-500 shrink-0" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-slate-500 shrink-0" />
                    )}
                    <span className="text-xs font-bold text-slate-900">{headerInfo.label}</span>
                    {headerInfo.tag && (
                      <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-700 border border-indigo-200">
                        {headerInfo.tag}
                      </span>
                    )}
                    {group.hasActiveOrUpcoming ? (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                        Upcoming
                      </span>
                    ) : (
                      <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                        Passed
                      </span>
                    )}
                  </div>

                  <span className="rounded-md bg-white px-2 py-0.5 text-[11px] font-bold text-slate-600 border border-slate-200 font-mono-num shrink-0">
                    {group.entries.length}
                  </span>
                </button>

                {isExpanded && (
                  <div className="p-3 grid grid-cols-1 md:grid-cols-2 gap-3 border-t border-slate-100">
                    {group.entries.map((entry) => {
                      if (entry.item.kind === 'upcoming-exam') {
                        const exam = entry.item.exam;
                        const countdown = formatTargetCountdown(exam.startDateTime, nowMs);
                        return (
                          <div
                            key={`upcoming-${exam.id}`}
                            onClick={() => onOpenExam?.(exam)}
                            className={`rounded-xl border border-amber-200 bg-white p-4 shadow-2xs space-y-2 ${
                              onOpenExam ? 'cursor-pointer hover:border-indigo-300 transition' : ''
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 border border-amber-200">
                                Upcoming Exam
                              </span>
                              {countdown && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold text-indigo-700 font-mono-num">
                                  <Clock className="h-3 w-3" />
                                  Starts in {countdown}
                                </span>
                              )}
                            </div>

                            <div>
                              <h3 className="text-sm font-bold text-slate-900">{exam.title}</h3>
                              {exam.subtitle && <p className="text-xs text-slate-500 mt-0.5">{exam.subtitle}</p>}
                              {exam.note && <p className="text-xs text-slate-600 mt-1 line-clamp-2">{stripHtmlToText(exam.note)}</p>}
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 pt-1">
                              <span className="inline-flex items-center gap-1.5 font-medium">
                                <Calendar className="h-3.5 w-3.5 text-indigo-600" />
                                {formatDateTime(exam.startDateTime)}
                              </span>
                              <div className="flex items-center gap-2.5">
                                <ReactionBar
                                  targetType="exam"
                                  targetId={exam.id}
                                  counts={reactions[`exam:${exam.id}`]}
                                  onReact={onReact}
                                  compact
                                />
                                <span className="font-mono-num font-semibold text-indigo-700">
                                  {exam.questionCount ?? 0} Qs · {exam.totalPoints ?? 0} pts
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      }

                      const n = entry.item.notice;
                      const countdown = n.examDateTime ? formatTargetCountdown(n.examDateTime, nowMs) : null;
                      return (
                        <div
                          key={n.id}
                          className={`rounded-xl border bg-white p-4 shadow-2xs space-y-2 transition ${
                            !n.active
                              ? 'opacity-60 border-slate-200'
                              : entry.isPassed
                                ? 'border-slate-200 bg-slate-50/40'
                                : n.priority === 'important'
                                  ? 'border-amber-300 ring-1 ring-amber-200/70'
                                  : 'border-slate-200'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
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
                              {entry.isPassed && (
                                <span className="rounded-md bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                                  Passed
                                </span>
                              )}
                              {!n.active && (
                                <span className="rounded-md bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                                  Hidden
                                </span>
                              )}
                              {isNoticeDraft(n, nowMs) && (
                                <span className="inline-flex items-center gap-1 rounded-md bg-violet-50 border border-violet-200 px-2 py-0.5 text-[10px] font-bold text-violet-800">
                                  <Clock className="h-2.5 w-2.5" />
                                  {n.publishAt && new Date(n.publishAt).getTime() > nowMs
                                    ? `Scheduled: ${formatDateTime(n.publishAt)}`
                                    : 'Draft'}
                                </span>
                              )}
                            </div>

                            {countdown && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 border border-amber-200 font-mono-num shrink-0">
                                <Clock className="h-3 w-3" />
                                In {countdown}
                              </span>
                            )}
                          </div>

                          <div>
                            <button
                              type="button"
                              onClick={() => onOpenNotice?.(n)}
                              className="text-left text-[15px] font-extrabold text-slate-900 hover:text-indigo-700 cursor-pointer"
                            >
                              {n.title}
                            </button>
                            {n.message && <RichContent html={n.message} className="text-sm font-medium text-slate-900 mt-1.5" />}
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <ReactionBar
                                targetType="notice"
                                targetId={n.id}
                                counts={reactions[`notice:${n.id}`]}
                                onReact={onReact}
                                compact
                              />
                              {n.examDateTime && (
                                <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                                  <Calendar className="h-3.5 w-3.5 text-amber-600" />
                                  <span>{formatDateTime(n.examDateTime)}</span>
                                </div>
                              )}
                            </div>

                            <div className="flex items-center gap-1">
                              {onOpenNotice && (
                                <button
                                  type="button"
                                  onClick={() => onOpenNotice(n)}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 hover:text-indigo-700 cursor-pointer"
                                  title="Open full notice"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                  Open
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => copyNoticeLink(n)}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 hover:text-amber-700 cursor-pointer"
                                title="Copy notice link"
                              >
                                {copiedNoticeId === n.id ? (
                                  <>
                                    <Check className="h-3 w-3 text-emerald-600" />
                                    <span className="text-emerald-700">Copied</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3 w-3" />
                                    <span>Link</span>
                                  </>
                                )}
                              </button>

                              <button
                                type="button"
                                onClick={() => shareNoticeLink(n)}
                                className="rounded p-1 text-slate-500 hover:bg-amber-50 hover:text-amber-700 cursor-pointer"
                                title="Share notice link"
                              >
                                <Share2 className="h-3.5 w-3.5" />
                              </button>

                              {isAdmin && isNoticeArchived(n) ? (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setRestoreChoiceNotice(n)}
                                    className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100 cursor-pointer"
                                    title="Restore notice"
                                  >
                                    Restore
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDelete(n)}
                                    className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-100 cursor-pointer"
                                    title="Permanently delete notice"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                    Permanent Delete
                                  </button>
                                </div>
                              ) : isAdmin && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => toggleNoticeActive(n)}
                                    className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                                    title={n.active ? 'Hide notice' : 'Show notice'}
                                  >
                                    {n.active ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openEdit(n)}
                                    className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-indigo-600 cursor-pointer"
                                    title="Edit notice"
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDelete(n)}
                                    className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                                    title="Delete notice"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Notice Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSave}
            className="w-full max-w-3xl max-h-[92vh] overflow-y-auto rounded-2xl bg-white p-5 sm:p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-slate-900 text-sm">
                <Megaphone className="h-4 w-4 text-amber-600" />
                {editingNotice ? 'Edit Exam Notice' : 'New Upcoming Exam Notice'}
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {error && <p className="text-xs text-red-600 bg-red-50 p-2 rounded-lg">{error}</p>}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Notice Title <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Sunday Quiz #6 — Book of Acts"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                autoFocus
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Exam Date &amp; Time (Optional)
                </label>
                <RoyalDateTimePicker
                  value={examDateTime}
                  onChange={setExamDateTime}
                  mode="datetime"
                  allowClear
                  compact
                  placeholder="Pick Date & Time (Optional)"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Auto-Publish Time (Optional)
                </label>
                <RoyalDateTimePicker
                  value={publishAt}
                  onChange={setPublishAt}
                  mode="datetime"
                  allowClear
                  compact
                  placeholder="Publish immediately (or schedule)"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Zion</label>
                <select
                  value={zion}
                  onChange={(e) => setZion(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium"
                >
                  <option value="ALL">All Zions</option>
                  {(managements.length > 0
                    ? managements.map((m) => ({ key: m.id, name: m.name }))
                    : zions.map((z) => ({ key: z.id, name: z.name }))
                  ).map((z) => (
                    <option key={z.key} value={z.name}>
                      {z.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {publishAt && new Date(publishAt).getTime() > Date.now() && (
              <div className="rounded-xl border border-violet-200 bg-violet-50 px-3 py-2 text-[11px] font-medium text-violet-800">
                Stays in <strong>Draft</strong> until <strong>{formatDateTime(publishAt)}</strong>, then automatically becomes visible to all members.
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Syllabus / Details / Instructions
              </label>
              <RichTextEditor
                value={message}
                onChange={setMessage}
                placeholder="Chapters, timing, preparation notes, photos, videos, or pasted links..."
                minHeightClass="min-h-[210px]"
                variant="full"
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 text-xs">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={priority === 'important'}
                    onChange={(e) => setPriority(e.target.checked ? 'important' : 'normal')}
                    className="rounded border-slate-300 text-amber-600"
                  />
                  Mark Important
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={active}
                    onChange={(e) => setActive(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  Visible
                </label>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-slate-300 px-3.5 py-1.5 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void saveWithStatus('draft')}
                  className="rounded-lg border border-violet-300 bg-violet-50 px-3.5 py-1.5 text-xs font-semibold text-violet-800 hover:bg-violet-100 disabled:opacity-50 cursor-pointer"
                >
                  Save Draft
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  onClick={() => setNoticeStatus('published')}
                  className="rounded-lg bg-amber-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                >
                  {saving
                    ? 'Saving...'
                    : publishAt && new Date(publishAt).getTime() > Date.now()
                      ? 'Schedule Notice'
                      : 'Publish Notice'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      <ConfirmDeleteModal
        open={Boolean(confirmDeleteNotice)}
        itemLabel="Notice"
        itemTitle={confirmDeleteNotice?.notice.title || ''}
        permanent={Boolean(confirmDeleteNotice?.permanent)}
        busy={trashBusy}
        onConfirm={() => void executeConfirmDeleteNotice()}
        onCancel={() => setConfirmDeleteNotice(null)}
      />

      <RestoreChoiceModal
        open={Boolean(restoreChoiceNotice)}
        itemLabel="Notice"
        itemTitle={restoreChoiceNotice?.title || ''}
        busy={trashBusy}
        onEditRestore={() => {
          const target = restoreChoiceNotice;
          setRestoreChoiceNotice(null);
          if (target) openEdit(target, true);
        }}
        onSameRestore={() => {
          if (restoreChoiceNotice) void handleSameRestoreNotice(restoreChoiceNotice);
        }}
        onCopyRestore={() => {
          if (restoreChoiceNotice) void handleCopyRestoreNotice(restoreChoiceNotice);
        }}
        onCancel={() => setRestoreChoiceNotice(null)}
      />
    </div>
  );
}
