import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  Copy,
  HelpCircle,
  Lock,
  Plus,
  Save,
  Settings2,
  Sparkles,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import type { Exam, Participant, Question, QuestionOption, QuestionType, ZionGroup } from '../../shared/types';
import { api } from '../lib/api';
import { toLocalDateTimeInput } from '../lib/format';
import { stripHtmlToText } from '../lib/richText';
import { RichTextEditor } from './RichTextEditor';
import { RoyalDateTimePicker } from './RoyalDateTimePicker';

interface ExamBuilderProps {
  initialExam?: Exam | null;
  defaultQuestionPoints: number;
  participants: Participant[];
  zions: ZionGroup[];
  onRefreshParticipants: () => Promise<void>;
  onSaved: (exam: Exam) => void;
  onCancel: () => void;
}

function makeEmptyOption(text = '', isCorrect = false): QuestionOption {
  return { id: crypto.randomUUID(), text, isCorrect };
}

function makeEmptyQuestion(orderIndex: number, points: number): Question {
  return {
    id: crypto.randomUUID(),
    orderIndex,
    text: '',
    type: 'single',
    points,
    explanation: '',
    options: [
      makeEmptyOption('', true),
      makeEmptyOption('', false),
      makeEmptyOption('', false),
      makeEmptyOption('', false),
    ],
  };
}

