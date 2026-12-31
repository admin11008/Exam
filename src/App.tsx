import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Building2,
  Check,
  CheckCheck,
  Clock,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  Lock,
  LogOut,
  Megaphone,
  Moon,
  Plus,
  Settings,
  Share,
  Shield,
  Smartphone,
  Sun,
  Unlock,
  User as UserIcon,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  Exam,
  ExamNotice,
  Management,
  Participant,
  ReactionMap,
  ReactionTargetType,
  StaffRole,
  UserAccount,
  UserVoteMap,
  ZionGroup,
} from '../shared/types';
import { api, getAdminToken, getUserToken } from './lib/api';
import { getExamWindowState, type ExamWindowState } from './lib/format';
import { isNoticeTodayOrUpcoming } from './lib/dateTracking';
import { ExamNoticesSection } from './components/ExamNoticesSection';
import { ExamsHub } from './components/ExamsHub';
import { ExamBuilder } from './components/ExamBuilder';
import { ExamRunner } from './components/ExamRunner';
import { ManagementsManager } from './components/ManagementsManager';
import { MemberApplyView } from './components/MemberApplyView';
import { NoticeDetailView } from './components/NoticeDetailView';
import { ParticipantsManager } from './components/ParticipantsManager';
import { ScoreboardView } from './components/ScoreboardView';
import { SettingsView } from './components/SettingsView';
import { PushHeaderButton, PushPermissionBanner } from './components/PushPermissionBanner';
import { UserAuthModal } from './components/UserAuthModal';
import { WelcomeLiveModal } from './components/WelcomeLiveModal';
import { CinematicIntro } from './components/CinematicIntro';
import { WatermarkOverlay } from './components/WatermarkOverlay';
import { ZionBadge } from './components/Badge';
import { firebaseAuth } from './lib/firebase';

type ActiveTab = 'notices' | 'exams' | 'scoreboard' | 'participants' | 'managements' | 'settings';

const TAB_STORAGE_KEY = 'exam_active_tab';

