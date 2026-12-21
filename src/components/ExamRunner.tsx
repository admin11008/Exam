import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Award,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Info,
  PartyPopper,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  SkipForward,
  Sparkles,
  Trophy,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import type { Exam, Participant, Question, SubmissionWithDetails } from '../../shared/types';
import { api } from '../lib/api';
import { formatDateTime, formatDuration, getExamWindowState } from '../lib/format';
import { ExamStateBadge, ZionBadge } from './Badge';
import { RichContent } from './RichContent';

interface ExamRunnerProps {
  examId: string;
  allExams?: Exam[];
  participants: Participant[];
  isAdmin: boolean;
  initialPracticeMode?: boolean;
  liveToken?: string | null;
  liveRevision?: number;
  preselectedParticipantId?: string | null;
  completedExamIdsInSession?: string[];
  onContinueNextExam?: (nextExam: Exam, completedExamId: string, participantId: string) => void;
  onBack: () => void;
  onViewScoreboard: () => void;
}

const CONFETTI_PARTICLES = Array.from({ length: 36 }, (_, i) => {
  const colors = ['#6366f1', '#10b981', '#f59e0b', '#ec4899', '#06b6d4', '#8b5cf6', '#f97316', '#22c55e'];
  const angle = ((i * 360) / 36 + (i % 3) * 7) * (Math.PI / 180);
  const dist = 120 + (i % 5) * 42;
  return {
    id: i,
    color: colors[i % colors.length],
    tx: Math.round(Math.cos(angle) * dist),
    ty: Math.round(Math.sin(angle) * dist + 40),
    rot: `${(i % 2 === 0 ? 1 : -1) * (180 + (i % 4) * 90)}deg`,
    delay: `${(i % 6) * 0.045}s`,
    dur: `${1.45 + (i % 4) * 0.22}s`,
    size: 7 + (i % 4) * 2.5,
    isCircle: i % 3 === 0,
  };
});

