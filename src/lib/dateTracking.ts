export type DateSortOrder = 'desc' | 'asc';

export interface DateTrackedEntry<T> {
  item: T;
  dateKey: string; // YYYY-MM-DD in local time, or 'undated'
  primaryMs: number; // reference timestamp for ordering inside a date
  isPassed: boolean;
  isLive: boolean;
}

export interface DateGroup<T> {
  dateKey: string;
  dateOrderMs: number;
  hasActiveOrUpcoming: boolean;
  hasLive: boolean;
  entries: DateTrackedEntry<T>[];
}

export function getLocalDateKey(value?: string | null): string {
  if (!value) return 'undated';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return 'undated';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function getTodayKey(nowMs = Date.now()): string {
  const d = new Date(nowMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function dateKeyToMidnightMs(dateKey: string): number {
  if (!dateKey || dateKey === 'undated') return Number.MAX_SAFE_INTEGER;
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return 0;
  return new Date(y, m - 1, d).getTime();
}

export function isNoticeArchived(
  notice: { status?: 'draft' | 'published' | 'archived' }
): boolean {
  return notice.status === 'archived';
}

export function isNoticeDraft(
  notice: { status?: 'draft' | 'published' | 'archived'; publishAt?: string },
  nowMs = Date.now()
): boolean {
  if (notice.status === 'archived') return false;
  if (notice.status === 'draft') return true;
  if (notice.publishAt) {
    const ms = new Date(notice.publishAt).getTime();
    if (!Number.isNaN(ms) && ms > nowMs) return true;
  }
  return false;
}

export function isNoticeVisibleToMembers(
  notice: { active: boolean; status?: 'draft' | 'published' | 'archived'; publishAt?: string },
  nowMs = Date.now()
): boolean {
  if (!notice.active) return false;
  if (notice.status === 'archived') return false;
  if (isNoticeDraft(notice, nowMs)) return false;
  return true;
}

export function isNoticeTodayOrUpcoming(
  notice: { active: boolean; status?: 'draft' | 'published' | 'archived'; publishAt?: string; examDateTime?: string; createdAt: string },
  nowMs = Date.now()
): boolean {
  if (!isNoticeVisibleToMembers(notice, nowMs)) return false;
  const todayKey = getTodayKey(nowMs);
  if (notice.examDateTime) {
    const dateKey = getLocalDateKey(notice.examDateTime);
    const ms = new Date(notice.examDateTime).getTime();
    return dateKey >= todayKey || (!Number.isNaN(ms) && ms >= nowMs);
  }
  return getLocalDateKey(notice.createdAt) === todayKey;
}

export function formatDateGroupHeader(dateKey: string, todayKey: string): {
  label: string;
  tag: string | null;
  isToday: boolean;
} {
  if (dateKey === 'undated') {
    return { label: 'General Notices', tag: null, isToday: false };
  }
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) {
    return { label: dateKey, tag: null, isToday: false };
  }
  const dt = new Date(y, m - 1, d);
  const formatted = dt.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const isToday = dateKey === todayKey;

  const todayMidnight = dateKeyToMidnightMs(todayKey);
  const targetMidnight = dt.getTime();
  const diffDays = Math.round((targetMidnight - todayMidnight) / 86400000);
  let tag: string | null = null;
  if (diffDays === 0) tag = 'Today';
  else if (diffDays === 1) tag = 'Tomorrow';
  else if (diffDays === -1) tag = 'Yesterday';

  return { label: formatted, tag, isToday };
}

export function groupAndSortByDate<T>(
  entries: DateTrackedEntry<T>[],
  sortOrder: DateSortOrder
): DateGroup<T>[] {
  const map = new Map<string, DateTrackedEntry<T>[]>();
  for (const entry of entries) {
    const list = map.get(entry.dateKey);
    if (list) list.push(entry);
    else map.set(entry.dateKey, [entry]);
  }

  const groups: DateGroup<T>[] = [];
  for (const [dateKey, list] of map.entries()) {
    const sortedEntries = [...list].sort((a, b) => {
      if (sortOrder === 'asc') {
        return a.primaryMs - b.primaryMs;
      }
      // Default ('desc'): active/upcoming items on top (soonest time first), passed items at bottom (most recent first)
      if (a.isPassed !== b.isPassed) {
        return a.isPassed ? 1 : -1;
      }
      if (!a.isPassed) {
        if (a.isLive !== b.isLive) {
          return a.isLive ? -1 : 1;
        }
        return a.primaryMs - b.primaryMs;
      }
      return b.primaryMs - a.primaryMs;
    });

    const hasActiveOrUpcoming = sortedEntries.some((e) => !e.isPassed);
    const hasLive = sortedEntries.some((e) => e.isLive);

    groups.push({
      dateKey,
      dateOrderMs: dateKeyToMidnightMs(dateKey),
      hasActiveOrUpcoming,
      hasLive,
      entries: sortedEntries,
    });
  }

  groups.sort((a, b) => {
    if (sortOrder === 'asc') {
      return a.dateOrderMs - b.dateOrderMs;
    }
    // Default ('desc'): active/upcoming date groups on top (live/soonest date first), passed groups at bottom (most recent first)
    if (a.hasActiveOrUpcoming !== b.hasActiveOrUpcoming) {
      return a.hasActiveOrUpcoming ? -1 : 1;
    }
    if (a.hasActiveOrUpcoming) {
      if (a.hasLive !== b.hasLive) {
        return a.hasLive ? -1 : 1;
      }
      return a.dateOrderMs - b.dateOrderMs;
    }
    return b.dateOrderMs - a.dateOrderMs;
  });

  return groups;
}