function readInitialTab(): ActiveTab {
  try {
    const saved = sessionStorage.getItem(TAB_STORAGE_KEY);
    if (
      saved === 'notices' ||
      saved === 'exams' ||
      saved === 'scoreboard' ||
      saved === 'participants' ||
      saved === 'managements' ||
      saved === 'settings'
    ) {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return 'notices';
}

export function App() {
  const [tab, setTab] = useState<ActiveTab>(readInitialTab);
  const [hasAdminSession, setHasAdminSession] = useState<boolean>(false);
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [staffRole, setStaffRole] = useState<StaffRole | null>(null);
  const [staffManagementId, setStaffManagementId] = useState<string | null>(null);
  const [staffManagementName, setStaffManagementName] = useState<string | null>(null);
  const [activeManagementId, setActiveManagementId] = useState<string | null>(null);
  const [managements, setManagements] = useState<Management[]>([]);
  const [waitingUsers, setWaitingUsers] = useState<UserAccount[]>([]);
  const [claimRequests, setClaimRequests] = useState<UserAccount[]>([]);
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(null);
  const [googleClientId, setGoogleClientId] = useState<string | null>(null);
  const [userAuthOpen, setUserAuthOpen] = useState(false);
  const [loginModalOpen, setLoginModalOpen] = useState(false);

  const isSuperAdmin = isAdmin && staffRole !== 'host';
  const isHost = isAdmin && staffRole === 'host';
  const effectiveManagementId = isHost ? staffManagementId : activeManagementId;
  const [loginUsername, setLoginUsername] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loginSubmitting, setLoginSubmitting] = useState(false);
  const [loginError, setLoginError] = useState('');

  const [settings, setSettings] = useState<AppSettings>({
    organizationName: 'Exam',
    adminUsername: 'surya11008',
    defaultQuestionPoints: 5,
    requireMemberApproval: true,
  });
  const [exams, setExams] = useState<Exam[]>([]);
  const [notices, setNotices] = useState<ExamNotice[]>([]);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [zions, setZions] = useState<ZionGroup[]>([]);
  const [reactions, setReactions] = useState<ReactionMap>({});
  const [myVotes, setMyVotes] = useState<UserVoteMap>(() => {
    try {
      const raw = localStorage.getItem('exam_my_votes');
      return raw ? (JSON.parse(raw) as UserVoteMap) : {};
    } catch {
      return {};
    }
  });
  const myVotesRef = useRef<UserVoteMap>(myVotes);
  const [welcomePopupOpen, setWelcomePopupOpen] = useState(false);
  const [showIntro, setShowIntro] = useState<boolean>(() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('exam') || sp.get('notice') || sp.get('apply')) return false;
      return true;
    } catch {
      return true;
    }
  });
  const handleIntroFinish = useCallback(() => {
    setShowIntro(false);
  }, []);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('exam_theme') === 'dark';
    } catch {
      return false;
    }
  });
  const [showScrollTop, setShowScrollTop] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem('exam_theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  useEffect(() => {
    const onScroll = () => {
      setShowScrollTop(window.scrollY > 180);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const reactionBatchRef = useRef<
    Map<
      string,
      {
        targetType: 'exam' | 'notice';
        targetId: string;
        kind: 'heart' | 'thumbsUp';
        count: number;
        timer: number;
      }
    >
  >(new Map());
  const [liveRevision, setLiveRevision] = useState(0);
  const syncTimerRef = useRef<number | null>(null);
  const syncingRef = useRef(false);
  const lastSyncAtRef = useRef(0);
  const seenExamStatesRef = useRef<Map<string, ExamWindowState>>(new Map());
  const globalAudioCtxRef = useRef<AudioContext | null>(null);
  const [examStartedAlert, setExamStartedAlert] = useState<{ id: string; title: string } | null>(null);

  // Builder / Runner / Apply / Notice active states
  const [buildingExam, setBuildingExam] = useState<Exam | null | 'new'>(null);
  const [runningExamId, setRunningExamId] = useState<string | null>(null);
  const [runningExamPractice, setRunningExamPractice] = useState<boolean>(false);
  const [runningExamLiveToken, setRunningExamLiveToken] = useState<string | null>(null);
  const [runnerParticipantId, setRunnerParticipantId] = useState<string | null>(null);
  const COMPLETED_CACHE_KEY = 'exam_completed_ids_by_user';

  const [completedSessionExamIds, setCompletedSessionExamIds] = useState<string[]>([]);
  const [userSubmittedExamIds, setUserSubmittedExamIds] = useState<string[]>([]);

  const memberParticipantIds = useMemo(() => {
    if (isAdmin || !currentUser) return [] as string[];
    const ids = new Set<string>();
    if (currentUser.participantId && currentUser.participantId.trim()) {
      ids.add(currentUser.participantId.trim());
    }
    const uid = (currentUser.id || '').trim();
    const emailLower = (currentUser.email || '').trim().toLowerCase();
    for (const p of participants) {
      if (uid && p.userId && p.userId.trim() === uid) ids.add(p.id);
      else if (emailLower && p.email && p.email.trim().toLowerCase() === emailLower && p.userId) {
        ids.add(p.id);
      }
    }
    return Array.from(ids);
  }, [isAdmin, currentUser, participants]);

  const completedExamIds = useMemo(() => {
    const set = new Set<string>(completedSessionExamIds);
    userSubmittedExamIds.forEach((id) => set.add(id));
    return set;
  }, [completedSessionExamIds, userSubmittedExamIds]);

  const saveCompletedCache = useCallback((cacheKey: string, examIds: string[]) => {
    try {
      const raw = localStorage.getItem(COMPLETED_CACHE_KEY);
      const map = raw ? (JSON.parse(raw) as Record<string, string[]>) : {};
      map[cacheKey] = examIds;
      localStorage.setItem(COMPLETED_CACHE_KEY, JSON.stringify(map));
    } catch {
      // ignore storage errors
    }
  }, []);

  const readCompletedCache = useCallback((cacheKey: string): string[] => {
    try {
      const raw = localStorage.getItem(COMPLETED_CACHE_KEY);
      if (!raw) return [];
      const map = JSON.parse(raw) as Record<string, string[]>;
      return Array.isArray(map[cacheKey]) ? map[cacheKey] : [];
    } catch {
      return [];
    }
  }, []);

  const refreshUserCompletedExams = useCallback(
    async (explicitIds?: string[]) => {
      const targetIds = explicitIds && explicitIds.length > 0 ? explicitIds : memberParticipantIds;
      if (isAdmin || targetIds.length === 0) {
        if (targetIds.length === 0) setUserSubmittedExamIds([]);
        return;
      }
      const cacheKey = targetIds.slice().sort().join('|');
      try {
        const results = await Promise.all(
          targetIds.map((pid) => api.getSubmissions({ participantId: pid }))
        );
        const merged = Array.from(new Set(results.flat().map((s) => s.examId)));
        setUserSubmittedExamIds(merged);
        saveCompletedCache(cacheKey, merged);
      } catch {
        // Keep current list on transient network error (never flash Take Exam back!)
      }
    },
    [isAdmin, memberParticipantIds, saveCompletedCache]
  );

  // Optimistic instant hydrate from local cache so refresh never flashes "Take Exam"
  useEffect(() => {
    if (isAdmin || memberParticipantIds.length === 0) {
      setUserSubmittedExamIds([]);
      return;
    }
    const cacheKey = memberParticipantIds.slice().sort().join('|');
    const cached = readCompletedCache(cacheKey);
    if (cached.length > 0) {
      setUserSubmittedExamIds((prev) => Array.from(new Set([...prev, ...cached])));
    }
    void refreshUserCompletedExams(memberParticipantIds);
  }, [isAdmin, memberParticipantIds, exams.length, liveRevision, readCompletedCache, refreshUserCompletedExams]);

  // Admin pending member approval popup
  const [approvalModalOpen, setApprovalModalOpen] = useState(false);
  const [approvalBusy, setApprovalBusy] = useState<string | null>(null);
  const dismissedPendingIdsRef = useRef<Set<string>>(new Set());
  const prevIsAdminRef = useRef(false);
  const [viewingNoticeId, setViewingNoticeId] = useState<string | null>(null);
  const [applyViewOpen, setApplyViewOpen] = useState<boolean>(false);
  const [scoreboardExamFilter, setScoreboardExamFilter] = useState<string | undefined>(undefined);

  const initialBuildIdRef = useRef<string | null>(null);
  const pendingAppReloadRef = useRef(false);
  const runningExamIdRef = useRef<string | null>(null);
  runningExamIdRef.current = runningExamId;

  const applyServerBuildId = useCallback((nextBuildId?: string) => {
    if (!nextBuildId) return;
    if (!initialBuildIdRef.current) {
      initialBuildIdRef.current = nextBuildId;
      return;
    }
    if (initialBuildIdRef.current === nextBuildId) return;
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker
        .getRegistration()
        .then((reg) => reg?.update())
        .catch(() => undefined);
    }
    if (runningExamIdRef.current) {
      pendingAppReloadRef.current = true;
      return;
    }
    initialBuildIdRef.current = nextBuildId;
    window.location.reload();
  }, []);

  useEffect(() => {
    if (!runningExamId && pendingAppReloadRef.current) {
      pendingAppReloadRef.current = false;
      window.location.reload();
    }
  }, [runningExamId]);

  const INSTALL_POPUP_DISMISS_KEY = 'exam_install_popup_dismissed';

  // PWA Install state
  const [installPromptReady, setInstallPromptReady] = useState<boolean>(() => Boolean(window.__deferredInstallPrompt));
  const [isStandalone, setIsStandalone] = useState<boolean>(() => {
    const nav = window.navigator as Navigator & { standalone?: boolean };
    return window.matchMedia('(display-mode: standalone)').matches || Boolean(nav.standalone);
  });
  const [installBannerOpen, setInstallBannerOpen] = useState(false);
  const [installHelpOpen, setInstallHelpOpen] = useState(false);

  const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent);

  useEffect(() => {
    const onAvailable = () => {
      setInstallPromptReady(true);
      try {
        if (!sessionStorage.getItem(INSTALL_POPUP_DISMISS_KEY) && !isStandalone) {
          setInstallBannerOpen(true);
        }
      } catch {
        // ignore storage errors
      }
    };
    const onInstalled = () => {
      setIsStandalone(true);
      setInstallPromptReady(false);
      setInstallBannerOpen(false);
      setInstallHelpOpen(false);
      window.__deferredInstallPrompt = null;
    };
    window.addEventListener('pwa-install-available', onAvailable);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('pwa-install-available', onAvailable);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, [isStandalone]);

  useEffect(() => {
    if (loading || isStandalone) return;
    let dismissed = false;
    try {
      dismissed = Boolean(sessionStorage.getItem(INSTALL_POPUP_DISMISS_KEY));
    } catch {
      dismissed = false;
    }
    if (dismissed) return;
    const t = setTimeout(() => {
      setInstallBannerOpen(true);
    }, 600);
    return () => clearTimeout(t);
  }, [loading, isStandalone]);

  function dismissInstallPopup() {
    setInstallBannerOpen(false);
    try {
      sessionStorage.setItem(INSTALL_POPUP_DISMISS_KEY, '1');
    } catch {
      // ignore storage errors
    }
  }

  async function handleInstallApp() {
    dismissInstallPopup();
    const promptEvent = window.__deferredInstallPrompt;
    if (promptEvent) {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice.outcome === 'accepted') {
        window.__deferredInstallPrompt = null;
        setInstallPromptReady(false);
      }
      return;
    }
    setInstallHelpOpen(true);
  }

  const loadAll = useCallback(async () => {
    const hasStaffToken = Boolean(getAdminToken());
    const [s, ex, nts, parts, zs, rxData, mgmts, authCfg] = await Promise.all([
      api.getSettings(),
      api.getExams(),
      api.getNotices(false),
      api.getParticipants(false),
      api.getZions(),
      api.getReactionsWithVotes().catch(() => null),
      api.getManagements().catch(() => [] as Management[]),
      api.getAuthConfig().catch(() => ({ googleClientId: null as string | null })),
    ]);
    setSettings(s);
    setExams(ex);
    setNotices(nts);
    setParticipants(parts);
    setZions(zs);
    setManagements(mgmts);
    setGoogleClientId(authCfg.googleClientId || s.googleClientId || null);
    if (hasStaffToken) {
      api
        .getWaitingUsers()
        .then((list) => setWaitingUsers(list))
        .catch(() => setWaitingUsers([]));
      api
        .getClaimRequests()
        .then((list) => setClaimRequests(list))
        .catch(() => setClaimRequests([]));
    } else {
      setWaitingUsers([]);
      setClaimRequests([]);
    }
    if (rxData) {
      setReactions((prev) => {
        const merged: ReactionMap = { ...rxData.counts };
        for (const entry of reactionBatchRef.current.values()) {
          const key = `${entry.targetType}:${entry.targetId}`;
          const base = merged[key] || prev[key] || { hearts: 0, thumbsUp: 0 };
          merged[key] = {
            hearts: base.hearts + (entry.kind === 'heart' ? entry.count : 0),
            thumbsUp: base.thumbsUp + (entry.kind === 'thumbsUp' ? entry.count : 0),
          };
        }
        return merged;
      });
      const syncedVotes: UserVoteMap = rxData.myVotes || {};
      myVotesRef.current = syncedVotes;
      setMyVotes(syncedVotes);
      try {
        localStorage.setItem('exam_my_votes', JSON.stringify(syncedVotes));
      } catch {
        // ignore storage error
      }
    }
  }, []);

  const handleReact = useCallback(
    (targetType: ReactionTargetType, targetId: string, kind: 'heart' | 'thumbsUp') => {
      const rxKey = `${targetType}:${targetId}`;
      const isSingleVote = targetType === 'participant' || targetType === 'score';

      if (isSingleVote) {
        if (myVotesRef.current[rxKey]?.[kind]) {
          return;
        }
        const nextVotes: UserVoteMap = {
          ...myVotesRef.current,
          [rxKey]: { ...myVotesRef.current[rxKey], [kind]: true },
        };
        myVotesRef.current = nextVotes;
        setMyVotes(nextVotes);
        try {
          localStorage.setItem('exam_my_votes', JSON.stringify(nextVotes));
        } catch {
          // ignore storage error
        }

        setReactions((prev) => {
          const cur = prev[rxKey] || { hearts: 0, thumbsUp: 0 };
          return {
            ...prev,
            [rxKey]: {
              hearts: cur.hearts + (kind === 'heart' ? 1 : 0),
              thumbsUp: cur.thumbsUp + (kind === 'thumbsUp' ? 1 : 0),
            },
          };
        });

        void api
          .sendReaction({ targetType, targetId, kind, count: 1 })
          .then((updated) => {
            setReactions((prev) => ({
              ...prev,
              [rxKey]: {
                hearts: updated.hearts,
                thumbsUp: updated.thumbsUp,
              },
            }));
          })
          .catch(() => {
            // ignore transient network error
          });
        return;
      }

      setReactions((prev) => {
        const cur = prev[rxKey] || { hearts: 0, thumbsUp: 0 };
        return {
          ...prev,
          [rxKey]: {
            hearts: cur.hearts + (kind === 'heart' ? 1 : 0),
            thumbsUp: cur.thumbsUp + (kind === 'thumbsUp' ? 1 : 0),
          },
        };
      });

      const batchKey = `${targetType}:${targetId}:${kind}`;
      const existing = reactionBatchRef.current.get(batchKey);
      if (existing) {
        window.clearTimeout(existing.timer);
        existing.count += 1;
      }
      const nextCount = existing ? existing.count : 1;
      const timer = window.setTimeout(() => {
        const batch = reactionBatchRef.current.get(batchKey);
        if (!batch) return;
        reactionBatchRef.current.delete(batchKey);
        void api
          .sendReaction({
            targetType: batch.targetType,
            targetId: batch.targetId,
            kind: batch.kind,
            count: batch.count,
          })
          .then((updated) => {
            setReactions((prev) => ({
              ...prev,
              [rxKey]: {
                hearts: Math.max(prev[rxKey]?.hearts ?? 0, updated.hearts),
                thumbsUp: Math.max(prev[rxKey]?.thumbsUp ?? 0, updated.thumbsUp),
              },
            }));
          })
          .catch(() => {
            // ignore transient network error
          });
      }, 240);

      reactionBatchRef.current.set(batchKey, {
        targetType,
        targetId,
        kind,
        count: nextCount,
        timer,
      });
    },
    []
  );

  useEffect(() => {
    try {
      sessionStorage.setItem(TAB_STORAGE_KEY, tab);
    } catch {
      // ignore storage errors
    }
  }, [tab]);

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const examParam = sp.get('exam');
    const noticeParam = sp.get('notice');
    const applyParam = sp.get('apply');
    const isApplyLink = applyParam === '1' || applyParam === 'true' || applyParam === 'member';

    if (isApplyLink) {
      setIsAdmin(false);
      setApplyViewOpen(true);
    } else if (examParam) {
      setIsAdmin(false);
      const liveParam = sp.get('live')?.trim() || null;
      setRunningExamLiveToken(liveParam);
      setRunningExamPractice(!liveParam && (sp.get('practice') === '1' || sp.get('practice') === 'true'));
      setRunningExamId(examParam);
    } else if (noticeParam) {
      setViewingNoticeId(noticeParam);
    }

    const loadAllSafe = async () => {
      try {
        await loadAll();
        setLoadError('');
      } catch (err) {
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Unable to reach the exam server right now. Please try again.'
        );
      }
    };

    (async () => {
      try {
        const token = getAdminToken();
        const [session] = await Promise.all([
          token ? api.checkAdminSession().catch(() => null) : Promise.resolve({ authenticated: false, username: null }),
          loadAllSafe(),
        ]);

        if (session) {
          if (token && !session.authenticated) {
            api.adminLogout();
            setStaffRole(null);
            setStaffManagementId(null);
            setStaffManagementName(null);
          }
          setHasAdminSession(session.authenticated);
          if (session.authenticated) {
            setStaffRole(session.role || 'admin');
            setStaffManagementId(session.managementId || null);
            setStaffManagementName(session.managementName || null);
            if (session.role === 'host' && session.managementId) {
              setActiveManagementId(session.managementId);
            }
          }
          if (session.authenticated && !isApplyLink && !examParam && !noticeParam) {
            setIsAdmin(true);
          }
        } else if (token) {
          // Offline or temporary network glitch: keep token and admin mode if not a public link
          setHasAdminSession(true);
          if (!isApplyLink && !examParam && !noticeParam) {
            setIsAdmin(true);
          }
        }

        // Restore signed-in member account session if present
        if (getUserToken()) {
          try {
            const me = await api.getCurrentUser();
            setCurrentUser(me.user);
            if (!me.user.zion.trim() || !me.user.branch.trim()) {
              setUserAuthOpen(true);
            }
          } catch {
            api.userLogout();
            setCurrentUser(null);
          }
        }
      } finally {
        setLoading(false);
        if (!isApplyLink && !examParam && !noticeParam) {
          setWelcomePopupOpen(true);
        }
      }
    })();
  }, [loadAll]);

  // Real-time Firestore live sync so all members see new notices, exams, scores & reactions instantaneously
  useEffect(() => {
    let closed = false;
    const seenNoticeIds = new Set<string>();
    let noticesInitialized = false;

    const triggerDebouncedReload = () => {
      if (closed) return;
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
      }
      syncTimerRef.current = window.setTimeout(() => {
        syncTimerRef.current = null;
        if (closed || syncingRef.current) return;
        syncingRef.current = true;
        void loadAll()
          .then(() => {
            if (!closed) {
              setLoadError('');
              setLiveRevision((r) => r + 1);
            }
          })
          .catch(() => {})
          .finally(() => {
            syncingRef.current = false;
          });
      }, 300);
    };

    const unsubscribeLive = api.subscribeLiveUpdates({
      onNotices: (nextNotices) => {
        if (closed) return;
        if (!noticesInitialized) {
          nextNotices.forEach((n) => seenNoticeIds.add(n.id));
          noticesInitialized = true;
        } else {
          for (const n of nextNotices) {
            if (!seenNoticeIds.has(n.id)) {
              seenNoticeIds.add(n.id);
              if (n.active && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
                try {
                  void navigator.serviceWorker?.getRegistration('/sw.js').then((reg) => {
                    if (reg && typeof reg.showNotification === 'function') {
                      return reg.showNotification(n.title || 'New Exam Notice', {
                        body: 'New update posted on Exam Portal. Tap to view.',
                        icon: '/icon-192.png?v=3',
                        badge: '/icon-192.png?v=3',
                        data: { url: `/?notice=${encodeURIComponent(n.id)}` },
                      });
                    }
                    return undefined;
                  });
                } catch {
                  // ignore notification errors
                }
              }
            }
          }
        }
        setNotices(nextNotices);
        setLiveRevision((r) => r + 1);
      },
      onExamsChanged: () => {
        triggerDebouncedReload();
      },
      onSubmissionsChanged: () => {
        if (!closed) setLiveRevision((r) => r + 1);
      },
      onParticipantsChanged: () => {
        triggerDebouncedReload();
      },
      onReactions: (counts) => {
        if (closed) return;
        setReactions((prev) => ({ ...prev, ...counts }));
      },
    });

    const onVisibleOrFocus = () => {
      if (document.visibilityState === 'visible') {
        triggerDebouncedReload();
      }
    };

    window.addEventListener('focus', onVisibleOrFocus);
    document.addEventListener('visibilitychange', onVisibleOrFocus);

    return () => {
      closed = true;
      unsubscribeLive();
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
      window.removeEventListener('focus', onVisibleOrFocus);
      document.removeEventListener('visibilitychange', onVisibleOrFocus);
    };
  }, [loadAll, applyServerBuildId]);

  // Unlock global Web Audio on first gesture & announce "Exam Started" at exact scheduled startDateTime even if exam isn't opened yet
  useEffect(() => {
    const unlockGlobalAudio = () => {
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        if (!globalAudioCtxRef.current) {
          globalAudioCtxRef.current = new AudioCtx();
        }
        if (globalAudioCtxRef.current.state === 'suspended') {
          void globalAudioCtxRef.current.resume();
        }
      } catch {
        // ignore audio restrictions
      }
    };
    window.addEventListener('pointerdown', unlockGlobalAudio, { passive: true });
    window.addEventListener('keydown', unlockGlobalAudio, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlockGlobalAudio);
      window.removeEventListener('keydown', unlockGlobalAudio);
    };
  }, []);

  useEffect(() => {
    if (exams.length === 0) return;
    const playStartChime = () => {
      try {
        const ctx = globalAudioCtxRef.current;
        if (!ctx) return;
        if (ctx.state === 'suspended') void ctx.resume();
        const notes = [523.25, 659.25, 783.99];
        notes.forEach((freq, i) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          const t0 = ctx.currentTime + i * 0.11;
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, t0);
          gain.gain.setValueAtTime(0.0001, t0);
          gain.gain.exponentialRampToValueAtTime(0.14, t0 + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.22);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(t0);
          osc.stop(t0 + 0.25);
        });
      } catch {
        // ignore chime error
      }
    };

    const checkExamStarts = () => {
      const now = new Date();
      for (const ex of exams) {
        if (ex.status !== 'published') continue;
        const st = getExamWindowState(ex, now);
        const prev = seenExamStatesRef.current.get(ex.id);
        seenExamStatesRef.current.set(ex.id, st);
        if (prev === 'upcoming' && st === 'live') {
          setExamStartedAlert({ id: ex.id, title: ex.title });
          playStartChime();
          if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
            try {
              window.speechSynthesis.cancel();
              const utter = new SpeechSynthesisUtterance(`Exam Started. ${ex.title}`);
              utter.lang = 'en-US';
              utter.rate = 1.02;
              window.speechSynthesis.speak(utter);
            } catch {
              // ignore speech synthesis error
            }
          }
        }
      }
    };

    checkExamStarts();
    const id = window.setInterval(checkExamStarts, 1000);
    return () => window.clearInterval(id);
  }, [exams]);

  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 15000);
    return () => window.clearInterval(id);
  }, []);

  const pendingApplications = participants.filter((p) => p.approvalStatus === 'pending');
  const pendingCount = pendingApplications.length;

  useEffect(() => {
    if (isAdmin && !prevIsAdminRef.current) {
      // Freshly entered Admin mode: show all pending member applications in popup
      dismissedPendingIdsRef.current.clear();
    }
    prevIsAdminRef.current = isAdmin;

    if (!isAdmin) {
      setApprovalModalOpen(false);
      return;
    }
    if (loading || runningExamId || applyViewOpen) return;

    if (pendingApplications.length === 0) {
      setApprovalModalOpen(false);
      return;
    }

    const hasUnseenPending = pendingApplications.some((p) => !dismissedPendingIdsRef.current.has(p.id));
    if (hasUnseenPending) {
      setApprovalModalOpen(true);
    }
  }, [isAdmin, loading, runningExamId, applyViewOpen, pendingApplications]);

  async function handlePopupApproveParticipant(id: string) {
    setApprovalBusy(id);
    try {
      await api.approveParticipant(id);
      await loadAll();
    } finally {
      setApprovalBusy(null);
    }
  }

  async function handlePopupRejectParticipant(p: Participant) {
    if (!window.confirm(`Reject and remove application from "${p.fullName}"?`)) return;
    setApprovalBusy(p.id);
    try {
      await api.rejectParticipant(p.id);
      await loadAll();
    } finally {
      setApprovalBusy(null);
    }
  }

  async function handlePopupApproveAll() {
    setApprovalBusy('ALL');
    try {
      await api.approveAllParticipants();
      await loadAll();
      setApprovalModalOpen(false);
    } finally {
      setApprovalBusy(null);
    }
  }

  function dismissApprovalModal() {
    pendingApplications.forEach((p) => dismissedPendingIdsRef.current.add(p.id));
    setApprovalModalOpen(false);
  }
  const activeNoticeCount =
    notices.filter((n) => isNoticeTodayOrUpcoming(n, nowMs)).length +
    exams.filter((e) => e.status === 'published' && getExamWindowState(e, new Date(nowMs)) === 'upcoming').length;

  function navigateToTab(nextTab: ActiveTab) {
    setBuildingExam(null);
    setRunningExamId(null);
    setRunningExamPractice(false);
    setRunningExamLiveToken(null);
    setRunnerParticipantId(null);
    setCompletedSessionExamIds([]);
    setViewingNoticeId(null);
    setApplyViewOpen(false);
    if (window.location.search) window.history.replaceState({}, '', '/');
    if (nextTab === 'scoreboard') setScoreboardExamFilter(undefined);
    setTab(nextTab);
  }

  async function handleOpenNewExam() {
    setRunningExamId(null);
    setRunningExamPractice(false);
    setRunningExamLiveToken(null);
    setRunnerParticipantId(null);
    setCompletedSessionExamIds([]);
    setViewingNoticeId(null);
    if (window.location.search.includes('notice=')) window.history.replaceState({}, '', '/');
    setBuildingExam('new');
    setTab('exams');
  }

  async function handleEditExam(exam: Exam) {
    const full = await api.getExam(exam.id, false);
    setRunningExamId(null);
    setRunningExamPractice(false);
    setRunningExamLiveToken(null);
    setRunnerParticipantId(null);
    setCompletedSessionExamIds([]);
    setViewingNoticeId(null);
    setBuildingExam(full);
    setTab('exams');
  }

  async function handleDeleteExam(exam: Exam, permanent = false) {
    if (permanent) {
      setExams((prev) => prev.filter((x) => x.id !== exam.id));
      try {
        await api.deleteExam(exam.id);
      } finally {
        await loadAll();
      }
      return;
    }
    setExams((prev) => prev.map((x) => (x.id === exam.id ? { ...x, status: 'archived' } : x)));
    try {
      await api.updateExam(exam.id, { status: 'archived' });
    } finally {
      await loadAll();
    }
  }

  async function handleRestoreExam(exam: Exam, mode: 'edit' | 'same' | 'copy') {
    if (mode === 'edit') {
      const full = await api.getExam(exam.id, false);
      setRunningExamId(null);
      setRunningExamPractice(false);
      setRunningExamLiveToken(null);
      setRunnerParticipantId(null);
      setCompletedSessionExamIds([]);
      setViewingNoticeId(null);
      setBuildingExam({ ...full, status: 'published' });
      setTab('exams');
      return;
    }
    if (mode === 'copy') {
      const full = await api.getExam(exam.id, false);
      const { id: _oldId, createdAt: _oldCreated, updatedAt: _oldUpdated, submissionCount: _oldSubs, ...rest } = full;
      await api.createExam({
        ...rest,
        title: `${full.title} (Copy)`,
        status: 'published',
      });
      await loadAll();
      return;
    }
    setExams((prev) => prev.map((x) => (x.id === exam.id ? { ...x, status: 'published' } : x)));
    try {
      await api.updateExam(exam.id, { status: 'published' });
    } finally {
      await loadAll();
    }
  }

  function primeSpeechOnUserGesture() {
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        const u = new SpeechSynthesisUtterance(' ');
        u.volume = 0;
        window.speechSynthesis.speak(u);
      }
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        if (!globalAudioCtxRef.current) globalAudioCtxRef.current = new AudioCtx();
        if (globalAudioCtxRef.current.state === 'suspended') {
          void globalAudioCtxRef.current.resume().catch(() => {});
        }
      }
    } catch {
      // ignore autoplay priming errors
    }
  }

  function handleTakeExam(exam: Exam) {
    primeSpeechOnUserGesture();
    setBuildingExam(null);
    setViewingNoticeId(null);
    setRunningExamPractice(false);
    setRunningExamLiveToken(null);
    setRunnerParticipantId(null);
    setCompletedSessionExamIds([]);
    setRunningExamId(exam.id);
  }

  function handlePracticeExam(exam: Exam) {
    primeSpeechOnUserGesture();
    setBuildingExam(null);
    setViewingNoticeId(null);
    setRunningExamPractice(true);
    setRunningExamLiveToken(null);
    setRunnerParticipantId(null);
    setCompletedSessionExamIds([]);
    setRunningExamId(exam.id);
  }

  function handleViewExamScores(examId: string) {
    setBuildingExam(null);
    setRunningExamId(null);
    setRunningExamPractice(false);
    setRunningExamLiveToken(null);
    setViewingNoticeId(null);
    setScoreboardExamFilter(examId);
    setTab('scoreboard');
  }

  function handleAdminLogout() {
    api.adminLogout();
    setHasAdminSession(false);
    setIsAdmin(false);
    setStaffRole(null);
    setStaffManagementId(null);
    setStaffManagementName(null);
    setActiveManagementId(null);
    setWaitingUsers([]);
    setClaimRequests([]);
    setBuildingExam(null);
    if (tab === 'participants' || tab === 'managements' || tab === 'settings') {
      setTab('exams');
    }
  }

  function switchMode() {
    if (isAdmin) {
      setIsAdmin(false);
      setBuildingExam(null);
      if (tab === 'participants' || tab === 'managements' || tab === 'settings') {
        setTab('exams');
      }
      return;
    }
    if (hasAdminSession && getAdminToken()) {
      setIsAdmin(true);
      return;
    }
    setLoginUsername('');
    setLoginPassword('');
    setShowLoginPassword(false);
    setLoginError('');
    setLoginModalOpen(true);
  }

  async function submitAdminLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoginError('');
    if (!loginUsername.trim() || !loginPassword) {
      setLoginError('Please enter ID and Password');
      return;
    }
    setLoginSubmitting(true);
    try {
      const res = await api.adminLogin(loginUsername.trim(), loginPassword);
      setHasAdminSession(true);
      setIsAdmin(true);
      setStaffRole(res.role || 'admin');
      setStaffManagementId(res.managementId || null);
      setStaffManagementName(res.managementName || null);
      if (res.role === 'host' && res.managementId) {
        setActiveManagementId(res.managementId);
        setTab('participants');
      }
      setLoginModalOpen(false);
      await loadAll();
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Invalid ID or Password');
    } finally {
      setLoginSubmitting(false);
    }
  }

  const isPublicDirectLink = Boolean(viewingNoticeId || applyViewOpen);
  const needsMandatoryOnboarding = Boolean(
    currentUser && (!currentUser.zion.trim() || !currentUser.branch.trim())
  );
  const needsJoinApproval = Boolean(currentUser && currentUser.status !== 'joined');
  const showFullPageAuthGate =
    !loading &&
    !hasAdminSession &&
    !isPublicDirectLink &&
    (!currentUser || needsMandatoryOnboarding || needsJoinApproval);

  if (showFullPageAuthGate) {
    return (
      <>
        {showIntro && (
          <CinematicIntro title={settings.organizationName} onFinish={handleIntroFinish} />
        )}
        <UserAuthModal
          open={true}
          fullPage={true}
          user={currentUser}
          googleClientId={googleClientId}
          organizationName={settings.organizationName}
          onClose={() => {}}
          onUserChanged={(u, meta) => {
            setCurrentUser(u);
            if (meta?.isAdmin) {
              setHasAdminSession(true);
              setIsAdmin(true);
              setStaffRole('admin');
              setStaffManagementId(null);
              setStaffManagementName(null);
              setUserAuthOpen(false);
            }
            if (u) void loadAll();
          }}
          forceMandatory={needsMandatoryOnboarding}
          onOpenAdminLogin={() => {
            setLoginUsername('');
            setLoginPassword('');
            setShowLoginPassword(false);
            setLoginError('');
            setLoginModalOpen(true);
          }}
        />
        {loginModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs">
            <div className="w-full max-w-sm rounded-2xl border border-amber-300/70 bg-white shadow-2xl overflow-hidden">
              <div className="flex items-center justify-between border-b-2 border-amber-400/70 px-5 py-4 bg-gradient-to-r from-[#0f1a38] to-[#1a2b57] text-amber-100">
                <div className="flex items-center gap-2 font-royal font-bold text-base">
                  <Unlock className="h-4 w-4 text-amber-300" />
                  Admin / Host Login
                </div>
                <button
                  type="button"
                  onClick={() => setLoginModalOpen(false)}
                  className="rounded-lg p-1 text-amber-200/80 hover:bg-white/10 hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <form onSubmit={submitAdminLogin} className="p-5 space-y-3.5">
                {loginError && (
                  <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                    {loginError}
                  </div>
                )}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Admin / Host ID</label>
                  <input
                    type="text"
                    required
                    autoFocus
                    value={loginUsername}
                    onChange={(e) => setLoginUsername(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none"
                    placeholder="Enter ID"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Password</label>
                  <div className="relative">
                    <input
                      type={showLoginPassword ? 'text' : 'password'}
                      required
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 pl-3.5 pr-10 py-2.5 text-sm focus:border-indigo-500 focus:outline-none"
                      placeholder="Enter password"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPassword((s) => !s)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    >
                      {showLoginPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={loginSubmitting}
                  className="w-full rounded-xl bg-indigo-600 py-2.5 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
                >
                  {loginSubmitting ? 'Signing in...' : 'Login'}
                </button>
              </form>
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <div className="min-h-screen flex flex-col royal-canvas text-slate-900">
      {showIntro && (
        <CinematicIntro title={settings.organizationName} onFinish={handleIntroFinish} />
      )}
      {/* Top Navbar — Royal Imperial Navy & Burnished Gold */}
      <header className="sticky top-0 z-30 royal-header">
        <div className="w-full lg:max-w-[1680px] mx-auto px-3 sm:px-5 lg:px-6 xl:px-8 h-16 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-3 lg:gap-6 min-w-0">
            <button
              type="button"
              onClick={() => {
                setBuildingExam(null);
                setRunningExamId(null);
                setViewingNoticeId(null);
                setApplyViewOpen(false);
                if (window.location.search) window.history.replaceState({}, '', '/');
                setTab('exams');
              }}
              className="flex items-center gap-2.5 text-left cursor-pointer group"
            >
              <div className="flex h-9 w-9 items-center justify-center rounded-xl royal-crest transition-transform group-hover:scale-105">
                <GraduationCap className="h-5 w-5" />
              </div>
              <div>
                <div className="font-royal text-base sm:text-lg font-bold tracking-wide text-amber-100 leading-none drop-shadow-xs">
                  {settings.organizationName}
                </div>
              </div>
            </button>

            <nav className="hidden lg:flex items-center gap-1">
              <button
                type="button"
                onClick={() => navigateToTab('notices')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold cursor-pointer transition border ${
                  tab === 'notices' && !runningExamId && !applyViewOpen && !viewingNoticeId
                    ? 'bg-amber-300/20 text-amber-200 border-amber-300/50 shadow-xs'
                    : 'border-transparent text-amber-50/75 hover:bg-white/10 hover:text-amber-100'
                }`}
              >
                <Megaphone className="h-4 w-4" />
                Notice
                {activeNoticeCount > 0 && (
                  <span className="rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-indigo-950 leading-none font-mono-num">
                    {activeNoticeCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => navigateToTab('exams')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold cursor-pointer transition border ${
                  tab === 'exams' && !runningExamId && !applyViewOpen && !viewingNoticeId
                    ? 'bg-amber-300/20 text-amber-200 border-amber-300/50 shadow-xs'
                    : 'border-transparent text-amber-50/75 hover:bg-white/10 hover:text-amber-100'
                }`}
              >
                <FileText className="h-4 w-4" />
                Exams
              </button>

              <button
                type="button"
                onClick={() => navigateToTab('scoreboard')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold cursor-pointer transition border ${
                  tab === 'scoreboard' && !runningExamId && !applyViewOpen && !viewingNoticeId
                    ? 'bg-amber-300/20 text-amber-200 border-amber-300/50 shadow-xs'
                    : 'border-transparent text-amber-50/75 hover:bg-white/10 hover:text-amber-100'
                }`}
              >
                <FileSpreadsheet className="h-4 w-4" />
                Score
              </button>

              {isAdmin && (
                <>
                  <button
                    type="button"
                    onClick={() => navigateToTab('participants')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold cursor-pointer transition border ${
                      tab === 'participants' && !runningExamId && !applyViewOpen && !viewingNoticeId
                        ? 'bg-amber-300/20 text-amber-200 border-amber-300/50 shadow-xs'
                        : 'border-transparent text-amber-50/75 hover:bg-white/10 hover:text-amber-100'
                    }`}
                  >
                    <Users className="h-4 w-4" />
                    {isHost ? 'My Members' : 'Participants'}
                    {pendingCount > 0 && (
                      <span className="rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-indigo-950 leading-none">
                        {pendingCount}
                      </span>
                    )}
                  </button>

                  {isSuperAdmin && (
                    <>
                      <button
                        type="button"
                        onClick={() => navigateToTab('managements')}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold cursor-pointer transition border ${
                          tab === 'managements' && !runningExamId && !applyViewOpen && !viewingNoticeId
                            ? 'bg-amber-300/20 text-amber-200 border-amber-300/50 shadow-xs'
                            : 'border-transparent text-amber-50/75 hover:bg-white/10 hover:text-amber-100'
                        }`}
                      >
                        <Building2 className="h-4 w-4" />
                        Zions
                        {waitingUsers.length + claimRequests.length > 0 && (
                          <span className="rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-indigo-950 leading-none">
                            {waitingUsers.length + claimRequests.length}
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => navigateToTab('settings')}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold cursor-pointer transition border ${
                          tab === 'settings' && !runningExamId && !applyViewOpen && !viewingNoticeId
                            ? 'bg-amber-300/20 text-amber-200 border-amber-300/50 shadow-xs'
                            : 'border-transparent text-amber-50/75 hover:bg-white/10 hover:text-amber-100'
                        }`}
                      >
                        <Settings className="h-4 w-4" />
                        Settings
                      </button>
                    </>
                  )}
                </>
              )}
            </nav>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <PushHeaderButton zion={currentUser?.zion} />

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              className="inline-flex items-center justify-center rounded-xl royal-btn-glass p-2 cursor-pointer transition"
              title={darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              aria-label={darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            >
              {darkMode ? (
                <Sun className="h-4 w-4 text-amber-300" />
              ) : (
                <Moon className="h-4 w-4 text-amber-200" />
              )}
            </button>

            {!isStandalone && (
              <button
                type="button"
                onClick={handleInstallApp}
                className="inline-flex items-center gap-1.5 rounded-xl royal-btn-glass px-2.5 sm:px-3 py-2 text-xs font-bold cursor-pointer whitespace-nowrap"
                title={installPromptReady ? 'Install Exam App' : 'Install App on your phone or device'}
              >
                <Download className="h-3.5 w-3.5 text-amber-300" />
                <span className="sm:hidden">Install</span>
                <span className="hidden sm:inline">Install App</span>
              </button>
            )}

            {!isAdmin && !applyViewOpen && !runningExamId && (
              <button
                type="button"
                onClick={() => setUserAuthOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl royal-btn-gold px-2.5 sm:px-3.5 py-2 text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                <UserIcon className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">
                  {currentUser
                    ? currentUser.status === 'joined'
                      ? currentUser.fullName.split(' ')[0]
                      : 'Waiting...'
                    : 'Sign Up / Login'}
                </span>
                <span className="sm:hidden">{currentUser ? 'Account' : 'Login'}</span>
              </button>
            )}
            {isAdmin && !buildingExam && !runningExamId && !applyViewOpen && (
              <button
                type="button"
                onClick={handleOpenNewExam}
                className="inline-flex items-center gap-1 sm:gap-1.5 rounded-xl royal-btn-gold px-2.5 sm:px-3.5 py-2 text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                <Plus className="h-4 w-4" />
                <span className="sm:hidden">New</span>
                <span className="hidden sm:inline">New Exam</span>
              </button>
            )}

            <button
              type="button"
              onClick={switchMode}
              className={`inline-flex items-center justify-center rounded-xl p-2.5 cursor-pointer transition ${
                isAdmin
                  ? 'royal-btn-gold'
                  : 'royal-btn-glass'
              }`}
              title={
                isAdmin
                  ? 'Admin Mode (Click to preview Member View)'
                  : hasAdminSession
                  ? 'Member View Preview (Click to return to Admin Mode)'
                  : 'Admin Login'
              }
              aria-label={isAdmin ? 'Preview Member View' : hasAdminSession ? 'Return to Admin Mode' : 'Admin Login'}
            >
              {isAdmin ? <Shield className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
            </button>

            {hasAdminSession && (
              <button
                type="button"
                onClick={handleAdminLogout}
                className="inline-flex items-center justify-center rounded-xl border border-rose-300/45 bg-rose-500/20 p-2.5 text-rose-200 hover:bg-rose-500/35 hover:text-white cursor-pointer transition"
                title="Logout"
                aria-label="Logout"
              >
                <LogOut className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

      </header>

      {/* Main Content */}
      <main className="flex-1 w-full lg:max-w-[1680px] mx-auto px-3 sm:px-5 lg:px-6 xl:px-8 py-5 pb-24 lg:pb-8">
        {!runningExamId && <PushPermissionBanner zion={currentUser?.zion} />}
        {examStartedAlert && runningExamId !== examStartedAlert.id && (
          <div className="mb-4 rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-3 shadow-sm flex flex-wrap items-center justify-between gap-3 animate-pulse">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="inline-flex h-2.5 w-2.5 rounded-full bg-emerald-600 shrink-0" />
              <div className="text-xs sm:text-sm font-bold text-emerald-950 truncate">
                Exam Started: {examStartedAlert.title}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  const target = exams.find((x) => x.id === examStartedAlert.id);
                  setExamStartedAlert(null);
                  if (target) handleTakeExam(target);
                }}
                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer"
              >
                Open Exam
              </button>
              <button
                type="button"
                onClick={() => setExamStartedAlert(null)}
                className="rounded-lg p-1 text-emerald-700 hover:bg-emerald-100 cursor-pointer"
                aria-label="Dismiss alert"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
        {isAdmin && !runningExamId && !applyViewOpen && !viewingNoticeId && managements.length > 0 && (
          <div className="mb-4 rounded-xl border border-indigo-200/80 bg-white px-3.5 py-2 shadow-2xs flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
              <Building2 className="h-4 w-4 text-indigo-600" />
              {isHost ? (
                <span>
                  Host Room: <span className="text-indigo-700">{staffManagementName || 'My Zion'}</span>
                </span>
              ) : (
                <span>Zion Scope:</span>
              )}
            </div>
            {isSuperAdmin ? (
              <div className="flex items-center gap-2">
                <select
                  value={activeManagementId || 'ALL'}
                  onChange={(e) => setActiveManagementId(e.target.value === 'ALL' ? null : e.target.value)}
                  className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-bold text-slate-800 focus:border-indigo-500 focus:outline-none"
                >
                  <option value="ALL">All Zions ({managements.length})</option>
                  {managements.map((m) => (
                    <option key={m.id} value={m.id}>
                      Host Room: {m.name} ({m.memberCount ?? 0})
                    </option>
                  ))}
                </select>
                {waitingUsers.length > 0 && (
                  <button
                    type="button"
                    onClick={() => navigateToTab('managements')}
                    className="inline-flex items-center gap-1 rounded-lg bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-800 hover:bg-amber-200 cursor-pointer"
                  >
                    <Clock className="h-3 w-3" />
                    {waitingUsers.length} Waiting for Join
                  </button>
                )}
              </div>
            ) : (
              <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-[10px] font-bold text-indigo-700">
                Host Role · Only this Zion
              </span>
            )}
          </div>
        )}
        {loading ? (
          <div className="py-24 text-center text-sm text-slate-500">Loading {settings.organizationName}...</div>
        ) : loadError && exams.length === 0 ? (
          <div className="max-w-md mx-auto my-16 rounded-2xl border border-amber-200 bg-white p-6 text-center space-y-4 shadow-sm">
            <AlertTriangle className="h-9 w-9 text-amber-500 mx-auto" />
            <div className="space-y-1">
              <p className="text-sm font-bold text-slate-900">Server is taking too long to respond</p>
              <p className="text-xs text-slate-500">{loadError}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                setLoadError('');
                void loadAll()
                  .then(() => setLoadError(''))
                  .catch((err) =>
                    setLoadError(
                      err instanceof Error
                        ? err.message
                        : 'Unable to reach the exam server right now. Please try again.'
                    )
                  )
                  .finally(() => setLoading(false));
              }}
              className="inline-flex items-center justify-center rounded-xl bg-indigo-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-indigo-700 cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : applyViewOpen ? (
          <MemberApplyView
            organizationName={settings.organizationName}
            zions={zions}
            onApplied={loadAll}
            onDone={() => {
              setApplyViewOpen(false);
              if (window.location.search.includes('apply=')) {
                window.history.replaceState({}, '', '/');
              }
              setTab('exams');
            }}
          />
        ) : runningExamId ? (
          <ExamRunner
            key={runningExamId}
            examId={runningExamId}
            allExams={exams}
            participants={participants}
            isAdmin={isAdmin}
            initialPracticeMode={runningExamPractice}
            liveToken={runningExamLiveToken}
            liveRevision={liveRevision}
            preselectedParticipantId={runnerParticipantId || currentUser?.participantId || null}
            fallbackUserName={currentUser?.fullName || (isAdmin ? 'Admin' : null)}
            completedExamIdsInSession={completedSessionExamIds}
            onExamSubmitted={(submittedExamId, participantId) => {
              setCompletedSessionExamIds((prev) =>
                prev.includes(submittedExamId) ? prev : [...prev, submittedExamId]
              );
              setUserSubmittedExamIds((prev) => {
                const next = prev.includes(submittedExamId) ? prev : [...prev, submittedExamId];
                const ids = Array.from(new Set([...memberParticipantIds, participantId].filter(Boolean)));
                if (ids.length > 0) {
                  saveCompletedCache(ids.slice().sort().join('|'), next);
                }
                return next;
              });
            }}
            onContinueNextExam={(nextExam, completedExamId, participantId) => {
              setCompletedSessionExamIds((prev) =>
                prev.includes(completedExamId) ? prev : [...prev, completedExamId]
              );
              setUserSubmittedExamIds((prev) =>
                prev.includes(completedExamId) ? prev : [...prev, completedExamId]
              );
              setRunnerParticipantId(participantId || null);
              setRunningExamPractice(false);
              setRunningExamLiveToken(null);
              if (window.location.search.includes('exam=')) {
                window.history.replaceState({}, '', `/?exam=${encodeURIComponent(nextExam.id)}`);
              }
              setRunningExamId(nextExam.id);
              void loadAll();
              void refreshUserCompletedExams();
            }}
            onBack={async () => {
              const lastPid = runnerParticipantId;
              setRunningExamId(null);
              setRunningExamPractice(false);
              setRunningExamLiveToken(null);
              setRunnerParticipantId(null);
              if (window.location.search.includes('exam=')) {
                window.history.replaceState({}, '', '/');
              }
              await Promise.all([
                loadAll(),
                refreshUserCompletedExams(
                  lastPid && !memberParticipantIds.includes(lastPid)
                    ? [...memberParticipantIds, lastPid]
                    : undefined
                ),
              ]);
            }}
            onViewScoreboard={async () => {
              const lastPid = runnerParticipantId;
              setRunningExamId(null);
              setRunningExamPractice(false);
              setRunningExamLiveToken(null);
              setRunnerParticipantId(null);
              if (window.location.search.includes('exam=')) {
                window.history.replaceState({}, '', '/');
              }
              await Promise.all([
                loadAll(),
                refreshUserCompletedExams(
                  lastPid && !memberParticipantIds.includes(lastPid)
                    ? [...memberParticipantIds, lastPid]
                    : undefined
                ),
              ]);
              setTab('scoreboard');
            }}
            onSwitchAccountLogout={() => {
              api.userLogout();
              setCurrentUser(null);
              setUserSubmittedExamIds([]);
              setCompletedSessionExamIds([]);
              if (hasAdminSession) {
                handleAdminLogout();
              }
              setRunningExamId(null);
              setRunningExamPractice(false);
              setRunningExamLiveToken(null);
              setRunnerParticipantId(null);
              if (window.location.search) {
                window.history.replaceState({}, '', '/');
              }
              setUserAuthOpen(true);
            }}
          />
        ) : viewingNoticeId ? (
          <NoticeDetailView
            noticeId={viewingNoticeId}
            notices={notices}
            reactions={reactions}
            onReact={handleReact}
            liveRevision={liveRevision}
            onBack={() => {
              setViewingNoticeId(null);
              if (window.location.search.includes('notice=')) {
                window.history.replaceState({}, '', '/');
              }
              setTab('notices');
            }}
          />
        ) : buildingExam ? (
          <ExamBuilder
            initialExam={buildingExam === 'new' ? null : buildingExam}
            defaultQuestionPoints={settings.defaultQuestionPoints}
            participants={participants}
            zions={zions}
            onRefreshParticipants={loadAll}
            onSaved={async () => {
              setBuildingExam(null);
              await loadAll();
              setTab('exams');
            }}
            onCancel={() => setBuildingExam(null)}
          />
        ) : tab === 'notices' ? (
          <ExamNoticesSection
            exams={exams}
            notices={notices}
            zions={zions}
            managements={managements}
            reactions={reactions}
            onReact={handleReact}
            isAdmin={isAdmin}
            onRefresh={loadAll}
            onOpenExam={handleTakeExam}
            onOpenNotice={(notice) => setViewingNoticeId(notice.id)}
          />
        ) : tab === 'exams' ? (
          <ExamsHub
            exams={exams}
            reactions={reactions}
            onReact={handleReact}
            isAdmin={isAdmin}
            completedExamIds={completedExamIds}
            onCreateNew={handleOpenNewExam}
            onEditExam={handleEditExam}
            onDeleteExam={handleDeleteExam}
            onRestoreExam={handleRestoreExam}
            onTakeExam={handleTakeExam}
            onPracticeExam={handlePracticeExam}
            onViewExamScores={handleViewExamScores}
          />
        ) : tab === 'scoreboard' ? (
          <ScoreboardView
            exams={exams}
            zions={zions}
            managements={managements}
            reactions={reactions}
            myVotes={myVotes}
            onReact={handleReact}
            isAdmin={isAdmin}
            managementId={effectiveManagementId || (!isAdmin && currentUser?.managementId ? currentUser.managementId : undefined)}
            initialExamId={scoreboardExamFilter}
            liveRevision={liveRevision}
          />
        ) : tab === 'participants' && isAdmin ? (
          <ParticipantsManager
            participants={
              effectiveManagementId
                ? participants.filter((p) => (p.managementId || 'mgmt-default') === effectiveManagementId)
                : participants
            }
            zions={zions}
            settings={settings}
            managements={managements}
            activeManagementId={effectiveManagementId}
            isSuperAdmin={isSuperAdmin}
            onSettingsUpdated={(s) => setSettings(s)}
            onOpenApplyView={() => setApplyViewOpen(true)}
            onRefresh={loadAll}
          />
        ) : tab === 'managements' && isSuperAdmin ? (
          <ManagementsManager
            managements={managements}
            waitingUsers={waitingUsers}
            claimRequests={claimRequests}
            activeManagementId={activeManagementId}
            onEnterHostRoom={(mgmt) => {
              setActiveManagementId(mgmt.id);
              setTab('participants');
            }}
            onRefresh={loadAll}
          />
        ) : tab === 'settings' && isSuperAdmin ? (
          <SettingsView
            settings={settings}
            onUpdated={(s) => setSettings(s)}
            notices={notices}
            exams={exams}
            onRefreshData={loadAll}
          />
        ) : null}
      </main>

      {/* Member Sign Up / Login / Google / Mandatory Zion & Branch / Join Code Modal */}
      <UserAuthModal
        open={userAuthOpen}
        user={currentUser}
        googleClientId={googleClientId}
        organizationName={settings.organizationName}
        onClose={() => setUserAuthOpen(false)}
        onUserChanged={(u, meta) => {
          setCurrentUser(u);
          if (meta?.isAdmin) {
            setHasAdminSession(true);
            setIsAdmin(true);
            setStaffRole('admin');
            setStaffManagementId(null);
            setStaffManagementName(null);
            setUserAuthOpen(false);
          }
          if (u) void loadAll();
        }}
        forceMandatory={needsMandatoryOnboarding}
      />

      {/* Phone & Tablet Bottom App Navigation Bar — Royal Navy & Gold */}
      <nav
        aria-label="Bottom navigation"
        className="fixed bottom-0 inset-x-0 z-40 lg:hidden royal-bottom-nav backdrop-blur-md pb-[env(safe-area-inset-bottom)]"
      >
        <div
          className={`max-w-3xl mx-auto px-1 sm:px-4 h-16 grid ${
            isSuperAdmin ? 'grid-cols-6' : isAdmin ? 'grid-cols-4' : 'grid-cols-3'
          } items-center`}
        >
          <button
            type="button"
            onClick={() => navigateToTab('notices')}
            className="flex flex-col items-center justify-center gap-0.5 py-1 px-0.5 min-w-0 cursor-pointer group"
          >
            <div
              className={`relative px-2 sm:px-3.5 py-1 rounded-full transition ${
                (tab === 'notices' || Boolean(viewingNoticeId)) && !runningExamId && !applyViewOpen
                  ? 'bg-amber-300/20 text-amber-200 ring-1 ring-amber-300/45'
                  : 'text-amber-50/60 group-hover:text-amber-100'
              }`}
            >
              <Megaphone className="h-4 w-4" />
              {activeNoticeCount > 0 && (
                <span className="absolute -top-1 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-400 text-indigo-950 text-[10px] font-bold flex items-center justify-center leading-none font-mono-num">
                  {activeNoticeCount}
                </span>
              )}
            </div>
            <span
              className={`text-[10px] sm:text-[11px] font-semibold leading-none truncate max-w-full ${
                (tab === 'notices' || Boolean(viewingNoticeId)) && !runningExamId && !applyViewOpen
                  ? 'text-amber-200'
                  : 'text-amber-50/60'
              }`}
            >
              Notice
            </span>
          </button>

          <button
            type="button"
            onClick={() => navigateToTab('exams')}
            className="flex flex-col items-center justify-center gap-0.5 py-1 px-0.5 min-w-0 cursor-pointer group"
          >
            <div
              className={`px-2 sm:px-3.5 py-1 rounded-full transition ${
                tab === 'exams' && !runningExamId && !applyViewOpen && !viewingNoticeId
                  ? 'bg-amber-300/20 text-amber-200 ring-1 ring-amber-300/45'
                  : 'text-amber-50/60 group-hover:text-amber-100'
              }`}
            >
              <FileText className="h-4 w-4" />
            </div>
            <span
              className={`text-[10px] sm:text-[11px] font-semibold leading-none truncate max-w-full ${
                tab === 'exams' && !runningExamId && !applyViewOpen && !viewingNoticeId
                  ? 'text-amber-200'
                  : 'text-amber-50/60'
              }`}
            >
              Exams
            </span>
          </button>

          <button
            type="button"
            onClick={() => navigateToTab('scoreboard')}
            className="flex flex-col items-center justify-center gap-0.5 py-1 px-0.5 min-w-0 cursor-pointer group"
          >
            <div
              className={`px-2 sm:px-3.5 py-1 rounded-full transition ${
                tab === 'scoreboard' && !runningExamId && !applyViewOpen && !viewingNoticeId
                  ? 'bg-amber-300/20 text-amber-200 ring-1 ring-amber-300/45'
                  : 'text-amber-50/60 group-hover:text-amber-100'
              }`}
            >
              <FileSpreadsheet className="h-4 w-4" />
            </div>
            <span
              className={`text-[10px] sm:text-[11px] font-semibold leading-none truncate max-w-full ${
                tab === 'scoreboard' && !runningExamId && !applyViewOpen && !viewingNoticeId
                  ? 'text-amber-200'
                  : 'text-amber-50/60'
              }`}
            >
              Score
            </span>
          </button>

          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => navigateToTab('participants')}
                className="flex flex-col items-center justify-center gap-0.5 py-1 px-0.5 min-w-0 cursor-pointer group"
              >
                <div
                  className={`relative px-2 sm:px-3.5 py-1 rounded-full transition ${
                    tab === 'participants' && !runningExamId && !applyViewOpen && !viewingNoticeId
                      ? 'bg-amber-300/20 text-amber-200 ring-1 ring-amber-300/45'
                      : 'text-amber-50/60 group-hover:text-amber-100'
                  }`}
                >
                  <Users className="h-4 w-4" />
                  {pendingCount > 0 && (
                    <span className="absolute -top-1 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-400 text-indigo-950 text-[10px] font-bold flex items-center justify-center leading-none font-mono-num">
                      {pendingCount}
                    </span>
                  )}
                </div>
                <span
                  className={`text-[10px] sm:text-[11px] font-semibold leading-none truncate max-w-full ${
                    tab === 'participants' && !runningExamId && !applyViewOpen && !viewingNoticeId
                      ? 'text-amber-200'
                      : 'text-amber-50/60'
                  }`}
                >
                  <span className="sm:hidden">Members</span>
                  <span className="hidden sm:inline">{isHost ? 'My Members' : 'Participants'}</span>
                </span>
              </button>

              {isSuperAdmin && (
                <>
                  <button
                    type="button"
                    onClick={() => navigateToTab('managements')}
                    className="flex flex-col items-center justify-center gap-0.5 py-1 px-0.5 min-w-0 cursor-pointer group"
                  >
                    <div
                      className={`relative px-2 sm:px-3.5 py-1 rounded-full transition ${
                        tab === 'managements' && !runningExamId && !applyViewOpen && !viewingNoticeId
                          ? 'bg-amber-300/20 text-amber-200 ring-1 ring-amber-300/45'
                          : 'text-amber-50/60 group-hover:text-amber-100'
                      }`}
                    >
                      <Building2 className="h-4 w-4" />
                      {waitingUsers.length + claimRequests.length > 0 && (
                        <span className="absolute -top-1 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-400 text-indigo-950 text-[10px] font-bold flex items-center justify-center leading-none font-mono-num">
                          {waitingUsers.length + claimRequests.length}
                        </span>
                      )}
                    </div>
                    <span
                      className={`text-[10px] sm:text-[11px] font-semibold leading-none truncate max-w-full ${
                        tab === 'managements' && !runningExamId && !applyViewOpen && !viewingNoticeId
                          ? 'text-amber-200'
                          : 'text-amber-50/60'
                      }`}
                    >
                      <span className="sm:hidden">Zions</span>
                      <span className="hidden sm:inline">Zions</span>
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => navigateToTab('settings')}
                    className="flex flex-col items-center justify-center gap-0.5 py-1 px-0.5 min-w-0 cursor-pointer group"
                  >
                    <div
                      className={`px-2 sm:px-3.5 py-1 rounded-full transition ${
                        tab === 'settings' && !runningExamId && !applyViewOpen && !viewingNoticeId
                          ? 'bg-amber-300/20 text-amber-200 ring-1 ring-amber-300/45'
                          : 'text-amber-50/60 group-hover:text-amber-100'
                      }`}
                    >
                      <Settings className="h-4 w-4" />
                    </div>
                    <span
                      className={`text-[10px] sm:text-[11px] font-semibold leading-none truncate max-w-full ${
                        tab === 'settings' && !runningExamId && !applyViewOpen && !viewingNoticeId
                          ? 'text-amber-200'
                          : 'text-amber-50/60'
                      }`}
                    >
                      Settings
                    </span>
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </nav>

      {/* Admin Pending Member Approval Popup */}
      {isAdmin &&
        approvalModalOpen &&
        pendingApplications.length > 0 &&
        !runningExamId &&
        !applyViewOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs animate-modal-fade">
            <div className="w-full max-w-lg rounded-2xl bg-white shadow-2xl border border-amber-200 overflow-hidden animate-modal-pop">
              <div className="h-1.5 bg-gradient-to-r from-amber-500 via-orange-500 to-emerald-500" />
              <div className="p-5 sm:p-6 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-700 shrink-0">
                      <Clock className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="text-base font-extrabold text-slate-900">
                        Member Apply Approval ({pendingApplications.length})
                      </h3>
                      <p className="text-xs text-slate-500">
                        New member application(s) waiting for admin approval.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={dismissApprovalModal}
                    aria-label="Close approval popup"
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="max-h-72 overflow-y-auto space-y-2.5 pr-0.5">
                  {pendingApplications.map((p) => (
                    <div
                      key={p.id}
                      className="rounded-xl border border-amber-200/80 bg-amber-50/40 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-sm text-slate-900 truncate">{p.fullName}</span>
                          {p.memberCode && (
                            <span className="rounded bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 text-[11px] font-bold text-indigo-700 font-mono-num">
                              {p.memberCode}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <ZionBadge zion={p.zion} />
                          <span>Applied {new Date(p.createdAt).toLocaleString()}</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={approvalBusy !== null}
                          onClick={() => handlePopupApproveParticipant(p.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                        >
                          <Check className="h-3.5 w-3.5" />
                          {approvalBusy === p.id ? 'Approving...' : 'Approve'}
                        </button>
                        <button
                          type="button"
                          disabled={approvalBusy !== null}
                          onClick={() => handlePopupRejectParticipant(p)}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-50 cursor-pointer"
                          title="Reject"
                        >
                          <X className="h-3.5 w-3.5" />
                          Reject
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => {
                      dismissApprovalModal();
                      navigateToTab('participants');
                    }}
                    className="text-xs font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                  >
                    Open Members Tab
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={dismissApprovalModal}
                      className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      Later
                    </button>
                    {pendingApplications.length > 1 && (
                      <button
                        type="button"
                        disabled={approvalBusy !== null}
                        onClick={handlePopupApproveAll}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                      >
                        <CheckCheck className="h-3.5 w-3.5" />
                        {approvalBusy === 'ALL' ? 'Approving...' : `Approve All (${pendingApplications.length})`}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

      {/* Welcome Today & Upcoming Popup on App Open */}
      {!showIntro &&
        welcomePopupOpen &&
        !loading &&
        !runningExamId &&
        !viewingNoticeId &&
        !applyViewOpen &&
        !buildingExam &&
        !(isAdmin && approvalModalOpen && pendingApplications.length > 0) && (
          <WelcomeLiveModal
            organizationName={settings.organizationName}
            notices={notices}
            exams={exams}
            reactions={reactions}
            completedExamIds={completedExamIds}
            onReact={handleReact}
            onOpenNotice={(notice) => setViewingNoticeId(notice.id)}
            onOpenExam={handleTakeExam}
            onGoToTab={(next) => navigateToTab(next)}
            onClose={() => setWelcomePopupOpen(false)}
          />
        )}

      {/* Browser Install App Popup */}
      {!welcomePopupOpen && !isStandalone && installBannerOpen && !installHelpOpen && (
        <div
          role="dialog"
          aria-label="Install Exam App"
          className="fixed bottom-20 lg:bottom-6 left-3 right-3 sm:left-auto sm:right-6 sm:w-[360px] z-40 rounded-2xl border border-indigo-200 bg-white/95 backdrop-blur-md p-3.5 shadow-[0_12px_36px_rgba(79,70,229,0.18)] flex items-center gap-3"
        >
          <img
            src="/icon-192.png?v=3"
            alt={settings.organizationName}
            className="h-11 w-11 rounded-xl shadow-xs shrink-0"
          />
          <div className="flex-1 min-w-0">
            <div className="text-sm font-extrabold text-slate-900 truncate leading-tight">
              {settings.organizationName}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 truncate">
              Install app on your device
            </div>
          </div>
          <button
            type="button"
            onClick={handleInstallApp}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs hover:bg-indigo-700 cursor-pointer shrink-0 transition"
          >
            <Download className="h-3.5 w-3.5" />
            Install
          </button>
          <button
            type="button"
            onClick={dismissInstallPopup}
            aria-label="Close install popup"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Install App Instructions Modal (iOS / Fallback) */}
      {installHelpOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-slate-900 text-sm">
                <Smartphone className="h-4 w-4 text-indigo-600" />
                Install Exam App
              </div>
              <button type="button" onClick={() => setInstallHelpOpen(false)} className="text-slate-400 cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>

            {isIos ? (
              <ol className="space-y-2.5 text-xs text-slate-700 list-decimal pl-4">
                <li>
                  Tap the <strong className="inline-flex items-center gap-1"><Share className="h-3.5 w-3.5 text-indigo-600" /> Share</strong> button in Safari.
                </li>
                <li>
                  Scroll down and tap <strong>Add to Home Screen</strong>.
                </li>
                <li>
                  Tap <strong>Add</strong> in the top-right corner.
                </li>
              </ol>
            ) : (
              <ol className="space-y-2.5 text-xs text-slate-700 list-decimal pl-4">
                <li>
                  Open your browser menu (<strong>⋮</strong> or <strong>⋯</strong>).
                </li>
                <li>
                  Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.
                </li>
                <li>
                  Confirm <strong>Install</strong> to add <strong>Exam</strong> to your phone home screen.
                </li>
              </ol>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setInstallHelpOpen(false)}
                className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Subtle non-blocking user email watermark on sensitive admin views */}
      <WatermarkOverlay
        label={firebaseAuth.currentUser?.email || currentUser?.email || ''}
        visible={
          isAdmin &&
          !runningExamId &&
          !applyViewOpen &&
          !viewingNoticeId &&
          (tab === 'participants' || tab === 'managements' || tab === 'settings' || tab === 'scoreboard')
        }
      />

      {/* Global Floating Scroll-to-Top Arrow Button (Royal Navy & Gold) */}
      {showScrollTop && (
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          aria-label="Scroll to top"
          title="Go to top"
          className="fixed right-4 bottom-20 lg:bottom-6 z-40 flex h-11 w-11 items-center justify-center rounded-full royal-crest shadow-[0_8px_22px_rgba(14,24,54,0.34)] ring-2 ring-[#16244b]/30 hover:scale-105 active:scale-95 transition cursor-pointer"
        >
          <ArrowUp className="h-5 w-5 stroke-[2.6]" />
        </button>
      )}

      {/* Admin Login Modal */}
      {loginModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs">
          <form onSubmit={submitAdminLogin} className="w-full max-w-sm rounded-2xl border border-amber-300/70 bg-white shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b-2 border-amber-400/70 px-5 py-4 bg-gradient-to-r from-[#0f1a38] to-[#1a2b57] text-amber-100">
              <div className="flex items-center gap-2 font-royal font-bold text-base">
                <Unlock className="h-4 w-4 text-amber-300" />
                Host Login
              </div>
              <button
                type="button"
                onClick={() => setLoginModalOpen(false)}
                className="rounded-lg p-1 text-amber-200/80 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-6 space-y-4">

            {loginError && <p className="text-xs text-red-600 bg-red-50 p-2.5 rounded-lg">{loginError}</p>}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Admin ID</label>
              <input
                type="text"
                value={loginUsername}
                onChange={(e) => setLoginUsername(e.target.value)}
                placeholder="Enter Admin ID"
                autoFocus
                autoComplete="username"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Password</label>
              <div className="relative">
                <input
                  type={showLoginPassword ? 'text' : 'password'}
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="Enter Password"
                  autoComplete="current-password"
                  className="w-full rounded-xl border border-slate-300 pl-3.5 pr-9 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowLoginPassword((s) => !s)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                >
                  {showLoginPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setLoginModalOpen(false)}
                className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loginSubmitting}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
              >
                {loginSubmitting ? 'Logging in...' : 'Login'}
              </button>
            </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export default App;
