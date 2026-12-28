import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { GraduationCap } from 'lucide-react';

interface CinematicIntroProps {
  title: string;
  onFinish: () => void;
}

const SPARKS = Array.from({ length: 22 }, (_, i) => ({
  id: i,
  left: `${(i * 4.7 + ((i % 5) * 3.1)) % 98 + 1}%`,
  top: `${(i * 9.3 + ((i % 3) * 14)) % 88 + 6}%`,
  size: i % 4 === 0 ? 3.5 : i % 2 === 0 ? 2.5 : 1.8,
  delay: `${(i % 7) * 0.24}s`,
  duration: `${2.4 + (i % 4) * 0.55}s`,
  drift: `${(i % 2 === 0 ? 1 : -1) * (10 + (i % 5) * 6)}px`,
}));

export function CinematicIntro({ title, onFinish }: CinematicIntroProps) {
  const [exiting, setExiting] = useState(false);
  const displayTitle = (title || 'Exam').trim().toUpperCase();
  const letters = useMemo(() => displayTitle.split(''), [displayTitle]);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      onFinish();
      return;
    }

    const exitTimer = window.setTimeout(() => {
      setExiting(true);
    }, 2450);

    const doneTimer = window.setTimeout(() => {
      onFinish();
    }, 3150);

    return () => {
      window.clearTimeout(exitTimer);
      window.clearTimeout(doneTimer);
    };
  }, [onFinish]);

  function handleSkip() {
    if (exiting) return;
    setExiting(true);
    window.setTimeout(onFinish, 260);
  }

  return (
    <div
      role="presentation"
      onClick={handleSkip}
      className={`fixed inset-0 z-[100] overflow-hidden select-none cursor-pointer cinema-stage ${
        exiting ? 'cinema-stage-exit' : ''
      }`}
    >
      {/* Volumetric Golden Spotlight & Vignette */}
      <div className="absolute inset-0 cinema-vignette" />

      {/* Sweeping Anamorphic Light Beam */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="cinema-beam" />
      </div>

      {/* Floating Golden Stardust Embers */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {SPARKS.map((s) => (
          <span
            key={s.id}
            className="cinema-spark"
            style={
              {
                left: s.left,
                top: s.top,
                width: `${s.size}px`,
                height: `${s.size}px`,
                animationDelay: s.delay,
                animationDuration: s.duration,
                '--spark-drift': s.drift,
              } as CSSProperties
            }
          />
        ))}
      </div>

      {/* Top & Bottom 2.35:1 Cinema Letterbox Bars */}
      <div
        className={`pointer-events-none absolute inset-x-0 top-0 h-[10vh] bg-black cinema-bar-top ${
          exiting ? 'cinema-bar-top-open' : ''
        }`}
      />
      <div
        className={`pointer-events-none absolute inset-x-0 bottom-0 h-[10vh] bg-black cinema-bar-bottom ${
          exiting ? 'cinema-bar-bottom-open' : ''
        }`}
      />

      {/* Center Stage: Royal Crest + Movie Title + Flare */}
      <div className="relative z-10 flex h-full w-full flex-col items-center justify-center px-6 text-center">
        {/* Royal Crest Emblem */}
        <div className="relative mb-6 sm:mb-7 flex items-center justify-center cinema-crest-in">
          <span className="cinema-halo" />
          <span className="cinema-ring" />
          <div className="relative flex h-20 w-20 sm:h-24 sm:w-24 items-center justify-center rounded-3xl royal-crest shadow-[0_0_55px_rgba(229,196,115,0.45)] overflow-hidden">
            <GraduationCap className="h-11 w-11 sm:h-13 sm:w-13 stroke-[2.1] text-[#0b132b]" />
            <span className="cinema-glint" />
          </div>
        </div>

        {/* Movie Title Letters */}
        <div
          className={`flex flex-wrap items-center justify-center cinema-title-wrap ${
            exiting ? 'cinema-title-exit' : ''
          }`}
          style={{ perspective: '900px' }}
        >
          {letters.map((ch, idx) => (
            <span
              key={`${ch}-${idx}`}
              className={`font-royal font-extrabold cinema-letter ${
                displayTitle.length > 10
                  ? 'text-4xl sm:text-6xl md:text-7xl'
                  : 'text-5xl sm:text-7xl md:text-8xl'
              } ${ch === ' ' ? 'w-4 sm:w-7' : ''}`}
              style={{
                animationDelay: `${0.38 + idx * 0.11}s`,
              }}
            >
              {ch === ' ' ? '\u00A0' : ch}
            </span>
          ))}
        </div>

        {/* Anamorphic Horizontal Golden Flare Line */}
        <div className="relative mt-3 sm:mt-4 h-[2px] w-56 sm:w-80 md:w-[420px] flex items-center justify-center">
          <div className="cinema-flare-line" />
          <div className="cinema-flare-core" />
        </div>

        {/* Subtitle Tagline */}
        <div className="mt-4 sm:mt-5 flex items-center gap-3 cinema-subtitle-in">
          <span className="h-px w-8 sm:w-12 bg-gradient-to-r from-transparent to-[#e5c473]/80" />
          <span className="text-[10px] sm:text-xs font-semibold tracking-[0.38em] uppercase text-amber-100/85">
            Official Exam Portal
          </span>
          <span className="h-px w-8 sm:w-12 bg-gradient-to-l from-transparent to-[#e5c473]/80" />
        </div>
      </div>

      {/* Discreet Skip Pill */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          handleSkip();
        }}
        className="absolute right-5 bottom-[12vh] z-20 rounded-full border border-amber-300/35 bg-black/35 px-3.5 py-1 text-[11px] font-semibold tracking-wider uppercase text-amber-100/80 backdrop-blur-xs hover:bg-amber-300/20 hover:text-white transition cursor-pointer"
      >
        Skip ›
      </button>
    </div>
  );
}
