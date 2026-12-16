import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  X,
} from 'lucide-react';
import { formatShortDate } from '../lib/format';
import { getTodayKey, type DateSortOrder } from '../lib/dateTracking';

export interface DateMarkerInfo {
  total: number;
  hasLive: boolean;
  hasUpcoming: boolean;
}

interface DateCalendarFilterProps {
  selectedDate: string | null;
  onSelectDate: (dateKey: string | null) => void;
  sortOrder: DateSortOrder;
  onToggleSort: () => void;
  dateMarkers: Record<string, DateMarkerInfo>;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function DateCalendarFilter({
  selectedDate,
  onSelectDate,
  sortOrder,
  onToggleSort,
  dateMarkers,
}: DateCalendarFilterProps) {
  const [open, setOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  const todayKey = getTodayKey();
  const initialDate = selectedDate ? new Date(`${selectedDate}T00:00:00`) : new Date();
  const [viewYear, setViewYear] = useState(initialDate.getFullYear());
  const [viewMonth, setViewMonth] = useState(initialDate.getMonth());

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    if (open) document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const monthLabel = useMemo(() => {
    return new Date(viewYear, viewMonth, 1).toLocaleDateString(undefined, {
      month: 'long',
      year: 'numeric',
    });
  }, [viewYear, viewMonth]);

  const calendarCells = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: Array<{ day: number | null; dateKey: string | null }> = [];
    for (let i = 0; i < firstDay; i++) cells.push({ day: null, dateKey: null });
    const pad = (n: number) => String(n).padStart(2, '0');
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({
        day: d,
        dateKey: `${viewYear}-${pad(viewMonth + 1)}-${pad(d)}`,
      });
    }
    return cells;
  }, [viewYear, viewMonth]);

  function stepMonth(delta: number) {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  }

  return (
    <div className="inline-flex items-center gap-1.5 relative" ref={popoverRef}>
      {/* Calendar Picker Trigger */}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold cursor-pointer transition ${
          selectedDate
            ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
        }`}
        title="Track by Calendar Date"
      >
        <CalendarDays className="h-3.5 w-3.5" />
        <span>{selectedDate ? formatShortDate(selectedDate) : 'Calendar'}</span>
      </button>

      {selectedDate && (
        <button
          type="button"
          onClick={() => onSelectDate(null)}
          className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
          title="Show all dates"
          aria-label="Clear selected date"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}

      {/* Icon-Only Sort Button (No text label) */}
      <button
        type="button"
        onClick={onToggleSort}
        className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border cursor-pointer transition ${
          sortOrder === 'desc'
            ? 'border-indigo-200 bg-indigo-50/70 text-indigo-700 hover:bg-indigo-100'
            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
        }`}
        title={
          sortOrder === 'desc'
            ? 'Next upcoming first, passed at bottom (click for chronological)'
            : 'Chronological oldest first (click for next upcoming first)'
        }
        aria-label={sortOrder === 'desc' ? 'Next upcoming first' : 'Chronological oldest first'}
      >
        {sortOrder === 'desc' ? (
          <ArrowDownWideNarrow className="h-4 w-4" />
        ) : (
          <ArrowUpNarrowWide className="h-4 w-4" />
        )}
      </button>

      {/* Month Calendar Popover */}
      {open && (
        <div className="absolute left-0 sm:left-auto sm:right-0 top-full z-40 mt-1.5 w-72 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xl space-y-3">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => stepMonth(-1)}
              className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 cursor-pointer"
              aria-label="Previous month"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <div className="text-xs font-bold text-slate-900">{monthLabel}</div>
            <button
              type="button"
              onClick={() => stepMonth(1)}
              className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 cursor-pointer"
              aria-label="Next month"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-semibold text-slate-400">
            {WEEKDAYS.map((w) => (
              <div key={w} className="py-1">
                {w}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-xs">
            {calendarCells.map((cell, idx) => {
              if (!cell.day || !cell.dateKey) {
                return <div key={`empty-${idx}`} className="h-8" />;
              }
              const marker = dateMarkers[cell.dateKey];
              const isSelected = selectedDate === cell.dateKey;
              const isToday = cell.dateKey === todayKey;

              return (
                <button
                  key={cell.dateKey}
                  type="button"
                  onClick={() => {
                    onSelectDate(isSelected ? null : cell.dateKey);
                    setOpen(false);
                  }}
                  className={`relative h-8 rounded-lg flex flex-col items-center justify-center font-mono-num cursor-pointer transition ${
                    isSelected
                      ? 'bg-indigo-600 text-white font-bold'
                      : isToday
                        ? 'bg-indigo-50 text-indigo-700 font-bold ring-1 ring-indigo-300'
                        : marker
                          ? 'bg-slate-50 text-slate-900 font-semibold hover:bg-indigo-50'
                          : 'text-slate-600 hover:bg-slate-50'
                  }`}
                  title={marker ? `${marker.total} item(s) on ${cell.dateKey}` : cell.dateKey}
                >
                  <span className="leading-none">{cell.day}</span>
                  {marker && (
                    <span
                      className={`mt-0.5 h-1.5 w-1.5 rounded-full ${
                        isSelected
                          ? 'bg-white'
                          : marker.hasLive
                            ? 'bg-emerald-500'
                            : marker.hasUpcoming
                              ? 'bg-amber-500'
                              : 'bg-slate-400'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between border-t border-slate-100 pt-2 text-[11px]">
            <button
              type="button"
              onClick={() => {
                const now = new Date();
                setViewYear(now.getFullYear());
                setViewMonth(now.getMonth());
                onSelectDate(todayKey);
                setOpen(false);
              }}
              className="font-semibold text-indigo-600 hover:underline cursor-pointer"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => {
                onSelectDate(null);
                setOpen(false);
              }}
              className="font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              All Dates
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
