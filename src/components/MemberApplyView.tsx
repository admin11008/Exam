import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  CheckCircle2,
  Clock,
  Lock,
  Sparkles,
  UserPlus,
} from 'lucide-react';
import type { Participant, ZionGroup } from '../../shared/types';
import { api } from '../lib/api';
import { ZionBadge } from './Badge';

interface MemberApplyViewProps {
  organizationName: string;
  zions: ZionGroup[];
  onDone: () => void;
  onApplied: () => Promise<void>;
}

export function MemberApplyView({ organizationName, zions, onDone, onApplied }: MemberApplyViewProps) {
  const [fullName, setFullName] = useState('');
  const [zion, setZion] = useState('');
  const [customZion, setCustomZion] = useState('');
  const [phone, setPhone] = useState('');
  const [previewId, setPreviewId] = useState<{ prefix: string; memberCode: string }>({
    prefix: '',
    memberCode: '',
  });
  const [loadingId, setLoadingId] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [submittedResult, setSubmittedResult] = useState<{
    participant: Participant;
    requireApproval: boolean;
  } | null>(null);

  const effectiveZion = zion === '__OTHER__' ? customZion.trim() || 'Other' : zion.trim();

  useEffect(() => {
    if (!effectiveZion) {
      setPreviewId({ prefix: '', memberCode: '' });
      return;
    }
    let active = true;
    setLoadingId(true);
    api
      .getNextMemberId(effectiveZion)
      .then((res) => {
        if (active) setPreviewId(res);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingId(false);
      });
    return () => {
      active = false;
    };
  }, [effectiveZion]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!fullName.trim()) {
      setError('Please enter your Full Name.');
      return;
    }
    if (!zion || !effectiveZion) {
      setError('Please select your Zion.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.applyAsMember({
        fullName: fullName.trim(),
        zion: effectiveZion,
        phone: phone.trim(),
      });
      setSubmittedResult(res);
      await onApplied();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit application');
    } finally {
      setSubmitting(false);
    }
  }

  function resetForAnother() {
    setSubmittedResult(null);
    setFullName('');
    setZion('');
    setCustomZion('');
    setPhone('');
    setPreviewId({ prefix: '', memberCode: '' });
    setError('');
  }

  return (
    <div className="max-w-xl mx-auto py-4 space-y-5">
      <button
        type="button"
        onClick={onDone}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to Exam Portal
      </button>

      {submittedResult ? (
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div
            className={`h-2 ${
              submittedResult.requireApproval ? 'bg-amber-400' : 'bg-emerald-500'
            }`}
          />
          <div className="p-6 sm:p-8 text-center space-y-4">
            <div
              className={`mx-auto flex h-14 w-14 items-center justify-center rounded-2xl ${
                submittedResult.requireApproval
                  ? 'bg-amber-50 text-amber-600'
                  : 'bg-emerald-50 text-emerald-600'
              }`}
            >
              {submittedResult.requireApproval ? (
                <Clock className="h-8 w-8" />
              ) : (
                <CheckCircle2 className="h-8 w-8" />
              )}
            </div>

            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                {organizationName}
              </span>
              <h2 className="text-xl font-extrabold text-slate-900 mt-1">
                {submittedResult.requireApproval
                  ? 'Member Application Submitted!'
                  : 'Registration Approved & Active!'}
              </h2>
              <p className="text-xs text-slate-600 mt-1.5">
                {submittedResult.requireApproval
                  ? 'Your registration is awaiting Admin approval. Once approved, your Full Name will appear in the Exam dropdown.'
                  : 'Your Full Name is now active and ready to select in the Exam dropdown.'}
              </p>
            </div>

            <div className="rounded-xl border border-indigo-100 bg-indigo-50/60 p-4 space-y-2 text-sm">
              <div className="text-xs text-indigo-700 font-semibold uppercase tracking-wider">
                System-Assigned Member ID
              </div>
              <div className="text-3xl font-extrabold text-indigo-900 font-mono-num">
                {submittedResult.participant.memberCode}
              </div>
              <div className="flex items-center justify-center gap-2 pt-1">
                <span className="font-bold text-slate-900">{submittedResult.participant.fullName}</span>
                <span>·</span>
                <ZionBadge zion={submittedResult.participant.zion} />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={resetForAnother}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Register Another Member
              </button>
              <button
                type="button"
                onClick={onDone}
                className="rounded-xl bg-indigo-600 px-5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
              >
                Go to Exams
              </button>
            </div>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="h-2 bg-gradient-to-r from-indigo-600 via-violet-600 to-emerald-500" />
          <div className="p-6 sm:p-8 space-y-5">
            <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
              <div className="rounded-xl bg-indigo-600 p-2.5 text-white shrink-0">
                <UserPlus className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-lg font-extrabold text-slate-900">Member Registration</h1>
                <p className="text-xs text-slate-500">{organizationName}</p>
              </div>
            </div>

            {error && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
                {error}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Full Name <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Enter your Full Name"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                autoFocus
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Zion <span className="text-red-500">*</span>
              </label>
              <select
                value={zion}
                onChange={(e) => {
                  setZion(e.target.value);
                  if (e.target.value !== '__OTHER__') setCustomZion('');
                }}
                className={`w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-medium focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 ${
                  !zion ? 'text-slate-400' : 'text-slate-900'
                }`}
              >
                <option value="">Select</option>
                {zions
                  .filter((z) => z.name.trim().toLowerCase() !== 'other')
                  .map((z) => (
                    <option key={z.id} value={z.name}>
                      {z.name}
                    </option>
                  ))}
                <option value="__OTHER__">Other</option>
              </select>
              {zion === '__OTHER__' && (
                <input
                  type="text"
                  value={customZion}
                  onChange={(e) => setCustomZion(e.target.value)}
                  placeholder="Enter your Zion / Place name (optional — defaults to Other)"
                  className="mt-2.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="flex items-center justify-between text-xs font-semibold text-slate-700 mb-1.5">
                  <span>Member ID</span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded">
                    <Sparkles className="h-2.5 w-2.5" />
                    Auto ({previewId.prefix || 'Z'})
                  </span>
                </label>
                <div className="relative">
                  <input
                    type="text"
                    readOnly
                    value={loadingId ? 'Generating...' : previewId.memberCode || 'Auto'}
                    className="w-full rounded-xl border border-indigo-200 bg-indigo-50/50 px-3.5 py-2.5 text-sm font-extrabold text-indigo-900 font-mono-num cursor-not-allowed focus:outline-none"
                  />
                  <Lock className="h-3.5 w-3.5 text-indigo-400 absolute right-3 top-1/2 -translate-y-1/2" />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Phone (Optional)
                </label>
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="98480..."
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-bold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
            >
              <BadgeCheck className="h-4 w-4" />
              {submitting ? 'Submitting Application...' : 'Submit Member Application'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
