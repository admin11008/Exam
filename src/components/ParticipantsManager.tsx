import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowUpDown,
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
import { OG_WORKER_URL } from '../lib/ogShare';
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
  const [sortBy, setSortBy] = useState<
    'joined_desc' | 'joined_asc' | 'name_asc' | 'name_desc' | 'marks_desc' | 'marks_asc' | 'id_asc' | 'zion_asc'
  >('joined_desc');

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

  // Multi-select bulk transfer (Super Admin only)
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkTargetMgmtId, setBulkTargetMgmtId] = useState('');
  const [bulkTransferBusy, setBulkTransferBusy] = useState(false);

  useEffect(() => {
    if (managements.length > 0 && !bulkTargetMgmtId) {
      const other = activeManagementId
        ? managements.find((m) => m.id !== activeManagementId)
        : managements[0];
      setBulkTargetMgmtId(other?.id || managements[0].id);
    }
  }, [managements, activeManagementId, bulkTargetMgmtId]);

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

  // Only show joined/linked user accounts in the Participants tab.
  // Unlinked Old Status records stay safely untouched in the DB & Managements → Old Status for copying marks.
  const linkedParticipants = useMemo(
    () => participants.filter((p) => Boolean(p.userId && p.userId.trim())),
    [participants]
  );

  const zionOptions = useMemo(() => {
    const names = new Set<string>();
    linkedParticipants.forEach((p) => {
      if (p.zion && p.zion.trim()) names.add(p.zion.trim());
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [linkedParticipants]);

  useEffect(() => {
    if (zionFilter !== 'ALL' && !zionOptions.includes(zionFilter)) {
      setZionFilter('ALL');
    }
  }, [zionFilter, zionOptions]);

  const pendingApplications = useMemo(
    () => participants.filter((p) => p.approvalStatus === 'pending'),
    [participants]
  );

  const registeredParticipants = useMemo(
    () => linkedParticipants.filter((p) => p.approvalStatus !== 'pending'),
    [linkedParticipants]
  );

  const filteredParticipants = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = registeredParticipants.filter((p) => {
      if (!showInactive && !p.active) return false;
      if (zionFilter !== 'ALL' && p.zion !== zionFilter) return false;
      if (
        q &&
        !p.fullName.toLowerCase().includes(q) &&
        !p.zion.toLowerCase().includes(q) &&
        !(p.memberCode ?? '').toLowerCase().includes(q) &&
        !(p.email ?? '').toLowerCase().includes(q) &&
        !(p.phone ?? '').toLowerCase().includes(q) &&
        !(p.branch ?? '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
    const sorted = [...list];
    sorted.sort((a, b) => {
      switch (sortBy) {
        case 'joined_desc':
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        case 'joined_asc':
          return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        case 'name_asc':
          return a.fullName.localeCompare(b.fullName, undefined, { sensitivity: 'base' });
        case 'name_desc':
          return b.fullName.localeCompare(a.fullName, undefined, { sensitivity: 'base' });
        case 'marks_desc':
          return (b.totalScore ?? 0) - (a.totalScore ?? 0) || a.fullName.localeCompare(b.fullName);
        case 'marks_asc':
          return (a.totalScore ?? 0) - (b.totalScore ?? 0) || a.fullName.localeCompare(b.fullName);
        case 'id_asc':
          return (a.memberCode || '').localeCompare(b.memberCode || '', undefined, { numeric: true });
        case 'zion_asc':
          return a.zion.localeCompare(b.zion) || a.fullName.localeCompare(b.fullName);
        default:
          return 0;
      }
    });
    return sorted;
  }, [registeredParticipants, search, zionFilter, showInactive, sortBy]);

  function formatJoinedParts(iso: string): { date: string; time: string } {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return { date: '—', time: '' };
    return {
      date: d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
      time: d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }),
    };
  }

  const applyLinkUrl = `${OG_WORKER_URL}/apply`;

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

  const allVisibleSelected =
    filteredParticipants.length > 0 &&
    filteredParticipants.every((p) => selectedIds.includes(p.id));

  function toggleSelectAllVisible() {
    if (allVisibleSelected) {
      const visibleSet = new Set(filteredParticipants.map((p) => p.id));
      setSelectedIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      const merged = new Set([...selectedIds, ...filteredParticipants.map((p) => p.id)]);
      setSelectedIds(Array.from(merged));
    }
  }

  function toggleSelectOne(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleBulkTransfer() {
    if (selectedIds.length === 0 || !bulkTargetMgmtId) return;
    setError('');
    setSuccessMsg('');
    setBulkTransferBusy(true);
    try {
      const res = await api.transferParticipantsBulk(selectedIds, bulkTargetMgmtId);
      setSuccessMsg(
        `Transferred ${res.movedMembers} member(s) & ${res.movedSubmissions} exam submission(s) to ${res.targetManagement.name} with zero data loss!`
      );
      setSelectedIds([]);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk transfer failed');
    } finally {
      setBulkTransferBusy(false);
    }
  }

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

      <div className="grid grid-cols-1 gap-6">
        {/* Participant Directory (Full Width) */}
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden flex flex-col">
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
                  placeholder="Search name, email, phone, Zion, branch, ID..."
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

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                aria-label="Sort participants"
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none cursor-pointer"
              >
                <option value="joined_desc">Sort: Newest Joined</option>
                <option value="joined_asc">Sort: Oldest Joined</option>
                <option value="name_asc">Sort: Name (A–Z)</option>
                <option value="name_desc">Sort: Name (Z–A)</option>
                <option value="marks_desc">Sort: Marks (High–Low)</option>
                <option value="marks_asc">Sort: Marks (Low–High)</option>
                <option value="id_asc">Sort: Member ID</option>
                <option value="zion_asc">Sort: Zion</option>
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

          {isSuperAdmin && managements.length > 1 && selectedIds.length > 0 && (
            <div className="border-b border-indigo-200 bg-indigo-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center gap-2 text-xs font-bold text-indigo-950">
                <ArrowLeftRight className="h-4 w-4 text-indigo-600" />
                <span>{selectedIds.length} member(s) selected</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={bulkTargetMgmtId}
                  onChange={(e) => setBulkTargetMgmtId(e.target.value)}
                  className="rounded-lg border border-indigo-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-800 focus:border-indigo-500 focus:outline-none"
                >
                  {managements.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={bulkTransferBusy || !bulkTargetMgmtId}
                  onClick={() => void handleBulkTransfer()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
                >
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                  {bulkTransferBusy ? 'Transferring...' : 'Transfer Selected'}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="min-w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500 whitespace-nowrap">
                  {isSuperAdmin && managements.length > 1 && (
                    <th className="py-3 px-3 w-9">
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAllVisible}
                        aria-label="Select all visible members"
                        className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                      />
                    </th>
                  )}
                  <th className="py-3 px-4">#</th>
                  <th className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => setSortBy(sortBy === 'name_asc' ? 'name_desc' : 'name_asc')}
                      className="inline-flex items-center gap-1 hover:text-indigo-600 cursor-pointer uppercase"
                    >
                      Full Name (Dropdown Value)
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => setSortBy('zion_asc')}
                      className="inline-flex items-center gap-1 hover:text-indigo-600 cursor-pointer uppercase"
                    >
                      Zion
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4">Branch</th>
                  <th className="py-3 px-4">Contact (Email / Phone)</th>
                  <th className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => setSortBy('id_asc')}
                      className="inline-flex items-center gap-1 hover:text-indigo-600 cursor-pointer uppercase"
                    >
                      Member ID
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => setSortBy(sortBy === 'joined_desc' ? 'joined_asc' : 'joined_desc')}
                      className="inline-flex items-center gap-1 hover:text-indigo-600 cursor-pointer uppercase"
                    >
                      Joined
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredParticipants.length === 0 ? (
                  <tr>
                    <td colSpan={isSuperAdmin && managements.length > 1 ? 10 : 9} className="py-12 text-center text-slate-500 text-sm">
                      No joined members match your filter. Old Status records &amp; marks are safely kept in <strong>Managements → Old Status</strong> to copy when new members join.
                    </td>
                  </tr>
                ) : (
                  filteredParticipants.map((p, idx) => {
                    const isEditing = editingId === p.id;
                    return (
                      <tr
                        key={p.id}
                        className={`hover:bg-slate-50/80 ${
                          selectedIds.includes(p.id)
                            ? 'bg-indigo-50/60'
                            : !p.active
                              ? 'opacity-60 bg-slate-50/40'
                              : ''
                        }`}
                      >
                        {isSuperAdmin && managements.length > 1 && (
                          <td className="py-3 px-3">
                            <input
                              type="checkbox"
                              checked={selectedIds.includes(p.id)}
                              onChange={() => toggleSelectOne(p.id)}
                              aria-label={`Select ${p.fullName}`}
                              className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                            />
                          </td>
                        )}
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
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-slate-900">{p.fullName}</span>
                              {(p.submissionCount ?? 0) > 0 ? (
                                <span
                                  className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-700 ring-1 ring-indigo-200 font-mono-num whitespace-nowrap"
                                  title={`${p.submissionCount} exam(s) submitted`}
                                >
                                  {p.totalScore ?? 0}/{p.maxScore ?? 0}
                                  <span className="text-[10px] font-medium text-indigo-500">
                                    ({p.submissionCount})
                                  </span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-400 font-mono-num whitespace-nowrap">
                                  0 marks
                                </span>
                              )}
                            </div>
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
                        <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                          {p.branch?.trim() ? (
                            <span>{p.branch}</span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600">
                          {p.email || p.phone ? (
                            <div className="space-y-0.5 leading-tight">
                              {p.email && (
                                <div className="flex items-center gap-1.5 text-slate-700 font-medium">
                                  <span className="truncate max-w-[200px]" title={p.email}>{p.email}</span>
                                  {p.hasGoogle && (
                                    <span className="shrink-0 rounded bg-sky-50 border border-sky-200 px-1.5 py-0.2 text-[9px] font-bold text-sky-700">
                                      Google
                                    </span>
                                  )}
                                </div>
                              )}
                              {p.phone && (
                                <div className="font-mono-num text-[11px] text-slate-500">{p.phone}</div>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-300">—</span>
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
                        <td className="py-3 px-4 whitespace-nowrap">
                          {(() => {
                            const { date, time } = formatJoinedParts(p.createdAt);
                            return (
                              <div className="leading-tight">
                                <div className="text-xs font-semibold text-slate-700 font-mono-num">{date}</div>
                                {time && <div className="text-[11px] text-slate-400 font-mono-num">{time}</div>}
                              </div>
                            );
                          })()}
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
