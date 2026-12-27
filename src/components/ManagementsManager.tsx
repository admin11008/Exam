import React, { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  ArrowUpDown,
  Building2,
  Check,
  Clock,
  Copy,
  FolderArchive,
  KeyRound,
  LayoutGrid,
  LayoutList,
  List,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Table2,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { HostAccount, Management, OldStatusEntry, UserAccount } from '../../shared/types';
import { api } from '../lib/api';

interface ManagementsManagerProps {
  managements: Management[];
  waitingUsers: UserAccount[];
  claimRequests?: UserAccount[];
  activeManagementId: string | null;
  onEnterHostRoom: (mgmt: Management) => void;
  onRefresh: () => Promise<void>;
}

export function ManagementsManager({
  managements,
  waitingUsers,
  claimRequests = [],
  activeManagementId,
  onEnterHostRoom,
  onRefresh,
}: ManagementsManagerProps) {
  const [subTab, setSubTab] = useState<'managements' | 'waiting' | 'claims' | 'old-status'>('managements');
  const [mgmtViewMode, setMgmtViewMode] = useState<'table' | 'list' | 'grid' | 'compact'>(() => {
    try {
      const saved = localStorage.getItem('exam_mgmt_view_mode');
      if (saved === 'table' || saved === 'list' || saved === 'grid' || saved === 'compact') {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return 'table';
  });
  const [mgmtSearch, setMgmtSearch] = useState('');
  const setViewModePersist = (mode: 'table' | 'list' | 'grid' | 'compact') => {
    setMgmtViewMode(mode);
    try {
      localStorage.setItem('exam_mgmt_view_mode', mode);
    } catch {
      // ignore storage errors
    }
  };
  const [claimBusyId, setClaimBusyId] = useState<string | null>(null);
  const [oldStatusList, setOldStatusList] = useState<OldStatusEntry[]>([]);
  const [oldStatusLoading, setOldStatusLoading] = useState(false);
  const [oldSearch, setOldSearch] = useState('');
  const [oldSortBy, setOldSortBy] = useState<
    | 'name_asc'
    | 'name_desc'
    | 'score_desc'
    | 'score_asc'
    | 'exams_desc'
    | 'exams_asc'
    | 'zion_asc'
    | 'id_asc'
    | 'status_sent'
    | 'status_stored'
  >('name_asc');
  const [copyingOldEntry, setCopyingOldEntry] = useState<OldStatusEntry | null>(null);
  const [joinedUsers, setJoinedUsers] = useState<UserAccount[]>([]);
  const [targetUserSearch, setTargetUserSearch] = useState('');
  const [selectedTargetUserId, setSelectedTargetUserId] = useState('');
  const [copyBusy, setCopyBusy] = useState(false);

  async function loadOldStatusData() {
    setOldStatusLoading(true);
    try {
      const [list, users] = await Promise.all([api.getOldStatus(), api.getAllUsers()]);
      setOldStatusList(list);
      setJoinedUsers(users);
    } catch {
      // ignore
    } finally {
      setOldStatusLoading(false);
    }
  }

  useEffect(() => {
    if (subTab === 'old-status') {
      void loadOldStatusData();
    }
  }, [subTab]);

  async function openCopyOldModal(entry: OldStatusEntry) {
    setError('');
    setCopyingOldEntry(entry);
    setTargetUserSearch('');
    setSelectedTargetUserId('');
    if (joinedUsers.length === 0) {
      try {
        const users = await api.getAllUsers();
        setJoinedUsers(users);
      } catch {
        // ignore
      }
    }
  }

  async function handleConfirmCopyOld() {
    if (!copyingOldEntry || !selectedTargetUserId) return;
    setError('');
    setSuccess('');
    setCopyBusy(true);
    try {
      const res = await api.copyOldStatusToUser(copyingOldEntry.id, selectedTargetUserId);
      setSuccess(
        `Copied ${res.copiedCount} exam result(s) from "${res.oldName}" to "${res.targetName}"${res.skippedCount > 0 ? ` (${res.skippedCount} already present)` : ''}! Old Status backup kept safely.`
      );
      setCopyingOldEntry(null);
      setSelectedTargetUserId('');
      await Promise.all([loadOldStatusData(), onRefresh()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to copy results');
    } finally {
      setCopyBusy(false);
    }
  }

  async function handleDeleteOldStatus(entry: OldStatusEntry) {
    const msg =
      entry.submissionCount > 0
        ? `Permanently delete "${entry.fullName}" and its ${entry.submissionCount} exam record(s) from Old Status?\n\nAny marks already copied to joined users will stay safe.`
        : `Permanently delete "${entry.fullName}" from Old Status?`;
    if (!window.confirm(msg)) return;
    setError('');
    setSuccess('');
    try {
      await api.deleteOldStatus(entry.id);
      setSuccess(`Deleted "${entry.fullName}" from Old Status.`);
      await Promise.all([loadOldStatusData(), onRefresh()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete Old Status record');
    }
  }

  const filteredOldStatus = oldStatusList
    .filter((e) => {
      const q = oldSearch.trim().toLowerCase();
      if (!q) return true;
      return (
        e.fullName.toLowerCase().includes(q) ||
        e.zion.toLowerCase().includes(q) ||
        (e.memberCode || '').toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      const aSent = a.copiedToUsers && a.copiedToUsers.length > 0 ? 1 : 0;
      const bSent = b.copiedToUsers && b.copiedToUsers.length > 0 ? 1 : 0;
      switch (oldSortBy) {
        case 'name_asc':
          return a.fullName.localeCompare(b.fullName, undefined, { sensitivity: 'base' });
        case 'name_desc':
          return b.fullName.localeCompare(a.fullName, undefined, { sensitivity: 'base' });
        case 'score_desc':
          return b.totalScore - a.totalScore || a.fullName.localeCompare(b.fullName);
        case 'score_asc':
          return a.totalScore - b.totalScore || a.fullName.localeCompare(b.fullName);
        case 'exams_desc':
          return b.submissionCount - a.submissionCount || b.totalScore - a.totalScore;
        case 'exams_asc':
          return a.submissionCount - b.submissionCount || a.totalScore - b.totalScore;
        case 'zion_asc':
          return a.zion.localeCompare(b.zion) || a.fullName.localeCompare(b.fullName);
        case 'id_asc':
          return (a.memberCode || '').localeCompare(b.memberCode || '', undefined, { numeric: true });
        case 'status_sent':
          return bSent - aSent || a.fullName.localeCompare(b.fullName);
        case 'status_stored':
          return aSent - bSent || a.fullName.localeCompare(b.fullName);
        default:
          return 0;
      }
    });

  const filteredTargetUsers = joinedUsers.filter((u) => {
    const q = targetUserSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      u.fullName.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.zion.toLowerCase().includes(q) ||
      u.branch.toLowerCase().includes(q)
    );
  });
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newCode, setNewCode] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Hosts drawer per management
  const [expandedHostsId, setExpandedHostsId] = useState<string | null>(null);
  const [hostsByMgmt, setHostsByMgmt] = useState<Record<string, HostAccount[]>>({});
  const [hostUsername, setHostUsername] = useState('');
  const [hostDisplayName, setHostDisplayName] = useState('');
  const [hostPassword, setHostPassword] = useState('');
  const [hostBusy, setHostBusy] = useState(false);

  // Waiting queue assignment target per user
  const [assignTargetByUser, setAssignTargetByUser] = useState<Record<string, string>>({});
  const [assignBusyId, setAssignBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (managements.length > 0) {
      setAssignTargetByUser((prev) => {
        const next = { ...prev };
        for (const u of waitingUsers) {
          if (!next[u.id]) next[u.id] = managements[0].id;
        }
        return next;
      });
    }
  }, [managements, waitingUsers]);

  async function loadHosts(mgmtId: string) {
    try {
      const list = await api.getManagementHosts(mgmtId);
      setHostsByMgmt((prev) => ({ ...prev, [mgmtId]: list }));
    } catch {
      // ignore
    }
  }

  async function handleCreateManagement(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    setError('');
    setSuccess('');
    setCreating(true);
    try {
      const created = await api.createManagement({
        name: newName.trim(),
        description: newDesc.trim(),
        joinCode: newCode.trim() || undefined,
      });
      setNewName('');
      setNewDesc('');
      setNewCode('');
      setSuccess(`Created "${created.name}" with Join Code: ${created.joinCode}`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create management');
    } finally {
      setCreating(false);
    }
  }

  async function handleRegenerateCode(mgmt: Management) {
    setError('');
    try {
      const updated = await api.updateManagement(mgmt.id, { regenerateCode: true });
      setSuccess(`Updated join code for "${mgmt.name}" to ${updated.joinCode}`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to regenerate join code');
    }
  }

  async function handleDeleteManagement(mgmt: Management) {
    if (!window.confirm(`Delete management "${mgmt.name}"?`)) return;
    setError('');
    setAssignBusyId(mgmt.id);
    try {
      await api.deleteManagement(mgmt.id);
      setSuccess(`Deleted "${mgmt.name}".`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete management');
    } finally {
      setAssignBusyId(null);
    }
  }

  async function handleAddHost(e: React.FormEvent, mgmtId: string) {
    e.preventDefault();
    if (!hostUsername.trim() || !hostPassword) return;
    setError('');
    setHostBusy(true);
    try {
      await api.createManagementHost(mgmtId, {
        username: hostUsername.trim(),
        displayName: hostDisplayName.trim() || hostUsername.trim(),
        password: hostPassword,
      });
      setHostUsername('');
      setHostDisplayName('');
      setHostPassword('');
      await Promise.all([loadHosts(mgmtId), onRefresh()]);
      setSuccess('Host account created! They can now log in using the Admin/Host Login button.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create host');
    } finally {
      setHostBusy(false);
    }
  }

  async function handleToggleHost(host: HostAccount) {
    await api.updateHost(host.id, { active: !host.active });
    await loadHosts(host.managementId);
  }

  async function handleDeleteHost(host: HostAccount) {
    if (!window.confirm(`Delete Host "${host.username}"?`)) return;
    await api.deleteHost(host.id);
    await Promise.all([loadHosts(host.managementId), onRefresh()]);
  }

  async function handleAssignWaiting(user: UserAccount) {
    const targetId = assignTargetByUser[user.id] || managements[0]?.id;
    if (!targetId) return;
    setError('');
    setAssignBusyId(user.id);
    try {
      await api.assignWaitingUser(user.id, targetId);
      const targetName = managements.find((m) => m.id === targetId)?.name || 'Management';
      setSuccess(`Assigned ${user.fullName} to ${targetName}!`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to assign user');
    } finally {
      setAssignBusyId(null);
    }
  }

  async function handleRemoveWaiting(user: UserAccount) {
    if (assignBusyId === user.id) return;
    if (!window.confirm(`Remove waiting user "${user.fullName}"?`)) return;
    setAssignBusyId(user.id);
    try {
      await api.deleteWaitingUser(user.id);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove waiting user');
    } finally {
      setAssignBusyId(null);
    }
  }

  async function handleApproveClaim(user: UserAccount) {
    setError('');
    setSuccess('');
    setClaimBusyId(user.id);
    try {
      const res = await api.approveClaimRequest(user.id);
      setSuccess(
        `Merged "${res.oldName}" (${res.mergedSubmissions} exam result(s)) into "${res.newName}"! All scores now appear under ${res.newName}.`
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to approve claim');
    } finally {
      setClaimBusyId(null);
    }
  }

  async function handleRejectClaim(user: UserAccount) {
    if (!window.confirm(`Reject merge request from "${user.fullName}"?`)) return;
    setError('');
    setClaimBusyId(user.id);
    try {
      await api.rejectClaimRequest(user.id);
      setSuccess(`Rejected claim request from ${user.fullName}.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reject claim');
    } finally {
      setClaimBusyId(null);
    }
  }

  function copyCode(id: string, code: string) {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
  }

  const filteredManagements = managements.filter((m) => {
    const q = mgmtSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      m.name.toLowerCase().includes(q) ||
      (m.description || '').toLowerCase().includes(q) ||
      (m.joinCode || '').toLowerCase().includes(q)
    );
  });

  function renderHostsDrawer(mgmt: Management) {
    const hosts = hostsByMgmt[mgmt.id] || [];
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-bold text-slate-800">Host Accounts for {mgmt.name}</div>
          <button
            type="button"
            onClick={() => setExpandedHostsId(null)}
            className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700 cursor-pointer"
            aria-label="Close hosts drawer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
        {hosts.length === 0 ? (
          <p className="text-[11px] text-slate-500">
            No hosts assigned yet. Add a Host below — they get full admin control for this management only.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
            {hosts.map((h) => (
              <div
                key={h.id}
                className="flex items-center justify-between gap-2 rounded-lg bg-white border border-slate-200 px-2.5 py-1.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-bold text-slate-800 truncate">{h.displayName || h.username}</div>
                  <div className="text-[10px] font-mono text-slate-500 truncate">@{h.username}</div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleToggleHost(h)}
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold cursor-pointer ${
                      h.active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {h.active ? 'Active' : 'Disabled'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteHost(h)}
                    className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <form onSubmit={(e) => handleAddHost(e, mgmt.id)} className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-0.5">
          <input
            type="text"
            required
            value={hostUsername}
            onChange={(e) => setHostUsername(e.target.value)}
            placeholder="Host ID"
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
          />
          <input
            type="text"
            value={hostDisplayName}
            onChange={(e) => setHostDisplayName(e.target.value)}
            placeholder="Name (optional)"
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
          />
          <input
            type="password"
            required
            minLength={4}
            value={hostPassword}
            onChange={(e) => setHostPassword(e.target.value)}
            placeholder="Password"
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={hostBusy}
            className="rounded-lg bg-slate-900 py-1.5 px-3 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
          >
            {hostBusy ? 'Adding...' : '+ Add Host Login'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-3.5">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-bold">
          <button
            type="button"
            onClick={() => setSubTab('managements')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 transition ${
              subTab === 'managements' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Building2 className="h-3.5 w-3.5" />
            Managements ({managements.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('waiting')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 transition ${
              subTab === 'waiting' ? 'bg-white text-amber-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Clock className="h-3.5 w-3.5" />
            Waiting for Join
            {waitingUsers.length > 0 && (
              <span className="ml-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-500 px-1.5 text-[10px] font-bold text-white">
                {waitingUsers.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('claims')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 transition ${
              subTab === 'claims' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <UserCheck className="h-3.5 w-3.5" />
            Name Merge Requests
            {claimRequests.length > 0 && (
              <span className="ml-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-indigo-600 px-1.5 text-[10px] font-bold text-white">
                {claimRequests.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('old-status')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 transition ${
              subTab === 'old-status' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FolderArchive className="h-3.5 w-3.5" />
            Old Status
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {error}
        </div>
      )}
      {success && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-700">
          {success}
        </div>
      )}

      {subTab === 'managements' && (
        <>
          {/* Compact Create Management Bar + View Switcher */}
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs space-y-3">
            <form onSubmit={handleCreateManagement} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
              <div className="sm:col-span-3 flex items-center gap-1.5 text-xs font-bold text-slate-800">
                <Plus className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="New management name..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-normal focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <input
                type="text"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Description (optional)"
                className="sm:col-span-4 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
              />
              <input
                type="text"
                value={newCode}
                onChange={(e) => setNewCode(e.target.value.toUpperCase())}
                placeholder="Join Code (auto if empty)"
                className="sm:col-span-3 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono uppercase focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={creating}
                className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                {creating ? 'Creating...' : 'Create'}
              </button>
            </form>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <div className="relative flex-1 min-w-[180px] max-w-xs">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={mgmtSearch}
                  onChange={(e) => setMgmtSearch(e.target.value)}
                  placeholder="Search name, join code..."
                  className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-1 text-xs focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="inline-flex flex-wrap items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setViewModePersist('table')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 cursor-pointer transition ${
                    mgmtViewMode === 'table' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="Table View"
                >
                  <Table2 className="h-3.5 w-3.5" />
                  Table
                </button>
                <button
                  type="button"
                  onClick={() => setViewModePersist('list')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 cursor-pointer transition ${
                    mgmtViewMode === 'list' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="List View"
                >
                  <List className="h-3.5 w-3.5" />
                  List
                </button>
                <button
                  type="button"
                  onClick={() => setViewModePersist('grid')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 cursor-pointer transition ${
                    mgmtViewMode === 'grid' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="Grid View"
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                  Grid
                </button>
                <button
                  type="button"
                  onClick={() => setViewModePersist('compact')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 cursor-pointer transition ${
                    mgmtViewMode === 'compact' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="Compact Tiles"
                >
                  <LayoutList className="h-3.5 w-3.5" />
                  Compact
                </button>
              </div>
            </div>
          </div>

          {filteredManagements.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white py-10 text-center text-xs text-slate-500">
              No managements match &ldquo;{mgmtSearch}&rdquo;.
            </div>
          ) : mgmtViewMode === 'table' ? (
            <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
              <div className="overflow-x-auto">
                <table className="min-w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500 whitespace-nowrap">
                      <th className="py-2.5 px-3.5 w-10">#</th>
                      <th className="py-2.5 px-3.5">Management</th>
                      <th className="py-2.5 px-3.5">Join Code</th>
                      <th className="py-2.5 px-3.5">Members</th>
                      <th className="py-2.5 px-3.5">Hosts</th>
                      <th className="py-2.5 px-3.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredManagements.map((mgmt, idx) => {
                      const isExpanded = expandedHostsId === mgmt.id;
                      const isCurrentRoom = activeManagementId === mgmt.id;
                      return (
                        <React.Fragment key={mgmt.id}>
                          <tr
                            className={`transition hover:bg-slate-50/70 ${
                              isCurrentRoom ? 'bg-indigo-50/40' : ''
                            }`}
                          >
                            <td className="py-2.5 px-3.5 font-mono-num text-slate-400 font-semibold">{idx + 1}</td>
                            <td className="py-2.5 px-3.5">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-bold text-slate-900 text-sm">{mgmt.name}</span>
                                {mgmt.isDefault && (
                                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                                    Default
                                  </span>
                                )}
                                {isCurrentRoom && (
                                  <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-bold text-indigo-700">
                                    Active Room
                                  </span>
                                )}
                              </div>
                              {mgmt.description && (
                                <div className="text-[11px] text-slate-500 mt-0.5 line-clamp-1">{mgmt.description}</div>
                              )}
                            </td>
                            <td className="py-2.5 px-3.5 whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-100 bg-indigo-50/60 px-2 py-1">
                                <KeyRound className="h-3 w-3 text-indigo-600 shrink-0" />
                                <span className="font-mono text-xs font-extrabold tracking-wider text-indigo-700">
                                  {mgmt.joinCode}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => copyCode(mgmt.id, mgmt.joinCode)}
                                  className="rounded bg-white px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 border border-indigo-200 hover:bg-indigo-100 inline-flex items-center gap-0.5 cursor-pointer"
                                  title="Copy join code"
                                >
                                  {copiedId === mgmt.id ? <Check className="h-2.5 w-2.5" /> : <Copy className="h-2.5 w-2.5" />}
                                  {copiedId === mgmt.id ? 'Copied' : 'Copy'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRegenerateCode(mgmt)}
                                  className="rounded bg-white p-0.5 text-slate-500 border border-slate-200 hover:text-indigo-700 cursor-pointer"
                                  title="Generate new join code"
                                >
                                  <RefreshCw className="h-3 w-3" />
                                </button>
                              </div>
                            </td>
                            <td className="py-2.5 px-3.5 whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                                <Users className="h-3.5 w-3.5 text-slate-400" />
                                <span>{mgmt.memberCount ?? 0} joined</span>
                                {(mgmt.oldStatusCount ?? 0) > 0 && (
                                  <span className="text-[11px] text-slate-400 font-normal">({mgmt.oldStatusCount} old)</span>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-3.5 whitespace-nowrap">
                              <span className="inline-flex items-center gap-1 font-semibold text-slate-600">
                                <ShieldCheck className="h-3.5 w-3.5 text-slate-400" />
                                {mgmt.hostCount ?? 0}
                              </span>
                            </td>
                            <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (isExpanded) setExpandedHostsId(null);
                                    else {
                                      setExpandedHostsId(mgmt.id);
                                      void loadHosts(mgmt.id);
                                    }
                                  }}
                                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold cursor-pointer ${
                                    isExpanded
                                      ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                                  }`}
                                >
                                  <UserPlus className="h-3 w-3" />
                                  Hosts
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onEnterHostRoom(mgmt)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-indigo-700 cursor-pointer"
                                >
                                  Host Room
                                  <ArrowRight className="h-3 w-3" />
                                </button>
                                {!mgmt.isDefault && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteManagement(mgmt)}
                                    disabled={assignBusyId === mgmt.id}
                                    className="rounded-lg p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-50 cursor-pointer"
                                    title="Delete management"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr>
                              <td colSpan={6} className="p-2.5 bg-slate-50/50">
                                {renderHostsDrawer(mgmt)}
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : mgmtViewMode === 'list' ? (
            <div className="space-y-2">
              {filteredManagements.map((mgmt) => {
                const isExpanded = expandedHostsId === mgmt.id;
                const isCurrentRoom = activeManagementId === mgmt.id;
                return (
                  <div
                    key={mgmt.id}
                    className={`rounded-xl border bg-white px-3.5 py-2.5 shadow-xs space-y-2.5 transition ${
                      isCurrentRoom ? 'border-indigo-400 ring-1 ring-indigo-200' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="min-w-[180px] flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-sm text-slate-900">{mgmt.name}</span>
                          {mgmt.isDefault && (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                              Default
                            </span>
                          )}
                          {isCurrentRoom && (
                            <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-bold text-indigo-700">
                              Active Room
                            </span>
                          )}
                        </div>
                        {mgmt.description && <p className="text-[11px] text-slate-500 line-clamp-1">{mgmt.description}</p>}
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5">
                        <div className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-100 bg-indigo-50/60 px-2.5 py-1">
                          <KeyRound className="h-3 w-3 text-indigo-600 shrink-0" />
                          <span className="font-mono text-xs font-extrabold tracking-wider text-indigo-700">
                            {mgmt.joinCode}
                          </span>
                          <button
                            type="button"
                            onClick={() => copyCode(mgmt.id, mgmt.joinCode)}
                            className="inline-flex items-center gap-0.5 rounded bg-white px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 border border-indigo-200 hover:bg-indigo-100 cursor-pointer"
                          >
                            {copiedId === mgmt.id ? <Check className="h-2.5 w-2.5" /> : <Copy className="h-2.5 w-2.5" />}
                            {copiedId === mgmt.id ? 'Copied' : 'Copy'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRegenerateCode(mgmt)}
                            className="rounded bg-white p-0.5 text-slate-500 border border-slate-200 hover:text-indigo-700 cursor-pointer"
                            title="Generate new join code"
                          >
                            <RefreshCw className="h-3 w-3" />
                          </button>
                        </div>

                        <div className="flex items-center gap-2.5 text-xs font-semibold text-slate-600 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1">
                            <Users className="h-3.5 w-3.5 text-slate-400" />
                            {mgmt.memberCount ?? 0} joined
                          </span>
                          {(mgmt.oldStatusCount ?? 0) > 0 && (
                            <span className="text-[11px] text-slate-400 font-normal">({mgmt.oldStatusCount} old)</span>
                          )}
                          <span className="inline-flex items-center gap-1">
                            <ShieldCheck className="h-3.5 w-3.5 text-slate-400" />
                            {mgmt.hostCount ?? 0} hosts
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              if (isExpanded) setExpandedHostsId(null);
                              else {
                                setExpandedHostsId(mgmt.id);
                                void loadHosts(mgmt.id);
                              }
                            }}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold cursor-pointer ${
                              isExpanded
                                ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            <UserPlus className="h-3 w-3" />
                            Hosts
                          </button>
                          <button
                            type="button"
                            onClick={() => onEnterHostRoom(mgmt)}
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-indigo-700 cursor-pointer"
                          >
                            Host Room
                            <ArrowRight className="h-3 w-3" />
                          </button>
                          {!mgmt.isDefault && (
                            <button
                              type="button"
                              onClick={() => handleDeleteManagement(mgmt)}
                              disabled={assignBusyId === mgmt.id}
                              className="rounded-lg p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-50 cursor-pointer"
                              title="Delete management"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                    {isExpanded && renderHostsDrawer(mgmt)}
                  </div>
                );
              })}
            </div>
          ) : mgmtViewMode === 'compact' ? (
            <div className="space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5">
                {filteredManagements.map((mgmt) => {
                  const isCurrentRoom = activeManagementId === mgmt.id;
                  return (
                    <div
                      key={mgmt.id}
                      className={`rounded-xl border bg-white p-3 shadow-xs space-y-2 transition ${
                        isCurrentRoom ? 'border-indigo-400 ring-1 ring-indigo-200' : 'border-slate-200'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-1.5">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <h3 className="text-sm font-bold text-slate-900 truncate">{mgmt.name}</h3>
                            {isCurrentRoom && (
                              <span className="h-2 w-2 rounded-full bg-indigo-500 shrink-0" title="Active Room" />
                            )}
                          </div>
                          <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-2 mt-0.5">
                            <span>{mgmt.memberCount ?? 0} joined</span>
                            {(mgmt.oldStatusCount ?? 0) > 0 && (
                              <span className="text-slate-400">({mgmt.oldStatusCount} old)</span>
                            )}
                            <span>· {mgmt.hostCount ?? 0} hosts</span>
                          </div>
                        </div>
                        {!mgmt.isDefault && (
                          <button
                            type="button"
                            onClick={() => handleDeleteManagement(mgmt)}
                            disabled={assignBusyId === mgmt.id}
                            className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer shrink-0"
                            title="Delete management"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-1.5">
                        <button
                          type="button"
                          onClick={() => copyCode(mgmt.id, mgmt.joinCode)}
                          className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50/70 px-2 py-0.5 text-[11px] font-mono font-extrabold text-indigo-700 hover:bg-indigo-100 cursor-pointer"
                          title="Click to copy Join Code"
                        >
                          {copiedId === mgmt.id ? <Check className="h-3 w-3" /> : <KeyRound className="h-3 w-3" />}
                          {copiedId === mgmt.id ? 'Copied' : mgmt.joinCode}
                        </button>
                        <button
                          type="button"
                          onClick={() => onEnterHostRoom(mgmt)}
                          className="inline-flex items-center gap-1 rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-indigo-700 cursor-pointer"
                        >
                          Open
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            /* Compact 3-Column Grid View */
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {filteredManagements.map((mgmt) => {
                const isExpanded = expandedHostsId === mgmt.id;
                const isCurrentRoom = activeManagementId === mgmt.id;

                return (
                  <div
                    key={mgmt.id}
                    className={`rounded-2xl border bg-white p-3.5 shadow-xs space-y-2.5 transition ${
                      isCurrentRoom ? 'border-indigo-400 ring-1 ring-indigo-200' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <h3 className="text-sm font-bold text-slate-900">{mgmt.name}</h3>
                          {mgmt.isDefault && (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                              Default
                            </span>
                          )}
                          {isCurrentRoom && (
                            <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-bold text-indigo-700">
                              Active Room
                            </span>
                          )}
                        </div>
                        {mgmt.description && (
                          <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-1">{mgmt.description}</p>
                        )}
                      </div>
                      {!mgmt.isDefault && (
                        <button
                          type="button"
                          onClick={() => handleDeleteManagement(mgmt)}
                          disabled={assignBusyId === mgmt.id}
                          className="rounded-lg p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer shrink-0"
                          title="Delete management"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    {/* Join Code Bar */}
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-indigo-100 bg-indigo-50/60 px-2.5 py-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <KeyRound className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                        <span className="text-[11px] font-semibold text-indigo-900">Code:</span>
                        <span className="font-mono text-xs font-extrabold tracking-wider text-indigo-700 truncate">
                          {mgmt.joinCode}
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => copyCode(mgmt.id, mgmt.joinCode)}
                          className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 text-[10px] font-bold text-indigo-700 border border-indigo-200 hover:bg-indigo-100 cursor-pointer"
                        >
                          {copiedId === mgmt.id ? <Check className="h-2.5 w-2.5" /> : <Copy className="h-2.5 w-2.5" />}
                          {copiedId === mgmt.id ? 'Copied' : 'Copy'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRegenerateCode(mgmt)}
                          className="rounded-md bg-white p-1 text-slate-500 border border-slate-200 hover:text-indigo-700 cursor-pointer"
                          title="Generate new join code"
                        >
                          <RefreshCw className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    {/* Stats + Actions */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-600">
                        <span className="inline-flex items-center gap-1" title="Joined & linked members">
                          <Users className="h-3 w-3 text-slate-400" />
                          {mgmt.memberCount ?? 0} joined
                        </span>
                        {(mgmt.oldStatusCount ?? 0) > 0 && (
                          <span className="text-slate-400 font-normal">({mgmt.oldStatusCount} old)</span>
                        )}
                        <span className="inline-flex items-center gap-1">
                          <ShieldCheck className="h-3 w-3 text-slate-400" />
                          {mgmt.hostCount ?? 0} hosts
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            if (isExpanded) setExpandedHostsId(null);
                            else {
                              setExpandedHostsId(mgmt.id);
                              void loadHosts(mgmt.id);
                            }
                          }}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold cursor-pointer ${
                            isExpanded
                              ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                              : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <UserPlus className="h-3 w-3" />
                          Hosts
                        </button>
                        <button
                          type="button"
                          onClick={() => onEnterHostRoom(mgmt)}
                          className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-indigo-700 cursor-pointer"
                        >
                          Host Room
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    {isExpanded && renderHostsDrawer(mgmt)}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {subTab === 'claims' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
          <div>
            <h3 className="text-base font-bold text-slate-900">Name Merge Requests</h3>
            <p className="text-xs text-slate-500">
              Logged-in users requesting to link their account to an existing name. Approving merges all old exam results
              and replaces the old name with the user&apos;s current name.
            </p>
          </div>

          {claimRequests.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 py-12 text-center text-sm text-slate-400">
              No pending name merge requests.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {claimRequests.map((u) => (
                <div key={u.id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap text-sm">
                      <span className="font-bold text-slate-500 line-through">{u.claimedParticipantName}</span>
                      <ArrowRight className="h-3.5 w-3.5 text-indigo-500" />
                      <span className="font-extrabold text-indigo-700">{u.fullName}</span>
                      <span className="rounded-full bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[10px] font-bold text-indigo-700">
                        {u.claimedParticipantSubmissions ?? 0} result(s)
                      </span>
                    </div>
                    <div className="text-xs text-slate-500">
                      {u.email}
                      {u.claimedParticipantCode ? ` · Old ID: ${u.claimedParticipantCode}` : ''}
                    </div>
                    <div className="text-xs text-slate-700">
                      Zion: <strong>{u.zion || u.claimedParticipantZion || '—'}</strong> · Branch:{' '}
                      <strong>{u.branch || '—'}</strong>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={claimBusyId === u.id}
                      onClick={() => handleApproveClaim(u)}
                      className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
                    >
                      <Check className="h-3.5 w-3.5" />
                      {claimBusyId === u.id ? 'Merging...' : 'Approve & Merge'}
                    </button>
                    <button
                      type="button"
                      disabled={claimBusyId === u.id}
                      onClick={() => handleRejectClaim(u)}
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-red-600 hover:bg-red-50 disabled:opacity-60"
                    >
                      <X className="h-3.5 w-3.5" />
                      Reject
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === 'old-status' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 inline-flex items-center gap-2">
                <FolderArchive className="h-4 w-4 text-emerald-600" />
                Old Status Folder ({oldStatusList.length})
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                All previous names &amp; exam results are safely stored here. Select any name and click{' '}
                <strong>Transfer</strong> to copy its exam results to a joined user — Old Status stays safely intact.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={oldSearch}
                  onChange={(e) => setOldSearch(e.target.value)}
                  placeholder="Search old name, Zion, ID..."
                  className="rounded-xl border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <select
                value={oldSortBy}
                onChange={(e) => setOldSortBy(e.target.value as typeof oldSortBy)}
                aria-label="Sort Old Status"
                className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-500 focus:outline-none cursor-pointer"
              >
                <option value="name_asc">Sort: Name (A–Z)</option>
                <option value="name_desc">Sort: Name (Z–A)</option>
                <option value="score_desc">Sort: Score (High–Low)</option>
                <option value="score_asc">Sort: Score (Low–High)</option>
                <option value="exams_desc">Sort: Exams (Most–Least)</option>
                <option value="exams_asc">Sort: Exams (Least–Most)</option>
                <option value="zion_asc">Sort: Zion</option>
                <option value="id_asc">Sort: ID</option>
                <option value="status_sent">Sort: Sent First</option>
                <option value="status_stored">Sort: Stored First</option>
              </select>
              <button
                type="button"
                onClick={() => void loadOldStatusData()}
                className="rounded-xl border border-slate-200 bg-slate-50 p-2 text-slate-600 hover:bg-slate-100 cursor-pointer"
                title="Refresh Old Status"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {oldStatusLoading ? (
            <div className="py-12 text-center text-sm text-slate-400">Loading Old Status records...</div>
          ) : filteredOldStatus.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 py-12 text-center text-sm text-slate-400">
              No Old Status records match your search.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-bold uppercase tracking-wider text-slate-500 whitespace-nowrap">
                    <th className="py-2.5 px-3">#</th>
                    <th className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() => setOldSortBy(oldSortBy === 'name_asc' ? 'name_desc' : 'name_asc')}
                        className="inline-flex items-center gap-1 hover:text-emerald-700 cursor-pointer uppercase"
                      >
                        Old Name
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() => setOldSortBy('zion_asc')}
                        className="inline-flex items-center gap-1 hover:text-emerald-700 cursor-pointer uppercase"
                      >
                        Zion
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() => setOldSortBy('id_asc')}
                        className="inline-flex items-center gap-1 hover:text-emerald-700 cursor-pointer uppercase"
                      >
                        ID
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() => setOldSortBy(oldSortBy === 'exams_desc' ? 'exams_asc' : 'exams_desc')}
                        className="inline-flex items-center gap-1 hover:text-emerald-700 cursor-pointer uppercase"
                      >
                        Exams
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() => setOldSortBy(oldSortBy === 'score_desc' ? 'score_asc' : 'score_desc')}
                        className="inline-flex items-center gap-1 hover:text-emerald-700 cursor-pointer uppercase"
                      >
                        Total Score
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() => setOldSortBy(oldSortBy === 'status_sent' ? 'status_stored' : 'status_sent')}
                        className="inline-flex items-center gap-1 hover:text-emerald-700 cursor-pointer uppercase"
                      >
                        Status
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredOldStatus.map((entry, idx) => (
                    <tr key={entry.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 text-slate-400 font-mono-num">{idx + 1}</td>
                      <td className="py-2.5 px-3 font-bold text-slate-900">{entry.fullName}</td>
                      <td className="py-2.5 px-3 text-slate-600">{entry.zion}</td>
                      <td className="py-2.5 px-3 font-mono text-slate-500">{entry.memberCode || '—'}</td>
                      <td className="py-2.5 px-3">
                        <span className="rounded-full bg-indigo-50 px-2 py-0.5 font-bold text-indigo-700">
                          {entry.submissionCount}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono-num text-slate-700">
                        {entry.submissionCount > 0 ? `${entry.totalScore}/${entry.maxScore} (${entry.averagePercent}%)` : '—'}
                      </td>
                      <td className="py-2.5 px-3">
                        {entry.copiedToUsers && entry.copiedToUsers.length > 0 ? (
                          <span
                            className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold text-emerald-700"
                            title={`Copied to ${entry.copiedToUsers.map((c) => `${c.userName} (${c.userEmail})`).join(', ')}`}
                          >
                            <Check className="h-3 w-3" />
                            Sent to {entry.copiedToUsers[0].userName}
                          </span>
                        ) : (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500">
                            Stored
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => void openCopyOldModal(entry)}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-700 cursor-pointer"
                          >
                            <ArrowLeftRight className="h-3 w-3" />
                            Transfer
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteOldStatus(entry)}
                            className="inline-flex items-center justify-center rounded-lg border border-rose-200 bg-rose-50 p-1.5 text-rose-600 hover:bg-rose-100 cursor-pointer"
                            title={`Delete "${entry.fullName}" from Old Status`}
                            aria-label={`Delete ${entry.fullName}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Copy Old Status Results Modal */}
          {copyingOldEntry && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4">
              <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900 inline-flex items-center gap-2">
                    <FolderArchive className="h-4 w-4 text-emerald-600" />
                    Transfer Old Status Results
                  </h3>
                  <button
                    type="button"
                    onClick={() => setCopyingOldEntry(null)}
                    className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-950 leading-relaxed">
                  Source: <strong>{copyingOldEntry.fullName}</strong> ({copyingOldEntry.zion}) —{' '}
                  <strong>{copyingOldEntry.submissionCount} exam result(s)</strong>
                  <br />
                  Select a joined user below. All results will be <strong>copied</strong> to that user&apos;s account
                  automatically, and this Old Status record stays safely preserved.
                </div>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    autoFocus
                    value={targetUserSearch}
                    onChange={(e) => setTargetUserSearch(e.target.value)}
                    placeholder="Search joined user by name, email, Zion..."
                    className="w-full rounded-xl border border-slate-300 pl-8 pr-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
                  {joinedUsers.length === 0 ? (
                    <div className="py-8 px-4 text-center text-xs text-slate-400">
                      No users have joined yet. Once a user logs in, they will appear here.
                    </div>
                  ) : filteredTargetUsers.length === 0 ? (
                    <div className="py-6 text-center text-xs text-slate-400">No matching users found.</div>
                  ) : (
                    filteredTargetUsers.map((u) => {
                      const active = selectedTargetUserId === u.id;
                      return (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => setSelectedTargetUserId(u.id)}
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
                              {u.managementName || 'No management'} · Zion: {u.zion || '—'} · Branch: {u.branch || '—'}
                            </div>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setCopyingOldEntry(null)}
                    className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={copyBusy || !selectedTargetUserId}
                    onClick={() => void handleConfirmCopyOld()}
                    className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
                  >
                    {copyBusy ? 'Copying...' : 'Copy Results to User'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'waiting' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
          <div>
            <h3 className="text-base font-bold text-slate-900">Waiting for Join</h3>
            <p className="text-xs text-slate-500">
              Users who signed up or logged in with Google and haven&apos;t joined a management yet. Select a management to add them directly.
            </p>
          </div>

          {waitingUsers.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 py-12 text-center text-sm text-slate-400">
              No users are currently waiting to join.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {waitingUsers.map((u) => (
                <div key={u.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-slate-900">{u.fullName}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          u.status === 'waiting'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {u.status === 'waiting' ? 'Waiting for Code' : 'Filling Profile'}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500">{u.email}</div>
                    <div className="text-xs text-slate-700">
                      Zion: <strong>{u.zion || '—'}</strong> · Branch: <strong>{u.branch || '—'}</strong>
                      {u.phone ? ` · ${u.phone}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      value={assignTargetByUser[u.id] || managements[0]?.id || ''}
                      onChange={(e) => setAssignTargetByUser((prev) => ({ ...prev, [u.id]: e.target.value }))}
                      className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 focus:border-indigo-500 focus:outline-none"
                    >
                      {managements.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={assignBusyId === u.id}
                      onClick={() => handleAssignWaiting(u)}
                      className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
                    >
                      <UserCheck className="h-3.5 w-3.5" />
                      {assignBusyId === u.id ? 'Joining...' : 'Join'}
                    </button>
                    <button
                      type="button"
                      disabled={assignBusyId === u.id}
                      onClick={() => handleRemoveWaiting(u)}
                      className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-50 cursor-pointer"
                      title="Remove user"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
