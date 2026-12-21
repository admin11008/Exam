import React, { useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import {
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Edit3,
  GraduationCap,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  Search,
  ShieldCheck,
  User as UserIcon,
  UserCheck,
  X,
} from 'lucide-react';
import type { UnclaimedParticipantSummary, UserAccount } from '../../shared/types';
import { api } from '../lib/api';
import { firebaseAuth, googleProvider } from '../lib/firebase';

interface UserAuthModalProps {
  open: boolean;
  user: UserAccount | null;
  googleClientId?: string | null;
  organizationName?: string;
  onClose: () => void;
  onUserChanged: (user: UserAccount | null) => void;
  forceMandatory?: boolean;
  fullPage?: boolean;
  onOpenAdminLogin?: () => void;
}

function friendlyFirebaseError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  if (code === 'auth/email-already-in-use') return 'This Gmail is already registered. Please switch to Login.';
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'Invalid Gmail or Password. If you signed up with Google, click Continue with Google.';
  }
  if (code === 'auth/weak-password') return 'Password must be at least 6 characters.';
  if (code === 'auth/invalid-email') return 'Please enter a valid Gmail / email address.';
  if (code === 'auth/popup-closed-by-user') return 'Google sign-in popup was closed. Please try again.';
  if (code === 'auth/unauthorized-domain') {
    return 'This domain is not yet authorized in Firebase Console → Authentication → Settings → Authorized domains.';
  }
  return err instanceof Error ? err.message : 'Authentication failed. Please try again.';
}