export function ExamBuilder({
  initialExam,
  defaultQuestionPoints,
  participants,
  zions,
  onRefreshParticipants,
  onSaved,
  onCancel,
}: ExamBuilderProps) {
  const now = new Date();
  const defaultEnd = new Date(now.getTime() + 4 * 60 * 60 * 1000);

  const [title, setTitle] = useState(initialExam?.title || '');
  const [subtitle, setSubtitle] = useState(initialExam?.subtitle || '');
  const [note, setNote] = useState(
    initialExam?.note || 'All the Best! 🌟 Read every question carefully, give it your best, and stay confident. You can do it! 💪 God Bless You! 🙏👑'
  );
  const [startDateTime, setStartDateTime] = useState(initialExam?.startDateTime || toLocalDateTimeInput(now));
  const [endDateTime, setEndDateTime] = useState(initialExam?.endDateTime || toLocalDateTimeInput(defaultEnd));
  const [resultDateTime, setResultDateTime] = useState(initialExam?.resultDateTime || '');
  const [publishAt, setPublishAt] = useState(initialExam?.publishAt || '');
  const [defaultPoints, setDefaultPoints] = useState<number>(initialExam?.defaultPoints ?? defaultQuestionPoints ?? 5);

  const [timeLimitMinutes, setTimeLimitMinutes] = useState<string>(
    initialExam?.timeLimitMinutes != null ? String(initialExam.timeLimitMinutes) : ''
  );
  const [passingPercent, setPassingPercent] = useState<number>(initialExam?.passingPercent ?? 40);
  const [shuffleQuestions, setShuffleQuestions] = useState<boolean>(initialExam?.shuffleQuestions ?? false);
  const [shuffleOptions, setShuffleOptions] = useState<boolean>(initialExam?.shuffleOptions ?? false);
  const [allowRetake, setAllowRetake] = useState<boolean>(initialExam?.allowRetake ?? false);
  const [scorePolicy, setScorePolicy] = useState<'highest' | 'latest'>(initialExam?.scorePolicy ?? 'highest');
  const [showResultImmediately, setShowResultImmediately] = useState<boolean>(
    initialExam?.showResultImmediately ?? true
  );
  const [status, setStatus] = useState<'published' | 'draft'>(
    initialExam?.status === 'draft' ? 'draft' : 'published'
  );

  const [questions, setQuestions] = useState<Question[]>(() => {
    if (initialExam?.questions && initialExam.questions.length > 0) {
      return initialExam.questions;
    }
    return [makeEmptyQuestion(0, defaultQuestionPoints ?? 5)];
  });

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Quick-add participant modal inside builder (so admin can add names on the spot!)
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [qaName, setQaName] = useState('');
  const [qaZion, setQaZion] = useState(zions[0]?.name || 'Zion Central');
  const [qaError, setQaError] = useState('');

  const totalExamPoints = useMemo(() => questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0), [questions]);
  const activeParticipants = useMemo(() => participants.filter((p) => p.active), [participants]);

  function addQuestion() {
    setQuestions((prev) => [...prev, makeEmptyQuestion(prev.length, defaultPoints)]);
  }

  function applyDefaultPointsToAll() {
    setQuestions((prev) => prev.map((q) => ({ ...q, points: defaultPoints })));
  }

  function updateQuestion(qId: string, patch: Partial<Question>) {
    setQuestions((prev) => prev.map((q) => (q.id === qId ? { ...q, ...patch } : q)));
  }

  function changeQuestionType(qId: string, newType: QuestionType) {
    setQuestions((prev) =>
      prev.map((q) => {
        if (q.id !== qId) return q;
        if (newType === 'boolean') {
          return {
            ...q,
            type: 'boolean',
            options: [makeEmptyOption('True', true), makeEmptyOption('False', false)],
          };
        }
        if (newType === 'single') {
          // ensure at most 1 correct option
          let foundCorrect = false;
          const opts = q.options.map((o) => {
            if (o.isCorrect && !foundCorrect) {
              foundCorrect = true;
              return o;
            }
            return { ...o, isCorrect: false };
          });
          if (!foundCorrect && opts.length > 0) opts[0].isCorrect = true;
          return { ...q, type: 'single', options: opts };
        }
        return { ...q, type: newType };
      })
    );
  }

  function duplicateQuestion(q: Question) {
    const cloned: Question = {
      ...q,
      id: crypto.randomUUID(),
      options: q.options.map((o) => ({ ...o, id: crypto.randomUUID() })),
    };
    setQuestions((prev) => {
      const idx = prev.findIndex((item) => item.id === q.id);
      const next = [...prev];
      next.splice(idx + 1, 0, cloned);
      return next.map((item, i) => ({ ...item, orderIndex: i }));
    });
  }

  function moveQuestion(idx: number, dir: -1 | 1) {
    const target = idx + dir;
    if (target < 0 || target >= questions.length) return;
    setQuestions((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(target, 0, moved);
      return copy.map((item, i) => ({ ...item, orderIndex: i }));
    });
  }

  function removeQuestion(qId: string) {
    if (questions.length <= 1) return;
    setQuestions((prev) => prev.filter((q) => q.id !== qId).map((item, i) => ({ ...item, orderIndex: i })));
  }

  function addOption(qId: string) {
    setQuestions((prev) =>
      prev.map((q) => (q.id === qId ? { ...q, options: [...q.options, makeEmptyOption('', false)] } : q))
    );
  }

  function updateOptionText(qId: string, optId: string, text: string) {
    setQuestions((prev) =>
      prev.map((q) =>
        q.id === qId
          ? { ...q, options: q.options.map((o) => (o.id === optId ? { ...o, text } : o)) }
          : q
      )
    );
  }

  function toggleOptionCorrect(qId: string, optId: string) {
    setQuestions((prev) =>
      prev.map((q) => {
        if (q.id !== qId) return q;
        if (q.type === 'multiple') {
          return {
            ...q,
            options: q.options.map((o) => (o.id === optId ? { ...o, isCorrect: !o.isCorrect } : o)),
          };
        }
        return {
          ...q,
          options: q.options.map((o) => ({ ...o, isCorrect: o.id === optId })),
        };
      })
    );
  }

  function removeOption(qId: string, optId: string) {
    setQuestions((prev) =>
      prev.map((q) => {
        if (q.id !== qId || q.options.length <= 2) return q;
        const remaining = q.options.filter((o) => o.id !== optId);
        if (!remaining.some((o) => o.isCorrect) && remaining.length > 0) {
          remaining[0].isCorrect = true;
        }
        return { ...q, options: remaining };
      })
    );
  }

  async function handleQuickAddParticipant(e: React.FormEvent) {
    e.preventDefault();
    setQaError('');
    if (!qaName.trim() || !qaZion.trim()) {
      setQaError('Full Name and Zion are required');
      return;
    }
    try {
      await api.createParticipant({
        fullName: qaName.trim(),
        zion: qaZion.trim(),
        active: true,
      });
      setQaName('');
      setQuickAddOpen(false);
      await onRefreshParticipants();
    } catch (err) {
      setQaError(err instanceof Error ? err.message : 'Failed to add');
    }
  }

  async function handleSave(targetStatus?: 'published' | 'draft') {
    setError('');
    if (!title.trim()) {
      setError('Exam Title is required.');
      return;
    }
    if (!startDateTime || !endDateTime) {
      setError('Both Exam Start Date/Time and End Date/Time are required.');
      return;
    }
    if (new Date(endDateTime) <= new Date(startDateTime)) {
      setError('End Date and Time must be after Start Date and Time.');
      return;
    }

    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      const hasContent = Boolean(stripHtmlToText(q.text) || /<(img|video|iframe)\b/i.test(q.text));
      if (!hasContent) {
        setError(`Question ${i + 1} cannot be empty.`);
        return;
      }
      const nonEmptyOpts = q.options.filter((o) => o.text.trim().length > 0);
      if (nonEmptyOpts.length < 2) {
        setError(`Question ${i + 1} needs at least 2 options with text.`);
        return;
      }
      if (!nonEmptyOpts.some((o) => o.isCorrect)) {
        setError(`Question ${i + 1} must have at least one correct option selected.`);
        return;
      }
    }

    setSaving(true);
    try {
      const payload: Partial<Exam> = {
        title: title.trim(),
        subtitle: subtitle.trim(),
        note: note.trim(),
        startDateTime,
        endDateTime,
        resultDateTime: resultDateTime.trim(),
        publishAt: publishAt.trim(),
        defaultPoints: Math.max(1, Number(defaultPoints) || 5),
        timeLimitMinutes: timeLimitMinutes ? Math.max(1, Number(timeLimitMinutes)) : null,
        passingPercent: Math.min(100, Math.max(0, Number(passingPercent) || 0)),
        shuffleQuestions,
        shuffleOptions,
        allowRetake,
        scorePolicy,
        showResultImmediately,
        status: targetStatus ?? status,
        questions: questions.map((q, idx) => ({
          ...q,
          orderIndex: idx,
          points: Math.max(1, Number(q.points) || defaultPoints),
          options: q.options.filter((o) => o.text.trim().length > 0),
        })),
      };

      const saved = initialExam?.id
        ? await api.updateExam(initialExam.id, payload)
        : await api.createExam(payload);

      onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save exam');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="w-full lg:max-w-[1440px] mx-auto space-y-6 pb-24">
      {/* Top Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs sticky top-16 z-20">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              {initialExam?.id ? 'Edit Exam' : '+ New Exam Builder'}
            </h2>
            <p className="text-xs text-slate-500">
              {questions.length} Question{questions.length === 1 ? '' : 's'} ·{' '}
              <span className="font-semibold text-indigo-600 font-mono-num">{totalExamPoints} Total Points</span> · Default{' '}
              <span className="font-mono-num">{defaultPoints}</span> pts/question
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleSave('draft')}
            disabled={saving}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            Save Draft
          </button>
          <button
            type="button"
            onClick={() => handleSave('published')}
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
          >
            <Save className="h-4 w-4" />
            {saving ? 'Saving...' : initialExam?.id ? 'Update & Publish' : 'Publish Exam'}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 flex items-center justify-between">
          <span>{error}</span>
          <button onClick={() => setError('')} className="cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Exam Details Form Card */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        <div className="h-2 bg-gradient-to-r from-indigo-600 via-violet-600 to-emerald-500" />
        <div className="p-6 space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                Title <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Sunday Scripture & General Knowledge Quiz #5"
                className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-base font-semibold text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                SubTitle
              </label>
              <input
                type="text"
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                placeholder="e.g., Weekly Assessment Series — All Zions"
                className="w-full rounded-xl border border-slate-300 px-4 py-2 text-sm text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                Note :
              </label>
              <RichTextEditor
                value={note}
                onChange={setNote}
                placeholder="Instructions, photos, videos, links, or special note shown at the top of the exam..."
                minHeightClass="min-h-[110px]"
                variant="full"
              />
            </div>

            <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                  Exam Start Date and Time <span className="text-red-500">*</span>
                </label>
                <RoyalDateTimePicker
                  value={startDateTime}
                  onChange={setStartDateTime}
                  mode="datetime"
                  placeholder="Select Start Date & Time"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                  End Date and Time <span className="text-red-500">*</span>
                </label>
                <RoyalDateTimePicker
                  value={endDateTime}
                  onChange={setEndDateTime}
                  mode="datetime"
                  placeholder="Select End Date & Time"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Result Date and Time
                  </label>
                  <button
                    type="button"
                    onClick={() => setResultDateTime(resultDateTime ? '' : endDateTime)}
                    className="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                  >
                    {resultDateTime ? 'Clear (Instant)' : 'Use End Time'}
                  </button>
                </div>
                <RoyalDateTimePicker
                  value={resultDateTime}
                  onChange={setResultDateTime}
                  mode="datetime"
                  allowClear
                  placeholder="Instant (or pick release time)"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-semibold uppercase tracking-wider text-violet-700">
                    Auto-Publish From Draft
                  </label>
                  {publishAt && (
                    <button
                      type="button"
                      onClick={() => setPublishAt('')}
                      className="text-[11px] font-semibold text-violet-600 hover:text-violet-800 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <RoyalDateTimePicker
                  value={publishAt}
                  onChange={setPublishAt}
                  mode="datetime"
                  allowClear
                  placeholder="Show immediately (or schedule)"
                />
              </div>
            </div>
          </div>

          {/* Student Identity Fields Preview */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                <Lock className="h-3.5 w-3.5 text-indigo-600" />
                Participant Fields
              </div>
              <button
                type="button"
                onClick={() => setQuickAddOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-indigo-200 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 cursor-pointer"
              >
                <UserPlus className="h-3.5 w-3.5" />
                + Add Participant Name
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Full Name, :</label>
                <select
                  disabled
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-500 cursor-not-allowed"
                >
                  <option>Select ({activeParticipants.length} names)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Zion, :</label>
                <input
                  type="text"
                  disabled
                  value="Auto-filled"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-400 cursor-not-allowed"
                />
              </div>
            </div>
          </div>

          {/* Points & Advanced Quiz Settings */}
          <div className="rounded-xl border border-indigo-100 bg-indigo-50/40 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Settings2 className="h-4 w-4 text-indigo-600" />
                <span className="text-xs font-bold uppercase tracking-wider text-indigo-950">
                  Points & Advanced Quiz Settings
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-xs font-semibold text-slate-700">Default Points / Question:</label>
                <input
                  type="number"
                  min={1}
                  max={1000}
                  value={defaultPoints}
                  onChange={(e) => setDefaultPoints(Math.max(1, Number(e.target.value) || 5))}
                  className="w-20 rounded-lg border border-indigo-300 bg-white px-2.5 py-1 text-sm font-bold text-indigo-700 font-mono-num focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={applyDefaultPointsToAll}
                  className="rounded-lg border border-indigo-300 bg-white px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 cursor-pointer"
                >
                  Apply to All Questions
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 pt-1">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Timer (Minutes, optional)</label>
                <input
                  type="number"
                  min={1}
                  placeholder="No limit"
                  value={timeLimitMinutes}
                  onChange={(e) => setTimeLimitMinutes(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Pass Mark (%)</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={passingPercent}
                  onChange={(e) => setPassingPercent(Number(e.target.value) || 0)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Score Policy (if Retake)</label>
                <select
                  value={scorePolicy}
                  onChange={(e) => setScorePolicy(e.target.value as 'highest' | 'latest')}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                >
                  <option value="highest">Keep Highest Score</option>
                  <option value="latest">Keep Latest Score</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Exam Visibility</label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as 'published' | 'draft')}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                >
                  <option value="published">Published (Live Window)</option>
                  <option value="draft">Draft (Hidden)</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap gap-x-6 gap-y-2 pt-1 text-xs text-slate-700">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowRetake}
                  onChange={(e) => setAllowRetake(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600"
                />
                Allow Multiple Attempts (Retake)
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={shuffleQuestions}
                  onChange={(e) => setShuffleQuestions(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600"
                />
                Shuffle Question Order
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={shuffleOptions}
                  onChange={(e) => setShuffleOptions(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600"
                />
                Shuffle Options
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showResultImmediately}
                  onChange={(e) => setShowResultImmediately(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600"
                />
                Show Instant Score & Answer Key on Submit
              </label>
            </div>
          </div>
        </div>
      </div>

      {/* Unlimited Questions Builder */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold uppercase tracking-wider text-slate-600 flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-indigo-600" />
            Questions ({questions.length}) — Unlimited
          </h3>
          <button
            type="button"
            onClick={addQuestion}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-50 border border-indigo-200 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Add Question
          </button>
        </div>

        {questions.map((q, qIdx) => (
          <div key={q.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4 transition hover:border-indigo-200">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-xs font-bold text-white font-mono-num">
                  Q{qIdx + 1}
                </span>
                <select
                  value={q.type}
                  onChange={(e) => changeQuestionType(q.id, e.target.value as QuestionType)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
                >
                  <option value="single">Single Choice (MCQ)</option>
                  <option value="multiple">Multiple Select (Checkboxes)</option>
                  <option value="boolean">True / False</option>
                </select>
              </div>

              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1">
                  <span className="text-xs font-medium text-slate-500">Points:</span>
                  <input
                    type="number"
                    min={1}
                    max={1000}
                    value={q.points}
                    onChange={(e) => updateQuestion(q.id, { points: Math.max(1, Number(e.target.value) || 5) })}
                    className="w-14 bg-transparent text-xs font-bold text-indigo-700 font-mono-num focus:outline-none text-right"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => moveQuestion(qIdx, -1)}
                  disabled={qIdx === 0}
                  className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30 cursor-pointer"
                  title="Move Up"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => moveQuestion(qIdx, 1)}
                  disabled={qIdx === questions.length - 1}
                  className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30 cursor-pointer"
                  title="Move Down"
                >
                  <ArrowDown className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => duplicateQuestion(q)}
                  className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-indigo-600 cursor-pointer"
                  title="Duplicate Question"
                >
                  <Copy className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => removeQuestion(q.id)}
                  disabled={questions.length <= 1}
                  className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30 cursor-pointer"
                  title="Delete Question"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div>
              <RichTextEditor
                value={q.text}
                onChange={(html) => updateQuestion(q.id, { text: html })}
                placeholder={`Enter Question ${qIdx + 1} (supports text formatting, photos, videos, and embedded links)...`}
                minHeightClass="min-h-[82px]"
                variant="compact"
              />
            </div>

            {/* Options List (Unlimited) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>
                  Options ({q.type === 'multiple' ? 'check all correct answers' : 'select the correct answer'})
                </span>
              </div>
              {q.options.map((opt, optIdx) => (
                <div key={opt.id} className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => toggleOptionCorrect(q.id, opt.id)}
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition cursor-pointer ${
                      opt.isCorrect
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-slate-300 bg-white text-slate-300 hover:border-emerald-400'
                    }`}
                    title={opt.isCorrect ? 'Marked as correct answer' : 'Mark as correct answer'}
                  >
                    <CheckCircle2 className="h-4 w-4" />
                  </button>
                  <input
                    type="text"
                    value={opt.text}
                    onChange={(e) => updateOptionText(q.id, opt.id, e.target.value)}
                    disabled={q.type === 'boolean'}
                    placeholder={`Option ${String.fromCharCode(65 + optIdx)}`}
                    className={`flex-1 rounded-lg border px-3 py-2 text-sm focus:outline-none ${
                      opt.isCorrect
                        ? 'border-emerald-300 bg-emerald-50/50 font-medium text-emerald-950 focus:border-emerald-500'
                        : 'border-slate-300 bg-white focus:border-indigo-500'
                    }`}
                  />
                  {q.type !== 'boolean' && (
                    <button
                      type="button"
                      onClick={() => removeOption(q.id, opt.id)}
                      disabled={q.options.length <= 2}
                      className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30 cursor-pointer"
                      title="Remove option"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}

              {q.type !== 'boolean' && (
                <button
                  type="button"
                  onClick={() => addOption(q.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:border-indigo-400 hover:text-indigo-700 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Option
                </button>
              )}
            </div>

            {/* Optional Explanation */}
            <div className="pt-1">
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500 mb-1">
                <HelpCircle className="h-3.5 w-3.5" />
                Answer Explanation (Optional — shown after submission)
              </div>
              <RichTextEditor
                value={q.explanation || ''}
                onChange={(html) => updateQuestion(q.id, { explanation: html })}
                placeholder="Brief explanation, photo, video, or reference link for the correct answer..."
                minHeightClass="min-h-[64px]"
                variant="compact"
              />
            </div>
          </div>
        ))}

        {/* Bottom Unlimited + Add Question & Submit/Save Bar */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 rounded-2xl border-2 border-dashed border-indigo-200 bg-indigo-50/30 p-5">
          <button
            type="button"
            onClick={addQuestion}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-white border border-indigo-300 px-5 py-2.5 text-sm font-semibold text-indigo-700 shadow-xs hover:bg-indigo-50 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Add Another Question (Unlimited +)
          </button>

          <div className="flex items-center gap-3 w-full sm:w-auto justify-end">
            <span className="text-xs text-slate-500">
              {questions.length} Qs · <strong className="text-slate-800">{totalExamPoints} pts</strong>
            </span>
            <button
              type="button"
              onClick={() => handleSave('published')}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
            >
              <Save className="h-4 w-4" />
              {saving ? 'Saving...' : 'Publish Exam'}
            </button>
          </div>
        </div>
      </div>

      {/* Quick Add Participant Modal */}
      {quickAddOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <form onSubmit={handleQuickAddParticipant} className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Quick Add Participant Name</h3>
              <button type="button" onClick={() => setQuickAddOpen(false)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            {qaError && <p className="text-xs text-red-600 bg-red-50 p-2 rounded-lg">{qaError}</p>}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                value={qaName}
                onChange={(e) => setQaName(e.target.value)}
                placeholder="Enter Full Name"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                autoFocus
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Zion</label>
              <input
                type="text"
                list="zion-suggestions"
                value={qaZion}
                onChange={(e) => setQaZion(e.target.value)}
                placeholder="Zion name"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <datalist id="zion-suggestions">
                {zions.map((z) => (
                  <option key={z.id} value={z.name} />
                ))}
              </datalist>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setQuickAddOpen(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 cursor-pointer"
              >
                Add to Approved List
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
