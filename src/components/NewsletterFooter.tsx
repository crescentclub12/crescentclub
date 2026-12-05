import React, { useState } from 'react';
import { useClub } from '../lib/authContext.tsx';

/** Put your real Instagram profile URL here. */
const INSTAGRAM_URL = 'https://www.instagram.com/';

/** Big newsletter block shown at the very end of the storefront. */
export function NewsletterFooter() {
  const { state, registerSubscriber } = useClub();
  const { settings } = state;
  const [email, setEmail] = useState('');
  const [lang, setLang] = useState<'English' | 'French'>('English');
  const [agree, setAgree] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);

  const waDigits = (state.integrations?.whatsappNumber || '').replace(/\D/g, '');
  const target = settings.supportEmail || settings.ownerEmail || '';
  const brand = settings.brandName || 'CRESCENT CLUB®';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError('Enter a valid email.');
    if (!agree) return setError('Please agree to the Privacy Policy.');
    setError('');
    setBusy(true);
    const res = await registerSubscriber({ mode: 'email', email: email.trim() });
    setBusy(false);
    if (!res.ok) return setError(res.error || 'Could not sign you up. Try again.');
    setDone(`You're in. Welcome to ${brand}.`);
    setEmail('');
  };

  const link = 'text-[13px] text-white hover:text-[#B3B3B3] transition-colors cursor-pointer';

  return (
    <section aria-label="Newsletter" className="relative bg-black">
      <div className="mx-auto max-w-[1700px] px-6 sm:px-10 pt-8 grid grid-cols-1 lg:grid-cols-2 gap-10 lg:gap-24">
        <h2 className="text-4xl sm:text-5xl font-light tracking-tight text-[#E4E4E4] leading-tight">
          Sign up for our newsletter
        </h2>
        <form onSubmit={(e) => void submit(e)} className="space-y-6 text-white max-w-xl lg:ml-auto w-full">
          <p className="text-[13px] leading-snug">
            Sign up and be the first to know about exclusive collaborations, latest collections and other projects.
          </p>
          <div className="flex items-end gap-4 border-b border-white/40 pb-2">
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Your email here..."
              aria-label="Email"
              className="flex-1 bg-transparent text-[15px] placeholder:text-white focus:outline-none"
            />
            <button type="submit" disabled={busy} className={`${link} disabled:opacity-50`}>{busy ? "..." : "Sign up"}</button>
          </div>
          <div className="space-y-2">
            <p className="text-[13px] font-semibold">Newsletter language:</p>
            <div className="flex items-center justify-between gap-4">
              <div className="flex gap-4 text-[13px]">
                {(['English', 'French'] as const).map((l) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => setLang(l)}
                    className={`cursor-pointer ${lang === l ? 'text-white' : 'text-[#8A8A8A] hover:text-white'}`}
                  >
                    {l}
                  </button>
                ))}
              </div>
              <label className="flex items-center gap-2 text-[13px] cursor-pointer">
                <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="accent-white" />
                I agree to the Privacy Policy
              </label>
            </div>
            {done && <p role="status" className="text-[12px] text-[#D4D4DC]">{done}</p>}
            {error && <p role="alert" className="text-[12px] text-[#B01220]">{error}</p>}
          </div>
        </form>
      </div>

      <nav aria-label="Footer" className="mx-auto max-w-[1700px] px-6 sm:px-10 pt-10 sm:pt-12 pb-0 flex flex-wrap gap-x-5 gap-y-2">
        <button type="button" className={link} onClick={() => document.getElementById('about')?.scrollIntoView({ behavior: 'smooth' })}>About</button>
        <button type="button" className={link} onClick={() => document.getElementById('shop')?.scrollIntoView({ behavior: 'smooth' })}>Shop</button>
        <a className={link} href={`mailto:${target}`}>Contact</a>
        <a className={link} href={INSTAGRAM_URL} target="_blank" rel="noopener noreferrer">Instagram</a>
        {waDigits && (
          <a className={link} href={`https://wa.me/${waDigits}`} target="_blank" rel="noopener noreferrer">WhatsApp</a>
        )}
        <button type="button" className={`${link} ml-auto`} onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>Back to top &uarr;</button>
      </nav>
    </section>
  );
}
