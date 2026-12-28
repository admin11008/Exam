import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { GraduationCap, Volume2, VolumeX } from 'lucide-react';

interface CinematicIntroProps {
  title: string;
  onFinish: () => void;
}

const SPARKS = Array.from({ length: 22 }, (_, i) => ({
  id: i,
  left: `${((i * 4.7 + (i % 5) * 3.1) % 98) + 1}%`,
  top: `${((i * 9.3 + (i % 3) * 14) % 88) + 6}%`,
  size: i % 4 === 0 ? 3.5 : i % 2 === 0 ? 2.5 : 1.8,
  delay: `${(i % 7) * 0.24}s`,
  duration: `${2.4 + (i % 4) * 0.55}s`,
  drift: `${(i % 2 === 0 ? 1 : -1) * (10 + (i % 5) * 6)}px`,
}));

function scheduleCinematicAudio(ctx: AudioContext) {
  const now = ctx.currentTime + 0.03;

  // Master bus with gentle limiter-like headroom
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.0001, now);
  master.gain.linearRampToValueAtTime(0.55, now + 0.18);
  master.gain.setValueAtTime(0.55, now + 2.15);
  master.gain.exponentialRampToValueAtTime(0.0001, now + 3.15);
  master.connect(ctx.destination);

  // 1. Deep cinematic bass boom / swell (D1 -> D2 feel)
  const bassOsc = ctx.createOscillator();
  const bassFilter = ctx.createBiquadFilter();
  const bassGain = ctx.createGain();
  bassOsc.type = 'triangle';
  bassOsc.frequency.setValueAtTime(55, now);
  bassOsc.frequency.exponentialRampToValueAtTime(73.42, now + 1.05); // D2
  bassOsc.frequency.exponentialRampToValueAtTime(55, now + 2.9);
  bassFilter.type = 'lowpass';
  bassFilter.frequency.setValueAtTime(160, now);
  bassFilter.frequency.exponentialRampToValueAtTime(360, now + 1.1);
  bassFilter.frequency.exponentialRampToValueAtTime(120, now + 2.9);
  bassGain.gain.setValueAtTime(0.0001, now);
  bassGain.gain.exponentialRampToValueAtTime(0.42, now + 0.55);
  bassGain.gain.exponentialRampToValueAtTime(0.18, now + 1.8);
  bassGain.gain.exponentialRampToValueAtTime(0.0001, now + 3.05);
  bassOsc.connect(bassFilter);
  bassFilter.connect(bassGain);
  bassGain.connect(master);
  bassOsc.start(now);
  bassOsc.stop(now + 3.1);

  // 2. Golden rising air whoosh sweeping into the lens flare
  const noiseDuration = 1.6;
  const sampleCount = Math.floor(ctx.sampleRate * noiseDuration);
  const noiseBuf = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
  const data = noiseBuf.getChannelData(0);
  for (let i = 0; i < sampleCount; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  const noiseSrc = ctx.createBufferSource();
  noiseSrc.buffer = noiseBuf;
  const noiseFilter = ctx.createBiquadFilter();
  noiseFilter.type = 'bandpass';
  noiseFilter.Q.setValueAtTime(2.6, now);
  noiseFilter.frequency.setValueAtTime(280, now + 0.05);
  noiseFilter.frequency.exponentialRampToValueAtTime(2400, now + 1.05);
  noiseFilter.frequency.exponentialRampToValueAtTime(800, now + 1.55);
  const noiseGain = ctx.createGain();
  noiseGain.gain.setValueAtTime(0.0001, now);
  noiseGain.gain.exponentialRampToValueAtTime(0.14, now + 0.92);
  noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.55);
  noiseSrc.connect(noiseFilter);
  noiseFilter.connect(noiseGain);
  noiseGain.connect(master);
  noiseSrc.start(now + 0.05);
  noiseSrc.stop(now + 1.62);

  // 3. Royal orchestral chord bloom (warm Dmaj9 pad)
  const chordNotes = [
    { freq: 146.83, type: 'sawtooth' as OscillatorType, gain: 0.055, delay: 0.25 }, // D3
    { freq: 220.0, type: 'triangle' as OscillatorType, gain: 0.09, delay: 0.35 },  // A3
    { freq: 293.66, type: 'sine' as OscillatorType, gain: 0.12, delay: 0.5 },      // D4
    { freq: 369.99, type: 'triangle' as OscillatorType, gain: 0.065, delay: 0.65 }, // F#4
    { freq: 440.0, type: 'sine' as OscillatorType, gain: 0.08, delay: 0.85 },      // A4
    { freq: 659.25, type: 'sine' as OscillatorType, gain: 0.05, delay: 1.08 },     // E5
  ];

  const padFilter = ctx.createBiquadFilter();
  padFilter.type = 'lowpass';
  padFilter.frequency.setValueAtTime(600, now);
  padFilter.frequency.exponentialRampToValueAtTime(2600, now + 1.15);
  padFilter.frequency.exponentialRampToValueAtTime(950, now + 3.0);
  padFilter.connect(master);

  for (const n of chordNotes) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = n.type;
    osc.frequency.setValueAtTime(n.freq, now + n.delay);
    g.gain.setValueAtTime(0.0001, now + n.delay);
    g.gain.exponentialRampToValueAtTime(n.gain, now + n.delay + 0.55);
    g.gain.exponentialRampToValueAtTime(n.gain * 0.55, now + 2.1);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 3.08);
    osc.connect(g);
    g.connect(padFilter);
    osc.start(now + n.delay);
    osc.stop(now + 3.12);
  }

  // 4. Crisp crystalline flare chimes (at title lock / golden flare ~1.08s)
  const chimes = [
    { offset: 1.05, freq: 880.0, peak: 0.085, dur: 0.9 },     // A5
    { offset: 1.14, freq: 1174.66, peak: 0.09, dur: 1.05 },   // D6
    { offset: 1.24, freq: 1479.98, peak: 0.06, dur: 1.15 },   // F#6
  ];
  for (const c of chimes) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const t = now + c.offset;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(c.freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(c.peak, t + 0.018);
    g.gain.exponentialRampToValueAtTime(0.0001, t + c.dur);
    osc.connect(g);
    g.connect(master);
    osc.start(t);
    osc.stop(t + c.dur + 0.04);
  }
}

