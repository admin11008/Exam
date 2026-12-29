import { useEffect, useMemo, useRef, useState } from 'react';
import { RoyalDateTimePicker } from './RoyalDateTimePicker';
import {
  Award,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Edit3,
  FileSpreadsheet,
  Filter,
  LayoutGrid,
  List,
  RotateCcw,
  Save,
  Search,
  Table2,
  Trash2,
  Trophy,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import type {
  Exam,
  Management,
  ReactionMap,
  ReactionTargetType,
  ScoreMatrixResponse,
  ScoreMatrixRow,
  Submission,
  SubmissionWithDetails,
  UserVoteMap,
  ZionGroup,
} from '../../shared/types';
import { api, type ScoreboardQuery } from '../lib/api';
import {
  formatCompactDate,
  formatDateTime,
  formatDuration,
  formatShortDate,
  getCurrentIsoWeekInput,
  getCurrentMonthInput,
  getTodayDateInput,
} from '../lib/format';
import { ZionBadge } from './Badge';
import { getLocalDateKey, getTodayKey } from '../lib/dateTracking';
import { ReactionBar } from './ReactionBar';
import { RichContent } from './RichContent';
import { ConfirmDeleteModal } from './TrashConfirmModals';

interface ScoreboardViewProps {
  exams: Exam[];
  zions: ZionGroup[];
  managements?: Management[];
  reactions: ReactionMap;
  myVotes: UserVoteMap;
  onReact: (targetType: ReactionTargetType, targetId: string, kind: 'heart' | 'thumbsUp') => void;
  isAdmin: boolean;
  managementId?: string;
  initialExamId?: string;
  liveRevision?: number;
}

type FilterMode = 'all' | 'date' | 'week' | 'month' | 'range';
type ViewMode = 'sheet' | 'list' | 'grid';
type SortKey = 'rank' | 'name' | 'zion' | 'avg';

export function ScoreboardView({
  exams,
  zions,
  managements = [],
  reactions,
  myVotes,
  onReact,
  isAdmin,
  managementId,
  initialExamId,
  liveRevision = 0,
}: ScoreboardViewProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [todayKey, setTodayKey] = useState(() => getTodayKey());
  const hasExamOnToday = useMemo(
    () =>
      exams.some(
        (e) =>
          e.status === 'published' &&
          (e.startDateTime.slice(0, 10) === todayKey || getLocalDateKey(e.startDateTime) === todayKey)
      ),
    [exams, todayKey]
  );
  const [filterMode, setFilterMode] = useState<FilterMode>(() =>
    !initialExamId && hasExamOnToday ? 'date' : 'all'
  );
  const [dateVal, setDateVal] = useState(() => getTodayDateInput());
  const [weekVal, setWeekVal] = useState(getCurrentIsoWeekInput());
  const [monthVal, setMonthVal] = useState(getCurrentMonthInput());
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState(() => getTodayDateInput());
  const userTouchedDateFilterRef = useRef(false);
  const prevTodayKeyRef = useRef(todayKey);

  // Track midnight date rollover so next day automatically resets to All Dates (unless that new day also has an exam)
  useEffect(() => {
    const id = window.setInterval(() => {
      const next = getTodayKey();
      setTodayKey((cur) => (cur === next ? cur : next));
    }, 30000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (prevTodayKeyRef.current !== todayKey) {
      prevTodayKeyRef.current = todayKey;
      userTouchedDateFilterRef.current = false;
      setDateVal(todayKey);
    }
  }, [todayKey]);

  useEffect(() => {
    if (initialExamId) {
      setExamFilter(initialExamId);
      setFilterMode('all');
      userTouchedDateFilterRef.current = true;
      return;
    }
    if (userTouchedDateFilterRef.current) return;
    if (hasExamOnToday) {
      setFilterMode('date');
      setDateVal(todayKey);
    } else {
      setFilterMode('all');
      setDateVal(todayKey);
    }
  }, [hasExamOnToday, todayKey, initialExamId]);

  const [zionFilter, setZionFilter] = useState('ALL');
  const [examFilter, setExamFilter] = useState(initialExamId || 'ALL');
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('rank');

  const [matrix, setMatrix] = useState<ScoreMatrixResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});

  // Cell inspection modal
  const [inspectingSubmission, setInspectingSubmission] = useState<SubmissionWithDetails | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);

  // Admin edit submission answers state
  const [editingAnswers, setEditingAnswers] = useState(false);
  const [editedAnswers, setEditedAnswers] = useState<Record<string, string[]>>({});
  const [savingAnswers, setSavingAnswers] = useState(false);
  const [editError, setEditError] = useState('');
  const [editSavedMsg, setEditSavedMsg] = useState('');

  // Deleted submissions bin (admin trash)
  const [showDeletedBin, setShowDeletedBin] = useState(false);
  const [deletedSubs, setDeletedSubs] = useState<Submission[]>([]);
  const [deletedLoading, setDeletedLoading] = useState(false);
  const [confirmDeleteSub, setConfirmDeleteSub] = useState<{ sub: { id: string; label: string }; permanent: boolean } | null>(null);
  const [trashBusy, setTrashBusy] = useState(false);

  // Live sync handled above by initialExamId/hasExamOnToday effect

  const useMgmtAsZionFilter = managements.length > 0;
  const scopedManagementId = managementId && managementId !== 'ALL' ? managementId : undefined;
  const effectiveMgmtIdForQuery =
    useMgmtAsZionFilter && zionFilter !== 'ALL' ? zionFilter : scopedManagementId;

  const queryParams: ScoreboardQuery = useMemo(
    () => ({
      filterMode,
      date: filterMode === 'date' ? dateVal : undefined,
      week: filterMode === 'week' ? weekVal : undefined,
      month: filterMode === 'month' ? monthVal : undefined,
      fromDate: filterMode === 'range' ? fromDate : undefined,
      toDate: filterMode === 'range' ? toDate : undefined,
      zion: useMgmtAsZionFilter ? 'ALL' : zionFilter,
      examId: examFilter,
      managementId: effectiveMgmtIdForQuery,
      search,
      isAdmin,
    }),
    [
      filterMode,
      dateVal,
      weekVal,
      monthVal,
      fromDate,
      toDate,
      useMgmtAsZionFilter,
      zionFilter,
      examFilter,
      effectiveMgmtIdForQuery,
      search,
      isAdmin,
    ]
  );

  async function fetchMatrix(silent = false) {
    if (!silent) setLoading(true);
    try {
      const data = await api.getScoreboard(queryParams);
      setMatrix(data);
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    void fetchMatrix(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryParams]);

  useEffect(() => {
    if (!liveRevision) return;
    void fetchMatrix(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveRevision]);

  const sortedRows: ScoreMatrixRow[] = useMemo(() => {
    if (!matrix) return [];
    const copy = [...matrix.rows];
    copy.sort((a, b) => {
      if (sortKey === 'name') return a.participant.fullName.localeCompare(b.participant.fullName);
      if (sortKey === 'zion') {
        const zc = a.participant.zion.localeCompare(b.participant.zion);
        return zc !== 0 ? zc : a.rank - b.rank;
      }
      if (sortKey === 'avg') {
        if (b.averagePercent !== a.averagePercent) return b.averagePercent - a.averagePercent;
        return b.totalScore - a.totalScore;
      }
      // rank
      if (a.rank !== b.rank) return a.rank - b.rank;
      return a.participant.fullName.localeCompare(b.participant.fullName);
    });
    return copy;
  }, [matrix, sortKey]);

  const zionOptions = useMemo<Array<{ value: string; label: string }>>(() => {
    if (useMgmtAsZionFilter) {
      const list = scopedManagementId
        ? managements.filter((m) => m.id === scopedManagementId)
        : managements;
      return list.map((m) => ({ value: m.id, label: m.name }));
    }
    const set = new Set<string>();
    zions.forEach((z) => {
      if (z.name && z.name.trim()) set.add(z.name.trim());
    });
    matrix?.rows.forEach((r) => {
      if (r.participant.zion && r.participant.zion.trim()) set.add(r.participant.zion.trim());
    });
    return Array.from(set)
      .sort((a, b) => a.localeCompare(b))
      .map((name) => ({ value: name, label: name }));
  }, [useMgmtAsZionFilter, managements, scopedManagementId, zions, matrix]);

  useEffect(() => {
    if (zionFilter !== 'ALL' && !zionOptions.some((o) => o.value === zionFilter)) {
      setZionFilter('ALL');
    }
  }, [zionFilter, zionOptions]);

  async function openCellDetail(submissionId: string) {
    setInspectLoading(true);
    setEditingAnswers(false);
    setEditedAnswers({});
    setEditError('');
    setEditSavedMsg('');
    try {
      const detail = await api.getSubmissionDetails(submissionId);
      setInspectingSubmission(detail);
    } catch (err) {
      window.alert(err instanceof Error ? err.message : 'Unable to open submission details yet.');
    } finally {
      setInspectLoading(false);
    }
  }

  function startEditingAnswers() {
    if (!inspectingSubmission) return;
    const init: Record<string, string[]> = {};
    for (const d of inspectingSubmission.details) {
      init[d.questionId] = [...d.selectedOptionIds];
    }
    setEditedAnswers(init);
    setEditError('');
    setEditSavedMsg('');
    setEditingAnswers(true);
  }

  function toggleEditedOption(questionId: string, optionId: string, isMultiple: boolean) {
    setEditedAnswers((prev) => {
      const cur = prev[questionId] || [];
      if (isMultiple) {
        return {
          ...prev,
          [questionId]: cur.includes(optionId) ? cur.filter((id) => id !== optionId) : [...cur, optionId],
        };
      }
      return {
        ...prev,
        [questionId]: cur.length === 1 && cur[0] === optionId ? [] : [optionId],
      };
    });
  }

  const liveEditPreview = useMemo(() => {
    if (!inspectingSubmission || !editingAnswers) return null;
    let score = 0;
    let maxScore = 0;
    let correctCount = 0;
    const perQ: Record<string, { isCorrect: boolean; pointsEarned: number; selected: string[]; changed: boolean }> = {};
    for (const d of inspectingSubmission.details) {
      maxScore += d.maxPoints;
      const sel = editedAnswers[d.questionId] || [];
      const selSet = new Set(sel);
      const corrSet = new Set(d.correctOptionIds);
      const isCorrect =
        corrSet.size > 0 && selSet.size === corrSet.size && Array.from(corrSet).every((id) => selSet.has(id));
      const pointsEarned = isCorrect ? d.maxPoints : 0;
      if (isCorrect) {
        score += d.maxPoints;
        correctCount += 1;
      }
      const origSet = new Set(d.selectedOptionIds);
      const changed =
        selSet.size !== origSet.size || Array.from(selSet).some((id) => !origSet.has(id));
      perQ[d.questionId] = { isCorrect, pointsEarned, selected: sel, changed };
    }
    const percentage = maxScore > 0 ? Math.round((score / maxScore) * 100) : 0;
    return { score, maxScore, percentage, correctCount, perQ };
  }, [inspectingSubmission, editingAnswers, editedAnswers]);

  async function handleSaveEditedAnswers() {
    if (!inspectingSubmission) return;
    setSavingAnswers(true);
    setEditError('');
    setEditSavedMsg('');
    try {
      const updated = await api.updateSubmissionAnswers(inspectingSubmission.id, editedAnswers);
      setInspectingSubmission(updated);
      setEditingAnswers(false);
      setEditSavedMsg(`Updated! New Score: ${updated.score}/${updated.maxScore} (${updated.percentage}%)`);
      await fetchMatrix(true);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to save edited answers');
    } finally {
      setSavingAnswers(false);
    }
  }

  async function refreshDeletedSubs() {
    if (!isAdmin) return;
    setDeletedLoading(true);
    try {
      const rows = await api.getDeletedSubmissions();
      setDeletedSubs(rows);
    } finally {
      setDeletedLoading(false);
    }
  }

  useEffect(() => {
    if (isAdmin) {
      void refreshDeletedSubs();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin]);

  async function handleConfirmDeleteSubmission() {
    if (!confirmDeleteSub) return;
    setTrashBusy(true);
    try {
      if (confirmDeleteSub.permanent) {
        await api.deleteSubmission(confirmDeleteSub.sub.id);
      } else {
        await api.archiveSubmission(confirmDeleteSub.sub.id);
        setInspectingSubmission(null);
      }
      setConfirmDeleteSub(null);
      await Promise.all([fetchMatrix(), refreshDeletedSubs()]);
    } finally {
      setTrashBusy(false);
    }
  }

  async function handleRestoreSubmission(id: string) {
    setTrashBusy(true);
    try {
      await api.restoreSubmission(id);
      await Promise.all([fetchMatrix(), refreshDeletedSubs()]);
    } finally {
      setTrashBusy(false);
    }
  }

  function toggleExpand(participantId: string) {
    setExpandedRows((prev) => ({ ...prev, [participantId]: !prev[participantId] }));
  }

  function scoreCellClass(pct: number, passed: boolean): string {
    if (!passed) return 'bg-rose-50/90 text-rose-700 border-rose-200/70';
    if (pct >= 85) return 'bg-emerald-50 text-emerald-800 border-emerald-200/80';
    return 'bg-sky-50/70 text-sky-800 border-sky-200/70';
  }

  return (
    <div className="space-y-5">
      {/* Filter & View Switcher Toolbar */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Date Filter Tabs: All | Date | Week | Month | Date to Date */}
          <div className="flex flex-wrap items-center gap-2">
            <Filter className="h-3.5 w-3.5 text-indigo-600" />
            <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-slate-50 p-0.5">
              {(
                [
                  ['all', 'All Dates'],
                  ['date', 'Date'],
                  ['week', 'Week'],
                  ['month', 'Month'],
                  ['range', 'Date to Date'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    userTouchedDateFilterRef.current = true;
                    setFilterMode(mode);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer transition ${
                    filterMode === mode
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Dynamic Filter Inputs */}
            {filterMode === 'date' && (
              <RoyalDateTimePicker
                value={dateVal}
                onChange={(val) => {
                  userTouchedDateFilterRef.current = true;
                  setDateVal(val);
                }}
                mode="date"
                compact
                className="min-w-[165px]"
              />
            )}
            {filterMode === 'week' && (
              <input
                type="week"
                value={weekVal}
                onChange={(e) => {
                  userTouchedDateFilterRef.current = true;
                  setWeekVal(e.target.value);
                }}
                className="rounded-lg border border-indigo-300 bg-indigo-50/40 px-2.5 py-1.5 text-xs font-semibold text-slate-800"
              />
            )}
            {filterMode === 'month' && (
              <input
                type="month"
                value={monthVal}
                onChange={(e) => {
                  userTouchedDateFilterRef.current = true;
                  setMonthVal(e.target.value);
                }}
                className="rounded-lg border border-indigo-300 bg-indigo-50/40 px-2.5 py-1.5 text-xs font-semibold text-slate-800"
              />
            )}
            {filterMode === 'range' && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-slate-600">From</span>
                <RoyalDateTimePicker
                  value={fromDate}
                  onChange={(val) => {
                    userTouchedDateFilterRef.current = true;
                    setFromDate(val);
                  }}
                  mode="date"
                  compact
                  className="min-w-[155px]"
                />
                <span className="text-xs font-semibold text-slate-600">To</span>
                <RoyalDateTimePicker
                  value={toDate}
                  onChange={(val) => {
                    userTouchedDateFilterRef.current = true;
                    setToDate(val);
                  }}
                  mode="date"
                  compact
                  className="min-w-[155px]"
                />
              </div>
            )}
          </div>

          {/* View Switcher: Table/Sheet | List | Grid + Export */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('sheet')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                  viewMode === 'sheet'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Table2 className="h-3.5 w-3.5" />
                Sheet Table
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                  viewMode === 'list'
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <List className="h-3.5 w-3.5" />
                List
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                  viewMode === 'grid'
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                Grid
              </button>
            </div>

            <button
              type="button"
              onClick={() => void api.exportScoreboardCsv(queryParams)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
              title="Download CSV compatible with Google Sheets & Excel"
            >
              <Download className="h-3.5 w-3.5" />
              Export Sheet (.csv)
            </button>

            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  const next = !showDeletedBin;
                  setShowDeletedBin(next);
                  if (next) void refreshDeletedSubs();
                }}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold cursor-pointer transition ${
                  showDeletedBin
                    ? 'border-rose-400 bg-rose-600 text-white shadow-xs'
                    : 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                }`}
                title="View deleted submissions"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Deleted
                {deletedSubs.length > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none font-mono-num ${
                      showDeletedBin ? 'bg-white text-rose-700' : 'bg-rose-600 text-white'
                    }`}
                  >
                    {deletedSubs.length}
                  </span>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Secondary Filters: Search, Zion, Exam, Sort */}
        <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-100">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search participant Full Name, Zion, or ID..."
              className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <select
            value={zionFilter}
            onChange={(e) => setZionFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
          >
            <option value="ALL">All Zions</option>
            {zionOptions.map((z) => (
              <option key={z.value} value={z.value}>
                {z.label}
              </option>
            ))}
          </select>

          <select
            value={examFilter}
            onChange={(e) => setExamFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 max-w-[220px]"
          >
            <option value="ALL">All Exams</option>
            {exams.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.startDateTime.slice(0, 10)} — {ex.title}
              </option>
            ))}
          </select>

          <select
            value={sortKey}
            onChange={(e) => setSortKey(e.target.value as SortKey)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
          >
            <option value="rank">Sort: Top Score / Rank</option>
            <option value="avg">Sort: Highest Average %</option>
            <option value="name">Sort: Full Name (A–Z)</option>
            <option value="zion">Sort: Zion</option>
          </select>
        </div>
      </div>

      {/* Main Content */}
      {showDeletedBin && isAdmin ? (
        <div className="rounded-2xl border border-rose-200 bg-white p-4 sm:p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <Trash2 className="h-4 w-4 text-rose-600" />
              <h3 className="text-sm font-bold text-slate-900">
                Deleted Submissions ({deletedSubs.length})
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setShowDeletedBin(false)}
              className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Back to Scoreboard
            </button>
          </div>

          {deletedLoading ? (
            <div className="py-12 text-center text-sm text-slate-500">Loading deleted submissions...</div>
          ) : deletedSubs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 py-12 text-center space-y-2">
              <Trash2 className="h-9 w-9 text-slate-300 mx-auto" />
              <div className="text-sm font-semibold text-slate-700">Deleted bin is empty</div>
              <p className="text-xs text-slate-500">
                Deleted submissions will appear here so you can restore or permanently delete them.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {deletedSubs.map((sub) => (
                <div
                  key={sub.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm text-slate-900 truncate">{sub.participantName}</span>
                      <ZionBadge zion={sub.zion} />
                      <span className="rounded-md bg-rose-50 border border-rose-200 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                        Deleted
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                      <span className="font-semibold text-slate-800">{sub.examTitle || sub.examId}</span>
                      <span>·</span>
                      <span className="font-mono-num font-bold text-indigo-700">
                        {sub.score}/{sub.maxScore} ({sub.percentage}%)
                      </span>
                      <span>·</span>
                      <span>Submitted {formatDateTime(sub.submittedAt)}</span>
                      {sub.deletedAt && (
                        <>
                          <span>·</span>
                          <span className="text-rose-600">Deleted {formatDateTime(sub.deletedAt)}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={trashBusy}
                      onClick={() => void handleRestoreSubmission(sub.id)}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Restore
                    </button>
                    <button
                      type="button"
                      disabled={trashBusy}
                      onClick={() =>
                        setConfirmDeleteSub({
                          sub: {
                            id: sub.id,
                            label: `${sub.participantName} — ${sub.examTitle || 'Exam'} (${sub.score}/${sub.maxScore})`,
                          },
                          permanent: true,
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Permanent Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white py-16 text-center text-sm text-slate-500">
          Loading score...
        </div>
      ) : !matrix || sortedRows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white py-16 text-center space-y-2">
          <FileSpreadsheet className="h-10 w-10 text-slate-300 mx-auto" />
          <div className="text-sm font-semibold text-slate-700">No participant rows match these filters</div>
          <p className="text-xs text-slate-500">Try clearing search or switching the date filter to All Dates.</p>
        </div>
      ) : viewMode === 'sheet' ? (
        <div className="rounded-2xl border border-slate-300 bg-white shadow-xs overflow-hidden">
          <div className="overflow-x-auto sheet-scroll">
            <table className="min-w-full border-separate border-spacing-0 text-xs">
              <thead>
                {/* Spreadsheet Column Index Bar (A, B, C...) */}
                <tr className="bg-slate-100 text-[10px] font-mono-num text-slate-500 text-center">
                  <th className="sticky left-0 z-30 bg-slate-100 border-b border-r border-slate-300 py-1.5 px-2 w-[44px] min-w-[44px] max-w-[44px] box-border whitespace-nowrap">
                    A
                  </th>
                  <th className="sticky left-[44px] z-30 bg-slate-100 border-b border-r-2 border-slate-300 py-1.5 px-3 min-w-[128px] sm:min-w-[165px] box-border shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)] whitespace-nowrap">
                    B
                  </th>
                  <th className="bg-slate-100 border-b border-r border-slate-300 py-1.5 px-3 min-w-[115px] whitespace-nowrap">
                    C
                  </th>
                  {matrix.columns.length === 0 ? (
                    <th className="bg-slate-100 border-b border-r border-slate-300 py-1.5 px-3 min-w-[165px] whitespace-nowrap">
                      D
                    </th>
                  ) : (
                    matrix.columns.map((col, i) => (
                      <th
                        key={col.examId}
                        className="bg-slate-100 border-b border-r border-slate-300 py-1.5 px-3 min-w-[138px] whitespace-nowrap"
                      >
                        {String.fromCharCode(68 + (i % 23))}
                        {i >= 23 ? Math.floor(i / 23) : ''}
                      </th>
                    ))
                  )}
                  <th className="border-b border-r border-slate-300 py-1.5 px-3 bg-slate-100 min-w-[84px] whitespace-nowrap">
                    ATT
                  </th>
                  <th className="border-b border-r border-slate-300 py-1.5 px-3 bg-emerald-100 text-emerald-900 font-bold min-w-[104px] whitespace-nowrap">
                    TOTAL
                  </th>
                  <th className="border-b border-slate-300 py-1.5 px-3 bg-indigo-100 text-indigo-900 font-bold min-w-[78px] whitespace-nowrap">
                    AVG %
                  </th>
                </tr>

                {/* Actual Column Headers */}
                <tr className="bg-slate-50 text-left">
                  <th className="sticky left-0 z-30 bg-slate-50 border-b-2 border-r border-slate-300 py-2.5 px-2 font-bold text-slate-600 text-center w-[44px] min-w-[44px] max-w-[44px] box-border whitespace-nowrap">
                    #
                  </th>
                  <th className="sticky left-[44px] z-30 bg-slate-50 border-b-2 border-r-2 border-slate-300 py-2.5 px-3 font-bold text-slate-800 min-w-[128px] sm:min-w-[165px] box-border shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)] whitespace-nowrap">
                    Full Name
                  </th>
                  <th className="bg-slate-50 border-b-2 border-r border-slate-300 py-2.5 px-3 font-bold text-slate-700 min-w-[115px] whitespace-nowrap">
                    Zion
                  </th>

                  {matrix.columns.length === 0 ? (
                    <th className="bg-slate-50 border-b-2 border-r border-slate-300 py-2.5 px-3.5 text-slate-400 italic font-normal min-w-[165px] whitespace-nowrap">
                      No exams in selected date range
                    </th>
                  ) : (
                    matrix.columns.map((col) => (
                      <th
                        key={col.examId}
                        className="border-b-2 border-r border-slate-300 py-2 px-3 align-top bg-white min-w-[138px]"
                      >
                        <div className="inline-flex items-center gap-1 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800 font-mono-num whitespace-nowrap">
                          {formatCompactDate(col.examDate)}
                        </div>
                        <div className="mt-1 font-bold text-slate-900 line-clamp-1" title={col.title}>
                          {col.title}
                        </div>
                        <div className="text-[10px] font-medium text-slate-500 font-mono-num whitespace-nowrap">
                          Max: {col.maxPoints} pts ({col.questionCount} Qs)
                        </div>
                      </th>
                    ))
                  )}

                  <th className="border-b-2 border-r border-slate-300 py-2.5 px-3 font-bold text-slate-700 text-center bg-slate-50 min-w-[84px] whitespace-nowrap">
                    Attended
                  </th>
                  <th className="border-b-2 border-r border-slate-300 py-2.5 px-3 font-bold text-emerald-900 text-right bg-emerald-50 min-w-[104px] whitespace-nowrap">
                    Total Score
                  </th>
                  <th className="border-b-2 border-slate-300 py-2.5 px-3 font-bold text-indigo-900 text-right bg-indigo-50 min-w-[78px] whitespace-nowrap">
                    Avg %
                  </th>
                </tr>
              </thead>

              <tbody>
                {sortedRows.map((row) => (
                  <tr key={row.participant.id} className="group transition-colors">
                    <td className="sticky left-0 z-20 bg-white group-hover:bg-indigo-50 border-b border-r border-slate-200 py-2.5 px-2 text-center font-mono-num font-bold text-slate-500 w-[44px] min-w-[44px] max-w-[44px] box-border whitespace-nowrap">
                      {row.examsAttended > 0 ? (
                        row.rank <= 3 ? (
                          <span
                            className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] ${
                              row.rank === 1
                                ? 'bg-amber-400 text-amber-950'
                                : row.rank === 2
                                ? 'bg-slate-300 text-slate-900'
                                : 'bg-amber-700/20 text-amber-900'
                            }`}
                          >
                            {row.rank}
                          </span>
                        ) : (
                          row.rank
                        )
                      ) : (
                        '—'
                      )}
                    </td>

                    <td className="sticky left-[44px] z-20 bg-white group-hover:bg-indigo-50 border-b border-r-2 border-slate-300 py-2.5 px-3 font-semibold text-slate-900 min-w-[140px] sm:min-w-[175px] box-border shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)] whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span>{row.participant.fullName}</span>
                        {row.participant.managementName && (
                          <span className="rounded-full bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                            {row.participant.managementName}
                          </span>
                        )}
                      </div>
                      <div className="mt-1">
                        <ReactionBar
                          targetType="participant"
                          targetId={row.participant.id}
                          counts={reactions[`participant:${row.participant.id}`]}
                          userVoted={myVotes[`participant:${row.participant.id}`]}
                          singleVote
                          onReact={onReact}
                          compact
                        />
                      </div>
                    </td>

                    <td className="bg-white group-hover:bg-indigo-50 border-b border-r border-slate-200 py-2.5 px-3 min-w-[115px] whitespace-nowrap">
                      <ZionBadge zion={row.participant.zion} />
                    </td>

                    {matrix.columns.length === 0 ? (
                      <td className="bg-white group-hover:bg-indigo-50 border-b border-r border-slate-200 py-2.5 px-3.5 text-slate-400 min-w-[165px] whitespace-nowrap">
                        —
                      </td>
                    ) : (
                      matrix.columns.map((col) => {
                        const cell = row.cells[col.examId];
                        if (!cell) {
                          return (
                            <td
                              key={col.examId}
                              className="bg-white group-hover:bg-indigo-50 border-b border-r border-slate-200 py-2 px-3 text-center text-slate-300 font-mono-num min-w-[138px] whitespace-nowrap"
                              title="Not attempted"
                            >
                              —
                            </td>
                          );
                        }
                        if (cell.resultsLocked) {
                          return (
                            <td
                              key={col.examId}
                              className="bg-white group-hover:bg-indigo-50 border-b border-r border-slate-200 p-1.5 text-center min-w-[138px]"
                            >
                              <div
                                className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-800 whitespace-nowrap"
                                title={`Results scheduled for ${formatDateTime(col.resultDateTime || '')}`}
                              >
                                Submitted
                                <div className="text-[9px] font-normal text-amber-700">Result Pending</div>
                              </div>
                            </td>
                          );
                        }
                        return (
                          <td
                            key={col.examId}
                            className="bg-white group-hover:bg-indigo-50 border-b border-r border-slate-200 p-1.5 text-center min-w-[138px]"
                          >
                            <button
                              type="button"
                              onClick={() => openCellDetail(cell.submissionId)}
                              className={`w-full rounded-md border px-2 py-1 text-center transition hover:ring-2 hover:ring-indigo-400 cursor-pointer ${scoreCellClass(
                                cell.percentage,
                                cell.passed
                              )}`}
                              title={`Click to view detailed answers (${cell.score}/${cell.maxScore})`}
                            >
                              <div className="font-mono-num font-bold text-xs whitespace-nowrap">
                                {cell.score}
                                <span className="text-[10px] font-normal opacity-75">/{cell.maxScore}</span>
                              </div>
                              <div className="text-[10px] font-mono-num opacity-80 whitespace-nowrap">
                                {cell.percentage}%
                              </div>
                            </button>
                            <div className="mt-1 flex justify-center">
                              <ReactionBar
                                targetType="score"
                                targetId={`${row.participant.id}::${col.examId}`}
                                counts={reactions[`score:${row.participant.id}::${col.examId}`]}
                                userVoted={myVotes[`score:${row.participant.id}::${col.examId}`]}
                                singleVote
                                onReact={onReact}
                                compact
                              />
                            </div>
                          </td>
                        );
                      })
                    )}

                    <td className="border-b border-r border-slate-200 py-2.5 px-3 text-center font-mono-num font-semibold text-slate-700 bg-slate-50 min-w-[84px] whitespace-nowrap">
                      {row.examsAttended}/{matrix.columns.length}
                    </td>
                    <td className="border-b border-r border-slate-200 py-2.5 px-3 text-right font-mono-num font-extrabold text-emerald-900 bg-emerald-50 min-w-[104px] whitespace-nowrap">
                      {row.totalScore}
                      <span className="text-[10px] font-normal text-emerald-700">
                        /{row.totalPossibleOnAttempted}
                      </span>
                    </td>
                    <td className="border-b border-slate-200 py-2.5 px-3 text-right font-mono-num font-bold text-indigo-800 bg-indigo-50 min-w-[78px] whitespace-nowrap">
                      {row.examsAttended > 0 ? `${row.averagePercent}%` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>

              {/* Sheet Column Averages Footer */}
              {matrix.columns.length > 0 && (
                <tfoot>
                  <tr className="font-semibold text-slate-700">
                    <td className="sticky left-0 z-20 bg-slate-100 border-t-2 border-r border-slate-300 py-2.5 px-2 text-center w-[44px] min-w-[44px] max-w-[44px] box-border whitespace-nowrap">
                      Σ
                    </td>
                    <td className="sticky left-[44px] z-20 bg-slate-100 border-t-2 border-r-2 border-slate-300 py-2.5 px-3 min-w-[128px] sm:min-w-[165px] box-border shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)] whitespace-nowrap">
                      Column Average
                    </td>
                    <td className="bg-slate-100 border-t-2 border-r border-slate-300 py-2.5 px-3 text-slate-500 min-w-[115px] whitespace-nowrap">
                      All Zions
                    </td>
                    {matrix.columns.map((col) => (
                      <td
                        key={col.examId}
                        className="bg-slate-100 border-t-2 border-r border-slate-300 py-2 px-3 text-center font-mono-num min-w-[138px] whitespace-nowrap"
                      >
                        <div className="text-slate-900 font-bold">
                          {col.averageScore} <span className="font-normal text-slate-500">/ {col.maxPoints}</span>
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {col.averagePercent}% · {col.submissionCount} subs
                        </div>
                      </td>
                    ))}
                    <td className="bg-slate-100 border-t-2 border-r border-slate-300 py-2.5 px-3 text-center font-mono-num min-w-[84px] whitespace-nowrap">
                      {matrix.summary.totalSubmissions}
                    </td>
                    <td className="bg-slate-100 border-t-2 border-r border-slate-300 py-2.5 px-3 text-right font-mono-num text-emerald-900 min-w-[104px] whitespace-nowrap">
                      Top: {matrix.summary.highestTotalScore}
                    </td>
                    <td className="bg-slate-100 border-t-2 border-slate-300 py-2.5 px-3 text-right font-mono-num text-indigo-900 min-w-[78px] whitespace-nowrap">
                      {matrix.summary.overallAveragePercent}%
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      ) : viewMode === 'list' ? (
        /* LIST FORMAT */
        <div className="space-y-3">
          {sortedRows.map((row) => {
            const isExpanded = Boolean(expandedRows[row.participant.id]);
            return (
              <div
                key={row.participant.id}
                className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-visible"
              >
                <div
                  onClick={() => toggleExpand(row.participant.id)}
                  className="p-4 flex flex-wrap items-center justify-between gap-4 cursor-pointer hover:bg-slate-50/70 transition rounded-xl"
                >
                  <div className="flex items-center gap-3.5 min-w-[220px]">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-sm font-extrabold text-indigo-700 font-mono-num">
                      {row.examsAttended > 0 ? `#${row.rank}` : '—'}
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-slate-900 text-sm">{row.participant.fullName}</span>
                        {row.participant.managementName && (
                          <span className="rounded-full bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                            {row.participant.managementName}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2">
                        <ZionBadge zion={row.participant.zion} />
                        {row.participant.memberCode && (
                          <span className="text-[11px] font-mono-num text-slate-400">{row.participant.memberCode}</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Member Reactions + Horizontal Progress + Score Pills */}
                  <div className="flex flex-wrap items-center gap-3 sm:gap-4 flex-1 justify-end">
                    <ReactionBar
                      targetType="participant"
                      targetId={row.participant.id}
                      counts={reactions[`participant:${row.participant.id}`]}
                      userVoted={myVotes[`participant:${row.participant.id}`]}
                      singleVote
                      onReact={onReact}
                      compact
                    />
                    <div className="hidden md:flex flex-wrap gap-1.5 justify-end max-w-md">
                      {matrix.columns.map((col) => {
                        const cell = row.cells[col.examId];
                        return (
                          <span
                            key={col.examId}
                            className={`rounded-md px-2 py-0.5 text-[11px] font-mono-num border ${
                              cell
                                ? scoreCellClass(cell.percentage, cell.passed)
                                : 'bg-slate-50 text-slate-400 border-slate-200'
                            }`}
                            title={`${col.examDate} — ${col.title}`}
                          >
                            {formatCompactDate(col.examDate)}: {cell ? `${cell.score}/${cell.maxScore}` : '—'}
                          </span>
                        );
                      })}
                    </div>

                    <div className="text-right min-w-[110px]">
                      <div className="text-base font-extrabold text-slate-900 font-mono-num">
                        {row.totalScore}
                        <span className="text-xs font-normal text-slate-500">/{row.totalPossibleOnAttempted} pts</span>
                      </div>
                      <div className="text-xs font-semibold text-indigo-600 font-mono-num">
                        {row.examsAttended > 0 ? `${row.averagePercent}% avg` : 'No attempts'}
                      </div>
                    </div>

                    <button type="button" className="text-slate-400 p-1">
                      {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="border-t border-slate-100 bg-slate-50/60 p-4">
                    <div className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2.5">
                      Date-by-Date Exam Breakdown ({row.participant.fullName})
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {matrix.columns.map((col) => {
                        const cell = row.cells[col.examId];
                        return (
                          <div
                            key={col.examId}
                            className="rounded-lg border border-slate-200 bg-white p-3 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-[11px] font-bold text-emerald-700 font-mono-num">
                                  {formatShortDate(col.examDate)}
                                </div>
                                <div className="text-xs font-semibold text-slate-900 truncate">{col.title}</div>
                              </div>
                              {cell ? (
                                cell.resultsLocked ? (
                                  <div
                                    className="shrink-0 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10px] font-semibold text-amber-800 whitespace-nowrap"
                                    title={`Results scheduled for ${formatDateTime(col.resultDateTime || '')}`}
                                  >
                                    Submitted · Pending
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => openCellDetail(cell.submissionId)}
                                    className="shrink-0 rounded-lg bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-700 hover:bg-indigo-100 font-mono-num cursor-pointer"
                                  >
                                    {cell.score}/{cell.maxScore} ({cell.percentage}%)
                                  </button>
                                )
                              ) : (
                                <span className="text-xs text-slate-400 italic">Absent</span>
                              )}
                            </div>
                            {cell && (
                              <div className="flex items-center justify-end pt-0.5 border-t border-slate-100">
                                <ReactionBar
                                  targetType="score"
                                  targetId={`${row.participant.id}::${col.examId}`}
                                  counts={reactions[`score:${row.participant.id}::${col.examId}`]}
                                  userVoted={myVotes[`score:${row.participant.id}::${col.examId}`]}
                                  singleVote
                                  onReact={onReact}
                                  compact
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        /* GRID FORMAT */
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {sortedRows.map((row) => (
            <div
              key={row.participant.id}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs flex flex-col justify-between space-y-4 hover:border-indigo-300 transition"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="text-base font-bold text-slate-900">{row.participant.fullName}</h3>
                    {row.participant.managementName && (
                      <span className="rounded-full bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                        {row.participant.managementName}
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    <ZionBadge zion={row.participant.zion} />
                    <span className="text-xs text-slate-400 font-mono-num">
                      {row.examsAttended}/{matrix.columns.length} attended
                    </span>
                  </div>
                </div>
                <div className="text-right">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold font-mono-num ${
                      row.rank === 1 && row.examsAttended > 0
                        ? 'bg-amber-100 text-amber-900'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {row.rank === 1 && row.examsAttended > 0 && <Trophy className="h-3 w-3 text-amber-600" />}
                    Rank {row.examsAttended > 0 ? `#${row.rank}` : '—'}
                  </span>
                </div>
              </div>

              {/* Total Score & Progress Bar */}
              <div className="rounded-xl bg-slate-50 p-3 border border-slate-100 space-y-2">
                <div className="flex items-baseline justify-between">
                  <span className="text-xs font-medium text-slate-500">Cumulative Score</span>
                  <span className="text-lg font-extrabold text-slate-900 font-mono-num">
                    {row.totalScore}
                    <span className="text-xs font-normal text-slate-500"> / {row.totalPossibleOnAttempted}</span>
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-indigo-600 to-emerald-500 transition-all"
                    style={{ width: `${Math.min(100, row.averagePercent)}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono-num">
                  <span>Average: {row.averagePercent}%</span>
                  <span>Passed: {row.examsPassed}/{row.examsAttended}</span>
                </div>
                <div className="pt-1 flex items-center justify-between border-t border-slate-200/70">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Member</span>
                  <ReactionBar
                    targetType="participant"
                    targetId={row.participant.id}
                    counts={reactions[`participant:${row.participant.id}`]}
                    userVoted={myVotes[`participant:${row.participant.id}`]}
                    singleVote
                    onReact={onReact}
                    compact
                  />
                </div>
              </div>

              {/* Date-by-date chips */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Date-by-Date Scores
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-48 overflow-y-auto pr-0.5">
                  {matrix.columns.map((col) => {
                    const cell = row.cells[col.examId];
                    if (!cell) {
                      return (
                        <div
                          key={col.examId}
                          className="rounded-lg border border-slate-100 bg-slate-50/70 px-2.5 py-1.5 text-[11px] flex items-center justify-between text-slate-400"
                        >
                          <span className="truncate">{formatCompactDate(col.examDate)}</span>
                          <span>—</span>
                        </div>
                      );
                    }
                    if (cell.resultsLocked) {
                      return (
                        <div
                          key={col.examId}
                          className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] flex items-center justify-between text-amber-800"
                          title={`Results scheduled for ${formatDateTime(col.resultDateTime || '')}`}
                        >
                          <span className="font-sans font-medium truncate mr-1">{formatCompactDate(col.examDate)}</span>
                          <span className="font-semibold text-[10px] shrink-0">Pending</span>
                        </div>
                      );
                    }
                    return (
                      <div
                        key={col.examId}
                        className={`rounded-lg border p-1.5 space-y-1 ${scoreCellClass(
                          cell.percentage,
                          cell.passed
                        )}`}
                      >
                        <button
                          type="button"
                          onClick={() => openCellDetail(cell.submissionId)}
                          className="w-full text-[11px] flex items-center justify-between font-mono-num cursor-pointer hover:underline"
                          title={col.title}
                        >
                          <span className="font-sans font-medium truncate mr-1">{formatCompactDate(col.examDate)}</span>
                          <span className="font-bold shrink-0">
                            {cell.score}/{cell.maxScore}
                          </span>
                        </button>
                        <div className="flex justify-end">
                          <ReactionBar
                            targetType="score"
                            targetId={`${row.participant.id}::${col.examId}`}
                            counts={reactions[`score:${row.participant.id}::${col.examId}`]}
                            userVoted={myVotes[`score:${row.participant.id}::${col.examId}`]}
                            singleVote
                            onReact={onReact}
                            compact
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* KPI Summary Strip */}
      {matrix && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Participants</span>
              <Users className="h-4 w-4 text-indigo-500" />
            </div>
            <div className="mt-1 text-2xl font-extrabold text-slate-900 font-mono-num">
              {matrix.summary.activeParticipants}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Exams</span>
              <Calendar className="h-4 w-4 text-emerald-600" />
            </div>
            <div className="mt-1 text-2xl font-extrabold text-slate-900 font-mono-num">
              {matrix.summary.totalExams}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Submissions</span>
              <FileSpreadsheet className="h-4 w-4 text-sky-600" />
            </div>
            <div className="mt-1 text-2xl font-extrabold text-slate-900 font-mono-num">
              {matrix.summary.totalSubmissions}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Average</span>
              <Award className="h-4 w-4 text-amber-500" />
            </div>
            <div className="mt-1 text-2xl font-extrabold text-slate-900 font-mono-num">
              {matrix.summary.overallAveragePercent}%
            </div>
          </div>

          <div className="col-span-2 lg:col-span-1 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 shadow-xs">
            <div className="flex items-center justify-between text-xs font-semibold text-emerald-800">
              <span>Top Score</span>
              <Trophy className="h-4 w-4 text-emerald-600" />
            </div>
            <div className="mt-1 text-2xl font-extrabold text-emerald-950 font-mono-num">
              {matrix.summary.highestTotalScore} <span className="text-xs font-semibold">pts</span>
            </div>
          </div>
        </div>
      )}

      {/* Submission Inspection Modal */}
      {(inspectingSubmission || inspectLoading) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-2xl max-h-[88vh] rounded-2xl bg-white shadow-2xl flex flex-col overflow-hidden">
            {inspectLoading || !inspectingSubmission ? (
              <div className="p-12 text-center text-sm text-slate-500">Loading submission details...</div>
            ) : (
              <>
                <div className="border-b border-slate-200 px-6 py-4 flex items-start justify-between gap-4 bg-slate-50">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-bold text-slate-900">{inspectingSubmission.participantName}</h3>
                      <ZionBadge zion={inspectingSubmission.zion} />
                      <ReactionBar
                        targetType="score"
                        targetId={`${inspectingSubmission.participantId}::${inspectingSubmission.examId}`}
                        counts={reactions[`score:${inspectingSubmission.participantId}::${inspectingSubmission.examId}`]}
                        userVoted={myVotes[`score:${inspectingSubmission.participantId}::${inspectingSubmission.examId}`]}
                        singleVote
                        onReact={onReact}
                        compact
                      />
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {inspectingSubmission.examTitle} · Submitted {formatDateTime(inspectingSubmission.submittedAt)} ·
                      Duration {formatDuration(inspectingSubmission.durationSeconds)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingAnswers(false);
                      setEditError('');
                      setEditSavedMsg('');
                      setInspectingSubmission(null);
                    }}
                    className="rounded-lg p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <div className="p-6 overflow-y-auto space-y-4">
                  {editError && (
                    <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700">
                      {editError}
                    </div>
                  )}
                  {editSavedMsg && (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-800">
                      {editSavedMsg}
                    </div>
                  )}
                  {editingAnswers && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-950">
                      <strong>Edit Answers Mode:</strong> Click any option below to change the member&apos;s answer. Score &amp; Rank recalculate automatically when you click <strong>Save Changes</strong>.
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-3 text-center">
                    <div className="rounded-xl bg-indigo-50 p-3 border border-indigo-100">
                      <div className="text-[11px] font-medium text-indigo-700">
                        {editingAnswers ? 'New Score' : 'Score'}
                      </div>
                      <div className="text-xl font-extrabold text-indigo-950 font-mono-num">
                        {liveEditPreview ? liveEditPreview.score : inspectingSubmission.score}/
                        {liveEditPreview ? liveEditPreview.maxScore : inspectingSubmission.maxScore}
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 p-3 border border-slate-200">
                      <div className="text-[11px] font-medium text-slate-600">Percentage</div>
                      <div className="text-xl font-extrabold text-slate-900 font-mono-num">
                        {liveEditPreview ? liveEditPreview.percentage : inspectingSubmission.percentage}%
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 p-3 border border-slate-200">
                      <div className="text-[11px] font-medium text-slate-600">Correct</div>
                      <div className="text-xl font-extrabold text-slate-900 font-mono-num">
                        {liveEditPreview ? liveEditPreview.correctCount : inspectingSubmission.correctCount}/
                        {inspectingSubmission.totalQuestions}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-3">
                    {inspectingSubmission.details.map((d, idx) => {
                      const qPreview = liveEditPreview?.perQ[d.questionId];
                      const shownCorrect = qPreview ? qPreview.isCorrect : d.isCorrect;
                      const shownEarned = qPreview ? qPreview.pointsEarned : d.pointsEarned;
                      const shownSelected = qPreview ? qPreview.selected : d.selectedOptionIds;
                      const isMultiple = d.questionType === 'multiple' || d.correctOptionIds.length > 1;
                      return (
                        <div
                          key={d.questionId}
                          className={`rounded-xl border p-4 space-y-2 ${
                            qPreview?.changed ? 'border-amber-400 ring-1 ring-amber-200' : 'border-slate-200'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-start gap-2 text-sm font-semibold text-slate-900 flex-1 min-w-0">
                              {shownCorrect ? (
                                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                              ) : (
                                <XCircle className="h-4 w-4 text-red-500 shrink-0 mt-0.5" />
                              )}
                              <div className="min-w-0 flex-1">
                                <span className="mr-1.5">Q{idx + 1}.</span>
                                <RichContent html={d.questionText} className="inline-block align-top w-full" />
                                {editingAnswers && (
                                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                    {isMultiple && (
                                      <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700">
                                        Multiple choice
                                      </span>
                                    )}
                                    {qPreview?.changed && (
                                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                                        Changed
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                            <span className="shrink-0 font-mono-num text-xs font-bold text-slate-700">
                              +{shownEarned}/{d.maxPoints}
                            </span>
                          </div>
                          <div className="space-y-1 pl-6">
                            {d.options.map((opt) => {
                              const sel = shownSelected.includes(opt.id);
                              const rowCls = opt.isCorrect
                                ? sel
                                  ? 'bg-emerald-100 border-emerald-400 text-emerald-950 font-semibold'
                                  : 'bg-emerald-50 border-emerald-200 text-emerald-900 font-medium'
                                : sel
                                  ? 'bg-red-50 border-red-300 text-red-700 font-medium'
                                  : 'bg-white border-transparent text-slate-600';

                              if (editingAnswers) {
                                return (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() => toggleEditedOption(d.questionId, opt.id, isMultiple)}
                                    className={`w-full text-left rounded-lg border px-2.5 py-1.5 text-xs flex items-center justify-between gap-2 transition cursor-pointer hover:ring-2 hover:ring-indigo-300 ${
                                      sel ? 'ring-1 ring-indigo-500' : ''
                                    } ${rowCls}`}
                                  >
                                    <span className="flex items-center gap-2 min-w-0">
                                      <span
                                        className={`inline-flex h-4 w-4 shrink-0 items-center justify-center border text-[10px] font-bold ${
                                          isMultiple ? 'rounded' : 'rounded-full'
                                        } ${
                                          sel
                                            ? 'border-indigo-600 bg-indigo-600 text-white'
                                            : 'border-slate-300 bg-white text-transparent'
                                        }`}
                                      >
                                        ✓
                                      </span>
                                      <span className="leading-snug">{opt.text}</span>
                                    </span>
                                    <span className="text-[10px] font-semibold shrink-0">
                                      {sel && opt.isCorrect
                                        ? 'Selected ✓'
                                        : opt.isCorrect
                                          ? 'Correct'
                                          : sel
                                            ? 'Selected ✗'
                                            : ''}
                                    </span>
                                  </button>
                                );
                              }

                              return (
                                <div
                                  key={opt.id}
                                  className={`rounded border px-2.5 py-1 text-xs flex items-center justify-between ${rowCls}`}
                                >
                                  <span>{opt.text}</span>
                                  <span className="text-[10px] font-semibold">
                                    {sel && opt.isCorrect ? 'Selected ✓' : opt.isCorrect ? 'Correct' : sel ? 'Selected ✗' : ''}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="border-t border-slate-200 px-6 py-3 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                  {editingAnswers ? (
                    <>
                      <button
                        type="button"
                        disabled={savingAnswers}
                        onClick={() => {
                          setEditingAnswers(false);
                          setEditError('');
                        }}
                        className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={savingAnswers}
                        onClick={() => void handleSaveEditedAnswers()}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                      >
                        <Save className="h-3.5 w-3.5" />
                        {savingAnswers ? 'Saving...' : 'Save Changes'}
                      </button>
                    </>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center gap-2">
                        {isAdmin && (
                          <>
                            <button
                              type="button"
                              onClick={startEditingAnswers}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              Edit Answers
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmDeleteSub({
                                  sub: {
                                    id: inspectingSubmission.id,
                                    label: `${inspectingSubmission.participantName} — ${inspectingSubmission.examTitle || 'Exam'} (${inspectingSubmission.score}/${inspectingSubmission.maxScore})`,
                                  },
                                  permanent: false,
                                })
                              }
                              className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Delete Submission
                            </button>
                          </>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingAnswers(false);
                          setEditError('');
                          setEditSavedMsg('');
                          setInspectingSubmission(null);
                        }}
                        className="rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                      >
                        Close
                      </button>
                    </>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
      <ConfirmDeleteModal
        open={Boolean(confirmDeleteSub)}
        itemLabel="Submission"
        itemTitle={confirmDeleteSub?.sub.label || ''}
        permanent={Boolean(confirmDeleteSub?.permanent)}
        busy={trashBusy}
        onCancel={() => {
          if (!trashBusy) setConfirmDeleteSub(null);
        }}
        onConfirm={() => void handleConfirmDeleteSubmission()}
      />
    </div>
  );
}
