/* Sign-in screens: the access-password gate (demo mode) and Supabase sign-in. */
import { useState, type FormEvent } from 'react';
import { signIn, unlock } from '../app/session';

/** Demo mode: the encrypted FCL snapshot needs the site's access password. */
export function Gate() {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pw) return;
    setBusy(true); setErr('');
    try {
      await unlock(pw);
    } catch {
      setBusy(false);
      setErr('That password is not correct.');
    }
  };
  return (
    <div className="gate">
      <form className="gate-card" autoComplete="off" onSubmit={submit}>
        <img src="./assets/img/fcl-logo-white.svg" alt="FCL — Fidahussein & Company Ltd" className="gate-logo" />
        <div className="gate-title">Fleet operations</div>
        <div className="gate-sub">This site holds FCL's operational data. Enter the access password to continue.</div>
        <input type="password" className="gate-input" placeholder="Access password" aria-label="Access password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} />
        <button type="submit" className="gate-btn" disabled={busy}>{busy ? 'Opening…' : 'Open'}</button>
        <div className="gate-err" role="alert">{err}</div>
      </form>
    </div>
  );
}

/** Supabase mode: staff accounts are created in the Supabase dashboard (Authentication → Users). */
export function Login() {
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      await signIn(email.trim(), pw);
    } catch (x) {
      setBusy(false);
      setErr(x instanceof Error ? x.message : 'Sign-in failed');
    }
  };
  return (
    <div className="gate">
      <form className="gate-card" onSubmit={submit}>
        <img src="./assets/img/fcl-logo-white.svg" alt="FCL — Fidahussein & Company Ltd" className="gate-logo" />
        <div className="gate-title">Fleet operations</div>
        <div className="gate-sub">Sign in with the username and password from your FCL head.</div>
        <input type="text" autoCapitalize="none" autoComplete="username" className="gate-input" placeholder="Username or email" aria-label="Username or email" autoFocus required value={email} onChange={(e) => setEmail(e.target.value)} />
        <input type="password" className="gate-input" placeholder="Password" aria-label="Password" required value={pw} onChange={(e) => setPw(e.target.value)} style={{ marginTop: 10 }} />
        <button type="submit" className="gate-btn" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <div className="gate-err" role="alert">{err}</div>
      </form>
    </div>
  );
}

export const Loading = ({ text = 'Loading FCL Fleet…' }: { text?: string }) => (
  <div className="gate"><div className="gate-sub">{text}</div></div>
);