export function CinematicIntro({ title, onFinish }: CinematicIntroProps) {
  const [exiting, setExiting] = useState(false);
  const [muted, setMuted] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const soundPlayedRef = useRef(false);
  const finishedRef = useRef(false);
  const mutedRef = useRef(false);
  const displayTitle = (title || 'Exam').trim().toUpperCase();
  const letters = useMemo(() => displayTitle.split(''), [displayTitle]);

  const closeAudio = useCallback(() => {
    const ctx = audioCtxRef.current;
    audioCtxRef.current = null;
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => undefined);
    }
  }, []);

  const playIntroSound = useCallback(async () => {
    if (soundPlayedRef.current || mutedRef.current || finishedRef.current) return;
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      let ctx = audioCtxRef.current;
      if (!ctx || ctx.state === 'closed') {
        ctx = new AudioCtx();
        audioCtxRef.current = ctx;
      }
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => undefined);
      }
      if (ctx.state === 'running' && !soundPlayedRef.current && !mutedRef.current && !finishedRef.current) {
        soundPlayedRef.current = true;
        setAudioBlocked(false);
        scheduleCinematicAudio(ctx);
      } else if (ctx.state !== 'running') {
        setAudioBlocked(true);
      }
    } catch {
      setAudioBlocked(true);
    }
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      onFinish();
      return;
    }

    // Attempt cinematic sound immediately on every app open
    void playIntroSound();

    // If browser autoplay policy blocks sound before first gesture, unlock on first tap/key
    const onFirstGesture = (ev: Event) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest('button')) return;
      if (!soundPlayedRef.current && !mutedRef.current) {
        void playIntroSound();
      }
    };
    window.addEventListener('pointerdown', onFirstGesture, { passive: true });
    window.addEventListener('keydown', onFirstGesture, { passive: true });

    const exitTimer = window.setTimeout(() => {
      setExiting(true);
    }, 2650);

    const doneTimer = window.setTimeout(() => {
      finishedRef.current = true;
      closeAudio();
      onFinish();
    }, 3350);

    return () => {
      window.removeEventListener('pointerdown', onFirstGesture);
      window.removeEventListener('keydown', onFirstGesture);
      window.clearTimeout(exitTimer);
      window.clearTimeout(doneTimer);
    };
  }, [onFinish, playIntroSound, closeAudio]);

  useEffect(() => {
    return () => {
      finishedRef.current = true;
      closeAudio();
    };
  }, [closeAudio]);

  function handleToggleMute(e: { stopPropagation: () => void }) {
    e.stopPropagation();
    if (!mutedRef.current && audioBlocked) {
      soundPlayedRef.current = false;
      void playIntroSound();
      return;
    }
    if (!mutedRef.current) {
      mutedRef.current = true;
      setMuted(true);
      setAudioBlocked(false);
      closeAudio();
    } else {
      mutedRef.current = false;
      setMuted(false);
      soundPlayedRef.current = false;
      void playIntroSound();
    }
  }

  function handleSkip() {
    if (exiting || finishedRef.current) return;
    finishedRef.current = true;
    setExiting(true);
    closeAudio();
    window.setTimeout(onFinish, 260);
  }

  function handleStageClick() {
    if (audioBlocked && !mutedRef.current) {
      soundPlayedRef.current = false;
      void playIntroSound();
      return;
    }
    handleSkip();
  }

  return (
    <div
      role="presentation"
      onClick={handleStageClick}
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

      {/* Sound Indicator / Toggle (left) */}
      <button
        type="button"
        onClick={handleToggleMute}
        aria-label={muted ? 'Unmute intro sound' : 'Mute intro sound'}
        className="absolute left-5 bottom-[12vh] z-20 inline-flex items-center gap-1.5 rounded-full border border-amber-300/35 bg-black/35 px-3 py-1 text-[11px] font-semibold tracking-wider text-amber-100/85 backdrop-blur-xs hover:bg-amber-300/20 hover:text-white transition cursor-pointer"
      >
        {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5 text-amber-300" />}
        <span>{muted ? 'Sound Off' : audioBlocked ? 'Tap for Sound' : 'Sound'}</span>
      </button>

      {/* Discreet Skip Pill (right) */}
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
