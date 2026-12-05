import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useClub } from '../lib/authContext.tsx';
import {
  apiCustomerLogin,
  apiCustomerLogout,
  apiCustomerMe,
  apiCustomerSignup,
  type CustomerProfile,
} from '../lib/api.ts';

type Mode = 'login' | 'signup';

const FIELD =
  'w-full bg-transparent border-b border-white/40 focus:border-white py-2 text-[15px] placeholder:text-[#8A8A94] focus:outline-none';

/** Customer account modal: log in with email + password, or create an account. */
export function AccountModal({ onClose }: { onClose: () => void }) {
  const { state } = useClub();
  const brand = state.settings.brandName || 'CRESCENT CLUB®';
  const [mode, setMode] = useState<Mode>('login');
  const [customer, setCustomer] = useState<CustomerProfile | null>(null);
  const [checking, setChecking] = useState(true);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [confirm, setConfirm] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void apiCustomerMe().then((res) => {
      if (!alive) return;
      setCustomer(res.ok ? res.data.customer ?? null : null);
      setChecking(false);
    });
    return () => {
      alive = false;
    };
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const cleanEmail = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(cleanEmail)) return setError('Enter a valid email.');
    if (!password) return setError('Enter your password.');
    if (mode === 'signup') {
      if (!name.trim()) return setError('Enter your name.');
      if (password.length < 8) return setError('Password must be at least 8 characters.');
      if (password !== confirm) return setError('Passwords do not match.');
    }
    setError('');
    setBusy(true);
    const res =
      mode === 'login'
        ? await apiCustomerLogin(cleanEmail, password)
        : await apiCustomerSignup(cleanEmail, password, name.trim());
    setBusy(false);
    if (!res.ok || !res.data.customer) {
      return setError(res.data.error || 'Something went wrong. Try again.');
    }
    setCustomer(res.data.customer);
    setPassword('');
  };

  const logout = async () => {
    await apiCustomerLogout();
    setCustomer(null);
    setMode('login');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" role="dialog" aria-modal="true" aria-label="Account">
      <div className="absolute inset-0" onClick={onClose} />
      <div className="relative w-full max-w-md border border-[#24242A] bg-black p-7 sm:p-9 text-white">
        <button type="button" onClick={onClose} aria-label="Close" className="absolute right-4 top-4 p-1.5 text-[#888892] hover:text-white cursor-pointer">
          <X className="h-4 w-4" />
        </button>
        <p className="font-mono-tabular text-[10px] uppercase tracking-[0.3em] text-[#B01220]">{brand}</p>

        {checking ? (
          <p className="mt-6 text-sm text-[#A3A3AF]">...</p>
        ) : customer ? (
          <div className="mt-2 space-y-6">
            <h2 className="text-2xl font-light tracking-tight">Welcome{customer.name ? `, ${customer.name}` : ''}</h2>
            <p className="text-[13px] text-[#A3A3AF] break-all">{customer.email}</p>
            <div className="flex gap-3">
              <button type="button" onClick={onClose} className="flex-1 border border-white/60 py-2.5 font-mono-tabular text-[10px] uppercase tracking-[0.3em] hover:bg-white hover:text-black transition-colors cursor-pointer">
                Continue
              </button>
              <button type="button" onClick={() => void logout()} className="flex-1 border border-white/20 py-2.5 font-mono-tabular text-[10px] uppercase tracking-[0.3em] text-[#A3A3AF] hover:text-white hover:border-white transition-colors cursor-pointer">
                Log out
              </button>
            </div>
          </div>
        ) : (
          <>
            <h2 className="mt-2 text-2xl font-light tracking-tight">
              {mode === 'login' ? 'Log in' : 'Create your account'}
            </h2>
            <p className="mt-2 text-[13px] text-[#A3A3AF]">
              {mode === 'login'
                ? 'Enter your email and password.'
                : 'Join the club for early access and exclusive drops.'}
            </p>
            <form onSubmit={(e) => void submit(e)} className="mt-7 space-y-5">
              {mode === 'signup' && (
                <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" required aria-label="Name" autoComplete="name" className={FIELD} />
              )}
              <input type="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" aria-label="Email" autoComplete="email" className={FIELD} />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                aria-label="Password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                className={FIELD}
              />
              {mode === 'signup' && (
                <input
                  type="password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="Confirm password"
                  aria-label="Confirm password"
                  autoComplete="new-password"
                  className={FIELD}
                />
              )}
              {error && <p role="alert" className="text-[12px] text-[#B01220]">{error}</p>}
              <button type="submit" disabled={busy} className="w-full border border-white/60 py-3 font-mono-tabular text-[11px] font-semibold uppercase tracking-[0.3em] hover:bg-white hover:text-black transition-colors disabled:opacity-50 cursor-pointer">
                {busy ? '...' : mode === 'login' ? 'Log in' : 'Create account'}
              </button>
            </form>
            <p className="mt-6 text-center text-[13px] text-[#A3A3AF]">
              {mode === 'login' ? "Don't have an account?" : 'Already have an account?'}{' '}
              <button
                type="button"
                onClick={() => {
                  setMode(mode === 'login' ? 'signup' : 'login');
                  setError('');
                  setConfirm('');
                }}
                className="text-white underline underline-offset-4 hover:text-[#B01220] cursor-pointer"
              >
                {mode === 'login' ? 'Create account' : 'Log in'}
              </button>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