export function UserAuthModal({
  open,
  user,
  organizationName = 'Exam Portal',
  onClose,
  onUserChanged,
  forceMandatory = false,
  fullPage = false,
  onOpenAdminLogin,
}: UserAuthModalProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [zion, setZion] = useState(user?.zion || '');
  const [branch, setBranch] = useState(user?.branch || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [joinCode, setJoinCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(user?.fullName || '');
  const [unclaimedList, setUnclaimedList] = useState<UnclaimedParticipantSummary[]>([]);
  const [claimSearch, setClaimSearch] = useState('');
  const [selectedClaimId, setSelectedClaimId] = useState('');

  useEffect(() => {
    if (user) {
      setZion(user.zion || '');
      setBranch(user.branch || '');
      setPhone(user.phone || '');
      setNameDraft(user.fullName || '');
    }
  }, [user]);

  useEffect(() => {
    if (!open || !user || user.participantId) return;
    let active = true;
    api
      .getUnclaimedParticipants()
      .then((list) => {
        if (active) setUnclaimedList(list);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [open, user]);

  if (!open) return null;

  const needsOnboarding = Boolean(user && (!user.zion.trim() || !user.branch.trim()));
  const needsJoin = Boolean(user && !needsOnboarding && user.status !== 'joined');
  const canDismiss = !fullPage && !forceMandatory && !needsOnboarding;

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const cleanEmail = email.trim().toLowerCase();
      if (mode === 'signup') {
        const cred = await createUserWithEmailAndPassword(firebaseAuth, cleanEmail, password);
        if (fullName.trim()) {
          await updateProfile(cred.user, { displayName: fullName.trim() }).catch(() => {});
        }
        const idToken = await cred.user.getIdToken();
        const out = await api.userFirebaseAuth(idToken, fullName.trim());
        onUserChanged(out.user);
      } else {
        const cred = await signInWithEmailAndPassword(firebaseAuth, cleanEmail, password);
        const idToken = await cred.user.getIdToken();
        const out = await api.userFirebaseAuth(idToken);
        onUserChanged(out.user);
      }
      setPassword('');
    } catch (err) {
      // Fallback to server-side email/password auth if user existed in local DB before Firebase
      const code = (err as { code?: string })?.code || '';
      if (mode === 'login' && (code === 'auth/user-not-found' || code === 'auth/invalid-credential')) {
        try {
          const out = await api.userLogin({ email: email.trim().toLowerCase(), password });
          onUserChanged(out.user);
          setPassword('');
          return;
        } catch {
          // keep original Firebase error
        }
      }
      setError(friendlyFirebaseError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleGoogleSignIn() {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const cred = await signInWithPopup(firebaseAuth, googleProvider);
      const idToken = await cred.user.getIdToken();
      const out = await api.userFirebaseAuth(idToken, cred.user.displayName || undefined);
      onUserChanged(out.user);
    } catch (err) {
      setError(friendlyFirebaseError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleOnboardingSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!zion.trim() || !branch.trim()) {
      setError('Both Zion and Branch are required to continue.');
      return;
    }
    setBusy(true);
    try {
      const out = await api.submitOnboarding({ zion: zion.trim(), branch: branch.trim(), phone: phone.trim() });
      onUserChanged(out.user);
      setNotice('Zion & Branch saved! Now select your old name or enter your Management Join Code.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save details');
    } finally {
      setBusy(false);
    }
  }

  async function handleJoinWithCode(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    if (!joinCode.trim()) {
      setError('Please enter your Management Join Code.');
      return;
    }
    setBusy(true);
    try {
      const out = await api.joinWithCode(joinCode.trim());
      onUserChanged(out.user);
      setJoinCode('');
      setNotice(`Welcome! You joined ${out.user.managementName || 'your management'}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid join code');
    } finally {
      setBusy(false);
    }
  }

  async function handleWaitForAdmin() {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const out = await api.requestWaitForJoin();
      onUserChanged(out.user);
      setNotice('Request sent! You are now in the Admin "Waiting for Join" list.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send request');
    } finally {
      setBusy(false);
    }
  }

  async function handleLogout() {
    await signOut(firebaseAuth).catch(() => {});
    api.userLogout();
    onUserChanged(null);
    setError('');
    setNotice('');
    setEditingName(false);
    setSelectedClaimId('');
  }

  async function handleSaveName(e: React.FormEvent) {
    e.preventDefault();
    const clean = nameDraft.trim();
    if (!clean) {
      setError('Name cannot be empty.');
      return;
    }
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const out = await api.updateUserProfile(clean);
      onUserChanged(out.user);
      setEditingName(false);
      setNotice('Your name has been updated!');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update name');
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitClaim() {
    if (!selectedClaimId) {
      setError('Please select the name you used previously.');
      return;
    }
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const out = await api.claimParticipant(selectedClaimId);
      onUserChanged(out.user);
      setSelectedClaimId('');
      setNotice(
        'Request sent to Admin! Once approved, all your old exam results will merge into your account under your current name.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit claim');
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelClaim() {
    setError('');
    setBusy(true);
    try {
      const out = await api.claimParticipant('');
      onUserChanged(out.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not cancel request');
    } finally {
      setBusy(false);
    }
  }

  const filteredUnclaimed = unclaimedList.filter((p) => {
    const q = claimSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      p.fullName.toLowerCase().includes(q) ||
      p.zion.toLowerCase().includes(q) ||
      (p.memberCode || '').toLowerCase().includes(q)
    );
  });

  const card = (
    <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
      <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/80 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-xs">
            {fullPage ? <GraduationCap className="h-5 w-5" /> : <UserIcon className="h-4 w-4" />}
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              {!user
                ? `Login — ${organizationName}`
                : needsOnboarding
                  ? 'Complete Your Profile'
                  : needsJoin
                    ? 'Join a Management'
                    : 'My Account'}
            </h3>
            <p className="text-[11px] text-slate-500">
              {!user
                ? 'Sign in with Gmail & Password'
                : needsOnboarding
                  ? 'Zion & Branch are mandatory'
                  : needsJoin
                    ? 'Select old name, enter code, or wait for Admin'
                    : user.email}
            </p>
          </div>
        </div>
        {canDismiss && (
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="p-5 space-y-4">
        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
            {error}
          </div>
        )}
        {notice && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-700">
            {notice}
          </div>
        )}

        {/* Inline Edit Name bar for all logged-in users */}
        {user && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
            {editingName ? (
              <form onSubmit={handleSaveName} className="flex items-center gap-2">
                <input
                  type="text"
                  required
                  autoFocus
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold focus:border-indigo-500 focus:outline-none"
                  placeholder="Enter your name"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  <Check className="h-3.5 w-3.5" />
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingName(false);
                    setNameDraft(user.fullName);
                  }}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </form>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Your Name</div>
                  <div className="text-sm font-bold text-slate-900 truncate">{user.fullName}</div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setNameDraft(user.fullName);
                    setEditingName(true);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold text-indigo-700 hover:bg-indigo-50 shrink-0"
                >
                  <Edit3 className="h-3 w-3" />
                  Edit Name
                </button>
              </div>
            )}
          </div>
        )}

        {/* STATE 1: Not signed in (Gmail & Password Login only) */}
        {!user && (
          <>
            <form onSubmit={handleAuthSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Gmail / Email</label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="yourname@gmail.com"
                    className="w-full rounded-xl border border-slate-300 pl-9 pr-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Password</label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Your password"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-xl bg-indigo-600 py-2.5 text-sm font-bold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
              >
                {busy ? 'Please wait...' : 'Login'}
              </button>
            </form>

            {onOpenAdminLogin && (
              <div className="pt-2 border-t border-slate-100 text-center">
                <button
                  type="button"
                  onClick={onOpenAdminLogin}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-indigo-700 cursor-pointer"
                >
                  <Lock className="h-3.5 w-3.5" />
                  Admin / Host Login
                </button>
              </div>
            )}
          </>
        )}

        {/* STATE 2: Mandatory Zion & Branch onboarding */}
        {user && needsOnboarding && (
          <form onSubmit={handleOnboardingSubmit} className="space-y-3.5">
            <div className="rounded-xl border border-indigo-100 bg-indigo-50/70 px-3.5 py-2.5 text-xs text-indigo-800">
              Welcome, <strong>{user.fullName}</strong>! Please fill in your <strong>Zion</strong> and{' '}
              <strong>Branch</strong> to continue.
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Zion <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                autoFocus
                value={zion}
                onChange={(e) => setZion(e.target.value)}
                placeholder="Write your Zion name"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Branch <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder="Write your Branch name"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Phone (Optional)</label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Phone number"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-xl bg-indigo-600 py-2.5 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
            >
              {busy ? 'Saving...' : 'Save & Continue'}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="w-full flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold text-slate-500 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </button>
          </form>
        )}

        {/* STATE 3: Waiting for Join / Claim Previous Name / Enter Management Code */}
        {user && needsJoin && (
          <div className="space-y-4 max-h-[65vh] overflow-y-auto pr-0.5">
            {user.claimStatus === 'pending' && user.claimedParticipantName ? (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-3.5 space-y-2">
                <div className="flex items-center gap-2 text-xs font-bold text-indigo-800">
                  <Clock className="h-4 w-4" />
                  Name Merge Request Sent
                </div>
                <p className="text-[11px] text-indigo-800 leading-relaxed">
                  You selected <strong>{user.claimedParticipantName}</strong>
                  {user.claimedParticipantCode ? ` (${user.claimedParticipantCode})` : ''}. Waiting for Admin approval
                  to merge all past exam results to <strong>{user.fullName}</strong>.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleCancelClaim}
                  className="text-[11px] font-bold text-indigo-700 underline hover:text-indigo-900"
                >
                  Change selected name
                </button>
              </div>
            ) : (
              unclaimedList.length > 0 && (
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5 space-y-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-900">
                    <UserCheck className="h-4 w-4 text-indigo-600" />
                    Did you write exams before? Select your old name:
                  </div>
                  <p className="text-[11px] text-slate-600">
                    Select the name you previously used. After Admin approves, all your existing results will merge into
                    your account and show your current name (<strong>{user.fullName}</strong>).
                  </p>
                  <div className="relative">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="text"
                      value={claimSearch}
                      onChange={(e) => setClaimSearch(e.target.value)}
                      placeholder="Search your previous name..."
                      className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div className="max-h-36 overflow-y-auto rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
                    {filteredUnclaimed.length === 0 ? (
                      <div className="px-3 py-2.5 text-[11px] text-slate-400 text-center">No matching names</div>
                    ) : (
                      filteredUnclaimed.map((p) => {
                        const active = selectedClaimId === p.id;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => setSelectedClaimId(p.id)}
                            className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition ${
                              active ? 'bg-indigo-600 text-white' : 'hover:bg-indigo-50 text-slate-800'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="font-bold truncate">{p.fullName}</div>
                              <div className={`text-[10px] ${active ? 'text-indigo-100' : 'text-slate-500'}`}>
                                {p.zion}
                                {p.memberCode ? ` · ${p.memberCode}` : ''}
                              </div>
                            </div>
                            <span
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {p.submissionCount} exam{p.submissionCount === 1 ? '' : 's'}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={!selectedClaimId || busy}
                    onClick={handleSubmitClaim}
                    className="w-full rounded-lg bg-indigo-600 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {busy ? 'Sending...' : 'Request Merge with Selected Name'}
                  </button>
                </div>
              )
            )}

            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-bold text-amber-800">
                <Clock className="h-4 w-4" />
                Waiting for Join
              </div>
              <p className="text-[11px] text-amber-800/90 leading-relaxed">
                Your profile (<strong>{user.zion}</strong> · <strong>{user.branch}</strong>) is ready. Enter your
                Management Join Code below, or wait for the Admin to assign you to a management.
              </p>
            </div>

            <form onSubmit={handleJoinWithCode} className="space-y-2.5">
              <label className="block text-xs font-bold text-slate-700">Management Join Code</label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    placeholder="e.g. MAIN2026"
                    className="w-full rounded-xl border border-slate-300 pl-9 pr-3 py-2.5 text-sm font-mono uppercase tracking-wider focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  Join
                </button>
              </div>
            </form>

            <button
              type="button"
              onClick={handleWaitForAdmin}
              disabled={busy}
              className="w-full rounded-xl border border-slate-300 bg-slate-50 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
            >
              No code? Request Admin to Join Me
            </button>

            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign out
              </button>
              {!fullPage && (
                <button
                  type="button"
                  onClick={onClose}
                  className="text-xs font-semibold text-indigo-600 hover:text-indigo-800"
                >
                  Browse site
                </button>
              )}
            </div>
          </div>
        )}

        {/* STATE 4: Joined Member Profile */}
        {user && !needsOnboarding && !needsJoin && (
          <div className="space-y-4">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-emerald-800">
                <CheckCircle2 className="h-4 w-4" />
                Joined Management
              </div>
              <div className="flex items-center gap-2 text-base font-bold text-slate-900">
                <Building2 className="h-4 w-4 text-indigo-600" />
                {user.managementName || 'Management'}
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                <div className="rounded-lg bg-white/80 px-2.5 py-1.5 border border-emerald-100">
                  <div className="text-[10px] font-semibold uppercase text-slate-400">Zion</div>
                  <div className="font-bold text-slate-800">{user.zion}</div>
                </div>
                <div className="rounded-lg bg-white/80 px-2.5 py-1.5 border border-emerald-100">
                  <div className="text-[10px] font-semibold uppercase text-slate-400">Branch</div>
                  <div className="font-bold text-slate-800">{user.branch}</div>
                </div>
              </div>
              {user.memberCode && (
                <div className="inline-flex items-center gap-1.5 rounded-full bg-indigo-100 px-2.5 py-0.5 text-[11px] font-bold text-indigo-700">
                  <ShieldCheck className="h-3 w-3" />
                  ID: {user.memberCode}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign out
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  if (fullPage) {
    return (
      <div className="min-h-screen w-full flex flex-col items-center justify-center bg-gradient-to-br from-indigo-50 via-white to-violet-50 p-4">
        {card}
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4">
      {card}
    </div>
  );
}
