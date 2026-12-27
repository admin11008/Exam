import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  FileText,
  LayoutGrid,
  Link2,
  List,
  Play,
  Plus,
  RotateCcw,
  Search,
  Share2,
  Table2,
  Timer,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { Exam, ExamLiveLink, ReactionMap, ReactionTargetType } from '../../shared/types';
import { api } from '../lib/api';
import { buildExamShareUrl, syncExamOgToWorker } from '../lib/ogShare';
import { formatDateTime, formatTargetCountdown, getExamWindowState } from '../lib/format';
import {
  formatDateGroupHeader,
  getLocalDateKey,
  getTodayKey,
  groupAndSortByDate,
  type DateSortOrder,
  type DateTrackedEntry,
} from '../lib/dateTracking';
import { stripHtmlToText } from '../lib/richText';
import { ExamStateBadge } from './Badge';
import { DateCalendarFilter, type DateMarkerInfo } from './DateCalendarFilter';
import { ReactionBar } from './ReactionBar';
import { ConfirmDeleteModal, RestoreChoiceModal } from './TrashConfirmModals';

interface ExamsHubProps {
  exams: Exam[];
  reactions: ReactionMap;
  onReact: (targetType: ReactionTargetType, targetId: string, kind: 'heart' | 'thumbsUp') => void;
  isAdmin: boolean;
  completedExamIds?: Set<string>;
  onCreateNew: () => void;
  onEditExam: (exam: Exam) => void;
  onDeleteExam: (exam: Exam, permanent?: boolean) => Promise<void> | void;
  onRestoreExam?: (exam: Exam, mode: 'edit' | 'same' | 'copy') => Promise<void> | void;
  onTakeExam: (exam: Exam) => void;
  onPracticeExam: (exam: Exam) => void;
  onViewExamScores: (examId: string) => void;
}

type ViewMode = 'grid' | 'list' | 'table';
type ExamFilterState = 'ALL' | 'live' | 'upcoming' | 'ended' | 'draft' | 'deleted';

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

function computeAutoExamFilter(
  exams: Exam[],
  nowMs: number,
  isAdmin: boolean
): 'ALL' | 'live' | 'upcoming' | 'ended' {
  const now = new Date(nowMs);
  const visible = isAdmin
    ? exams.filter((e) => e.status !== 'archived')
    : exams.filter((e) => e.status === 'published');

  let hasLive = false;
  let hasUpcoming = false;
  let latestEndedMs = -Infinity;

  for (const exam of visible) {
    const st = getExamWindowState(exam, now);
    if (st === 'live') {
      hasLive = true;
      break;
    }
    if (st === 'upcoming') {
      hasUpcoming = true;
    } else if (st === 'ended') {
      const endMs = new Date(exam.endDateTime).getTime();
      if (!Number.isNaN(endMs) && endMs > latestEndedMs) {
        latestEndedMs = endMs;
      }
    }
  }

  if (hasLive) return 'live';
  if (hasUpcoming) return 'upcoming';
  if (latestEndedMs > -Infinity) {
    return nowMs - latestEndedMs >= TWENTY_FOUR_HOURS_MS ? 'ALL' : 'ended';
  }
  return 'ALL';
}