function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function ExamRunner({
  examId,
  allExams = [],
  participants,
  isAdmin,
  initialPracticeMode = false,
  liveToken = null,
  liveRevision = 0,
  preselectedParticipantId = null,
  completedExamIdsInSession = [],
  onContinueNextExam,
  onBack,
  onViewScoreboard,
}: ExamRunnerProps) {
  const [exam, setExam] = useState<Exam | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [practiceActive, setPracticeActive] = useState(initialPracticeMode);
  const [liveLinkStatus, setLiveLinkStatus] = useState<{
    loading: boolean;
    valid: boolean;
    expired: boolean;
    revoked: boolean;
    expiresAt: string;
    durationMinutes: number;
  } | null>(null);

  const [selectedParticipantId, setSelectedParticipantId] = useState(preselectedParticipantId || '');
  const [nameDropdownOpen, setNameDropdownOpen] = useState(false);
  const [namePopupOpen, setNamePopupOpen] = useState(false);
  const [adminSkippedName, setAdminSkippedName] = useState(false);
  const [nameSearch, setNameSearch] = useState('');
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [alreadySubmitted, setAlreadySubmitted] = useState<{
    score: number;
    maxScore: number;
    percentage: number;
    passed: boolean;
    submittedAt: string;
  } | null>(null);

  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [startedAt, setStartedAt] = useState(() => new Date().toISOString());
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [soundEnabled, setSoundEnabled] = useState(true);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastAlertSecondRef = useRef<number | null>(null);
  const lastFiveMinRef = useRef<number | null>(null);
  const activeUtterancesRef = useRef<SpeechSynthesisUtterance[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [confirmUnanswered, setConfirmUnanswered] = useState<number[] | null>(null);
  const [result, setResult] = useState<SubmissionWithDetails | null>(null);
  const [postSubmitModal, setPostSubmitModal] = useState<
    | null
    | { type: 'next-exam'; nextExam: Exam; remainingCount: number }
    | { type: 'celebration' }
  >(null);
  const [celebrationBurstKey, setCelebrationBurstKey] = useState(0);
  const [participantSubmittedIds, setParticipantSubmittedIds] = useState<string[]>([]);

  function unlockAudio() {
    if (typeof window === 'undefined') return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      if (audioCtxRef.current.state === 'suspended') {
        void audioCtxRef.current.resume();
      }
    } catch {
      // ignore Web Audio restrictions
    }
  }

  function triggerAudioNotes(notes: Array<{ offset: number; freq: number; duration: number; peak: number; type?: OscillatorType }>) {
    const ctx = audioCtxRef.current;
    if (!ctx) return;
    try {
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }
      for (const n of notes) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const t0 = ctx.currentTime + n.offset;
        osc.type = n.type || 'sine';
        osc.frequency.setValueAtTime(n.freq, t0);
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.exponentialRampToValueAtTime(n.peak, t0 + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + n.duration + 0.02);
      }
    } catch {
      // ignore audio playback errors
    }
  }

  function playAlarmBeep(urgent: boolean, isFinal: boolean) {
    if (isFinal) {
      triggerAudioNotes([
        { offset: 0, freq: 660, duration: 0.2, peak: 0.2 },
        { offset: 0.22, freq: 880, duration: 0.35, peak: 0.22 },
      ]);
    } else if (urgent) {
      triggerAudioNotes([
        { offset: 0, freq: 980, duration: 0.1, peak: 0.18 },
        { offset: 0.14, freq: 980, duration: 0.1, peak: 0.18 },
      ]);
    } else {
      triggerAudioNotes([{ offset: 0, freq: 820, duration: 0.13, peak: 0.15 }]);
    }
  }

  function playSelectCue() {
    if (!soundEnabled) return;
    unlockAudio();
    triggerAudioNotes([
      { offset: 0, freq: 660, duration: 0.065, peak: 0.09, type: 'sine' },
      { offset: 0.055, freq: 988, duration: 0.09, peak: 0.085, type: 'sine' },
    ]);
  }

  function playChangeCue() {
    if (!soundEnabled) return;
    unlockAudio();
    triggerAudioNotes([
      { offset: 0, freq: 784, duration: 0.055, peak: 0.08, type: 'triangle' },
      { offset: 0.05, freq: 587, duration: 0.055, peak: 0.075, type: 'triangle' },
      { offset: 0.1, freq: 880, duration: 0.085, peak: 0.085, type: 'sine' },
    ]);
  }

  function playSubmitChime(delaySec = 0) {
    if (!soundEnabled) return;
    unlockAudio();
    triggerAudioNotes([
      { offset: delaySec + 0, freq: 523.25, duration: 0.12, peak: 0.14, type: 'sine' },
      { offset: delaySec + 0.1, freq: 659.25, duration: 0.12, peak: 0.14, type: 'sine' },
      { offset: delaySec + 0.2, freq: 783.99, duration: 0.14, peak: 0.15, type: 'sine' },
      { offset: delaySec + 0.31, freq: 1046.5, duration: 0.26, peak: 0.16, type: 'sine' },
    ]);
  }

  function playCelebrationFanfare(delaySec = 0) {
    if (!soundEnabled) return;
    unlockAudio();
    triggerAudioNotes([
      { offset: delaySec + 0.0, freq: 523.25, duration: 0.12, peak: 0.15, type: 'triangle' },
      { offset: delaySec + 0.11, freq: 659.25, duration: 0.12, peak: 0.15, type: 'triangle' },
      { offset: delaySec + 0.22, freq: 783.99, duration: 0.14, peak: 0.16, type: 'triangle' },
      { offset: delaySec + 0.34, freq: 1046.5, duration: 0.28, peak: 0.18, type: 'sine' },
      { offset: delaySec + 0.5, freq: 1318.5, duration: 0.35, peak: 0.17, type: 'sine' },
    ]);
  }

  function speakCountdown(text: string, queue = false) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      const synth = window.speechSynthesis;
      if (!queue && (synth.speaking || synth.pending)) {
        synth.cancel();
      }
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'en-US';
      utter.rate = text.length <= 2 ? 1.15 : 1.03;
      utter.pitch = 1.0;
      utter.volume = 1.0;
      // Keep reference until utterance finishes so Chromium GC never cuts off speech mid-word
      activeUtterancesRef.current.push(utter);
      const cleanup = () => {
        activeUtterancesRef.current = activeUtterancesRef.current.filter((u) => u !== utter);
      };
      utter.onend = cleanup;
      utter.onerror = cleanup;
      synth.speak(utter);
    } catch {
      // ignore speech synthesis errors
    }
  }

  const activeParticipants = useMemo(
    () =>
      participants
        .filter((p) => p.active && p.approvalStatus !== 'pending')
        .sort((a, b) => a.fullName.localeCompare(b.fullName)),
    [participants]
  );

  const selectedParticipant = useMemo(
    () => activeParticipants.find((p) => p.id === selectedParticipantId) || null,
    [activeParticipants, selectedParticipantId]
  );

  const filteredParticipants = useMemo(() => {
    const q = nameSearch.trim().toLowerCase();
    if (!q) return activeParticipants;
    return activeParticipants.filter(
      (p) =>
        p.fullName.toLowerCase().includes(q) ||
        p.zion.toLowerCase().includes(q) ||
        (p.memberCode ?? '').toLowerCase().includes(q)
    );
  }, [activeParticipants, nameSearch]);

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setNameDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  useEffect(() => {
    setPracticeActive(initialPracticeMode);
  }, [examId, initialPracticeMode]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError('');
    setResult(null);
    setPostSubmitModal(null);
    setAnswers({});
    setSelectedParticipantId(preselectedParticipantId || '');
    setNamePopupOpen(false);
    setAdminSkippedName(false);
    setAlreadySubmitted(null);
    setElapsedSeconds(0);
    setStartedAt(new Date().toISOString());
    lastAlertSecondRef.current = null;
    lastFiveMinRef.current = null;

    api
      .getExam(examId, true)
      .then((data) => {
        if (!active) return;
        let qs = data.questions || [];
        if (data.shuffleQuestions) qs = shuffleArray(qs);
        if (data.shuffleOptions) {
          qs = qs.map((q) => ({ ...q, options: shuffleArray(q.options) }));
        }
        setExam({ ...data, questions: qs });
        if (preselectedParticipantId && soundEnabled && !initialPracticeMode) {
          unlockAudio();
          speakCountdown('Welcome, All the best');
        }
      })
      .catch((err) => {
        if (active) setLoadError(err instanceof Error ? err.message : 'Failed to load exam');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [examId, preselectedParticipantId]);

  useEffect(() => {
    if (!selectedParticipantId) {
      setParticipantSubmittedIds([]);
      return;
    }
    let active = true;
    api
      .getSubmissions({ participantId: selectedParticipantId })
      .then((subs) => {
        if (!active) return;
        setParticipantSubmittedIds(Array.from(new Set(subs.map((s) => s.examId))));
      })
      .catch(() => {
        if (active) setParticipantSubmittedIds([]);
      });
    return () => {
      active = false;
    };
  }, [selectedParticipantId]);

  // Silent live refresh when server broadcasts updates
  useEffect(() => {
    if (!liveRevision || loading) return;
    let active = true;
    api
      .getExam(examId, true)
      .then((data) => {
        if (!active) return;
        setExam((prev) => {
          if (!prev) return data;
          const incoming = data.questions || [];
          const prevQs = prev.questions || [];
          const incomingById = new Map(incoming.map((q) => [q.id, q]));
          const sameIds =
            incoming.length === prevQs.length && prevQs.every((q) => incomingById.has(q.id));
          if (sameIds) {
            const mergedQs = prevQs.map((pq) => {
              const latestQ = incomingById.get(pq.id)!;
              const optOrder = new Map(latestQ.options.map((o) => [o.id, o]));
              const sameOpts =
                latestQ.options.length === pq.options.length &&
                pq.options.every((o) => optOrder.has(o.id));
              return {
                ...latestQ,
                options: sameOpts ? pq.options.map((o) => optOrder.get(o.id)!) : latestQ.options,
              };
            });
            return { ...data, questions: mergedQs };
          }
          return data;
        });
      })
      .catch(() => {
        // ignore transient refresh failure
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveRevision]);

  // Verify Instant Live Link token when ?live=<token> is present (also refreshes live on SSE updates)
  useEffect(() => {
    if (!liveToken) {
      setLiveLinkStatus(null);
      return;
    }
    let active = true;
    setLiveLinkStatus((prev) =>
      prev ? prev : { loading: true, valid: false, expired: false, revoked: false, expiresAt: '', durationMinutes: 0 }
    );
    api
      .getExamLiveLinkStatus(examId, liveToken)
      .then((res) => {
        if (!active) return;
        setLiveLinkStatus({
          loading: false,
          valid: res.valid,
          expired: res.expired,
          revoked: res.revoked,
          expiresAt: res.expiresAt,
          durationMinutes: res.durationMinutes,
        });
      })
      .catch(() => {
        if (active) {
          setLiveLinkStatus({
            loading: false,
            valid: false,
            expired: false,
            revoked: true,
            expiresAt: '',
            durationMinutes: 0,
          });
        }
      });
    return () => {
      active = false;
    };
  }, [examId, liveToken, liveRevision]);

  const isPracticeMode = Boolean(
    practiceActive &&
      !liveToken &&
      exam &&
      exam.status === 'published' &&
      getExamWindowState(exam, new Date(nowMs)) === 'ended'
  );

  // Check if selected participant already submitted (skipped in Practice Mode or after Result is shown)
  useEffect(() => {
    if (!exam || !selectedParticipantId || isPracticeMode) {
      setAlreadySubmitted(null);
      return;
    }
    if (result) return;
    let active = true;
    api
      .getParticipantExamStatus(exam.id, selectedParticipantId)
      .then((res) => {
        if (!active) return;
        if (res.hasSubmitted && (!exam.allowRetake || Boolean(liveToken)) && res.latest) {
          setAlreadySubmitted(res.latest);
        } else {
          setAlreadySubmitted(null);
        }
      })
      .catch(() => {
        if (active) setAlreadySubmitted(null);
      });
    return () => {
      active = false;
    };
  }, [exam, selectedParticipantId, isPracticeMode, liveToken, result]);

  // Timer tick (always track clock for scheduled start/end; advance elapsed timer once participant enters)
  useEffect(() => {
    if (!exam || result) return;
    const timer = setInterval(() => {
      if (isPracticeMode || selectedParticipantId || adminSkippedName) {
        setElapsedSeconds((s) => s + 1);
      }
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [exam, result, isPracticeMode, selectedParticipantId, adminSkippedName]);

  const startedOutsideLiveWindow = useMemo(() => {
    if (!exam) return false;
    return getExamWindowState(exam, new Date(startedAt)) !== 'live';
  }, [exam, startedAt]);

  const liveLinkExpiresMs = useMemo(() => {
    if (!liveToken || !liveLinkStatus?.valid || !liveLinkStatus.expiresAt) return null;
    const ms = new Date(liveLinkStatus.expiresAt).getTime();
    return Number.isNaN(ms) ? null : ms;
  }, [liveToken, liveLinkStatus]);

  const hasValidLiveLink = Boolean(
    liveToken && liveLinkStatus?.valid && liveLinkExpiresMs !== null && nowMs <= liveLinkExpiresMs
  );

  const windowRemainingSeconds = useMemo(() => {
    if (isPracticeMode) return null;
    if (liveToken) {
      if (liveLinkExpiresMs === null) return null;
      return Math.max(0, Math.ceil((liveLinkExpiresMs - nowMs) / 1000));
    }
    if (!exam?.endDateTime) return null;
    if (isAdmin && startedOutsideLiveWindow) return null;
    const endMs = new Date(exam.endDateTime).getTime();
    if (Number.isNaN(endMs)) return null;
    return Math.max(0, Math.ceil((endMs - nowMs) / 1000));
  }, [exam?.endDateTime, isPracticeMode, liveToken, liveLinkExpiresMs, isAdmin, startedOutsideLiveWindow, nowMs]);

  const limitRemainingSeconds = useMemo(() => {
    if (!exam?.timeLimitMinutes) return null;
    return Math.max(0, exam.timeLimitMinutes * 60 - elapsedSeconds);
  }, [exam?.timeLimitMinutes, elapsedSeconds]);

  const remainingSeconds = useMemo(() => {
    if (limitRemainingSeconds !== null && windowRemainingSeconds !== null) {
      return Math.min(limitRemainingSeconds, windowRemainingSeconds);
    }
    if (limitRemainingSeconds !== null) return limitRemainingSeconds;
    if (windowRemainingSeconds !== null) return windowRemainingSeconds;
    return null;
  }, [limitRemainingSeconds, windowRemainingSeconds]);

  const showCountdownPill =
    hasValidLiveLink ||
    limitRemainingSeconds !== null ||
    (windowRemainingSeconds !== null && windowRemainingSeconds <= 3600);

  // Only cancel active speech when user mutes sound (keep Time up / Submitted speech uninterrupted!)
  useEffect(() => {
    if (!soundEnabled) {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      activeUtterancesRef.current = [];
    }
  }, [soundEnabled]);

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => undefined);
        audioCtxRef.current = null;
      }
    };
  }, []);

  // Every 5 minutes remaining reminder + Last 60 seconds continuous alarm beep & voice countdown
  useEffect(() => {
    if (!exam || result || alreadySubmitted || remainingSeconds === null) return;
    if (!isPracticeMode && !selectedParticipantId && !adminSkippedName) return;

    if (remainingSeconds > 60) {
      lastAlertSecondRef.current = null;
      if (elapsedSeconds > 0 && remainingSeconds >= 300 && remainingSeconds % 300 === 0) {
        const mins = Math.floor(remainingSeconds / 60);
        if (lastFiveMinRef.current !== mins) {
          lastFiveMinRef.current = mins;
          if (soundEnabled) {
            unlockAudio();
            speakCountdown(`${mins} minutes is left`);
          }
        }
      }
      return;
    }

    if (lastAlertSecondRef.current === remainingSeconds) return;
    lastAlertSecondRef.current = remainingSeconds;

    if (!soundEnabled) return;
    unlockAudio();
    playAlarmBeep(remainingSeconds <= 10, remainingSeconds === 0);

    if (
      remainingSeconds === 60 ||
      remainingSeconds === 50 ||
      remainingSeconds === 40 ||
      remainingSeconds === 30 ||
      remainingSeconds === 20
    ) {
      speakCountdown(`${remainingSeconds} seconds remaining`);
    } else if (remainingSeconds <= 10 && remainingSeconds >= 1) {
      speakCountdown(String(remainingSeconds));
    } else if (remainingSeconds === 0) {
      speakCountdown('Time up');
    }
  }, [remainingSeconds, elapsedSeconds, soundEnabled, exam, result, alreadySubmitted, isPracticeMode, selectedParticipantId, adminSkippedName]);

  // Auto-submit when timer hits 0 if participant selected (or anytime in Practice Mode)
  useEffect(() => {
    if (
      remainingSeconds === 0 &&
      (isPracticeMode || (selectedParticipantId && !alreadySubmitted)) &&
      !result &&
      !submitting
    ) {
      void handleSubmit(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remainingSeconds]);

  function handleSelectParticipant(p: Participant) {
    unlockAudio();
    setSelectedParticipantId(p.id);
    setNameDropdownOpen(false);
    setNamePopupOpen(false);
    setNameSearch('');
    setSubmitError('');
    setConfirmUnanswered(null);
    setElapsedSeconds(0);
    setStartedAt(new Date().toISOString());
    lastAlertSecondRef.current = null;
    lastFiveMinRef.current = null;
    if (soundEnabled && !isPracticeMode) {
      speakCountdown('Welcome, All the best');
    }
  }

  function selectOption(q: Question, optId: string) {
    unlockAudio();
    setConfirmUnanswered(null);
    const prevSelected = answers[q.id] || [];
    if (q.type === 'multiple') {
      if (prevSelected.length === 0) playSelectCue();
      else playChangeCue();
    } else {
      if (prevSelected.length === 0) playSelectCue();
      else if (prevSelected[0] !== optId) playChangeCue();
    }

    setAnswers((prev) => {
      if (q.type === 'multiple') {
        const cur = prev[q.id] || [];
        const exists = cur.includes(optId);
        return {
          ...prev,
          [q.id]: exists ? cur.filter((id) => id !== optId) : [...cur, optId],
        };
      }
      return { ...prev, [q.id]: [optId] };
    });
  }

  function resetForPracticeRetry() {
    setResult(null);
    setAnswers({});
    setElapsedSeconds(0);
    setStartedAt(new Date().toISOString());
    setConfirmUnanswered(null);
    setSubmitError('');
    lastAlertSecondRef.current = null;
    lastFiveMinRef.current = null;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function triggerCelebrationBlast(queueVoice = false) {
    setCelebrationBurstKey((k) => k + 1);
    setPostSubmitModal({ type: 'celebration' });
    if (soundEnabled) {
      playCelebrationFanfare(queueVoice ? 0.45 : 0);
      speakCountdown('Congratulation, your exam completed', queueVoice);
    }
  }

  async function resolveRemainingLiveExams(currentExamId: string, participantId: string): Promise<Exam[]> {
    const completedSet = new Set<string>([
      ...completedExamIdsInSession,
      ...participantSubmittedIds,
      currentExamId,
    ]);
    if (participantId) {
      try {
        const subs = await api.getSubmissions({ participantId });
        subs.forEach((s) => completedSet.add(s.examId));
      } catch {
        // use cached completedSet on transient error
      }
    }
    const now = new Date();
    return allExams
      .filter((ex) => {
        if (completedSet.has(ex.id)) return false;
        if (ex.status !== 'published') return false;
        return getExamWindowState(ex, now) === 'live';
      })
      .sort((a, b) => {
        const diff = new Date(a.startDateTime).getTime() - new Date(b.startDateTime).getTime();
        return diff !== 0 ? diff : a.title.localeCompare(b.title);
      });
  }

  const clientSubmissionIdRef = useRef<string>('');
  const getClientSubmissionId = (examId: string) => {
    if (clientSubmissionIdRef.current) return clientSubmissionIdRef.current;
    const key = `exam_client_sub_id_${examId}`;
    try {
      const saved = sessionStorage.getItem(key);
      if (saved) {
        clientSubmissionIdRef.current = saved;
        return saved;
      }
      const next =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      sessionStorage.setItem(key, next);
      clientSubmissionIdRef.current = next;
      return next;
    } catch {
      const next = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      clientSubmissionIdRef.current = next;
      return next;
    }
  };

  async function handleSubmit(auto = false) {
    if (!exam) return;
    setSubmitError('');

    if (!isPracticeMode && !selectedParticipantId) {
      setConfirmUnanswered(null);
      setNamePopupOpen(true);
      setSubmitError('Please select your Full Name before submitting.');
      return;
    }

    const questions = exam.questions || [];
    const unansweredNums = questions
      .map((q, idx) => (!(answers[q.id] && answers[q.id].length > 0) ? idx + 1 : 0))
      .filter((n) => n > 0);
    if (!auto && unansweredNums.length > 0 && confirmUnanswered?.join(',') !== unansweredNums.join(',')) {
      setConfirmUnanswered(unansweredNums);
      if (soundEnabled) {
        unlockAudio();
        const spokenNums =
          unansweredNums.length <= 6
            ? unansweredNums.join(', ')
            : `${unansweredNums.slice(0, 4).join(', ')}, and ${unansweredNums.length - 4} more`;
        speakCountdown(`Please check. Question ${spokenNums} not answered.`);
      }
      return;
    }

    setConfirmUnanswered(null);
    setSubmitting(true);
    try {
      const windowState = getExamWindowState(exam);
      const res = isPracticeMode
        ? await api.practiceSubmitExam(exam.id, {
            participantId: selectedParticipantId || undefined,
            answers,
            startedAt,
            durationSeconds: elapsedSeconds,
            tzOffsetMinutes: new Date().getTimezoneOffset(),
          })
        : await api.submitExam(exam.id, {
            participantId: selectedParticipantId,
            answers,
            startedAt,
            durationSeconds: elapsedSeconds,
            adminOverride: isAdmin && windowState !== 'live' && !hasValidLiveLink,
            liveToken: liveToken || undefined,
            tzOffsetMinutes: new Date().getTimezoneOffset(),
            clientSubmissionId: getClientSubmissionId(exam.id),
          });
      clientSubmissionIdRef.current = '';
      try {
        sessionStorage.removeItem(`exam_client_sub_id_${exam.id}`);
      } catch {
        // ignore storage cleanup error
      }
      setResult(res);
      if (soundEnabled) {
        // When auto-submitted on Time Up, let the Time up chime & voice finish cleanly before queuing Submitted
        playSubmitChime(auto ? 0.55 : 0);
        speakCountdown('Submitted', auto);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });

      if (!res.isPractice) {
        const remaining = await resolveRemainingLiveExams(exam.id, selectedParticipantId);
        if (remaining.length > 0 && onContinueNextExam) {
          setPostSubmitModal({
            type: 'next-exam',
            nextExam: remaining[0],
            remainingCount: remaining.length,
          });
        } else {
          triggerCelebrationBlast(true);
        }
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Submission failed');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading || liveLinkStatus?.loading) {
    return (
      <div className="max-w-3xl mx-auto py-16 text-center text-sm text-slate-500">
        Loading exam...
      </div>
    );
  }

  if (loadError || !exam) {
    return (
      <div className="max-w-xl mx-auto rounded-2xl border border-red-200 bg-white p-8 text-center space-y-4">
        <AlertCircle className="h-10 w-10 text-red-500 mx-auto" />
        <p className="text-sm font-semibold text-slate-800">{loadError || 'Exam not found'}</p>
        <button
          type="button"
          onClick={onBack}
          className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
        >
          Back to Exams
        </button>
      </div>
    );
  }

  const windowState = getExamWindowState(exam, new Date(nowMs));
  const questions = exam.questions || [];
  const totalPoints = questions.reduce((s, q) => s + q.points, 0);
  const answeredCount = questions.filter((q) => (answers[q.id]?.length ?? 0) > 0).length;
  const hasExpiredLiveLink = Boolean(liveToken && liveLinkStatus && !liveLinkStatus.loading && !hasValidLiveLink);
  const isBlockedByWindow =
    !isPracticeMode &&
    (liveToken ? hasExpiredLiveLink : windowState !== 'live' && !isAdmin);
  const showNameGateModal =
    !isPracticeMode &&
    !isBlockedByWindow &&
    !result &&
    ((!selectedParticipantId && !adminSkippedName) || namePopupOpen);
  const questionsRevealed = isPracticeMode || Boolean(selectedParticipantId) || adminSkippedName;

  // Result View
  if (result) {
    const isPracticeResult = Boolean(result.isPractice);
    const showDetailedReview = isPracticeResult || (!result.resultsLocked && exam.showResultImmediately);
    return (
      <div className="max-w-3xl mx-auto space-y-6 pb-16">
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className={`h-2.5 ${isPracticeResult ? 'bg-teal-500' : result.passed ? 'bg-emerald-500' : 'bg-amber-500'}`} />
          <div className="p-6 sm:p-8 text-center space-y-4">
            <div
              className={`mx-auto flex h-16 w-16 items-center justify-center rounded-2xl ${
                isPracticeResult
                  ? 'bg-teal-50 text-teal-600'
                  : result.passed
                    ? 'bg-emerald-50 text-emerald-600'
                    : 'bg-amber-50 text-amber-600'
              }`}
            >
              {isPracticeResult ? <RotateCcw className="h-9 w-9" /> : <Award className="h-9 w-9" />}
            </div>
            <div>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wider ${
                  isPracticeResult
                    ? 'bg-teal-50 text-teal-700 border border-teal-200'
                    : 'text-slate-500'
                }`}
              >
                {isPracticeResult ? 'Practice Test Completed · Score Not Saved' : 'Exam Submitted Successfully'}
              </span>
              <h2 className="text-2xl font-extrabold text-slate-900 mt-1">{exam.title}</h2>
              {isPracticeResult ? (
                <p className="mt-2 text-xs text-teal-700 font-medium">
                  This was a practice attempt only. Your result is not added to the Scoreboard. Review correct and wrong answers below.
                </p>
              ) : (
                <div className="mt-2 flex items-center justify-center gap-2 text-sm text-slate-600">
                  <span className="font-semibold text-slate-900">{result.participantName}</span>
                  <span>·</span>
                  <ZionBadge zion={result.zion} />
                </div>
              )}
            </div>

            {!isPracticeResult && result.resultsLocked ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 space-y-1">
                <div className="font-bold">Answers Recorded — Results Scheduled</div>
                <p className="text-xs text-amber-800">
                  Your submission for <strong>{result.participantName}</strong> ({result.zion}) is saved. Scores &amp; answer review will be released on{' '}
                  <strong>{formatDateTime(result.resultDateTime || exam.resultDateTime || '')}</strong>.
                </p>
              </div>
            ) : isPracticeResult || exam.showResultImmediately ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4">
                <div className="rounded-xl bg-indigo-50 p-3.5 border border-indigo-100">
                  <div className="text-xs text-indigo-700 font-medium">{isPracticeResult ? 'Practice Score' : 'Score'}</div>
                  <div className="text-2xl font-extrabold text-indigo-900 font-mono-num">
                    {result.score} <span className="text-sm font-semibold text-indigo-500">/ {result.maxScore}</span>
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 p-3.5 border border-slate-200">
                  <div className="text-xs text-slate-600 font-medium">Percentage</div>
                  <div className="text-2xl font-extrabold text-slate-900 font-mono-num">{result.percentage}%</div>
                </div>
                <div className="rounded-xl bg-slate-50 p-3.5 border border-slate-200">
                  <div className="text-xs text-slate-600 font-medium">Correct</div>
                  <div className="text-2xl font-extrabold text-slate-900 font-mono-num">
                    {result.correctCount}/{result.totalQuestions}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 p-3.5 border border-slate-200">
                  <div className="text-xs text-slate-600 font-medium">Time Taken</div>
                  <div className="text-2xl font-extrabold text-slate-900 font-mono-num">
                    {formatDuration(result.durationSeconds)}
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-sm text-slate-600 bg-slate-50 rounded-xl p-4">
                Your submission has been recorded under <strong>{result.participantName}</strong> ({result.zion}). Detailed results will be visible on the Score tab.
              </p>
            )}

            <div className="flex flex-wrap items-center justify-center gap-3 pt-4">
              <button
                type="button"
                onClick={onBack}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Back to Exams
              </button>
              {isPracticeResult ? (
                <button
                  type="button"
                  onClick={resetForPracticeRetry}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 cursor-pointer"
                >
                  <RotateCcw className="h-4 w-4" />
                  Try Practice Again
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onViewScoreboard}
                  className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                >
                  View Date-by-Date Score
                </button>
              )}
            </div>
          </div>
        </div>

        {showDetailedReview && (
          <div className="space-y-3">
            <h3 className="text-sm font-bold uppercase tracking-wider text-slate-500">Question Review</h3>
            {result.details.map((d, idx) => (
              <div key={d.questionId} className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 flex-1 min-w-0">
                    {d.isCorrect ? (
                      <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="h-5 w-5 text-red-500 shrink-0 mt-0.5" />
                    )}
                    <div className="font-semibold text-sm text-slate-900 flex-1 min-w-0">
                      <span className="mr-1.5">Q{idx + 1}.</span>
                      <RichContent html={d.questionText} className="inline-block align-top w-full" />
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-md px-2 py-0.5 text-xs font-bold font-mono-num ${
                      d.isCorrect ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-600'
                    }`}
                  >
                    +{d.pointsEarned} / {d.maxPoints} pts
                  </span>
                </div>

                <div className="space-y-1.5 pl-7">
                  {d.options.map((opt) => {
                    const isSelected = d.selectedOptionIds.includes(opt.id);
                    const isCorrect = opt.isCorrect;
                    let cls = 'border-slate-200 bg-slate-50/50 text-slate-700';
                    if (isCorrect) cls = 'border-emerald-300 bg-emerald-50 text-emerald-900 font-medium';
                    else if (isSelected && !isCorrect) cls = 'border-red-300 bg-red-50 text-red-800';
                    return (
                      <div key={opt.id} className={`rounded-lg border px-3 py-2 text-xs flex items-center justify-between ${cls}`}>
                        <span>{opt.text}</span>
                        <span className="text-[11px] font-semibold">
                          {isCorrect && isSelected ? 'Your Answer (Correct)' : isCorrect ? 'Correct Answer' : isSelected ? 'Your Choice' : ''}
                        </span>
                      </div>
                    );
                  })}
                  {d.explanation && (
                    <div className="mt-2 rounded-lg bg-indigo-50/60 px-3 py-2 text-xs text-indigo-900 space-y-1">
                      <strong>Explanation:</strong>
                      <RichContent html={d.explanation} className="text-xs text-indigo-900" />
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Next Exam Continue Popup */}
        {postSubmitModal?.type === 'next-exam' && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs animate-modal-fade">
            <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden animate-modal-pop">
              <div className="h-1.5 bg-gradient-to-r from-emerald-500 via-indigo-600 to-violet-600" />
              <div className="p-6 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Exam Submitted
                    </span>
                    <h3 className="text-lg font-extrabold text-slate-900">Continue to Next Exam?</h3>
                  </div>
                  <span className="shrink-0 rounded-full bg-indigo-50 border border-indigo-200 px-2.5 py-1 text-[11px] font-bold text-indigo-700 font-mono-num">
                    {postSubmitModal.remainingCount} Remaining
                  </span>
                </div>

                {selectedParticipant && (
                  <div className="rounded-xl border border-indigo-100 bg-indigo-50/70 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <span className="text-indigo-700 font-medium">Auto-continuing as:</span>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-bold text-indigo-950 truncate">{selectedParticipant.fullName}</span>
                      <ZionBadge zion={selectedParticipant.zion} />
                    </div>
                  </div>
                )}

                <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-indigo-600">
                    Next Exam
                  </div>
                  <div className="text-base font-extrabold text-slate-900 leading-snug">
                    {postSubmitModal.nextExam.title}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 font-mono-num">
                    <span>{postSubmitModal.nextExam.questionCount ?? 0} Questions</span>
                    <span>·</span>
                    <span>{postSubmitModal.nextExam.totalPoints ?? 0} Points</span>
                  </div>
                </div>

                <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => triggerCelebrationBlast(false)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 cursor-pointer transition"
                  >
                    <SkipForward className="h-4 w-4 text-slate-500" />
                    Skip
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = postSubmitModal.nextExam;
                      setPostSubmitModal(null);
                      onContinueNextExam?.(target, exam.id, selectedParticipantId);
                    }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:from-indigo-700 hover:to-violet-700 cursor-pointer transition"
                  >
                    Continue Next Exam
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Celebration Blast Popup */}
        {postSubmitModal?.type === 'celebration' && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs animate-modal-fade overflow-hidden">
            <div
              key={celebrationBurstKey}
              className="relative w-full max-w-md rounded-3xl bg-white shadow-2xl border-2 border-amber-300/80 overflow-visible animate-modal-pop"
            >
              {/* Confetti Blast Particles */}
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-visible">
                {CONFETTI_PARTICLES.map((p) => (
                  <span
                    key={p.id}
                    className={`absolute animate-confetti-blast ${p.isCircle ? 'rounded-full' : 'rounded-xs'}`}
                    style={
                      {
                        width: `${p.size}px`,
                        height: `${p.isCircle ? p.size : p.size * 0.65}px`,
                        backgroundColor: p.color,
                        '--tx': `${p.tx}px`,
                        '--ty': `${p.ty}px`,
                        '--rot': p.rot,
                        '--delay': p.delay,
                        '--dur': p.dur,
                      } as React.CSSProperties
                    }
                  />
                ))}
              </div>

              <div className="relative rounded-3xl overflow-hidden bg-gradient-to-b from-amber-50/90 via-white to-emerald-50/70 p-6 sm:p-8 text-center space-y-4">
                <div className="relative mx-auto flex h-20 w-20 items-center justify-center">
                  <span className="absolute inset-0 rounded-full bg-amber-300/45 animate-celebration-ring" />
                  <span className="relative flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-br from-amber-400 via-orange-500 to-rose-500 text-white shadow-lg">
                    <PartyPopper className="h-10 w-10" />
                  </span>
                </div>

                <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 border border-emerald-200 px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-emerald-800">
                  <Sparkles className="h-3.5 w-3.5 text-amber-600" />
                  All Done
                </div>

                <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 leading-tight">
                  Congratulation your Exam Completed
                </h2>

                {result.participantName && (
                  <div className="flex items-center justify-center gap-2 text-sm text-slate-700">
                    <Trophy className="h-4 w-4 text-amber-500" />
                    <span className="font-bold text-slate-900">{result.participantName}</span>
                    {result.zion && <ZionBadge zion={result.zion} />}
                  </div>
                )}

                {!result.resultsLocked && exam.showResultImmediately && (
                  <div className="inline-flex items-center gap-2 rounded-xl bg-indigo-50 border border-indigo-200 px-4 py-2 text-sm font-extrabold text-indigo-800 font-mono-num">
                    Last Score: {result.score}/{result.maxScore} ({result.percentage}%)
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setPostSubmitModal(null)}
                    className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 cursor-pointer transition"
                  >
                    View Results
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPostSubmitModal(null);
                      onViewScoreboard();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:from-emerald-700 hover:to-teal-700 cursor-pointer transition"
                  >
                    <Trophy className="h-4 w-4" />
                    View Score
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto space-y-5 pb-20">
      {/* Top Bar */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Exams
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const next = !soundEnabled;
              setSoundEnabled(next);
              if (next) unlockAudio();
            }}
            title={soundEnabled ? 'Mute 60s countdown alarm & voice reminders' : 'Unmute 60s countdown alarm & voice reminders'}
            aria-label={soundEnabled ? 'Mute alarm sound' : 'Unmute alarm sound'}
            className={`inline-flex items-center justify-center rounded-full border p-1.5 transition cursor-pointer ${
              soundEnabled
                ? 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-indigo-600'
                : 'border-slate-200 bg-slate-100 text-slate-400 hover:bg-slate-200'
            }`}
          >
            {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
          </button>

          {showCountdownPill && remainingSeconds !== null ? (
            <div
              className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold font-mono-num border ${
                remainingSeconds <= 60
                  ? 'bg-red-600 text-white border-red-700 animate-pulse shadow-sm'
                  : remainingSeconds < 120
                    ? 'bg-red-50 text-red-700 border-red-200 animate-pulse'
                    : 'bg-white text-slate-800 border-slate-200'
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              Time Left: {formatCountdown(remainingSeconds)}
            </div>
          ) : (
            <div className="inline-flex items-center gap-1.5 rounded-full bg-white border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 font-mono-num">
              <Clock className="h-3.5 w-3.5 text-indigo-500" />
              Elapsed: {formatDuration(elapsedSeconds)}
            </div>
          )}
        </div>
      </div>

      {/* Exam Header Card */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="h-2 rounded-t-2xl bg-gradient-to-r from-indigo-600 via-violet-600 to-emerald-500" />
        <div className="p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ExamStateBadge state={windowState} />
            <span className="text-xs font-semibold text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-full font-mono-num">
              {questions.length} Questions · {totalPoints} Total Points
            </span>
          </div>

          <div>
            <h1 className="text-2xl font-extrabold text-slate-900">{exam.title}</h1>
            {exam.subtitle && <p className="text-sm font-medium text-slate-600 mt-1">{exam.subtitle}</p>}
          </div>

          {exam.note && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 flex items-start gap-2.5 text-xs text-amber-950">
              <Info className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="font-bold">Note :</div>
                <RichContent html={exam.note} className="text-xs text-amber-950" />
              </div>
            </div>
          )}

          <div className={`grid grid-cols-1 ${exam.resultDateTime ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-3 rounded-xl bg-slate-50 p-3.5 border border-slate-100 text-xs`}>
            <div className="flex items-center gap-2 text-slate-600">
              <Calendar className="h-4 w-4 text-indigo-600 shrink-0" />
              <div>
                <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                  Exam Start Date and Time
                </div>
                <div className="font-semibold text-slate-800">{formatDateTime(exam.startDateTime)}</div>
              </div>
            </div>
            <div className="flex items-center gap-2 text-slate-600">
              <Calendar className="h-4 w-4 text-rose-500 shrink-0" />
              <div>
                <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                  End Date and Time
                </div>
                <div className="font-semibold text-slate-800">{formatDateTime(exam.endDateTime)}</div>
              </div>
            </div>
            {exam.resultDateTime && (
              <div className="flex items-center gap-2 text-slate-600">
                <Award className="h-4 w-4 text-emerald-600 shrink-0" />
                <div>
                  <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                    Result Date and Time
                  </div>
                  <div className="font-semibold text-slate-800">{formatDateTime(exam.resultDateTime)}</div>
                </div>
              </div>
            )}
          </div>

          {/* Searchable Full Name Select + Auto-Filled Zion */}
          {isPracticeMode ? (
            <div className="rounded-xl border border-teal-200 bg-teal-50/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-teal-800">
                  <RotateCcw className="h-3.5 w-3.5" />
                  Practice Test Mode
                </div>
                <p className="text-xs text-teal-900">
                  For practice only. Scores are <strong>not added</strong> to the Scoreboard. Submit when finished to review all correct and wrong answers.
                </p>
              </div>
            </div>
          ) : !isAdmin && preselectedParticipantId ? (
            isBlockedByDuplicate ? (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 flex items-start gap-2">
                <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <strong>{selectedParticipant?.fullName}</strong> has already submitted this exam
                  {alreadySubmitted && (
                    <>
                      {' '}
                      (Score: <strong>{alreadySubmitted.score} / {alreadySubmitted.maxScore}</strong>)
                    </>
                  )}
                  {hasValidLiveLink
                    ? '. This instant live link is only for members who have not written this exam yet.'
                    : '. Multiple attempts are disabled for this exam.'}
                </div>
              </div>
            ) : null
          ) : (
          <div className="rounded-xl border border-indigo-100 bg-indigo-50/30 p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div ref={dropdownRef} className="relative">
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Full Name, : <span className="text-red-500">*</span>
                </label>
                <button
                  type="button"
                  onClick={() => {
                    unlockAudio();
                    setNameDropdownOpen((o) => !o);
                  }}
                  aria-haspopup="listbox"
                  aria-expanded={nameDropdownOpen}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-900 flex items-center justify-between gap-2 hover:border-indigo-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 cursor-pointer text-left"
                >
                  <span className={selectedParticipant ? 'text-slate-900 truncate' : 'text-slate-400 font-normal'}>
                    {selectedParticipant ? selectedParticipant.fullName : 'Select Full Name'}
                  </span>
                  <ChevronDown className={`h-4 w-4 text-slate-400 shrink-0 transition-transform ${nameDropdownOpen ? 'rotate-180' : ''}`} />
                </button>

                {nameDropdownOpen && (
                  <div className="absolute left-0 right-0 z-30 mt-1.5 rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden">
                    <div className="p-2 border-b border-slate-100 bg-slate-50">
                      <div className="relative">
                        <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={nameSearch}
                          onChange={(e) => setNameSearch(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') setNameDropdownOpen(false);
                          }}
                          placeholder="Search name..."
                          autoFocus
                          className="w-full rounded-lg border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div role="listbox" className="max-h-56 overflow-y-auto divide-y divide-slate-50">
                      {filteredParticipants.length === 0 ? (
                        <div className="px-3.5 py-4 text-center text-xs text-slate-400">
                          No matching name found
                        </div>
                      ) : (
                        filteredParticipants.map((p) => {
                          const isSelected = p.id === selectedParticipantId;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              onClick={() => handleSelectParticipant(p)}
                              className={`w-full px-3.5 py-2 text-left text-sm flex items-center justify-between gap-2 cursor-pointer transition ${
                                isSelected ? 'bg-indigo-50 text-indigo-900 font-semibold' : 'hover:bg-slate-50 text-slate-800'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="truncate font-medium">{p.fullName}</div>
                                <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
                                  <span>{p.zion}</span>
                                  {p.memberCode && <span className="font-mono-num">· {p.memberCode}</span>}
                                </div>
                              </div>
                              {isSelected && <Check className="h-4 w-4 text-indigo-600 shrink-0" />}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Zion, :</label>
                <div className="w-full rounded-xl border border-slate-200 bg-slate-100 px-3.5 py-2.5 text-sm font-semibold text-slate-700 min-h-[42px] flex items-center">
                  {selectedParticipant ? (
                    <ZionBadge zion={selectedParticipant.zion} />
                  ) : (
                    <span className="text-slate-400 font-normal">—</span>
                  )}
                </div>
              </div>
            </div>

            {alreadySubmitted && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 flex items-start gap-2.5 text-xs text-amber-900">
                <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <strong>{selectedParticipant?.fullName}</strong> has already submitted this exam on{' '}
                  {formatDateTime(alreadySubmitted.submittedAt)}. Recorded Score:{' '}
                  <strong className="font-mono-num">
                    {alreadySubmitted.score} / {alreadySubmitted.maxScore} ({alreadySubmitted.percentage}%)
                  </strong>
                  {liveToken
                    ? '. This instant live link is only for members who have not written this exam yet.'
                    : '. Multiple attempts are disabled for this exam.'}
                </div>
              </div>
            )}
          </div>
          )}
        </div>
      </div>

      {hasValidLiveLink && !isPracticeMode && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong>Instant Live Exam Link Active</strong> ({liveLinkStatus?.durationMinutes} min limit) — Only for members who have not submitted this exam yet.
          </span>
        </div>
      )}

      {isBlockedByWindow ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-center space-y-3">
          <ShieldAlert className="h-8 w-8 text-amber-600 mx-auto" />
          <div className="text-sm font-bold text-amber-950">
            {hasExpiredLiveLink
              ? 'This instant live exam link has expired or was closed.'
              : windowState === 'upcoming'
              ? 'This exam has not started yet.'
              : windowState === 'ended'
              ? 'This exam window has closed.'
              : 'This exam is currently in Draft mode.'}
          </div>
          <p className="text-xs text-amber-800">
            {hasExpiredLiveLink
              ? 'Ask Admin to share a new live link, or try the Practice Test below.'
              : `Scheduled window: ${formatDateTime(exam.startDateTime)} — ${formatDateTime(exam.endDateTime)}`}
          </p>
          {windowState === 'ended' && exam.status === 'published' && !liveToken && (
            <div className="pt-2 space-y-1.5">
              <button
                type="button"
                onClick={() => {
                  setPracticeActive(true);
                  setElapsedSeconds(0);
                  setStartedAt(new Date().toISOString());
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-teal-700 cursor-pointer"
              >
                <RotateCcw className="h-4 w-4" />
                Start Practice Test
              </button>
              <p className="text-[11px] text-amber-800">
                Practice mode only — score will not be saved to the scoreboard.
              </p>
            </div>
          )}
        </div>
      ) : (
        <>
          {submitError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
              {submitError}
            </div>
          )}

          {windowState !== 'live' && isAdmin && !isPracticeMode && !hasValidLiveLink && (
            <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs text-indigo-800">
              <strong>Admin Preview Mode:</strong> This exam is currently <em>{windowState}</em>, so regular students cannot submit, but Admin override is enabled for testing.
            </div>
          )}

          {!questionsRevealed ? (
            <div className="rounded-2xl border border-indigo-200 bg-white p-8 text-center space-y-4 shadow-xs">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
                <Search className="h-6 w-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900">Select Your Full Name to View Questions</h3>
                <p className="text-xs text-slate-500">
                  Choose your name from the approved list first — exam questions will appear right after selection.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  unlockAudio();
                  setNamePopupOpen(true);
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white shadow-xs hover:bg-indigo-700 cursor-pointer"
              >
                <Search className="h-4 w-4" />
                Select Full Name
              </button>
            </div>
          ) : (
          <>
          {/* Questions */}
          <div className="space-y-4">
            {questions.map((q, idx) => {
              const selectedIds = answers[q.id] || [];
              return (
                <div
                  key={q.id}
                  id={`exam-question-${q.id}`}
                  className={`rounded-2xl border bg-white p-5 sm:p-6 shadow-xs space-y-4 ${
                    confirmUnanswered?.includes(idx + 1) ? 'border-amber-400 ring-2 ring-amber-200' : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 flex-1 min-w-0">
                      <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-xs font-bold text-white font-mono-num">
                        {idx + 1}
                      </span>
                      <div className="flex-1 min-w-0">
                        <RichContent html={q.text} className="text-base font-semibold text-slate-900 leading-snug" />
                        {q.type === 'multiple' && (
                          <span className="inline-block mt-1 text-[11px] font-semibold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded">
                            Select all that apply
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="shrink-0 rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-700 font-mono-num">
                      {q.points} pts
                    </span>
                  </div>

                  <div className="space-y-2 pl-0 sm:pl-10">
                    {q.options.map((opt, optIdx) => {
                      const isChosen = selectedIds.includes(opt.id);
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => selectOption(q, opt.id)}
                          className={`w-full text-left rounded-xl border px-4 py-3 text-sm transition flex items-center gap-3 cursor-pointer ${
                            isChosen
                              ? 'border-indigo-600 bg-indigo-50/70 text-indigo-950 font-semibold ring-1 ring-indigo-600'
                              : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          <span
                            className={`flex h-6 w-6 shrink-0 items-center justify-center text-xs font-bold border ${
                              q.type === 'multiple' ? 'rounded-md' : 'rounded-full'
                            } ${
                              isChosen
                                ? 'border-indigo-600 bg-indigo-600 text-white'
                                : 'border-slate-300 bg-slate-50 text-slate-500'
                            }`}
                          >
                            {String.fromCharCode(65 + optIdx)}
                          </span>
                          <span className="flex-1">{opt.text}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Last Lo Submit Option (Bottom Submit Bar) */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
            {submitError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
                {submitError}
              </div>
            )}

            {confirmUnanswered !== null && confirmUnanswered.length > 0 && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-950 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    You did not answer{' '}
                    <strong>
                      {confirmUnanswered.length} question{confirmUnanswered.length > 1 ? 's' : ''}: Q
                      {confirmUnanswered.join(', Q')}
                    </strong>
                    . Tap a question number below to answer, or tap <strong>Confirm &amp; Submit</strong> to submit anyway.
                  </span>
                  <button
                    type="button"
                    onClick={() => setConfirmUnanswered(null)}
                    className="text-amber-800 underline font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {confirmUnanswered.map((qNum) => {
                    const targetQ = questions[qNum - 1];
                    return (
                      <button
                        key={qNum}
                        type="button"
                        onClick={() => {
                          if (targetQ) {
                            document
                              .getElementById(`exam-question-${targetQ.id}`)
                              ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                          }
                        }}
                        className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-xs font-bold text-amber-900 hover:bg-amber-100 font-mono-num cursor-pointer"
                      >
                        Q{qNum}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="text-xs text-slate-600 space-y-0.5 text-center sm:text-left">
                <div className="font-semibold text-slate-900">
                  Progress: {answeredCount} of {questions.length} Questions Answered
                </div>
                {isPracticeMode ? (
                  <div className="text-teal-700 font-semibold">
                    Practice Test · Score will NOT be saved
                  </div>
                ) : (
                  <div>
                    Submitting as:{' '}
                    <strong className="text-indigo-700">
                      {selectedParticipant ? `${selectedParticipant.fullName} (${selectedParticipant.zion})` : 'No participant selected'}
                    </strong>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => handleSubmit(false)}
                disabled={submitting || (!isPracticeMode && Boolean(alreadySubmitted))}
                className={`w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl px-7 py-3 text-sm font-bold text-white shadow-sm disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition ${
                  confirmUnanswered !== null
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : isPracticeMode
                      ? 'bg-teal-600 hover:bg-teal-700'
                      : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                <Send className="h-4 w-4" />
                {submitting
                  ? 'Submitting...'
                  : confirmUnanswered !== null
                    ? 'Confirm & Submit'
                    : isPracticeMode
                      ? 'Submit Practice Test'
                      : 'Submit Exam'}
              </button>
            </div>
          </div>
          </>
          )}
        </>
      )}

      {/* Full Name Selection Gate Modal */}
      {showNameGateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
            <div className="h-1.5 bg-gradient-to-r from-indigo-600 via-violet-600 to-emerald-500" />
            <div className="p-5 sm:p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-600">
                    Start Exam
                  </span>
                  <h3 className="text-lg font-extrabold text-slate-900 mt-0.5">{exam.title}</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Select your Full Name to begin. Questions will unlock right below.
                  </p>
                </div>
                {selectedParticipantId && (
                  <button
                    type="button"
                    onClick={() => setNamePopupOpen(false)}
                    className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                    aria-label="Close"
                  >
                    <XCircle className="h-5 w-5" />
                  </button>
                )}
              </div>

              <div className="relative">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={nameSearch}
                  onChange={(e) => setNameSearch(e.target.value)}
                  placeholder="Search your Full Name, Zion, or Member ID..."
                  autoFocus
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 pl-9 pr-3 py-2.5 text-sm focus:border-indigo-500 focus:bg-white focus:outline-none"
                />
              </div>

              <div className="max-h-64 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
                {filteredParticipants.length === 0 ? (
                  <div className="px-4 py-8 text-center text-xs text-slate-400">
                    No matching participant found
                  </div>
                ) : (
                  filteredParticipants.map((p) => {
                    const isSelected = p.id === selectedParticipantId;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handleSelectParticipant(p)}
                        className={`w-full px-3.5 py-2.5 text-left text-sm flex items-center justify-between gap-2 cursor-pointer transition ${
                          isSelected ? 'bg-indigo-50 text-indigo-900 font-semibold' : 'hover:bg-indigo-50/50 text-slate-800'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate font-semibold">{p.fullName}</div>
                          <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                            <span>{p.zion}</span>
                            {p.memberCode && <span className="font-mono-num text-indigo-600">· {p.memberCode}</span>}
                          </div>
                        </div>
                        {isSelected ? (
                          <Check className="h-4 w-4 text-indigo-600 shrink-0" />
                        ) : (
                          <span className="text-[11px] font-semibold text-indigo-600 shrink-0">Select</span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>

              <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                <button
                  type="button"
                  onClick={onBack}
                  className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-800 font-semibold cursor-pointer"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to Exams
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setAdminSkippedName(true);
                      setNamePopupOpen(false);
                    }}
                    className="text-indigo-600 hover:text-indigo-800 font-semibold cursor-pointer"
                  >
                    Admin Preview Without Name
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
