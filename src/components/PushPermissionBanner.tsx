import React, { useEffect, useState } from 'react';
import { Bell, BellRing, Check, Loader2, X } from 'lucide-react';
import {
  getNotificationPermission,
  isNotificationSubscribed,
  isPushSupported,
  subscribeDeviceToPush,
  syncExistingPushSubscription,
  unsubscribeDeviceFromPush,
} from '../lib/webPush';

const DISMISS_KEY = 'exam_push_banner_dismissed';

function isDesktopDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isMobileUa = /Android|iPhone|iPad|iPod|Mobile|Opera Mini|IEMobile/i.test(ua);
  const isIpadOs = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  return !isMobileUa && !isIpadOs;
}

function isDismissedOnPc(): boolean {
  try {
    return (
      localStorage.getItem(DISMISS_KEY) === '1' ||
      sessionStorage.getItem(DISMISS_KEY) === '1'
    );
  } catch {
    return false;
  }
}

function markDismissedOnPc() {
  try {
    sessionStorage.setItem(DISMISS_KEY, '1');
    localStorage.setItem(DISMISS_KEY, '1');
  } catch {
    // ignore storage errors
  }
}

interface PushHeaderButtonProps {
  zion?: string;
}

export function PushHeaderButton({ zion }: PushHeaderButtonProps) {
  const [supported, setSupported] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tip, setTip] = useState('');

  useEffect(() => {
    const ok = isPushSupported();
    setSupported(ok);
    if (!ok) return;

    let active = true;
    void (async () => {
      const subOk = await isNotificationSubscribed();
      if (active) setSubscribed(subOk);
      if (subOk) {
        void syncExistingPushSubscription({ zion });
      }
    })();

    const onChange = () => {
      void (async () => {
        const subOk = await isNotificationSubscribed();
        if (active) setSubscribed(subOk);
      })();
    };
    window.addEventListener('exam-push-changed', onChange);
    return () => {
      active = false;
      window.removeEventListener('exam-push-changed', onChange);
    };
  }, [zion]);

  if (!supported) return null;

  const handleClick = async () => {
    if (busy) return;
    setBusy(true);
    setTip('');
    try {
      if (subscribed) {
        await unsubscribeDeviceFromPush();
        setSubscribed(false);
        setTip('Notifications OFF');
      } else {
        const res = await subscribeDeviceToPush({ zion });
        if (res.ok) {
          setSubscribed(true);
          setTip('Notifications ON!');
          try {
            sessionStorage.setItem(DISMISS_KEY, '1');
          } catch {
            // ignore
          }
        } else if (res.error) {
          setTip(res.error);
        }
      }
      window.dispatchEvent(new Event('exam-push-changed'));
    } finally {
      setBusy(false);
      window.setTimeout(() => setTip(''), 3000);
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => void handleClick()}
        disabled={busy}
        title={subscribed ? 'Notifications ON (tap to turn off)' : 'Enable Exam & Notice Notifications'}
        aria-label={subscribed ? 'Notifications enabled' : 'Enable notifications'}
        className={`inline-flex items-center justify-center rounded-xl border p-2 transition cursor-pointer ${
          subscribed
            ? 'border-emerald-300/60 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
            : 'royal-btn-glass'
        }`}
      >
        {busy ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : subscribed ? (
          <BellRing className="h-4 w-4" />
        ) : (
          <Bell className="h-4 w-4" />
        )}
      </button>
      {tip && (
        <div className="absolute right-0 top-full mt-1.5 z-50 whitespace-nowrap rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white shadow-lg">
          {tip}
        </div>
      )}
    </div>
  );
}

interface PushPermissionBannerProps {
  zion?: string;
}

