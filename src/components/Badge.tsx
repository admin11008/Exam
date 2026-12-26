import type { ExamWindowState } from '../lib/format';

export function ExamStateBadge({ state }: { state: ExamWindowState }) {
  const styles: Record<ExamWindowState, string> = {
    live: 'bg-emerald-50 text-emerald-800 border-emerald-300 shadow-2xs',
    upcoming: 'bg-amber-50 text-amber-800 border-amber-300 shadow-2xs',
    ended: 'bg-slate-100 text-slate-600 border-slate-300',
    draft: 'bg-violet-50 text-violet-800 border-violet-200',
  };
  const labels: Record<ExamWindowState, string> = {
    live: 'Live Now',
    upcoming: 'Upcoming',
    ended: 'Ended',
    draft: 'Draft',
  };
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold tracking-wide ${styles[state]}`}>
      {state === 'live' && <span className="h-1.5 w-1.5 rounded-full bg-emerald-600 animate-pulse" />}
      {labels[state]}
    </span>
  );
}

export function ZionBadge({ zion }: { zion: string }) {
  return (
    <span className="inline-flex items-center rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-800 border border-amber-300/70 shadow-2xs">
      {zion}
    </span>
  );
}
