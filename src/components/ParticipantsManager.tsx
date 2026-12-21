import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Building2,
  Check,
  CheckCheck,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  KeyRound,
  Link2,
  Lock,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { AppSettings, Management, Participant, UserAccount, ZionGroup } from '../../shared/types';
import { api } from '../lib/api';
import { ZionBadge } from './Badge';

interface ParticipantsManagerProps {
  participants: Participant[];
  zions: ZionGroup[];
  settings: AppSettings;
  managements?: Management[];
  activeManagementId?: string | null;
  isSuperAdmin?: boolean;
  onSettingsUpdated: (s: AppSettings) => void;
  onOpenApplyView: () => void;
  onRefresh: () => Promise<void>;
}

export function ParticipantsManager({
  participants,
  zions,
  settings,
  managements = [],
  activeManagementId = null,
  isSuperAdmin = false,
  onSettingsUpdated,
  onOpenApplyView,
  onRefresh,
}: ParticipantsManagerProps) {
  const [search, setSearch] = useState('');
  const [zionFilter, setZionFilter] = useState('ALL');
  const [showInactive, setShowInactive] = useState(true);

  // Add/Edit participant state
  const [fullName, setFullName] = useState('');
  const [zion, setZion] = useState('');
  const [customZion, setCustomZion] = useState('');
  const [autoCode, setAutoCode] = useState<{ prefix: string; memberCode: string }>({
    prefix: '',
    memberCode: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [copiedApplyLink, setCopiedApplyLink] = useState(false);

  // Editing row
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editZion, setEditZion] = useState('');
  const [editCode, setEditCode] = useState('');

  // Transfer member modal (Super Admin only)
  const [transferringParticipant, setTransferringParticipant] = useState<Participant | null>(null);
  const [transferTargetId, setTransferTargetId] = useState('');
  const [transferBusy, setTransferBusy] = useState(false);
  const [copiedJoinCode, setCopiedJoinCode] = useState(false);

  // Direct Link / Merge old member into a logged-in User account (Super Admin only)
  const [linkingParticipant, setLinkingParticipant] = useState<Participant | null>(null);
  const [allUsers, setAllUsers] = useState<UserAccount[]>([]);
  const [linkUserSearch, setLinkUserSearch] = useState('');
  const [selectedLinkUserId, setSelectedLinkUserId] = useState('');
  const [linkBusy, setLinkBusy] = useState(false);

  // Bulk import modal
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [bulkDefaultZion, setBulkDefaultZion] = useState(zions[0]?.name || 'Zion Central');

  // New Zion inline
  const [newZionName, setNewZionName] = useState('');

  const activeTargetZion = (zion === '__NEW__' ? customZion.trim() || 'Other' : zion).trim();

  useEffect(() => {
    if (!activeTargetZion) {
      setAutoCode({ prefix: '', memberCode: '' });
      return;
    }
    let active = true;
    api
      .getNextMemberId(activeTargetZion)
      .then((res) => {
        if (active) setAutoCode(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [activeTargetZion, participants]);

  const zionOptions = useMemo(() => {
    const names = new Set<string>(zions.map((z) => z.name));
    participants.forEach((p) => names.add(p.zion));
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [zions, participants]);

  const pendingApplications = useMemo(
    () => participants.filter((p) => p.approvalStatus === 'pending'),
    [participants]
  );

  const registeredParticipants = useMemo(
    () => participants.filter((p) => p.approvalStatus !== 'pending'),
    [participants]
  );

  const filteredParticipants = useMemo(() => {
    const q = search.trim().toLowerCase();
    return registeredParticipants.filter((p) => {
      if (!showInactive && !p.active) return false;
      if (zionFilter !== 'ALL' && p.zion !== zionFilter) return false;
      if (
        q &&
        !p.fullName.toLowerCase().includes(q) &&
        !p.zion.toLowerCase().includes(q) &&
        !(p.memberCode ?? '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [registeredParticipants, search, zionFilter, showInactive]);

  const applyLinkUrl = `${window.location.origin}/?apply=1`;

  function copyApplyLink() {
    navigator.clipboard?.writeText(applyLinkUrl);
    setCopiedApplyLink(true);
    setTimeout(() => setCopiedApplyLink(false), 2000);
  }

  async function toggleApprovalMode() {
    const updated = await api.updateSettings({
      requireMemberApproval: !settings.requireMemberApproval,
    });
    onSettingsUpdated(updated);
  }

  async function handleApprove(id: string) {
    await api.approveParticipant(id);
    setSuccessMsg('Member application approved and added to Exam Full Name dropdown!');
    await onRefresh();
  }

  async function handleReject(p: Participant) {
    if (!window.confirm(`Reject and remove application from "${p.fullName}"?`)) return;
    await api.rejectParticipant(p.id);
    await onRefresh();
  }

  async function handleApproveAll() {
    const res = await api.approveAllParticipants();
    setSuccessMsg(`Approved ${res.approvedCount} pending member application(s).`);
    await onRefresh();
  }

  async function handleAddParticipant(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    const chosenZion = (zion === '__NEW__' ? customZion.trim() || 'Other' : zion).trim();
    if (!fullName.trim()) {
      setError('Please enter Full Name');
      return;
    }
    if (!zion || !chosenZion) {
      setError('Please select a Zion');
      return;
    }

    setSubmitting(true);
    try {
      const created = await api.createParticipant({
        fullName: fullName.trim(),
        zion: chosenZion,
        memberCode: '',
        ...(activeManagementId ? { managementId: activeManagementId } : {}),
        active: true,
      });
      setFullName('');
      if (zion === '__NEW__') {
        setZion(chosenZion);
        setCustomZion('');
      }
      setSuccessMsg(`Added "${created.fullName}" with auto-assigned Member ID ${created.memberCode}!`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add participant');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleBulkImport() {
    setError('');
    setSuccessMsg('');
    const lines = bulkText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      setError('Paste at least one name to import');
      return;
    }
    const entries = lines.map((line) => {
      const parts = line.split(/[,\t|]/).map((s) => s.trim());
      return {
        fullName: parts[0] || '',
        zion: parts[1] || bulkDefaultZion,
        memberCode: parts[2] || '',
      };
    });
    setSubmitting(true);
    try {
      const res = await api.bulkCreateParticipants(entries, bulkDefaultZion);
      setBulkOpen(false);
      setBulkText('');
      setSuccessMsg(
        `Imported ${res.added.length} participant(s)${res.skipped.length ? `, skipped ${res.skipped.length} duplicate(s)` : ''}.`
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk import failed');
    } finally {
      setSubmitting(false);
    }
  }

  function startEdit(p: Participant) {
    setEditingId(p.id);
    setEditName(p.fullName);
    setEditZion(p.zion);
    setEditCode(p.memberCode || '');
  }

  async function saveEdit(id: string) {
    setError('');
    try {
      await api.updateParticipant(id, {
        fullName: editName.trim(),
        zion: editZion.trim(),
        memberCode: editCode.trim(),
      });
      setEditingId(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update participant');
    }
  }

  async function toggleActive(p: Participant) {
    await api.updateParticipant(p.id, { active: !p.active });
    await onRefresh();
  }

  async function removeParticipant(p: Participant) {
    if (!window.confirm(`Remove "${p.fullName}" and their submission history?`)) return;
    await api.deleteParticipant(p.id);
    await onRefresh();
  }

  async function handleAddZion(e: React.FormEvent) {
    e.preventDefault();
    if (!newZionName.trim()) return;
    setError('');
    try {
      await api.createZion({ name: newZionName.trim() });
      setNewZionName('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add Zion');
    }
  }

  async function handleDeleteZion(z: ZionGroup) {
    if (!window.confirm(`Delete Zion group "${z.name}" from suggestions?`)) return;
    await api.deleteZion(z.id);
    await onRefresh();
  }

  async function handleConfirmTransfer() {
    if (!transferringParticipant || !transferTargetId) return;
    setError('');
    setTransferBusy(true);
    try {
      const res = await api.transferParticipant(transferringParticipant.id, transferTargetId);
      setSuccessMsg(
        `Transferred "${res.participant.fullName}" (${res.movedSubmissions} submission(s) moved with zero data loss) to ${res.targetManagement.name}!`
      );
      setTransferringParticipant(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Transfer failed');
    } finally {
      setTransferBusy(false);
    }
  }

  async function openLinkUserModal(p: Participant) {
    setError('');
    setLinkingParticipant(p);
    setLinkUserSearch('');
    setSelectedLinkUserId('');
    try {
      const users = await api.getAllUsers();
      setAllUsers(users);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load signed-in users');
    }
  }

  async function handleConfirmLinkUser() {
    if (!linkingParticipant || !selectedLinkUserId) return;
    setError('');
    setLinkBusy(true);
    try {
      const res = await api.linkParticipantToUser(linkingParticipant.id, selectedLinkUserId);
      setSuccessMsg(
        `Merged "${res.oldName}" → "${res.newName}" (${res.totalSubmissions} total exam result(s) preserved with zero data loss)!`
      );
      setLinkingParticipant(null);
      setSelectedLinkUserId('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to link & merge member');
    } finally {
      setLinkBusy(false);
    }
  }

  const filteredLinkUsers = allUsers.filter((u) => {
    const q = linkUserSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      u.fullName.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.zion.toLowerCase().includes(q) ||
      u.branch.toLowerCase().includes(q)
    );
  });

  const activeMgmt = activeManagementId ? managements.find((m) => m.id === activeManagementId) || null : null;

  return (
    <div className="space-y-6">
      {activeMgmt && (
        <div className="rounded-2xl border border-indigo-200 bg-indigo-50/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="rounded-lg bg-indigo-600 p-1.5 text-white">
              <Building2 className="h-4 w-4" />
            </div>
            <div>
              <div className="text-xs font-bold text-indigo-950">Host Room: {activeMgmt.name}</div>
              <div className="text-[11px] text-indigo-800/80">
                Members shown here belong to this management only.
              </div>
            </div>
          </div>
          {activeMgmt.joinCode && (
            <div className="flex items-center gap-2 rounded-xl bg-white border border-indigo-200 px-3 py-1.5">
              <KeyRound className="h-3.5 w-3.5 text-indigo-600" />
              <span className="text-[11px] font-semibold text-slate-600">Join Code:</span>
              <span className="font-mono text-xs font-extrabold text-indigo-700">{activeMgmt.joinCode}</span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(activeMgmt.joinCode).catch(() => {});
                  setCopiedJoinCode(true);
                  setTimeout(() => setCopiedJoinCode(false), 1800);
                }}
                className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-700 hover:bg-indigo-100"
              >
                {copiedJoinCode ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copiedJoinCode ? 'Copied' : 'Copy'}
              </button>
            </div>
          )}
        </div>
      )}
      {/* Shareable Member Apply Link Card */}
      <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 rounded-lg bg-emerald-600 p-2 text-white shrink-0">
            <Link2 className="h-4 w-4" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-emerald-950">Member Apply Link</h3>
            <div className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-white px-2.5 py-1 text-xs font-mono text-slate-700">
              <span>{applyLinkUrl}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={toggleApprovalMode}
            className={`rounded-lg border px-3 py-2 text-xs font-semibold cursor-pointer transition ${
              settings.requireMemberApproval
                ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                : 'border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-100'
            }`}
            title="Toggle whether member applications require admin approval before appearing in exam dropdown"
          >
            {settings.requireMemberApproval ? 'Mode: Admin Approval Required' : 'Mode: Auto-Approve Members'}
          </button>

          <button
            type="button"
            onClick={copyApplyLink}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
          >
            {copiedApplyLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedApplyLink ? 'Copied Apply Link' : 'Copy Apply Link'}
          </button>

          <button
            type="button"
            onClick={onOpenApplyView}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 cursor-pointer"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Open Form
          </button>
        </div>
      </div>

      {/* Pending Applications Queue */}
      {pendingApplications.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-amber-700" />
              <h3 className="text-sm font-bold text-amber-950">
                Pending Member Applications ({pendingApplications.length})
              </h3>
            </div>
            <button
              type="button"
              onClick={handleApproveAll}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              Approve All ({pendingApplications.length})
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {pendingApplications.map((p) => (
              <div
                key={p.id}
                className="rounded-lg border border-amber-200 bg-white p-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm text-slate-900 truncate">{p.fullName}</span>
                    <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-bold text-indigo-700 font-mono-num">
                      {p.memberCode}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                    <ZionBadge zion={p.zion} />
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleApprove(p.id)}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                  >
                    <Check className="h-3.5 w-3.5" />
                    Approve
                  </button>
                  <button
                    type="button"
                    onClick={() => handleReject(p)}
                    className="rounded-lg border border-red-200 p-1.5 text-red-600 hover:bg-red-50 cursor-pointer"
                    title="Reject"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Toolbar */}
      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => setBulkOpen(true)}
          className="inline-flex items-center gap-2 rounded-lg border border-indigo-300 bg-white px-3.5 py-2 text-xs font-semibold text-indigo-700 shadow-xs hover:bg-indigo-50 cursor-pointer"
        >
          <Upload className="h-4 w-4" />
          Bulk Import Names
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700 flex items-center justify-between">
          <span>{error}</span>
          <button onClick={() => setError('')} className="text-red-500 hover:text-red-700 cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {successMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-700 flex items-center justify-between">
          <span>{successMsg}</span>
          <button onClick={() => setSuccessMsg('')} className="text-emerald-500 hover:text-emerald-700 cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column: Add Participant + Manage Zions */}
        <div className="space-y-6">
          <form onSubmit={handleAddParticipant} className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <UserPlus className="h-4 w-4 text-indigo-600" />
              <h3 className="text-sm font-semibold text-slate-900">Add Approved Participant</h3>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Full Name <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g., Grace Sharon"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Zion <span className="text-red-500">*</span>
              </label>
              <select
                value={zion}
                onChange={(e) => {
                  setZion(e.target.value);
                  if (e.target.value !== '__NEW__') setCustomZion('');
                }}
                className={`w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 ${
                  !zion ? 'text-slate-400' : 'text-slate-900'
                }`}
              >
                <option value="">Select</option>
                {zionOptions
                  .filter((z) => z.trim().toLowerCase() !== 'other')
                  .map((z) => (
                    <option key={z} value={z}>
                      {z}
                    </option>
                  ))}
                <option value="__NEW__">Other</option>
              </select>
              {zion === '__NEW__' && (
                <input
                  type="text"
                  value={customZion}
                  onChange={(e) => setCustomZion(e.target.value)}
                  placeholder="Enter Zion name (optional — defaults to Other)"
                  className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              )}
            </div>

            <div>
              <label className="flex items-center justify-between text-xs font-semibold text-slate-700 mb-1">
                <span>Member ID</span>
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded">
                  <Sparkles className="h-2.5 w-2.5" />
                  Auto ({autoCode.prefix || 'Z'})
                </span>
              </label>
              <div className="relative">
                <input
                  type="text"
                  readOnly
                  value={autoCode.memberCode || 'Auto'}
                  className="w-full rounded-lg border border-indigo-200 bg-indigo-50/50 px-3 py-2 text-sm font-bold text-indigo-900 font-mono-num cursor-not-allowed focus:outline-none"
                />
                <Lock className="h-3.5 w-3.5 text-indigo-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Add Participant Name
            </button>
          </form>

          {/* Zions Management */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <Building2 className="h-4 w-4 text-indigo-600" />
              <h3 className="text-sm font-semibold text-slate-900">Zion Centers / Groups</h3>
            </div>

            <form onSubmit={handleAddZion} className="flex gap-2">
              <input
                type="text"
                value={newZionName}
                onChange={(e) => setNewZionName(e.target.value)}
                placeholder="New Zion name..."
                className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
              >
                Add
              </button>
            </form>

            <div className="space-y-1.5 max-h-56 overflow-y-auto">
              {zions.map((z) => {
                const count = participants.filter((p) => p.zion === z.name).length;
                return (
                  <div key={z.id} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex h-5 min-w-5 items-center justify-center rounded bg-indigo-100 px-1 text-[10px] font-extrabold text-indigo-800 font-mono-num">
                        {z.codePrefix || z.name.charAt(0).toUpperCase()}
                      </span>
                      <span className="font-medium text-slate-800">{z.name}</span>
                      <span className="text-xs text-slate-500">({count})</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteZion(z)}
                      className="text-slate-400 hover:text-red-600 p-1 cursor-pointer"
                      title="Delete Zion"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right Column: Participant Directory */}
        <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden flex flex-col">
          <div className="border-b border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3 bg-slate-50/50">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-indigo-600" />
              <h3 className="text-sm font-semibold text-slate-900">
                Registered Names ({filteredParticipants.length} of {registeredParticipants.length})
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="h-4 w-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name, Zion, ID..."
                  className="rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none w-44 sm:w-52"
                />
              </div>

              <select
                value={zionFilter}
                onChange={(e) => setZionFilter(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
              >
                <option value="ALL">All Zions</option>
                {zionOptions.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>

              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showInactive}
                  onChange={(e) => setShowInactive(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600"
                />
                Show inactive
              </label>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500 whitespace-nowrap">
                  <th className="py-3 px-4">#</th>
                  <th className="py-3 px-4">Full Name (Dropdown Value)</th>
                  <th className="py-3 px-4">Zion</th>
                  <th className="py-3 px-4">Member ID</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredParticipants.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-500 text-sm">
                      No participants match your filter. Add participants on the left to populate the exam Full Name dropdown.
                    </td>
                  </tr>
                ) : (
                  filteredParticipants.map((p, idx) => {
                    const isEditing = editingId === p.id;
                    return (
                      <tr key={p.id} className={`hover:bg-slate-50/80 ${!p.active ? 'opacity-60 bg-slate-50/40' : ''}`}>
                        <td className="py-3 px-4 text-xs text-slate-400 font-mono-num">{idx + 1}</td>
                        <td className="py-3 px-4">
                          {isEditing ? (
                            <input
                              type="text"
                              value={editName}
                              onChange={(e) => setEditName(e.target.value)}
                              className="w-full rounded border border-indigo-400 px-2 py-1 text-sm"
                            />
                          ) : (
                            <span className="font-semibold text-slate-900">{p.fullName}</span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          {isEditing ? (
                            <input
                              type="text"
                              value={editZion}
                              onChange={(e) => setEditZion(e.target.value)}
                              className="w-full rounded border border-indigo-400 px-2 py-1 text-sm"
                            />
                          ) : (
                            <ZionBadge zion={p.zion} />
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600">
                          {isEditing ? (
                            <input
                              type="text"
                              value={editCode}
                              onChange={(e) => setEditCode(e.target.value)}
                              placeholder="Member ID"
                              className="w-24 rounded border border-indigo-400 px-1.5 py-1 text-xs"
                            />
                          ) : p.memberCode ? (
                            <div className="font-mono-num text-slate-700">{p.memberCode}</div>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <button
                            type="button"
                            onClick={() => toggleActive(p)}
                            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium cursor-pointer ${
                              p.active
                                ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/20'
                                : 'bg-slate-100 text-slate-600 ring-1 ring-slate-300'
                            }`}
                          >
                            <UserCheck className="h-3 w-3" />
                            {p.active ? 'Active' : 'Inactive'}
                          </button>
                        </td>
                        <td className="py-3 px-4 text-right">
                          {isEditing ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => saveEdit(p.id)}
                                className="rounded bg-emerald-600 p-1.5 text-white hover:bg-emerald-700 cursor-pointer"
                                title="Save"
                              >
                                <Check className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="rounded bg-slate-200 p-1.5 text-slate-700 hover:bg-slate-300 cursor-pointer"
                                title="Cancel"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1">
                              {isSuperAdmin && !p.userId && (
                                <button
                                  type="button"
                                  onClick={() => void openLinkUserModal(p)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100 cursor-pointer"
                                  title="Link & merge this old member's exam scores into a logged-in user account"
                                >
                                  <Link2 className="h-3.5 w-3.5" />
                                  Merge
                                </button>
                              )}
                              {p.userId && (
                                <span
                                  className="inline-flex items-center gap-1 rounded-full bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[10px] font-bold text-indigo-700"
                                  title="Linked to a logged-in user account"
                                >
                                  <Check className="h-3 w-3" />
                                  Linked
                                </span>
                              )}
                              {isSuperAdmin && managements.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTransferringParticipant(p);
                                    const other = managements.find((m) => m.id !== (p.managementId || 'mgmt-default'));
                                    setTransferTargetId(other?.id || managements[0]?.id || '');
                                  }}
                                  className="rounded p-1.5 text-indigo-600 hover:bg-indigo-50 cursor-pointer"
                                  title="Transfer to another management"
                                >
                                  <ArrowLeftRight className="h-4 w-4" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => startEdit(p)}
                                className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-indigo-600 cursor-pointer"
                                title="Edit"
                              >
                                <Edit3 className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => removeParticipant(p)}
                                className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                                title="Delete"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Link / Merge Old Member to Logged-in User Modal */}
      {linkingParticipant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 inline-flex items-center gap-2">
                <Link2 className="h-4 w-4 text-emerald-600" />
                Merge Old Member to Logged-in User
              </h3>
              <button
                type="button"
                onClick={() => setLinkingParticipant(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 leading-relaxed">
              Old name: <strong>{linkingParticipant.fullName}</strong> ({linkingParticipant.zion}
              {linkingParticipant.memberCode ? ` · ${linkingParticipant.memberCode}` : ''})
              <br />
              Select the logged-in Google / Gmail user below. <strong>All old exam results</strong> will merge into their
              account with <strong>zero data loss</strong>, and their current login name will replace the old name.
            </div>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                autoFocus
                value={linkUserSearch}
                onChange={(e) => setLinkUserSearch(e.target.value)}
                placeholder="Search signed-in user by name, email, Zion..."
                className="w-full rounded-xl border border-slate-300 pl-8 pr-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
              {allUsers.length === 0 ? (
                <div className="py-8 px-4 text-center text-xs text-slate-400">
                  No users have signed up / logged in with Google or Gmail yet. Once a member logs in, they will appear
                  here!
                </div>
              ) : filteredLinkUsers.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-400">No matching users found.</div>
              ) : (
                filteredLinkUsers.map((u) => {
                  const active = selectedLinkUserId === u.id;
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => setSelectedLinkUserId(u.id)}
                      className={`w-full px-3.5 py-2.5 text-left text-xs flex items-center justify-between gap-2 transition cursor-pointer ${
                        active ? 'bg-emerald-600 text-white' : 'hover:bg-emerald-50 text-slate-800'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-bold truncate">{u.fullName}</div>
                        <div className={`text-[11px] truncate ${active ? 'text-emerald-100' : 'text-slate-500'}`}>
                          {u.email}
                        </div>
                        <div className={`text-[10px] ${active ? 'text-emerald-100' : 'text-slate-500'}`}>
                          Zion: {u.zion || '—'} · Branch: {u.branch || '—'}
                        </div>
                      </div>
                      {u.participantId && (
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          Has profile
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setLinkingParticipant(null)}
                className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={linkBusy || !selectedLinkUserId}
                onClick={() => void handleConfirmLinkUser()}
                className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
              >
                {linkBusy ? 'Merging...' : 'Merge & Replace Name'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Transfer Member Modal */}
      {transferringParticipant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 inline-flex items-center gap-2">
                <ArrowLeftRight className="h-4 w-4 text-indigo-600" />
                Transfer Member
              </h3>
              <button
                type="button"
                onClick={() => setTransferringParticipant(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Transfer <strong>{transferringParticipant.fullName}</strong> to another management. All their exam scores,
              submissions, and stats will move automatically with <strong>zero data loss</strong>.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Target Management</label>
              <select
                value={transferTargetId}
                onChange={(e) => setTransferTargetId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold focus:border-indigo-500 focus:outline-none"
              >
                {managements
                  .filter((m) => m.id !== transferringParticipant.managementId)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setTransferringParticipant(null)}
                className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={transferBusy || !transferTargetId}
                onClick={handleConfirmTransfer}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {transferBusy ? 'Transferring...' : 'Transfer Now'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Import Modal */}
      {bulkOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Bulk Import Participants</h3>
              <button onClick={() => setBulkOpen(false)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Paste one participant per line. Supported format: <code className="bg-slate-100 px-1 py-0.5 rounded">Full Name, Zion, Member ID</code> (or just <code className="bg-slate-100 px-1 py-0.5 rounded">Full Name</code> to use the default Zion below).
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Default Zion (if omitted per line)</label>
              <select
                value={bulkDefaultZion}
                onChange={(e) => setBulkDefaultZion(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {zionOptions.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>
            </div>
            <textarea
              rows={7}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              placeholder={"Ruth Ananya, Zion Central, ZN-110\nCaleb Kiran, Zion Bethel\nDeborah Priya"}
              className="w-full rounded-lg border border-slate-300 p-3 text-sm font-mono focus:border-indigo-500 focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBulkOpen(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleBulkImport}
                disabled={submitting}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
              >
                Import Participants
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