export function PushPermissionBanner({ zion }: PushPermissionBannerProps) {
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState('');
  const [permState, setPermState] = useState<NotificationPermission | 'unsupported'>(() =>
    getNotificationPermission()
  );

  useEffect(() => {
    if (!isPushSupported()) return;
    let cancelled = false;
    let rePromptTimer: number | null = null;
    const isPc = isDesktopDevice();
    let shownOnPcThisMount = false;

    const checkAndShow = async (isInitialCheck = false) => {
      const p = getNotificationPermission();
      if (cancelled) return;
      setPermState(p);

      if (p === 'granted') {
        const synced = await syncExistingPushSubscription({ zion });
        const subOk = synced || (await isNotificationSubscribed());
        if (cancelled) return;
        if (subOk) {
          setVisible(false);
          window.dispatchEvent(new Event('exam-push-changed'));
          return;
        }
      }

      if (isPc) {
        if (!isInitialCheck || shownOnPcThisMount || isDismissedOnPc()) {
          return;
        }
        shownOnPcThisMount = true;
      }

      // Show immediately whenever notifications are not yet enabled & subscribed
      setVisible(true);
    };

    void checkAndShow(true);

    const onVisibility = () => {
      if (isPc) return;
      if (document.visibilityState === 'visible') {
        void checkAndShow(false);
      }
    };
    const onPushChanged = () => {
      void (async () => {
        const subOk = await isNotificationSubscribed();
        if (!cancelled && subOk) {
          setVisible(false);
        }
      })();
    };

    // On mobile, re-prompt every 45 seconds if the user dismissed without turning notifications ON
    if (!isPc) {
      rePromptTimer = window.setInterval(() => {
        if (document.visibilityState === 'visible') {
          void checkAndShow(false);
        }
      }, 45000);
    }

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onVisibility);
    window.addEventListener('exam-push-changed', onPushChanged);

    return () => {
      cancelled = true;
      if (rePromptTimer !== null) window.clearInterval(rePromptTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onVisibility);
      window.removeEventListener('exam-push-changed', onPushChanged);
    };
  }, [zion]);

  if (!visible) return null;

  const dismissTemporarily = () => {
    if (isDesktopDevice()) {
      markDismissedOnPc();
    }
    setVisible(false);
  };

  const handleEnable = async () => {
    setBusy(true);
    setErr('');
    try {
      const res = await subscribeDeviceToPush({ zion });
      setPermState(getNotificationPermission());
      if (res.ok) {
        setDone(true);
        window.dispatchEvent(new Event('exam-push-changed'));
        window.setTimeout(() => setVisible(false), 1400);
      } else {
        setErr(res.error || 'Could not enable notifications. Please allow in browser settings.');
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not enable notifications in this browser.');
    } finally {
      setBusy(false);
    }
  };

  const isDenied = permState === 'denied';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Enable Exam Notifications"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs animate-modal-fade"
    >
      <div className="w-full max-w-md rounded-2xl border-2 border-[#d4a33c] bg-[#fffdf8] shadow-[0_24px_64px_rgba(10,15,31,0.45)] overflow-hidden animate-modal-pop">
        {/* Royal Navy & Gold Header */}
        <div className="bg-gradient-to-r from-[#0e1836] via-[#1a2b57] to-[#241944] px-5 py-4 text-amber-50 border-b-2 border-amber-400/75 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl royal-crest">
              {done ? <Check className="h-5 w-5" /> : <BellRing className="h-5 w-5 animate-bounce" />}
            </div>
            <div className="min-w-0">
              <h3 className="font-royal text-base font-bold text-amber-100 leading-tight">
                {done ? 'Notifications Enabled!' : 'Turn ON Notifications'}
              </h3>
              <p className="text-[11px] text-amber-200/85 mt-0.5">
                Required for live Exam &amp; Notice alerts
              </p>
            </div>
          </div>
          {!done && (
            <button
              type="button"
              onClick={dismissTemporarily}
              className="rounded-lg p-1.5 text-amber-200/75 hover:bg-white/10 hover:text-white cursor-pointer shrink-0"
              aria-label="Remind me later"
              title="Remind me later"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {done ? (
            <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-center space-y-1">
              <div className="text-sm font-extrabold text-emerald-900">
                All set! Notifications are now ON.
              </div>
              <p className="text-xs text-emerald-800">
                You will receive instant alerts for upcoming exams and notices even when your phone is locked.
              </p>
            </div>
          ) : (
            <>
              <p className="text-sm font-medium text-slate-800 leading-relaxed">
                Please enable <strong>Notifications</strong> so you never miss an Exam start time, Notice, or Score update — alerts will arrive instantly even when your phone is locked.
              </p>

              {isDenied && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-1">
                  <div className="font-bold">Notifications are currently blocked in your browser:</div>
                  <ol className="list-decimal pl-4 space-y-0.5">
                    <li>Tap the <strong>Lock / Site Settings</strong> icon near the website address bar.</li>
                    <li>Set <strong>Notifications → Allow</strong>, then refresh this page.</li>
                  </ol>
                </div>
              )}

              {err && (
                <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
                  {err}
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={dismissTemporarily}
                  className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-amber-50 cursor-pointer"
                >
                  Remind Later
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleEnable()}
                  className="inline-flex items-center gap-1.5 rounded-xl royal-btn-gold px-4 py-2 text-xs font-extrabold cursor-pointer disabled:opacity-60"
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bell className="h-4 w-4" />}
                  {busy ? 'Enabling...' : 'Allow Notifications Now'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
