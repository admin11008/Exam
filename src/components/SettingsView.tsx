import React, { useState } from 'react';
import { Check, KeyRound, Save, Settings } from 'lucide-react';
import type { AppSettings } from '../../shared/types';
import { api } from '../lib/api';

interface SettingsViewProps {
  settings: AppSettings;
  onUpdated: (s: AppSettings) => void;
}

export function SettingsView({ settings, onUpdated }: SettingsViewProps) {
  const [organizationName, setOrganizationName] = useState(settings.organizationName);
  const [defaultQuestionPoints, setDefaultQuestionPoints] = useState(settings.defaultQuestionPoints);
  const [adminPin, setAdminPin] = useState(settings.adminPin);
  const [requireMemberApproval, setRequireMemberApproval] = useState(settings.requireMemberApproval);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSaved(false);
    try {
      const res = await api.updateSettings({
        organizationName: organizationName.trim() || 'ZionExam Pro',
        defaultQuestionPoints: Math.max(1, Number(defaultQuestionPoints) || 5),
        adminPin: adminPin.trim(),
        requireMemberApproval,
      });
      onUpdated(res);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-2xl mx-auto">
      <form onSubmit={handleSave} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-5">
        <div className="flex items-center gap-2.5 border-b border-slate-100 pb-4">
          <div className="rounded-xl bg-indigo-50 p-2 text-indigo-600">
            <Settings className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">Platform Settings</h2>
            <p className="text-xs text-slate-500">Configure default quiz points, branding, and optional Admin PIN lock.</p>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Organization / Site Name</label>
          <input
            type="text"
            value={organizationName}
            onChange={(e) => setOrganizationName(e.target.value)}
            className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-indigo-500 focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            Global Default Points per Question (Default: 5)
          </label>
          <input
            type="number"
            min={1}
            max={1000}
            value={defaultQuestionPoints}
            onChange={(e) => setDefaultQuestionPoints(Math.max(1, Number(e.target.value) || 5))}
            className="w-36 rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-bold font-mono-num focus:border-indigo-500 focus:outline-none"
          />
          <p className="mt-1 text-xs text-slate-500">
            New exams automatically start with this point value per question (can still be customized per exam or per question).
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
            <KeyRound className="h-4 w-4 text-indigo-600" />
            Optional Admin PIN Lock
          </div>
          <input
            type="password"
            value={adminPin}
            onChange={(e) => setAdminPin(e.target.value)}
            placeholder="Leave blank for open access (or set a 4-digit PIN)"
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm focus:border-indigo-500 focus:outline-none"
          />
          <p className="text-xs text-slate-500">
            When a PIN is set, switching from Student Portal back to Admin Mode requires entering this PIN.
          </p>
        </div>

        <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-4 cursor-pointer">
          <input
            type="checkbox"
            checked={requireMemberApproval}
            onChange={(e) => setRequireMemberApproval(e.target.checked)}
            className="mt-0.5 rounded border-slate-300 text-indigo-600"
          />
          <div>
            <div className="text-xs font-bold text-slate-800">Require Admin Approval for Member Apply Link</div>
            <div className="text-xs text-slate-500 mt-0.5">
              When checked, members who register via the public apply link wait in Pending Applications until approved by Admin. Uncheck to auto-approve immediately.
            </div>
          </div>
        </label>

        <div className="flex items-center justify-end gap-3 pt-2">
          {saved && (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
              <Check className="h-4 w-4" />
              Settings saved!
            </span>
          )}
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
          >
            <Save className="h-4 w-4" />
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </form>
    </div>
  );
}
