import type { ExamWindowState } from '../lib/format';

export function ExamStateBadge({ state }: { state: ExamWindowState }) {
  const styles: Record<ExamWindowState, string> = {
    live: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    upcoming: 'bg-amber-50 text-amber-700 border-amber-200',
    ended: 'bg-slate-100 text-slate-600 border-slate-200',
    draft: 'bg-purple-50 text-purple-700 border-purple-200',
  };
  const labels: Record<ExamWindowState, string> = {
    live: 'Live Now',
    upcoming: 'Upcoming',
    ended: 'Ended',
    draft: 'Draft',
  };
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${styles[state]}`}>
      {state === 'live' && <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />}
      {labels[state]}
    </span>
  );
}

export function ZionBadge({ zion }: { zion: string }) {
  return (
    <span className="inline-flex items-center rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700 ring-1 ring-inset ring-indigo-600/15">
      {zion}
    </span>
  );
}
