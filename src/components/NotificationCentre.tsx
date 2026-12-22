import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BellOff,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileText,
  GraduationCap,
  History,
  Loader2,
  Megaphone,
  RefreshCw,
  Search,
  Send,
  Smartphone,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { Exam, ExamNotice, PushAdminStatus } from '../../shared/types';
import { api } from '../lib/api';
import { formatDateTime } from '../lib/format';
import {
  getActivePushSubscription,
  getNotificationPermission,
  isPushSupported,
  subscribeDeviceToPush,
  unsubscribeDeviceFromPush,
} from '../lib/webPush';

interface NotificationCentreProps {
  notices: ExamNotice[];
  exams: Exam[];
  onRefreshData: () => void | Promise<void>;
}

type ItemFilter = 'all' | 'notice' | 'exam';

interface UnifiedItem {
  key: string;
  type: 'notice' | 'exam';
  id: string;
  title: string;
  subtitle: string;
  dateLabel: string;
  badge?: string;
}

function stripHtml(raw: string): string {
  return String(raw || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function NotificationCentre({ notices, exams, onRefreshData }: NotificationCentreProps) {
  const [status, setStatus] = useState<PushAdminStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Auto-send toggle
  const [togglingAuto, setTogglingAuto] = useState(false);

  // Custom push composer
  const [customTitle, setCustomTitle] = useState('');
  const [customMessage, setCustomMessage] = useState('');
  const [customPriority, setCustomPriority] = useState<'normal' | 'important'>('normal');
  const [saveAsNotice, setSaveAsNotice] = useState(true);
  const [customScheduleEnabled, setCustomScheduleEnabled] = useState(false);
  const [customScheduleAt, setCustomScheduleAt] = useState('');
  const [sendingCustom, setSendingCustom] = useState(false);

  // Unified items list & selection
  const [filter, setFilter] = useState<ItemFilter>('all');
  const [search, setSearch] = useState('');
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [itemsScheduleAt, setItemsScheduleAt] = useState('');
  const [sendingSelected, setSendingSelected] = useState(false);

  // Scheduled queue & devices
  const [deletingScheduledId, setDeletingScheduledId] = useState<string | null>(null);
  const [showDevices, setShowDevices] = useState(false);
  const [removingSubId, setRemovingSubId] = useState<string | null>(null);
  const [clearingLogs, setClearingLogs] = useState(false);

  // Current device notification state
  const [deviceSubscribed, setDeviceSubscribed] = useState(false);
  const [deviceBusy, setDeviceBusy] = useState(false);

  const loadStatus = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const data = await api.getPushAdminStatus();
      setStatus(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Notification Centre');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus(false);
  }, [loadStatus]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const sub = await getActivePushSubscription();
      if (active) setDeviceSubscribed(Boolean(sub && getNotificationPermission() === 'granted'));
    })();
    return () => {
      active = false;
    };
  }, []);

  const showToast = (kind: 'ok' | 'err', text: string) => {
    setFeedback({ kind, text });
    window.setTimeout(() => {
      setFeedback((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  };

  const unifiedItems = useMemo<UnifiedItem[]>(() => {
    const noticeItems: UnifiedItem[] = notices.map((n) => ({
      key: `notice:${n.id}`,
      type: 'notice',
      id: n.id,
      title: n.title,
      subtitle: stripHtml(n.message) || 'Notice announcement',
      dateLabel: n.createdAt,
      badge: n.priority === 'important' ? 'Important' : undefined,
    }));

    const examItems: UnifiedItem[] = exams.map((e) => ({
      key: `exam:${e.id}`,
      type: 'exam',
      id: e.id,
      title: e.title,
      subtitle: stripHtml(e.subtitle || e.note) || `Starts ${e.startDateTime.replace('T', ' ')}`,
      dateLabel: e.createdAt || e.startDateTime,
      badge: e.status === 'draft' ? 'Draft' : undefined,
    }));

    return [...noticeItems, ...examItems].sort((a, b) =>
      String(b.dateLabel || '').localeCompare(String(a.dateLabel || ''))
    );
  }, [notices, exams]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return unifiedItems.filter((item) => {
      if (filter !== 'all' && item.type !== filter) return false;
      if (!q) return true;
      return item.title.toLowerCase().includes(q) || item.subtitle.toLowerCase().includes(q);
    });
  }, [unifiedItems, filter, search]);

  const allFilteredSelected =
    filteredItems.length > 0 && filteredItems.every((it) => selectedKeys.has(it.key));

  const toggleItem = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelectAllFiltered = () => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const it of filteredItems) next.delete(it.key);
      } else {
        for (const it of filteredItems) next.add(it.key);
      }
      return next;
    });
  };

  const handleToggleAutoSend = async () => {
    if (!status || togglingAuto) return;
    setTogglingAuto(true);
    try {
      const nextVal = !status.autoSend;
      await api.updatePushSettings(nextVal);
      setStatus((prev) => (prev ? { ...prev, autoSend: nextVal } : prev));
      showToast('ok', nextVal ? 'Auto-send ON: New notices & exams will push automatically.' : 'Auto-send OFF.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to update auto-send setting');
    } finally {
      setTogglingAuto(false);
    }
  };

  const handleSendCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customTitle.trim()) {
      showToast('err', 'Please enter a notification title.');
      return;
    }

    let scheduledIso: string | undefined;
    if (customScheduleEnabled) {
      if (!customScheduleAt) {
        showToast('err', 'Please select a date and time to schedule.');
        return;
      }
      const dt = new Date(customScheduleAt);
      if (Number.isNaN(dt.getTime()) || dt.getTime() <= Date.now()) {
        showToast('err', 'Please select a future date and time.');
        return;
      }
      scheduledIso = dt.toISOString();
    }

    setSendingCustom(true);
    try {
      const res = await api.sendPushNotification({
        mode: 'custom',
        title: customTitle.trim(),
        message: customMessage.trim(),
        priority: customPriority,
        saveAsNotice,
        ...(scheduledIso ? { scheduledAt: scheduledIso } : {}),
      });
      setCustomTitle('');
      setCustomMessage('');
      setCustomPriority('normal');
      if (res.scheduled) {
        setCustomScheduleEnabled(false);
        setCustomScheduleAt('');
        showToast('ok', `Scheduled for ${formatDateTime(scheduledIso || '')}!`);
      } else {
        showToast(
          'ok',
          res.totalDevices === 0
            ? 'Saved, but no phones are subscribed yet.'
            : `Sent to ${res.sentCount}/${res.totalDevices} devices${res.removedCount ? ` (${res.removedCount} expired removed)` : ''}.`
        );
      }
      await loadStatus(true);
      if (saveAsNotice && !res.scheduled) {
        await onRefreshData();
      }
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to send notification');
    } finally {
      setSendingCustom(false);
    }
  };

  const handleSendSelected = async () => {
    if (selectedKeys.size === 0) return;
    const items = Array.from(selectedKeys)
      .map((key) => {
        const idx = key.indexOf(':');
        if (idx === -1) return null;
        const type = key.slice(0, idx) === 'exam' ? 'exam' : 'notice';
        const id = key.slice(idx + 1);
        return { type: type as 'notice' | 'exam', id };
      })
      .filter((x): x is { type: 'notice' | 'exam'; id: string } => Boolean(x));

    if (items.length === 0) return;

    let scheduledIso: string | undefined;
    if (itemsScheduleAt) {
      const dt = new Date(itemsScheduleAt);
      if (Number.isNaN(dt.getTime()) || dt.getTime() <= Date.now()) {
        showToast('err', 'Please select a future date and time to schedule.');
        return;
      }
      scheduledIso = dt.toISOString();
    }

    setSendingSelected(true);
    try {
      const res = await api.sendPushNotification({
        mode: 'items',
        items,
        ...(scheduledIso ? { scheduledAt: scheduledIso } : {}),
      });
      setSelectedKeys(new Set());
      if (res.scheduled) {
        setItemsScheduleAt('');
        showToast(
          'ok',
          `Scheduled ${items.length} item${items.length > 1 ? 's' : ''} for ${formatDateTime(scheduledIso || '')}!`
        );
      } else {
        showToast(
          'ok',
          res.totalDevices === 0
            ? 'No phones are subscribed yet.'
            : `Pushed ${items.length} item${items.length > 1 ? 's' : ''} to ${res.sentCount}/${res.totalDevices} devices.`
        );
      }
      await loadStatus(true);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to push selected items');
    } finally {
      setSendingSelected(false);
    }
  };

  const handleDeleteScheduled = async (id: string) => {
    setDeletingScheduledId(id);
    try {
      await api.deleteScheduledPush(id);
      showToast('ok', 'Scheduled notification removed.');
      await loadStatus(true);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to cancel scheduled push');
    } finally {
      setDeletingScheduledId(null);
    }
  };

  const handleRemoveSub = async (id: string) => {
    setRemovingSubId(id);
    try {
      await api.deletePushSubscription(id);
      await loadStatus(true);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to remove device');
    } finally {
      setRemovingSubId(null);
    }
  };

  const handleClearLogs = async () => {
    if (!window.confirm('Clear all sent notification history logs?')) return;
    setClearingLogs(true);
    try {
      await api.clearPushLogs();
      await loadStatus(true);
      showToast('ok', 'Sent history cleared.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to clear logs');
    } finally {
      setClearingLogs(false);
    }
  };

  const handleToggleThisDevice = async () => {
    setDeviceBusy(true);
    try {
      if (deviceSubscribed) {
        await unsubscribeDeviceFromPush();
        setDeviceSubscribed(false);
        showToast('ok', 'Notifications disabled on this device.');
      } else {
        const res = await subscribeDeviceToPush({ zion: 'Admin' });
        if (res.ok) {
          setDeviceSubscribed(true);
          showToast('ok', 'This device is now registered for push notifications!');
        } else if (res.error) {
          showToast('err', res.error);
        }
      }
      await loadStatus(true);
    } finally {
      setDeviceBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-sm text-slate-500 gap-2">
        <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
        Loading Notification Centre...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header status & toast */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="rounded-xl bg-indigo-50 p-2 text-indigo-600">
            <Bell className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">Notification Centre</h2>
            <p className="text-xs text-slate-500">
              Free Web Push (VAPID) · Works even when phones are locked
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {isPushSupported() && (
            <button
              type="button"
              disabled={deviceBusy}
              onClick={handleToggleThisDevice}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold cursor-pointer transition ${
                deviceSubscribed
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                  : 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
              }`}
            >
              {deviceBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : deviceSubscribed ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : (
                <Bell className="h-3.5 w-3.5" />
              )}
              {deviceSubscribed ? 'This Device ON' : 'Enable on This Device'}
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadStatus(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {error}
        </div>
      )}

      {feedback && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold ${
            feedback.kind === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {feedback.kind === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <XCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Stats + Auto-Send Toggle */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
            <Smartphone className="h-4 w-4 text-indigo-600" />
            Subscribed Devices
          </div>
          <div className="mt-1.5 flex items-baseline justify-between">
            <span className="text-2xl font-extrabold text-slate-900 font-mono-num">
              {status?.deviceCount ?? 0}
            </span>
            <button
              type="button"
              onClick={() => setShowDevices((v) => !v)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:text-indigo-700 cursor-pointer"
            >
              {showDevices ? 'Hide' : 'View list'}
              {showDevices ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
            <Send className="h-4 w-4 text-emerald-600" />
            Total Notifications Sent
          </div>
          <div className="mt-1.5 text-2xl font-extrabold text-slate-900 font-mono-num">
            {status?.totalSentCount ?? 0}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-bold text-slate-800">Auto-send on New Input</div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Auto push when Notice or Exam is added
            </div>
          </div>
          <button
            type="button"
            disabled={togglingAuto}
            onClick={handleToggleAutoSend}
            aria-pressed={status?.autoSend ?? true}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition cursor-pointer ${
              status?.autoSend ? 'bg-emerald-600' : 'bg-slate-300'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                status?.autoSend ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
      </div>

      {/* Collapsible Subscribed Devices List */}
      {showDevices && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-bold text-slate-800 mb-3">
            Registered Phones & Devices ({status?.subscriptions.length ?? 0})
          </div>
          {!status?.subscriptions.length ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              No devices subscribed yet. When users tap &ldquo;Enable Notifications&rdquo;, their devices appear here.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
              {status.subscriptions.map((sub) => (
                <div key={sub.id} className="flex items-center justify-between gap-3 py-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-800 truncate">{sub.deviceLabel}</div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {sub.zion ? `${sub.zion} · ` : ''}
                      Updated {formatDateTime(sub.updatedAt)}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={removingSubId === sub.id}
                    onClick={() => void handleRemoveSub(sub.id)}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                    title="Remove device"
                  >
                    {removingSubId === sub.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Custom Notice / Direct Push Composer */}
      <form
        onSubmit={handleSendCustom}
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3.5"
      >
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
          <Megaphone className="h-4 w-4 text-indigo-600" />
          <div>
            <h3 className="text-sm font-bold text-slate-900">Admin Notes / Custom Notice Push</h3>
            <p className="text-[11px] text-slate-500">
              Send a direct message to all subscribed phones (and optionally post it as a Notice).
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Title</label>
            <input
              type="text"
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
              placeholder="e.g., Sunday Exam Reminder"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Priority</label>
            <select
              value={customPriority}
              onChange={(e) => setCustomPriority(e.target.value === 'important' ? 'important' : 'normal')}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            >
              <option value="normal">Normal</option>
              <option value="important">Important</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Notes / Message</label>
          <textarea
            rows={2}
            value={customMessage}
            onChange={(e) => setCustomMessage(e.target.value)}
            placeholder="Write the message users will see on their phone lock screen..."
            className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-indigo-500 focus:outline-none resize-none"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={saveAsNotice}
                onChange={(e) => setSaveAsNotice(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600"
              />
              Also save in Website Notices
            </label>

            <label className="inline-flex items-center gap-2 text-xs font-semibold text-purple-700 cursor-pointer">
              <input
                type="checkbox"
                checked={customScheduleEnabled}
                onChange={(e) => setCustomScheduleEnabled(e.target.checked)}
                className="rounded border-purple-300 text-purple-600"
              />
              <CalendarClock className="h-3.5 w-3.5" />
              Schedule Time (Send Later)
            </label>
          </div>

          <button
            type="submit"
            disabled={sendingCustom || !customTitle.trim()}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold text-white disabled:opacity-50 cursor-pointer transition ${
              customScheduleEnabled ? 'bg-purple-600 hover:bg-purple-700' : 'bg-indigo-600 hover:bg-indigo-700'
            }`}
          >
            {sendingCustom ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : customScheduleEnabled ? (
              <CalendarClock className="h-3.5 w-3.5" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            {sendingCustom
              ? customScheduleEnabled
                ? 'Scheduling...'
                : 'Sending...'
              : customScheduleEnabled
              ? 'Schedule Push'
              : 'Push to All Devices'}
          </button>
        </div>

        {customScheduleEnabled && (
          <div className="rounded-xl border border-purple-200 bg-purple-50/70 p-3 flex flex-wrap items-center gap-3">
            <label className="text-xs font-semibold text-purple-900">
              Send at (Local Date & Time):
            </label>
            <input
              type="datetime-local"
              value={customScheduleAt}
              onChange={(e) => setCustomScheduleAt(e.target.value)}
              className="rounded-lg border border-purple-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-purple-500 focus:outline-none"
            />
            <span className="text-[11px] text-purple-700">
              Automatic push fires within ~20s of the chosen time (even when phones are locked).
            </span>
          </div>
        )}
      </form>

      {/* Scheduled Notifications Queue */}
      {status && status.scheduled && status.scheduled.length > 0 && (
        <div className="rounded-2xl border border-purple-200 bg-white p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between gap-2 border-b border-purple-100 pb-3">
            <div className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-purple-600" />
              <h3 className="text-sm font-bold text-slate-900">Scheduled Notifications</h3>
              {status.pendingScheduledCount > 0 && (
                <span className="rounded-full bg-purple-100 px-2 py-0.5 text-[10px] font-bold text-purple-700 font-mono-num">
                  {status.pendingScheduledCount} pending
                </span>
              )}
            </div>
          </div>

          <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
            {status.scheduled.map((item) => (
              <div key={item.id} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-bold text-slate-800 truncate">{item.title}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                        item.status === 'pending'
                          ? 'bg-purple-100 text-purple-700'
                          : item.status === 'sent'
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-red-100 text-red-700'
                      }`}
                    >
                      {item.status}
                    </span>
                    <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 capitalize">
                      {item.mode === 'items' ? `${item.items.length} item${item.items.length > 1 ? 's' : ''}` : 'Custom'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 text-purple-700 font-medium">
                      <Clock className="h-3 w-3" />
                      {formatDateTime(item.scheduledAt)}
                    </span>
                    {item.message && <span className="truncate max-w-xs">{item.message}</span>}
                    {item.error && <span className="text-red-600">{item.error}</span>}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={deletingScheduledId === item.id}
                  onClick={() => void handleDeleteScheduled(item.id)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer shrink-0"
                  title={item.status === 'pending' ? 'Cancel scheduled push' : 'Remove entry'}
                >
                  {deletingScheduledId === item.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Unified Notices & Exams List */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Select Notices & Exams to Push</h3>
            <p className="text-[11px] text-slate-500">
              Select one or more items and push to all registered phones/devices.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5">
              <CalendarClock className="h-3.5 w-3.5 text-purple-600 shrink-0" />
              <input
                type="datetime-local"
                value={itemsScheduleAt}
                onChange={(e) => setItemsScheduleAt(e.target.value)}
                title="Optional: pick a future date & time to schedule"
                className="bg-transparent text-[11px] font-medium text-slate-700 focus:outline-none"
              />
              {itemsScheduleAt && (
                <button
                  type="button"
                  onClick={() => setItemsScheduleAt('')}
                  className="text-[10px] font-bold text-slate-400 hover:text-slate-700 cursor-pointer"
                  title="Clear schedule time (send immediately)"
                >
                  ×
                </button>
              )}
            </div>
            <button
              type="button"
              disabled={selectedKeys.size === 0 || sendingSelected}
              onClick={() => void handleSendSelected()}
              className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white disabled:opacity-40 cursor-pointer transition ${
                itemsScheduleAt ? 'bg-purple-600 hover:bg-purple-700' : 'bg-emerald-600 hover:bg-emerald-700'
              }`}
            >
              {sendingSelected ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : itemsScheduleAt ? (
                <CalendarClock className="h-3.5 w-3.5" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              {itemsScheduleAt ? 'Schedule Push' : 'Push Notification'}
              {selectedKeys.size > 0 ? ` (${selectedKeys.size})` : ''}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search notices or exams..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-8 pr-3 py-1.5 text-xs focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs font-semibold">
            {(['all', 'notice', 'exam'] as ItemFilter[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded-lg px-3 py-1 capitalize cursor-pointer transition ${
                  filter === key ? 'bg-white text-indigo-700 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {key === 'all' ? `All (${unifiedItems.length})` : key === 'notice' ? `Notices (${notices.length})` : `Exams (${exams.length})`}
              </button>
            ))}
          </div>

          {filteredItems.length > 0 && (
            <button
              type="button"
              onClick={toggleSelectAllFiltered}
              className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              {allFilteredSelected ? 'Clear all' : 'Select all'}
            </button>
          )}
        </div>

        <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 rounded-xl border border-slate-100">
          {filteredItems.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              No matching notices or exams found.
            </div>
          ) : (
            filteredItems.map((item) => {
              const checked = selectedKeys.has(item.key);
              return (
                <label
                  key={item.key}
                  className={`flex items-start gap-3 px-3.5 py-2.5 cursor-pointer transition ${
                    checked ? 'bg-indigo-50/60' : 'hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleItem(item.key)}
                    className="mt-0.5 rounded border-slate-300 text-indigo-600"
                  />
                  <div className="mt-0.5 shrink-0">
                    {item.type === 'exam' ? (
                      <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700">
                        <GraduationCap className="h-3.5 w-3.5" />
                      </span>
                    ) : (
                      <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
                        <FileText className="h-3.5 w-3.5" />
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-bold text-slate-800 truncate">{item.title}</span>
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                          item.type === 'exam'
                            ? 'bg-indigo-100 text-indigo-700'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {item.type}
                      </span>
                      {item.badge && (
                        <span className="rounded-full bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">
                          {item.badge}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 truncate mt-0.5">{item.subtitle}</p>
                  </div>
                  {item.dateLabel && (
                    <span className="hidden sm:inline text-[10px] text-slate-400 shrink-0 mt-0.5">
                      {formatDateTime(item.dateLabel)}
                    </span>
                  )}
                </label>
              );
            })
          )}
        </div>
      </div>

      {/* Sent History Log */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-slate-600" />
            <h3 className="text-sm font-bold text-slate-900">Sent History</h3>
          </div>
          {status?.logs.length ? (
            <button
              type="button"
              disabled={clearingLogs}
              onClick={() => void handleClearLogs()}
              className="text-[11px] font-semibold text-slate-500 hover:text-red-600 cursor-pointer"
            >
              Clear history
            </button>
          ) : null}
        </div>

        {!status?.logs.length ? (
          <div className="py-8 text-center text-xs text-slate-500">
            <BellOff className="h-6 w-6 mx-auto mb-1.5 text-slate-300" />
            No notifications sent yet.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
            {status.logs.map((log) => (
              <div key={log.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-bold text-slate-800">{log.title}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                        log.triggeredBy === 'auto'
                          ? 'bg-emerald-100 text-emerald-700'
                          : log.triggeredBy === 'scheduled'
                          ? 'bg-purple-100 text-purple-700'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {log.triggeredBy}
                    </span>
                    <span className="rounded-full bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 capitalize">
                      {log.sourceType}
                    </span>
                  </div>
                  {log.body && <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">{log.body}</p>}
                </div>
                <div className="flex sm:flex-col items-center sm:items-end gap-2 sm:gap-0.5 shrink-0 text-[11px]">
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 font-mono-num">
                    <Check className="h-3 w-3" />
                    {log.sentCount}/{log.totalDevices} sent
                    {log.failedCount > 0 && <span className="text-red-600">· {log.failedCount} failed</span>}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                    <Clock className="h-3 w-3" />
                    {formatDateTime(log.createdAt)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
