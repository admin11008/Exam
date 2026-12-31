import React, { useState } from 'react';
import { Bell, Check, Database, Eye, EyeOff, KeyRound, Save, Settings, Upload } from 'lucide-react';
import type { AppSettings, Exam, ExamNotice } from '../../shared/types';
import { api } from '../lib/api';
import { NotificationCentre } from './NotificationCentre';

interface SettingsViewProps {
  settings: AppSettings;
  onUpdated: (s: AppSettings) => void;
  notices?: ExamNotice[];
  exams?: Exam[];
  onRefreshData?: () => void | Promise<void>;
}

export function SettingsView({
  settings,
  onUpdated,
  notices = [],
  exams = [],
  onRefreshData = () => {},
}: SettingsViewProps) {
  const [subTab, setSubTab] = useState<'general' | 'notifications'>('notifications');
  const [organizationName, setOrganizationName] = useState(settings.organizationName);
  const [defaultQuestionPoints, setDefaultQuestionPoints] = useState(settings.defaultQuestionPoints);
  const [adminUsername, setAdminUsername] = useState(settings.adminUsername || 'surya11008');
  const [newPassword, setNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [requireMemberApproval, setRequireMemberApproval] = useState(settings.requireMemberApproval);
  const [googleClientId, setGoogleClientId] = useState(settings.googleClientId || '');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [importing, setImporting] = useState(false);
  const [importStatus, setImportStatus] = useState('');
  const [deduping, setDeduping] = useState(false);
  const [dedupStatus, setDedupStatus] = useState('');

  async function handleDeduplicateAccounts() {
    setError('');
    setDedupStatus('Scanning duplicate email accounts...');
    setDeduping(true);
    try {
      const res = await api.deduplicateAccountsByEmail();
      if (res.mergedEmails.length === 0) {
        setDedupStatus('No duplicate email accounts found — all accounts are clean!');
      } else {
        setDedupStatus(
          `Cleaned ${res.mergedEmails.length} duplicate email(s): removed ${res.removedParticipants} duplicate member(s), ${res.removedUsers} duplicate user(s), moved ${res.movedSubmissions} submission(s). Emails: ${res.mergedEmails.join(', ')}`
        );
      }
      await onRefreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to deduplicate accounts');
      setDedupStatus('');
    } finally {
      setDeduping(false);
    }
  }

  async function handleImportBackup(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    if (!file.name.toLowerCase().endsWith('.json')) {
      setError('Invalid file type. Only .json backup files are allowed.');
      e.target.value = '';
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('Backup file exceeds the 10 MB safety limit.');
      e.target.value = '';
      return;
    }
    setImportStatus('Reading backup file...');
    setImporting(true);
    try {
      const text = await file.text();
      const parsedRaw = JSON.parse(text) as unknown;
      if (!parsedRaw || typeof parsedRaw !== 'object' || Array.isArray(parsedRaw)) {
        throw new Error('Invalid backup JSON structure.');
      }
      const parsed = parsedRaw as Record<string, unknown>;
      const res = await api.importBackupJson(parsed, (written, total) => {
        setImportStatus(`Importing ${written}/${total} records into Firestore...`);
      });
      setImportStatus(`Import complete! Restored ${res.totalWritten} records (${Object.entries(res.counts).map(([k, v]) => `${k}: ${v}`).join(', ')}).`);
      await onRefreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import backup JSON');
      setImportStatus('');
    } finally {
      setImporting(false);
      e.target.value = '';
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!adminUsername.trim()) {
      setError('Admin ID cannot be empty.');
      return;
    }
    setSaving(true);
    setSaved(false);
    try {
      const res = await api.updateSettings({
        organizationName: organizationName.trim() || 'Exam',
        defaultQuestionPoints: Math.max(1, Number(defaultQuestionPoints) || 5),
        adminUsername: adminUsername.trim(),
        ...(newPassword ? { adminPassword: newPassword } : {}),
        requireMemberApproval,
        googleClientId: googleClientId.trim(),
      });
      onUpdated(res);
      setNewPassword('');
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="w-full lg:max-w-5xl mx-auto space-y-4">
      <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-2xs">
        <button
          type="button"
          onClick={() => setSubTab('notifications')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold cursor-pointer transition ${
            subTab === 'notifications'
              ? 'bg-indigo-600 text-white shadow-2xs'
              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          }`}
        >
          <Bell className="h-3.5 w-3.5" />
          Notification Centre
        </button>
        <button
          type="button"
          onClick={() => setSubTab('general')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold cursor-pointer transition ${
            subTab === 'general'
              ? 'bg-indigo-600 text-white shadow-2xs'
              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          }`}
        >
          <Settings className="h-3.5 w-3.5" />
          Platform Settings
        </button>
      </div>

      {subTab === 'notifications' ? (
        <NotificationCentre notices={notices} exams={exams} onRefreshData={onRefreshData} />
      ) : (
      <form onSubmit={handleSave} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-5">
        <div className="flex items-center gap-2.5 border-b border-slate-100 pb-4">
          <div className="rounded-xl bg-indigo-50 p-2 text-indigo-600">
            <Settings className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">Platform Settings</h2>
            <p className="text-xs text-slate-500">Configure site name, default points, and Admin credentials.</p>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
            {error}
          </div>
        )}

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
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            Google OAuth Client ID (for Continue with Google)
          </label>
          <input
            type="text"
            value={googleClientId}
            onChange={(e) => setGoogleClientId(e.target.value)}
            placeholder="xxxx.apps.googleusercontent.com (optional)"
            className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-xs font-mono focus:border-indigo-500 focus:outline-none"
          />
          <p className="mt-1 text-[11px] text-slate-500">
            Paste your Google Cloud Web OAuth Client ID here to activate Continue with Google on the Sign Up / Login screen.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
            <KeyRound className="h-4 w-4 text-indigo-600" />
            Admin Login Credentials
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Admin ID</label>
              <input
                type="text"
                value={adminUsername}
                onChange={(e) => setAdminUsername(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">New Password (Optional)</label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Leave blank to keep current"
                  className="w-full rounded-xl border border-slate-300 bg-white pl-3.5 pr-9 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>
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
              When checked, members who register via the apply link wait in Pending Applications until approved by Admin.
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

        {/* Admin Data Migration / Restore */}
        <div className="border-t border-slate-100 pt-5 space-y-3">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-indigo-600" />
            <h3 className="text-sm font-bold text-slate-900">Import / Restore Full Backup (.json)</h3>
          </div>
          <p className="text-xs text-slate-500">
            Upload a full JSON backup to import all exams, questions, notices, members, users, managements, submissions, and reactions into Cloud Firestore without data loss.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100 cursor-pointer">
              <Upload className="h-3.5 w-3.5" />
              <span>{importing ? 'Importing...' : 'Import Backup JSON'}</span>
              <input
                type="file"
                accept=".json,application/json"
                disabled={importing}
                onChange={handleImportBackup}
                className="hidden"
              />
            </label>
            <button
              type="button"
              disabled={deduping}
              onClick={() => void handleDeduplicateAccounts()}
              className="inline-flex items-center gap-2 rounded-xl border border-indigo-300 bg-indigo-50 px-4 py-2 text-xs font-bold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50 cursor-pointer"
            >
              <Database className="h-3.5 w-3.5" />
              <span>{deduping ? 'Cleaning Duplicates...' : 'Merge Duplicate Emails'}</span>
            </button>
            {importStatus && (
              <span className="text-xs font-semibold text-emerald-700">{importStatus}</span>
            )}
            {dedupStatus && (
              <span className="text-xs font-semibold text-emerald-700">{dedupStatus}</span>
            )}
          </div>
        </div>
      </form>
      )}
    </div>
  );
}
