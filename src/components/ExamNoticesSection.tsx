import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Calendar,
  Check,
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
import type { Exam, ExamNotice, ZionGroup } from '../../shared/types';
import { api } from '../lib/api';
import { formatDateTime, getExamWindowState } from '../lib/format';
import { stripHtmlToText } from '../lib/richText';
import { ZionBadge } from './Badge';
import { RichContent } from './RichContent';
import { RichTextEditor } from './RichTextEditor';

interface ExamNoticesSectionProps {
  exams: Exam[];
  notices: ExamNotice[];
  zions: ZionGroup[];
  isAdmin: boolean;
  onRefresh: () => Promise<void>;
  onOpenExam?: (exam: Exam) => void;
  onOpenNotice?: (notice: ExamNotice) => void;
}

function formatCountdown(targetDateStr: string, nowMs: number): string | null {
  if (!targetDateStr) return null;
  const target = new Date(targetDateStr).getTime();
  if (Number.isNaN(target)) return null;
  const diff = target - nowMs;
  if (diff <= 0) return null;
  const totalMinutes = Math.floor(diff / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${Math.max(1, mins)}m`;
}

export function ExamNoticesSection({
  exams,
  notices,
  zions,
  isAdmin,
  onRefresh,
  onOpenExam,
  onOpenNotice,
}: ExamNoticesSectionProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [copiedNoticeId, setCopiedNoticeId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingNotice, setEditingNotice] = useState<ExamNotice | null>(null);

  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [examDateTime, setExamDateTime] = useState('');
  const [zion, setZion] = useState('ALL');
  const [priority, setPriority] = useState<'normal' | 'important'>('normal');
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  const upcomingExams = useMemo(
    () =>
      exams
        .filter((e) => e.status === 'published' && getExamWindowState(e, new Date(nowMs)) === 'upcoming')
        .sort((a, b) => a.startDateTime.localeCompare(b.startDateTime)),
    [exams, nowMs]
  );

  const visibleNotices = useMemo(
    () => (isAdmin ? notices : notices.filter((n) => n.active)),
    [notices, isAdmin]
  );

  function openCreate() {
    setEditingNotice(null);
    setTitle('');
    setMessage('');
    setExamDateTime('');
    setZion('ALL');
    setPriority('important');
    setActive(true);
    setError('');
    setModalOpen(true);
  }

  function openEdit(n: ExamNotice) {
    setEditingNotice(n);
    setTitle(n.title);
    setMessage(n.message || '');
    setExamDateTime(n.examDateTime || '');
    setZion(n.zion || 'ALL');
    setPriority(n.priority || 'normal');
    setActive(n.active);
    setError('');
    setModalOpen(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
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

  async function toggleNoticeActive(n: ExamNotice) {
    await api.updateNotice(n.id, { active: !n.active });
    await onRefresh();
  }

  async function handleDelete(n: ExamNotice) {
    if (!window.confirm(`Delete notice "${n.title}"?`)) return;
    await api.deleteNotice(n.id);
    await onRefresh();
  }

  function copyNoticeLink(n: ExamNotice) {
    const url = `${window.location.origin}/?notice=${encodeURIComponent(n.id)}`;
    navigator.clipboard?.writeText(url);
    setCopiedNoticeId(n.id);
    setTimeout(() => setCopiedNoticeId(null), 2000);
  }

  async function shareNoticeLink(n: ExamNotice) {
    const url = `${window.location.origin}/?notice=${encodeURIComponent(n.id)}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: n.title,
          text: stripHtmlToText(n.message || '') || n.title,
          url,
        });
        return;
      } catch {
        // fallback to copy
      }
    }
    copyNoticeLink(n);
  }

  const hasContent = upcomingExams.length > 0 || visibleNotices.length > 0;

  if (!isAdmin && !hasContent) {
    return null;
  }

  return (
    <div className="rounded-2xl border border-amber-200/80 bg-gradient-to-br from-amber-50/80 via-white to-indigo-50/40 p-4 shadow-xs space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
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

      {!hasContent ? (
        <div className="rounded-xl border border-dashed border-amber-200 bg-white/70 px-4 py-4 text-xs text-slate-500 flex items-center justify-between">
          <span>No upcoming exam notices yet.</span>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {/* Custom Admin Exam Notices */}
          {visibleNotices.map((n) => {
            const countdown = n.examDateTime ? formatCountdown(n.examDateTime, nowMs) : null;
            return (
              <div
                key={n.id}
                className={`rounded-xl border bg-white p-4 shadow-2xs space-y-2 transition ${
                  !n.active
                    ? 'opacity-60 border-slate-200'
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
                    {!n.active && (
                      <span className="rounded-md bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                        Hidden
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
                    className="text-left text-sm font-bold text-slate-900 hover:text-indigo-700 cursor-pointer"
                  >
                    {n.title}
                  </button>
                  {n.message && <RichContent html={n.message} className="text-xs text-slate-600 mt-1.5" />}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {n.examDateTime ? (
                    <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                      <Calendar className="h-3.5 w-3.5 text-amber-600" />
                      <span>{formatDateTime(n.examDateTime)}</span>
                    </div>
                  ) : (
                    <div />
                  )}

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

                    {isAdmin && (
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

          {/* Automatically Detected Upcoming Scheduled Exams */}
          {upcomingExams.map((exam) => {
            const countdown = formatCountdown(exam.startDateTime, nowMs);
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
                  <span className="font-mono-num font-semibold text-indigo-700">
                    {exam.questionCount ?? 0} Qs · {exam.totalPoints ?? 0} pts
                  </span>
                </div>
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

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Exam Date &amp; Time (Optional)
                </label>
                <input
                  type="datetime-local"
                  value={examDateTime}
                  onChange={(e) => setExamDateTime(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-medium"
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
                  {zions.map((z) => (
                    <option key={z.id} value={z.name}>
                      {z.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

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

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-slate-300 px-3.5 py-1.5 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-amber-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Saving...' : 'Save Notice'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
