import React, { useEffect, useState } from 'react';
import { Bell, BellRing, Check, Loader2, X } from 'lucide-react';
import {
  getActivePushSubscription,
  getNotificationPermission,
  isPushSupported,
  subscribeDeviceToPush,
  syncExistingPushSubscription,
  unsubscribeDeviceFromPush,
} from '../lib/webPush';

const DISMISS_KEY = 'exam_push_banner_dismissed';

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
      const sub = await getActivePushSubscription();
      const isGranted = getNotificationPermission() === 'granted';
      if (active) setSubscribed(Boolean(sub && isGranted));
      if (isGranted && sub) {
        void syncExistingPushSubscription({ zion });
      }
    })();

    const onChange = () => {
      void (async () => {
        const sub = await getActivePushSubscription();
        if (active) setSubscribed(Boolean(sub && getNotificationPermission() === 'granted'));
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
            ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
            : 'border-slate-200 bg-white text-slate-600 hover:bg-indigo-50 hover:text-indigo-700 hover:border-indigo-200'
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

  useEffect(() => {
    if (!isPushSupported()) return;
    if (getNotificationPermission() !== 'default') return;
    try {
      if (sessionStorage.getItem(DISMISS_KEY)) return;
    } catch {
      // ignore
    }
    const timer = window.setTimeout(() => setVisible(true), 1200);

    const onChange = () => {
      if (getNotificationPermission() !== 'default') {
        setVisible(false);
      }
    };
    window.addEventListener('exam-push-changed', onChange);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('exam-push-changed', onChange);
    };
  }, []);

  if (!visible) return null;

  const dismiss = () => {
    setVisible(false);
    try {
      sessionStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // ignore
    }
  };

  const handleEnable = async () => {
    setBusy(true);
    setErr('');
    try {
      const res = await subscribeDeviceToPush({ zion });
      if (res.ok) {
        setDone(true);
        window.dispatchEvent(new Event('exam-push-changed'));
        window.setTimeout(() => dismiss(), 1500);
      } else {
        setErr(res.error || 'Could not enable notifications.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-4 rounded-2xl border border-indigo-200 bg-gradient-to-r from-indigo-50 via-white to-sky-50 px-4 py-3 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="rounded-xl bg-indigo-600 p-2 text-white shrink-0">
            {done ? <Check className="h-4 w-4" /> : <BellRing className="h-4 w-4" />}
          </div>
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-bold text-slate-900">
              {done ? 'Notifications Enabled!' : 'Enable Exam & Notice Notifications'}
            </div>
            <p className="text-[11px] sm:text-xs text-slate-600 mt-0.5">
              {done
                ? 'You will receive alerts for new exams & notices even when your phone is locked.'
                : 'Get instant alerts on your phone when a new Notice or Exam is posted — even when the screen is locked.'}
            </p>
            {err && <p className="text-[11px] font-semibold text-red-600 mt-1">{err}</p>}
          </div>
        </div>

        {!done && (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleEnable()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer transition"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Bell className="h-3.5 w-3.5" />}
              Allow
            </button>
            <button
              type="button"
              onClick={dismiss}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
              aria-label="Dismiss notification prompt"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