export function ExamsHub({
  exams,
  reactions,
  onReact,
  isAdmin,
  completedExamIds,
  onCreateNew,
  onEditExam,
  onDeleteExam,
  onRestoreExam,
  onTakeExam,
  onPracticeExam,
  onViewExamScores,
}: ExamsHubProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [search, setSearch] = useState('');
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [sortOrder, setSortOrder] = useState<DateSortOrder>('desc');
  const [expandedDates, setExpandedDates] = useState<Record<string, boolean>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const autoState = useMemo(() => computeAutoExamFilter(exams, nowMs, isAdmin), [exams, nowMs, isAdmin]);
  const [manualFilter, setManualFilter] = useState<ExamFilterState | null>(null);
  const prevAutoStateRef = useRef<'ALL' | 'live' | 'upcoming' | 'ended'>(autoState);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Admin Instant Live Link modal for missed members after exam ends
  const [liveModalExam, setLiveModalExam] = useState<Exam | null>(null);
  const [liveDurationMin, setLiveDurationMin] = useState<number>(15);
  const [liveLinks, setLiveLinks] = useState<ExamLiveLink[]>([]);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveCreating, setLiveCreating] = useState(false);
  const [liveError, setLiveError] = useState('');
  const [copiedLiveToken, setCopiedLiveToken] = useState<string | null>(null);
  const [pendingDeleteExam, setPendingDeleteExam] = useState<{ exam: Exam; permanent: boolean } | null>(null);
  const [pendingRestoreExam, setPendingRestoreExam] = useState<Exam | null>(null);
  const [trashBusy, setTrashBusy] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, liveModalExam ? 1000 : 5000);
    return () => clearInterval(timer);
  }, [liveModalExam]);

  async function openLiveLinkModal(exam: Exam) {
    setLiveModalExam(exam);
    setLiveError('');
    setLiveLoading(true);
    try {
      const list = await api.getExamLiveLinks(exam.id);
      setLiveLinks(list);
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : 'Failed to load live links');
    } finally {
      setLiveLoading(false);
    }
  }

  function buildLiveExamUrl(examId: string, token: string, durationMinutes?: number) {
    return buildExamShareUrl(examId, token, durationMinutes);
  }

  function copyLiveUrl(examId: string, token: string, durationMinutes?: number) {
    const url = buildLiveExamUrl(examId, token, durationMinutes);
    navigator.clipboard?.writeText(url);
    setCopiedLiveToken(token);
    setTimeout(() => setCopiedLiveToken(null), 2000);
  }

  async function shareLiveUrl(exam: Exam, token: string, durationMinutes: number) {
    const url = buildLiveExamUrl(exam.id, token, durationMinutes);
    if (navigator.share) {
      try {
        await navigator.share({
          title: `Live Exam (${durationMinutes} min): ${exam.title}`,
          url,
        });
        return;
      } catch {
        // fallback to copy
      }
    }
    copyLiveUrl(exam.id, token, durationMinutes);
  }

  async function handleCreateLiveLink(e: React.FormEvent) {
    e.preventDefault();
    if (!liveModalExam) return;
    setLiveError('');
    const mins = Math.max(1, Math.min(1440, Math.round(Number(liveDurationMin) || 15)));
    setLiveCreating(true);
    try {
      const created = await api.createExamLiveLink(liveModalExam.id, mins);
      setLiveLinks((prev) => [created, ...prev]);
      copyLiveUrl(liveModalExam.id, created.token);
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : 'Failed to create live link');
    } finally {
      setLiveCreating(false);
    }
  }

  async function handleDeleteLiveLink(linkId: string) {
    if (!liveModalExam) return;
    await api.deleteExamLiveLink(liveModalExam.id, linkId);
    setLiveLinks((prev) => prev.filter((l) => l.id !== linkId));
  }

  useEffect(() => {
    if (prevAutoStateRef.current !== autoState) {
      prevAutoStateRef.current = autoState;
      setManualFilter(null);
    }
  }, [autoState]);

  const deletedCount = useMemo(
    () => (isAdmin ? exams.filter((e) => e.status === 'archived').length : 0),
    [exams, isAdmin]
  );

  const stateFilter: ExamFilterState =
    manualFilter && (isAdmin || (manualFilter !== 'draft' && manualFilter !== 'deleted'))
      ? manualFilter
      : autoState;

  const dateMarkers = useMemo<Record<string, DateMarkerInfo>>(() => {
    const map: Record<string, DateMarkerInfo> = {};
    const now = new Date(nowMs);
    for (const e of exams) {
      if (e.status === 'archived') continue;
      if (!isAdmin && e.status !== 'published') continue;
      const key = getLocalDateKey(e.startDateTime);
      if (key === 'undated') continue;
      const st = getExamWindowState(e, now);
      const cur = map[key] || { total: 0, hasLive: false, hasUpcoming: false };
      cur.total += 1;
      if (st === 'live') cur.hasLive = true;
      if (st === 'upcoming') cur.hasUpcoming = true;
      map[key] = cur;
    }
    return map;
  }, [exams, isAdmin, nowMs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const now = new Date(nowMs);
    return exams.filter((e) => {
      if (stateFilter === 'deleted') {
        if (!isAdmin || e.status !== 'archived') return false;
      } else {
        if (e.status === 'archived') return false;
        if (!isAdmin && e.status !== 'published') return false;
        const st = getExamWindowState(e, now);
        if (stateFilter !== 'ALL' && st !== stateFilter) return false;
      }
      if (selectedDate && getLocalDateKey(e.startDateTime) !== selectedDate) return false;
      if (
        q &&
        !e.title.toLowerCase().includes(q) &&
        !(e.subtitle || '').toLowerCase().includes(q) &&
        !stripHtmlToText(e.note || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [exams, isAdmin, search, stateFilter, selectedDate, nowMs]);

  const dateGroups = useMemo(() => {
    const now = new Date(nowMs);
    const entries: DateTrackedEntry<Exam>[] = filtered.map((exam) => {
      const st = getExamWindowState(exam, now);
      const startMs = new Date(exam.startDateTime).getTime();
      return {
        item: exam,
        dateKey: getLocalDateKey(exam.startDateTime),
        primaryMs: Number.isNaN(startMs) ? nowMs : startMs,
        isPassed: st === 'ended',
        isLive: st === 'live',
      };
    });
    return groupAndSortByDate(entries, sortOrder);
  }, [filtered, nowMs, sortOrder]);

  const todayKey = getTodayKey(nowMs);

  function copyLink(examId: string) {
    if (isAdmin) {
      const target = exams.find((x) => x.id === examId);
      if (target) void syncExamOgToWorker(target, 'Exam', { ifMissing: true });
    }
    const url = buildExamShareUrl(examId);
    navigator.clipboard?.writeText(url);
    setCopiedId(examId);
    setTimeout(() => setCopiedId(null), 2000);
  }

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search exams by title, subtitle..."
              className="rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm focus:border-indigo-500 focus:outline-none w-60"
            />
          </div>

          <div className="inline-flex flex-wrap rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            {(['ALL', 'live', 'upcoming', 'ended', ...(isAdmin ? ['draft', 'deleted'] : [])] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => {
                  const next = st as ExamFilterState;
                  setManualFilter(next === autoState ? null : next);
                }}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold capitalize cursor-pointer transition ${
                  stateFilter === st
                    ? st === 'deleted'
                      ? 'bg-rose-50 text-rose-700 shadow-xs ring-1 ring-rose-200'
                      : 'bg-white text-indigo-700 shadow-xs'
                    : st === 'deleted'
                      ? 'text-rose-600 hover:text-rose-800'
                      : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st === 'deleted' && <Trash2 className="h-3 w-3" />}
                {st === 'ALL' ? 'All' : st}
                {st === 'deleted' && deletedCount > 0 && (
                  <span className="rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white leading-none font-mono-num">
                    {deletedCount}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <DateCalendarFilter
            selectedDate={selectedDate}
            onSelectDate={(d) => {
              setSelectedDate(d);
              if (d) {
                setManualFilter('ALL');
              }
            }}
            sortOrder={sortOrder}
            onToggleSort={() => setSortOrder((s) => (s === 'desc' ? 'asc' : 'desc'))}
            dateMarkers={dateMarkers}
          />

          {/* Table / List / Grid Switcher */}
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold cursor-pointer ${
                viewMode === 'table' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600'
              }`}
              title="Table View"
            >
              <Table2 className="h-3.5 w-3.5" />
              Table
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold cursor-pointer ${
                viewMode === 'list' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600'
              }`}
              title="List View"
            >
              <List className="h-3.5 w-3.5" />
              List
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold cursor-pointer ${
                viewMode === 'grid' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600'
              }`}
              title="Grid View"
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              Grid
            </button>
          </div>

          {isAdmin && (
            <button
              type="button"
              onClick={onCreateNew}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-xs hover:bg-indigo-700 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              New Exam
            </button>
          )}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white py-16 text-center space-y-3">
          {stateFilter === 'deleted' ? (
            <>
              <Trash2 className="h-10 w-10 text-slate-300 mx-auto" />
              <div className="text-base font-semibold text-slate-700">Deleted bin is empty</div>
              <p className="text-sm text-slate-500">
                Deleted exams will appear here so you can restore or permanently delete them.
              </p>
            </>
          ) : (
            <>
              <FileText className="h-10 w-10 text-slate-300 mx-auto" />
              <div className="text-base font-semibold text-slate-700">No exams found</div>
              <p className="text-sm text-slate-500">Create a new quiz or adjust your filters.</p>
              {isAdmin && (
                <button
                  type="button"
                  onClick={onCreateNew}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  New Exam
                </button>
              )}
            </>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {dateGroups.map((group) => {
            const isExpanded =
              selectedDate === group.dateKey || search.trim().length > 0
                ? true
                : expandedDates[group.dateKey] !== undefined
                  ? expandedDates[group.dateKey]
                  : group.hasActiveOrUpcoming;
            const headerInfo = formatDateGroupHeader(group.dateKey, todayKey);
            const groupExams = group.entries.map((e) => e.item);

            return (
              <div
                key={group.dateKey}
                className={`rounded-2xl border bg-white overflow-hidden shadow-2xs transition ${
                  group.hasLive
                    ? 'border-emerald-200'
                    : group.hasActiveOrUpcoming
                      ? 'border-indigo-200'
                      : 'border-slate-200'
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    setExpandedDates((prev) => ({ ...prev, [group.dateKey]: !isExpanded }))
                  }
                  className="w-full px-4 py-3 flex items-center justify-between gap-2 bg-slate-50/90 hover:bg-slate-100/80 transition cursor-pointer text-left"
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    {isExpanded ? (
                      <ChevronDown className="h-4 w-4 text-slate-500 shrink-0" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-slate-500 shrink-0" />
                    )}
                    <span className="text-xs sm:text-sm font-bold text-slate-900">{headerInfo.label}</span>
                    {headerInfo.tag && (
                      <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-700 border border-indigo-200">
                        {headerInfo.tag}
                      </span>
                    )}
                    {group.hasLive ? (
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                        Live
                      </span>
                    ) : group.hasActiveOrUpcoming ? (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                        Upcoming
                      </span>
                    ) : (
                      <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                        Passed
                      </span>
                    )}
                  </div>

                  <span className="rounded-md bg-white px-2.5 py-0.5 text-[11px] font-bold text-slate-600 border border-slate-200 font-mono-num shrink-0">
                    {groupExams.length}
                  </span>
                </button>

                {isExpanded && (
                  <div className="border-t border-slate-100 p-3 sm:p-4">
                    {viewMode === 'table' ? (
                      <div className="rounded-xl border border-slate-200 bg-white">
                        <div className="overflow-x-auto rounded-xl">
                          <table className="min-w-full text-left border-collapse text-sm">
                            <thead>
                              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500 whitespace-nowrap">
                                <th className="py-3 px-4">Exam Title</th>
                                <th className="py-3 px-4">Status</th>
                                <th className="py-3 px-4">Start Date &amp; Time</th>
                                <th className="py-3 px-4">End Date &amp; Time</th>
                                <th className="py-3 px-4">Questions / Pts</th>
                                <th className="py-3 px-4">Attended</th>
                                <th className="py-3 px-4 text-right">Actions</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {groupExams.map((exam) => {
                                const st = getExamWindowState(exam, new Date(nowMs));
                                return (
                                  <tr key={exam.id} className="hover:bg-slate-50/80">
                                    <td className="py-3 px-4">
                                      <div className="font-semibold text-slate-900">{exam.title}</div>
                                      {exam.subtitle && <div className="text-xs text-slate-500">{exam.subtitle}</div>}
                                      <div className="mt-1.5">
                                        <ReactionBar
                                          targetType="exam"
                                          targetId={exam.id}
                                          counts={reactions[`exam:${exam.id}`]}
                                          onReact={onReact}
                                          compact
                                        />
                                      </div>
                                    </td>
                                    <td className="py-3 px-4">
                                      {exam.status === 'archived' ? (
                                        <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-bold text-rose-700">
                                          <Trash2 className="h-3 w-3" />
                                          Deleted
                                        </span>
                                      ) : (
                                        <ExamStateBadge state={st} />
                                      )}
                                    </td>
                                    <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                                      {formatDateTime(exam.startDateTime)}
                                    </td>
                                    <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                                      {formatDateTime(exam.endDateTime)}
                                    </td>
                                    <td className="py-3 px-4 text-xs font-mono-num text-slate-700">
                                      {exam.questionCount ?? 0} Qs · <strong>{exam.totalPoints ?? 0} pts</strong>
                                    </td>
                                    <td className="py-3 px-4">
                                      <button
                                        type="button"
                                        onClick={() => onViewExamScores(exam.id)}
                                        className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 cursor-pointer"
                                      >
                                        <Users className="h-3.5 w-3.5" />
                                        {exam.submissionCount ?? 0}
                                      </button>
                                    </td>
                                    <td className="py-3 px-4 text-right whitespace-nowrap">
                                      {isAdmin && exam.status === 'archived' ? (
                                        <div className="inline-flex items-center gap-1.5">
                                          <button
                                            type="button"
                                            onClick={() => setPendingRestoreExam(exam)}
                                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                                            title="Restore Exam"
                                          >
                                            <RotateCcw className="h-3 w-3" />
                                            Restore
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setPendingDeleteExam({ exam, permanent: true })}
                                            className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer"
                                            title="Permanent Delete Exam"
                                          >
                                            <Trash2 className="h-3 w-3" />
                                            Delete Forever
                                          </button>
                                        </div>
                                      ) : (
                                      <div className="inline-flex items-center gap-1.5">
                                        {isAdmin && st === 'ended' && exam.status === 'published' && (
                                          <button
                                            type="button"
                                            onClick={() => openLiveLinkModal(exam)}
                                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                                            title="Set instant time limit & share live exam link for missed members"
                                          >
                                            <Link2 className="h-3 w-3" />
                                            Live Link
                                          </button>
                                        )}
                                        {st === 'ended' && exam.status === 'published' && (
                                          <button
                                            type="button"
                                            onClick={() => onPracticeExam(exam)}
                                            className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
                                            title="Try as Practice Test (not added to scores)"
                                          >
                                            <RotateCcw className="h-3 w-3" />
                                            Practice Test
                                          </button>
                                        )}
                                        {(st !== 'ended' || isAdmin) && (
                                          !isAdmin && completedExamIds?.has(exam.id) ? (
                                            <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-100 px-2.5 py-1.5 text-xs font-semibold text-emerald-800">
                                              <CheckCircle2 className="h-3 w-3" />
                                              Completed
                                            </span>
                                          ) : (
                                            <button
                                              type="button"
                                              onClick={() => onTakeExam(exam)}
                                              className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                                            >
                                              <Play className="h-3 w-3" />
                                              {st === 'live' ? 'Start' : isAdmin ? 'Preview' : 'Open'}
                                            </button>
                                          )
                                        )}
                                        <button
                                          type="button"
                                          onClick={() => copyLink(exam.id)}
                                          className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 cursor-pointer"
                                          title="Copy direct exam link"
                                        >
                                          {copiedId === exam.id ? (
                                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                                          ) : (
                                            <Copy className="h-3.5 w-3.5" />
                                          )}
                                        </button>
                                        {isAdmin && (
                                          <>
                                            <button
                                              type="button"
                                              onClick={() => onEditExam(exam)}
                                              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 cursor-pointer"
                                              title="Edit Exam"
                                            >
                                              <Edit3 className="h-3.5 w-3.5" />
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => setPendingDeleteExam({ exam, permanent: false })}
                                              className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                                              title="Delete Exam"
                                            >
                                              <Trash2 className="h-3.5 w-3.5" />
                                            </button>
                                          </>
                                        )}
                                      </div>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ) : viewMode === 'list' ? (
                      <div className="space-y-3">
                        {groupExams.map((exam) => {
                          const st = getExamWindowState(exam, new Date(nowMs));
                          return (
                            <div
                              key={exam.id}
                              className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-4 hover:border-indigo-200 transition"
                            >
                              <div className="space-y-1.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  {exam.status === 'archived' ? (
                                    <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-bold text-rose-700">
                                      <Trash2 className="h-3 w-3" />
                                      Deleted
                                    </span>
                                  ) : (
                                    <ExamStateBadge state={st} />
                                  )}
                                  {isAdmin && exam.publishAt && new Date(exam.publishAt).getTime() > nowMs && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 border border-violet-200 px-2.5 py-0.5 text-[11px] font-bold text-violet-800">
                                      <Clock className="h-3 w-3" />
                                      Publishes {formatDateTime(exam.publishAt)}
                                    </span>
                                  )}
                                  <h3 className="text-base font-bold text-slate-900">{exam.title}</h3>
                                  <span
                                    className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 font-mono-num"
                                    title={`${exam.submissionCount ?? 0} member(s) wrote this exam`}
                                  >
                                    <Users className="h-3 w-3" />
                                    {exam.submissionCount ?? 0} wrote
                                  </span>
                                </div>
                                {exam.subtitle && <p className="text-sm text-slate-600">{exam.subtitle}</p>}
                                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500 pt-1">
                                  <span className="inline-flex items-center gap-1">
                                    <Calendar className="h-3.5 w-3.5" />
                                    {formatDateTime(exam.startDateTime)} → {formatDateTime(exam.endDateTime)}
                                  </span>
                                  <span className="font-mono-num font-semibold text-slate-700">
                                    {exam.questionCount ?? 0} Questions · {exam.totalPoints ?? 0} Points (Default {exam.defaultPoints} pts)
                                  </span>
                                  {exam.timeLimitMinutes && (
                                    <span className="inline-flex items-center gap-1">
                                      <Clock className="h-3.5 w-3.5" />
                                      {exam.timeLimitMinutes}m timer
                                    </span>
                                  )}
                                </div>
                                <div className="pt-1">
                                  <ReactionBar
                                    targetType="exam"
                                    targetId={exam.id}
                                    counts={reactions[`exam:${exam.id}`]}
                                    onReact={onReact}
                                    compact
                                  />
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => onViewExamScores(exam.id)}
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                                >
                                  <Users className="h-3.5 w-3.5" />
                                  Scores ({exam.submissionCount ?? 0})
                                </button>
                                {isAdmin && exam.status === 'archived' ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => setPendingRestoreExam(exam)}
                                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                                    >
                                      <RotateCcw className="h-3.5 w-3.5" />
                                      Restore
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setPendingDeleteExam({ exam, permanent: true })}
                                      className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                      Permanent Delete
                                    </button>
                                  </>
                                ) : (
                                  <>
                                <button
                                  type="button"
                                  onClick={() => copyLink(exam.id)}
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                                >
                                  {copiedId === exam.id ? (
                                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                                  ) : (
                                    <ExternalLink className="h-3.5 w-3.5" />
                                  )}
                                  {copiedId === exam.id ? 'Copied Link' : 'Share Link'}
                                </button>
                                {isAdmin && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => onEditExam(exam)}
                                      className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 cursor-pointer"
                                      title="Edit"
                                    >
                                      <Edit3 className="h-4 w-4" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setPendingDeleteExam({ exam, permanent: false })}
                                      className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                                      title="Delete"
                                    >
                                      <Trash2 className="h-4 w-4" />
                                    </button>
                                  </>
                                )}
                                {isAdmin && st === 'ended' && exam.status === 'published' && (
                                  <button
                                    type="button"
                                    onClick={() => openLiveLinkModal(exam)}
                                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                                    title="Set instant time limit & share live exam link for missed members"
                                  >
                                    <Link2 className="h-3.5 w-3.5" />
                                    Live Link
                                  </button>
                                )}
                                {st === 'ended' && exam.status === 'published' && (
                                  <button
                                    type="button"
                                    onClick={() => onPracticeExam(exam)}
                                    className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
                                    title="Try as Practice Test (not added to scores)"
                                  >
                                    <RotateCcw className="h-3.5 w-3.5" />
                                    Practice Test
                                  </button>
                                )}
                                {(st !== 'ended' || isAdmin) && (
                                  !isAdmin && completedExamIds?.has(exam.id) ? (
                                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-100 px-4 py-2 text-xs font-semibold text-emerald-800">
                                      <CheckCircle2 className="h-3.5 w-3.5" />
                                      Completed
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => onTakeExam(exam)}
                                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                                    >
                                      <Play className="h-3.5 w-3.5" />
                                      {st === 'live' ? 'Take Exam' : isAdmin ? 'Preview' : 'Open'}
                                    </button>
                                  )
                                )}
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                        {groupExams.map((exam) => {
                          const st = getExamWindowState(exam, new Date(nowMs));
                          return (
                            <div
                              key={exam.id}
                              className="rounded-2xl border border-slate-200 bg-white shadow-2xs flex flex-col justify-between overflow-hidden hover:border-indigo-300 hover:shadow-sm transition"
                            >
                              <div>
                                <div
                                  className={`h-1.5 ${
                                    st === 'live' ? 'bg-emerald-500' : st === 'upcoming' ? 'bg-amber-400' : 'bg-slate-300'
                                  }`}
                                />
                                <div className="p-5 space-y-3">
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      {exam.status === 'archived' ? (
                                        <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-700">
                                          <Trash2 className="h-3 w-3" />
                                          Deleted
                                        </span>
                                      ) : (
                                        <ExamStateBadge state={st} />
                                      )}
                                      <span
                                        className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-bold text-emerald-800 font-mono-num"
                                        title={`${exam.submissionCount ?? 0} member(s) wrote this exam`}
                                      >
                                        <Users className="h-3 w-3" />
                                        {exam.submissionCount ?? 0}
                                      </span>
                                    </div>
                                    <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-bold text-indigo-700 font-mono-num">
                                      {exam.totalPoints ?? 0} pts
                                    </span>
                                  </div>

                                  <div>
                                    <h3 className="text-base font-bold text-slate-900 line-clamp-2">{exam.title}</h3>
                                    {exam.subtitle && <p className="text-xs text-slate-500 mt-1 line-clamp-1">{exam.subtitle}</p>}
                                  </div>

                                  {exam.note && (
                                    <div className="rounded-lg bg-slate-50 p-2.5 text-xs text-slate-600 border border-slate-100">
                                      <p className="line-clamp-2 leading-relaxed">{stripHtmlToText(exam.note)}</p>
                                    </div>
                                  )}

                                  <div className="space-y-1 text-xs text-slate-500 pt-1">
                                    <div className="flex items-center justify-between">
                                      <span>Start:</span>
                                      <span className="font-medium text-slate-700">{formatDateTime(exam.startDateTime)}</span>
                                    </div>
                                    <div className="flex items-center justify-between">
                                      <span>End:</span>
                                      <span className="font-medium text-slate-700">{formatDateTime(exam.endDateTime)}</span>
                                    </div>
                                    {exam.resultDateTime && (
                                      <div className="flex items-center justify-between">
                                        <span>Result:</span>
                                        <span className="font-medium text-emerald-700">{formatDateTime(exam.resultDateTime)}</span>
                                      </div>
                                    )}
                                    <div className="flex items-center justify-between">
                                      <span>Questions:</span>
                                      <span className="font-mono-num font-medium text-slate-700">
                                        {exam.questionCount ?? 0} ({exam.defaultPoints} pts default)
                                      </span>
                                    </div>
                                    <div className="pt-2">
                                      <ReactionBar
                                        targetType="exam"
                                        targetId={exam.id}
                                        counts={reactions[`exam:${exam.id}`]}
                                        onReact={onReact}
                                        compact
                                      />
                                    </div>
                                  </div>
                                </div>
                              </div>

                              <div className="border-t border-slate-100 bg-slate-50/60 px-5 py-3 flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => onViewExamScores(exam.id)}
                                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-slate-600 hover:bg-white hover:text-indigo-700 cursor-pointer"
                                    title="View Scores"
                                  >
                                    <Users className="h-3.5 w-3.5" />
                                    {exam.submissionCount ?? 0}
                                  </button>
                                  {exam.status !== 'archived' && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => copyLink(exam.id)}
                                        className="rounded-lg p-1.5 text-slate-500 hover:bg-white hover:text-indigo-700 cursor-pointer"
                                        title="Copy Direct Exam Link"
                                      >
                                        {copiedId === exam.id ? (
                                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                                        ) : (
                                          <Copy className="h-3.5 w-3.5" />
                                        )}
                                      </button>
                                      {isAdmin && (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() => onEditExam(exam)}
                                            className="rounded-lg p-1.5 text-slate-500 hover:bg-white hover:text-indigo-700 cursor-pointer"
                                            title="Edit"
                                          >
                                            <Edit3 className="h-3.5 w-3.5" />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setPendingDeleteExam({ exam, permanent: false })}
                                            className="rounded-lg p-1.5 text-slate-500 hover:bg-white hover:text-red-600 cursor-pointer"
                                            title="Delete"
                                          >
                                            <Trash2 className="h-3.5 w-3.5" />
                                          </button>
                                        </>
                                      )}
                                    </>
                                  )}
                                </div>

                                {isAdmin && exam.status === 'archived' ? (
                                  <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => setPendingRestoreExam(exam)}
                                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 cursor-pointer"
                                    >
                                      <RotateCcw className="h-3.5 w-3.5" />
                                      Restore
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setPendingDeleteExam({ exam, permanent: true })}
                                      className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-rose-700 cursor-pointer"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                      Delete Forever
                                    </button>
                                  </div>
                                ) : (
                                <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
                                  {isAdmin && st === 'ended' && exam.status === 'published' && (
                                    <button
                                      type="button"
                                      onClick={() => openLiveLinkModal(exam)}
                                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 cursor-pointer"
                                      title="Set instant time limit & share live exam link for missed members"
                                    >
                                      <Link2 className="h-3.5 w-3.5" />
                                      Live Link
                                    </button>
                                  )}
                                  {st === 'ended' && exam.status === 'published' && (
                                    <button
                                      type="button"
                                      onClick={() => onPracticeExam(exam)}
                                      className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-teal-700 cursor-pointer"
                                      title="Try as Practice Test (not added to scores)"
                                    >
                                      <RotateCcw className="h-3.5 w-3.5" />
                                      Practice Test
                                    </button>
                                  )}
                                  {(st !== 'ended' || isAdmin) && (
                                    !isAdmin && completedExamIds?.has(exam.id) ? (
                                      <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-100 px-3.5 py-1.5 text-xs font-semibold text-emerald-800">
                                        <CheckCircle2 className="h-3.5 w-3.5" />
                                        Completed
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => onTakeExam(exam)}
                                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 cursor-pointer"
                                      >
                                        <Play className="h-3.5 w-3.5" />
                                        {st === 'live' ? 'Take Exam' : isAdmin ? 'Preview' : 'View'}
                                      </button>
                                    )
                                  )}
                                </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Instant Live Exam Share Link Modal (for members who missed the exam) */}
      {liveModalExam && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
            <div className="h-1.5 bg-gradient-to-r from-emerald-500 to-indigo-600" />
            <div className="p-5 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                    <Timer className="h-3.5 w-3.5" />
                    Instant Live Exam Link
                  </span>
                  <h3 className="text-lg font-extrabold text-slate-900 mt-0.5">{liveModalExam.title}</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Set a time limit and share a temporary live link for members who have not written this exam yet. Already submitted members are blocked automatically.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setLiveModalExam(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                  aria-label="Close"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {liveError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-medium text-red-700">
                  {liveError}
                </div>
              )}

              <form onSubmit={handleCreateLiveLink} className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-slate-700">
                    Live Time Limit (Minutes)
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {[5, 10, 15, 20, 30, 45, 60].map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setLiveDurationMin(m)}
                        className={`rounded-lg px-2.5 py-1 text-xs font-bold border cursor-pointer transition ${
                          liveDurationMin === m
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-300'
                        }`}
                      >
                        {m}m
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="number"
                      min={1}
                      max={1440}
                      value={liveDurationMin}
                      onChange={(e) => setLiveDurationMin(Number(e.target.value))}
                      className="w-28 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 font-mono-num focus:border-emerald-500 focus:outline-none"
                    />
                    <span className="text-xs text-slate-600">minutes from now</span>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={liveCreating}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                >
                  <Link2 className="h-4 w-4" />
                  {liveCreating ? 'Creating Link...' : `Create & Copy ${liveDurationMin}m Live Link`}
                </button>
              </form>

              <div className="space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  Generated Links
                </div>
                {liveLoading ? (
                  <div className="py-6 text-center text-xs text-slate-400">Loading links...</div>
                ) : liveLinks.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 py-5 text-center text-xs text-slate-400">
                    No instant live links generated yet for this exam.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-56 overflow-y-auto">
                    {liveLinks.map((lnk) => {
                      const rem = formatTargetCountdown(lnk.expiresAt, nowMs);
                      const isLive = Boolean(lnk.active && rem);
                      const fullUrl = buildLiveExamUrl(liveModalExam.id, lnk.token);
                      return (
                        <div
                          key={lnk.id}
                          className={`rounded-xl border p-3 space-y-2 ${
                            isLive ? 'border-emerald-200 bg-white' : 'border-slate-200 bg-slate-50 opacity-75'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                                  isLive ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                                }`}
                              >
                                {isLive ? `Live · ${rem}` : 'Expired'}
                              </span>
                              <span className="text-[11px] font-semibold text-slate-500 font-mono-num">
                                {lnk.durationMinutes}m limit
                              </span>
                            </div>

                            <div className="flex items-center gap-1">
                              {isLive && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => copyLiveUrl(liveModalExam.id, lnk.token)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                                  >
                                    {copiedLiveToken === lnk.token ? (
                                      <Check className="h-3 w-3 text-emerald-600" />
                                    ) : (
                                      <Copy className="h-3 w-3" />
                                    )}
                                    {copiedLiveToken === lnk.token ? 'Copied' : 'Copy'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => shareLiveUrl(liveModalExam, lnk.token, lnk.durationMinutes)}
                                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                                  >
                                    <Share2 className="h-3 w-3" />
                                    Share
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() => handleDeleteLiveLink(lnk.id)}
                                className="rounded-lg p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                                title="Revoke / Delete link"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          <div className="truncate rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] font-mono text-slate-600 border border-slate-100">
                            {fullUrl}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
      <ConfirmDeleteModal
        open={Boolean(pendingDeleteExam)}
        itemLabel="Exam"
        itemTitle={pendingDeleteExam?.exam.title || ''}
        permanent={Boolean(pendingDeleteExam?.permanent)}
        busy={trashBusy}
        onCancel={() => {
          if (!trashBusy) setPendingDeleteExam(null);
        }}
        onConfirm={async () => {
          if (!pendingDeleteExam) return;
          setTrashBusy(true);
          try {
            await onDeleteExam(pendingDeleteExam.exam, pendingDeleteExam.permanent);
            setPendingDeleteExam(null);
          } finally {
            setTrashBusy(false);
          }
        }}
      />

      <RestoreChoiceModal
        open={Boolean(pendingRestoreExam)}
        itemLabel="Exam"
        itemTitle={pendingRestoreExam?.title || ''}
        busy={trashBusy}
        onCancel={() => {
          if (!trashBusy) setPendingRestoreExam(null);
        }}
        onEditRestore={async () => {
          if (!pendingRestoreExam || !onRestoreExam) return;
          setTrashBusy(true);
          try {
            await onRestoreExam(pendingRestoreExam, 'edit');
            setPendingRestoreExam(null);
          } finally {
            setTrashBusy(false);
          }
        }}
        onSameRestore={async () => {
          if (!pendingRestoreExam || !onRestoreExam) return;
          setTrashBusy(true);
          try {
            await onRestoreExam(pendingRestoreExam, 'same');
            setPendingRestoreExam(null);
          } finally {
            setTrashBusy(false);
          }
        }}
        onCopyRestore={async () => {
          if (!pendingRestoreExam || !onRestoreExam) return;
          setTrashBusy(true);
          try {
            await onRestoreExam(pendingRestoreExam, 'copy');
            setPendingRestoreExam(null);
          } finally {
            setTrashBusy(false);
          }
        }}
      />
    </div>
  );
}
