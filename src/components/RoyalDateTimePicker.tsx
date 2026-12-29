import { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react';

interface RoyalDateTimePickerProps {
  value: string; // 'YYYY-MM-DDTHH:mm' for datetime, 'YYYY-MM-DD' for date
  onChange: (next: string) => void;
  mode?: 'datetime' | 'date';
  placeholder?: string;
  allowClear?: boolean;
  compact?: boolean;
  className?: string;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseValue(val: string, mode: 'datetime' | 'date') {
  const now = new Date();
  if (!val || !val.trim()) {
    return {
      hasValue: false,
      year: now.getFullYear(),
      month: now.getMonth(),
      day: now.getDate(),
      hour24: 21,
      minute: 0,
    };
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(val.trim());
  if (!m) {
    return {
      hasValue: false,
      year: now.getFullYear(),
      month: now.getMonth(),
      day: now.getDate(),
      hour24: 21,
      minute: 0,
    };
  }
  return {
    hasValue: true,
    year: Number(m[1]),
    month: Math.max(0, Math.min(11, Number(m[2]) - 1)),
    day: Math.max(1, Math.min(31, Number(m[3]))),
    hour24: mode === 'datetime' && m[4] !== undefined ? Number(m[4]) : 21,
    minute: mode === 'datetime' && m[5] !== undefined ? Number(m[5]) : 0,
  };
}

function formatOut(year: number, month: number, day: number, hour24: number, minute: number, mode: 'datetime' | 'date'): string {
  const datePart = `${year}-${pad2(month + 1)}-${pad2(day)}`;
  if (mode === 'date') return datePart;
  return `${datePart}T${pad2(hour24)}:${pad2(minute)}`;
}

function formatDisplay(val: string, mode: 'datetime' | 'date'): string {
  const p = parseValue(val, mode);
  if (!p.hasValue) return '';
  const dateLabel = `${MONTH_SHORT[p.month]} ${pad2(p.day)}, ${p.year}`;
  if (mode === 'date') return dateLabel;
  const ampm = p.hour24 >= 12 ? 'PM' : 'AM';
  const h12 = p.hour24 % 12 || 12;
  return `${dateLabel} · ${pad2(h12)}:${pad2(p.minute)} ${ampm}`;
}

export function RoyalDateTimePicker({
  value,
  onChange,
  mode = 'datetime',
  placeholder,
  allowClear = false,
  compact = false,
  className = '',
}: RoyalDateTimePickerProps) {
  const [open, setOpen] = useState(false);
  const parsed = useMemo(() => parseValue(value, mode), [value, mode]);

  const [viewYear, setViewYear] = useState(parsed.year);
  const [viewMonth, setViewMonth] = useState(parsed.month);
  const [selYear, setSelYear] = useState(parsed.year);
  const [selMonth, setSelMonth] = useState(parsed.month);
  const [selDay, setSelDay] = useState(parsed.day);
  const [hour24, setHour24] = useState(parsed.hour24);
  const [minute, setMinute] = useState(parsed.minute);
  const [clockView, setClockView] = useState<'hour' | 'minute'>('hour');
  const [activePanel, setActivePanel] = useState<'calendar' | 'clock'>('calendar');

  const containerRef = useRef<HTMLDivElement>(null);
  const prevOpenRef = useRef(false);

  // Sync local draft state ONLY when the picker transitions from closed -> open.
  // Keeping `value` out of this reset prevents clicking Hour / Minute / AM-PM / Preset
  // from jumping back to the Calendar tab or resetting the Clock view.
  useEffect(() => {
    if (open && !prevOpenRef.current) {
      const p = parseValue(value, mode);
      setViewYear(p.year);
      setViewMonth(p.month);
      setSelYear(p.year);
      setSelMonth(p.month);
      setSelDay(p.day);
      setHour24(p.hour24);
      setMinute(p.minute);
      setClockView('hour');
      setActivePanel('calendar');
    }
    prevOpenRef.current = open;
  }, [open, value, mode]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const today = new Date();
  const todayY = today.getFullYear();
  const todayM = today.getMonth();
  const todayD = today.getDate();

  const calendarCells = useMemo(() => {
    const firstDow = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: Array<{ day: number | null }> = [];
    for (let i = 0; i < firstDow; i++) cells.push({ day: null });
    for (let d = 1; d <= daysInMonth; d++) cells.push({ day: d });
    return cells;
  }, [viewYear, viewMonth]);

  const isPM = hour24 >= 12;
  const hour12 = hour24 % 12 || 12;

  function emit(y: number, m: number, d: number, h24: number, min: number) {
    onChange(formatOut(y, m, d, h24, min, mode));
  }

  function handleDayPick(day: number) {
    setSelYear(viewYear);
    setSelMonth(viewMonth);
    setSelDay(day);
    emit(viewYear, viewMonth, day, hour24, minute);
    if (mode === 'date') {
      setOpen(false);
    } else {
      setClockView('hour');
      setActivePanel('clock');
    }
  }

  function setHour12Val(h12: number) {
    const next24 = isPM ? (h12 === 12 ? 12 : h12 + 12) : (h12 === 12 ? 0 : h12);
    setHour24(next24);
    emit(selYear, selMonth, selDay, next24, minute);
    setClockView('minute');
  }

  function setMinuteVal(min: number) {
    const clamped = ((min % 60) + 60) % 60;
    setMinute(clamped);
    emit(selYear, selMonth, selDay, hour24, clamped);
  }

  function toggleAmPm(pm: boolean) {
    if (pm === isPM) return;
    const next24 = pm ? (hour24 % 12) + 12 : hour24 % 12;
    setHour24(next24);
    emit(selYear, selMonth, selDay, next24, minute);
  }

  function prevMonth() {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  }

  function nextMonth() {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  }

  function setNow() {
    const n = new Date();
    const y = n.getFullYear();
    const m = n.getMonth();
    const d = n.getDate();
    const h = n.getHours();
    const min = n.getMinutes();
    setViewYear(y);
    setViewMonth(m);
    setSelYear(y);
    setSelMonth(m);
    setSelDay(d);
    setHour24(h);
    setMinute(min);
    emit(y, m, d, h, min);
    if (mode === 'date') setOpen(false);
  }

  const displayText = formatDisplay(value, mode);
  const handAngle = clockView === 'hour' ? (hour12 % 12) * 30 : minute * 6;
  const clockNumbers = clockView === 'hour'
    ? [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
    : [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <div
        role="button"
        tabIndex={0}
        onClick={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className={`w-full flex items-center justify-between gap-2 rounded-xl border-[1.5px] border-[#bf9134] bg-[#fffdf8] hover:border-[#966816] hover:bg-[#fdf6e5] transition cursor-pointer shadow-2xs ${
          compact ? 'px-2.5 py-1.5 text-xs' : 'px-3.5 py-2 text-sm'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#16244b] text-amber-300 border border-amber-400/50">
            {mode === 'datetime' ? <Clock className="h-3.5 w-3.5" /> : <Calendar className="h-3.5 w-3.5" />}
          </span>
          <span className={`truncate font-semibold font-mono-num ${displayText ? 'text-slate-900' : 'text-slate-400 font-sans font-normal'}`}>
            {displayText || placeholder || (mode === 'datetime' ? 'Select Date & Time...' : 'Select Date...')}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {allowClear && value && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onChange('');
              }}
              className="rounded-md p-0.5 text-slate-500 hover:bg-amber-100 hover:text-rose-700 cursor-pointer"
              title="Clear"
              aria-label="Clear date"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <Calendar className="h-3.5 w-3.5 text-amber-700" />
        </div>
      </div>

      {/* Royal Modal Overlay Picker (works cleanly on both mobile & desktop without clipping) */}
      {open && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-3 sm:p-4 backdrop-blur-xs animate-modal-fade"
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border-2 border-[#c89b3c] bg-[#fffdf7] shadow-[0_24px_64px_rgba(10,15,31,0.42)] overflow-hidden animate-modal-pop"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Royal Navy & Gold Header */}
            <div className="bg-gradient-to-r from-[#0e1836] via-[#1a2b57] to-[#241944] px-4 py-3.5 text-amber-50 border-b-2 border-amber-400/75">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-widest text-amber-300/90">
                    {mode === 'datetime' ? 'Royal Date & Time' : 'Royal Calendar'}
                  </div>
                  <div className="font-royal text-base sm:text-lg font-bold text-amber-100 mt-0.5 leading-tight">
                    {MONTH_SHORT[selMonth]} {pad2(selDay)}, {selYear}
                    {mode === 'datetime' && (
                      <span className="ml-2 font-mono-num text-amber-300">
                        {pad2(hour12)}:{pad2(minute)} {isPM ? 'PM' : 'AM'}
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-lg p-1.5 text-amber-200/80 hover:bg-white/10 hover:text-white cursor-pointer"
                  aria-label="Close picker"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {mode === 'datetime' && (
                <div className="mt-2.5 grid grid-cols-2 gap-1.5 rounded-xl bg-white/10 p-1 border border-amber-300/30">
                  <button
                    type="button"
                    onClick={() => setActivePanel('calendar')}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-bold transition cursor-pointer ${
                      activePanel === 'calendar'
                        ? 'bg-gradient-to-b from-[#e7c675] to-[#b8841f] text-[#0e1836] shadow-xs'
                        : 'text-amber-100/80 hover:text-white'
                    }`}
                  >
                    <Calendar className="h-3.5 w-3.5" />
                    Calendar
                  </button>
                  <button
                    type="button"
                    onClick={() => setActivePanel('clock')}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-bold transition cursor-pointer ${
                      activePanel === 'clock'
                        ? 'bg-gradient-to-b from-[#e7c675] to-[#b8841f] text-[#0e1836] shadow-xs'
                        : 'text-amber-100/80 hover:text-white'
                    }`}
                  >
                    <Clock className="h-3.5 w-3.5" />
                    Clock
                  </button>
                </div>
              )}
            </div>

            {/* Body */}
            <div className="p-4 bg-gradient-to-b from-[#fffdf8] to-[#faf3e3]">
              {activePanel === 'calendar' ? (
                <div className="space-y-3">
                  {/* Month Navigation */}
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={prevMonth}
                      className="rounded-lg border border-[#c89b3c] bg-white p-1.5 text-[#16244b] hover:bg-amber-50 cursor-pointer"
                      aria-label="Previous month"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <div className="font-royal text-sm font-bold text-[#11182c]">
                      {MONTH_NAMES[viewMonth]} {viewYear}
                    </div>
                    <button
                      type="button"
                      onClick={nextMonth}
                      className="rounded-lg border border-[#c89b3c] bg-white p-1.5 text-[#16244b] hover:bg-amber-50 cursor-pointer"
                      aria-label="Next month"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>

                  {/* Weekday Header */}
                  <div className="grid grid-cols-7 text-center">
                    {WEEKDAYS.map((w) => (
                      <div key={w} className="text-[11px] font-extrabold text-[#966816] py-1">
                        {w}
                      </div>
                    ))}
                  </div>

                  {/* Day Grid */}
                  <div className="grid grid-cols-7 gap-1">
                    {calendarCells.map((cell, idx) => {
                      if (cell.day === null) return <div key={`e-${idx}`} />;
                      const isSel =
                        cell.day === selDay && viewMonth === selMonth && viewYear === selYear;
                      const isToday =
                        cell.day === todayD && viewMonth === todayM && viewYear === todayY;
                      return (
                        <button
                          key={cell.day}
                          type="button"
                          onClick={() => handleDayPick(cell.day!)}
                          className={`h-9 w-full rounded-xl text-xs font-bold font-mono-num transition cursor-pointer ${
                            isSel
                              ? 'bg-gradient-to-b from-[#23376e] to-[#111c3b] text-amber-200 ring-2 ring-[#d4a33c] shadow-sm'
                              : isToday
                                ? 'bg-amber-100 text-[#11182c] border-[1.5px] border-[#b8841f]'
                                : 'text-[#11182c] hover:bg-amber-100/80'
                          }`}
                        >
                          {cell.day}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                /* Interactive Royal Analog & Digital Clock */
                <div className="space-y-3.5">
                  {/* Digital Readout + AM/PM */}
                  <div className="flex items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setClockView('hour')}
                      className={`rounded-xl px-3.5 py-2 text-2xl font-extrabold font-mono-num border-[1.5px] cursor-pointer transition ${
                        clockView === 'hour'
                          ? 'bg-[#16244b] text-amber-200 border-[#d4a33c] shadow-xs'
                          : 'bg-white text-[#11182c] border-[#d6ba7d] hover:bg-amber-50'
                      }`}
                    >
                      {pad2(hour12)}
                    </button>
                    <span className="text-xl font-extrabold text-[#966816]">:</span>
                    <button
                      type="button"
                      onClick={() => setClockView('minute')}
                      className={`rounded-xl px-3.5 py-2 text-2xl font-extrabold font-mono-num border-[1.5px] cursor-pointer transition ${
                        clockView === 'minute'
                          ? 'bg-[#16244b] text-amber-200 border-[#d4a33c] shadow-xs'
                          : 'bg-white text-[#11182c] border-[#d6ba7d] hover:bg-amber-50'
                      }`}
                    >
                      {pad2(minute)}
                    </button>

                    <div className="flex flex-col gap-1 ml-1">
                      <button
                        type="button"
                        onClick={() => toggleAmPm(false)}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-extrabold border cursor-pointer transition ${
                          !isPM
                            ? 'bg-gradient-to-b from-[#e7c675] to-[#b8841f] text-[#0e1836] border-[#966816]'
                            : 'bg-white text-slate-600 border-[#d6ba7d] hover:bg-amber-50'
                        }`}
                      >
                        AM
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleAmPm(true)}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-extrabold border cursor-pointer transition ${
                          isPM
                            ? 'bg-gradient-to-b from-[#e7c675] to-[#b8841f] text-[#0e1836] border-[#966816]'
                            : 'bg-white text-slate-600 border-[#d6ba7d] hover:bg-amber-50'
                        }`}
                      >
                        PM
                      </button>
                    </div>
                  </div>

                  {/* Royal Analog Clock Dial */}
                  <div className="relative mx-auto h-52 w-52 rounded-full bg-gradient-to-b from-[#132044] to-[#0b132b] border-2 border-[#d4a33c] shadow-[inset_0_0_24px_rgba(212,163,60,0.18),0_8px_20px_rgba(14,24,54,0.28)]">
                    {/* Inner hairline gold ring */}
                    <div className="absolute inset-2 rounded-full border border-amber-300/25 pointer-events-none" />

                    {/* Rotating Gold Hand */}
                    <div
                      className="absolute left-1/2 bottom-1/2 w-[3px] h-[74px] -ml-[1.5px] origin-bottom rounded-full bg-gradient-to-t from-[#f5d782] to-[#c69533] transition-transform duration-200 pointer-events-none"
                      style={{ transform: `rotate(${handAngle}deg)` }}
                    />
                    {/* Center Gold Pin */}
                    <div className="absolute left-1/2 top-1/2 h-3.5 w-3.5 -ml-[7px] -mt-[7px] rounded-full bg-amber-300 ring-2 ring-[#0e1836] pointer-events-none" />

                    {/* Dial Numbers */}
                    {clockNumbers.map((num, idx) => {
                      const angleRad = ((idx * 30 - 90) * Math.PI) / 180;
                      const radius = 80;
                      const x = 104 + radius * Math.cos(angleRad);
                      const y = 104 + radius * Math.sin(angleRad);
                      const isSelected = clockView === 'hour' ? hour12 === num : minute === num;
                      return (
                        <button
                          key={num}
                          type="button"
                          onClick={() => (clockView === 'hour' ? setHour12Val(num) : setMinuteVal(num))}
                          style={{ left: `${x}px`, top: `${y}px` }}
                          className={`absolute -ml-4 -mt-4 h-8 w-8 rounded-full text-xs font-extrabold font-mono-num flex items-center justify-center cursor-pointer transition ${
                            isSelected
                              ? 'bg-gradient-to-b from-[#f3d47d] to-[#b8841f] text-[#0e1836] shadow-md scale-110'
                              : 'text-amber-100/90 hover:bg-amber-300/20 hover:text-white'
                          }`}
                        >
                          {clockView === 'minute' ? pad2(num) : num}
                        </button>
                      );
                    })}
                  </div>

                  {/* Quick Time Presets + Fine Minute Adjust */}
                  <div className="flex flex-wrap items-center justify-center gap-1.5">
                    {[
                      { label: '9:00 AM', h: 9, m: 0 },
                      { label: '6:00 PM', h: 18, m: 0 },
                      { label: '9:00 PM', h: 21, m: 0 },
                      { label: '10:00 PM', h: 22, m: 0 },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setHour24(preset.h);
                          setMinute(preset.m);
                          emit(selYear, selMonth, selDay, preset.h, preset.m);
                        }}
                        className="rounded-lg border border-[#c89b3c] bg-white px-2 py-1 text-[11px] font-bold text-[#16244b] hover:bg-amber-100 cursor-pointer"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between gap-2 border-t border-[#e0c482] bg-[#f7ecd2] px-4 py-2.5">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={setNow}
                  className="rounded-lg border border-[#b8841f] bg-white px-2.5 py-1 text-xs font-bold text-[#16244b] hover:bg-amber-50 cursor-pointer"
                >
                  {mode === 'datetime' ? 'Now' : 'Today'}
                </button>
                {allowClear && (
                  <button
                    type="button"
                    onClick={() => {
                      onChange('');
                      setOpen(false);
                    }}
                    className="rounded-lg px-2 py-1 text-xs font-bold text-rose-700 hover:bg-rose-50 cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  emit(selYear, selMonth, selDay, hour24, minute);
                  setOpen(false);
                }}
                className="rounded-xl royal-btn-gold px-4 py-1.5 text-xs font-extrabold cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
