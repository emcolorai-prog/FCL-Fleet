/* Sign-in pages: Supabase sign-in (staff logins made by the head) and the access-password gate
   (demo mode). One full-page layout: FCL brand panel with the Dar es Salaam – Kolwezi corridor on
   the left, the form on the right; stacked on phones. */
import { useEffect, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { signIn, unlock } from '../app/session';

/* Where each key stop's name goes, clear of the route: [dx, dy, anchor]. */
const LABEL: Record<string, [number, number, 'start' | 'end']> = { 'Dar es Salaam': [-6, -13, 'end'], 'Tunduma / Nakonde': [12, 18, 'start'], Kasumbalesa: [-9, 18, 'end'], Kolwezi: [-6, -13, 'start'] };

/* The corridor, drawn from real coordinates (x = (lon − 25) × 26 + 12, y = (−lat − 6.5) × 26 + 20). */
const STOPS: [string, number, number, boolean][] = [
  ['Dar es Salaam', 383, 28, true], ['Morogoro', 341, 28, false], ['Iringa', 290, 53, false], ['Mbeya', 232, 82, false],
  ['Tunduma / Nakonde', 214, 93, true], ['Mpika', 179, 159, false], ['Kapiri Mposhi', 108, 214, false], ['Ndola', 107, 188, false],
  ['Kasumbalesa', 85, 169, true], ['Lubumbashi', 76, 154, false], ['Kolwezi', 24, 130, true],
];
const ROUTE = 'M' + STOPS.map(([, x, y]) => x + ' ' + y).join(' L');

function Corridor() {
  const [still, setStill] = useState(false);
  useEffect(() => { setStill(window.matchMedia('(prefers-reduced-motion: reduce)').matches); }, []);
  return (
    <svg className="auth-map" viewBox="0 0 410 245" role="img" aria-label="FCL's corridor: Dar es Salaam, Tunduma, Kasumbalesa, Kolwezi">
      <path d={ROUTE} className="auth-route-base" />
      <path d={ROUTE} className={'auth-route' + (still ? '' : ' moving')} />
      {STOPS.map(([name, x, y, key]) => (
        <g key={name}>
          <circle cx={x} cy={y} r={key ? 5 : 3} className={key ? 'auth-stop key' : 'auth-stop'} />
          {key ? <text x={x + LABEL[name][0]} y={y + LABEL[name][1]} textAnchor={LABEL[name][2]} className="auth-label">{name}</text> : null}
        </g>
      ))}
      {still ? null : (
        <circle r="6" className="auth-truck">
          <animateMotion dur="14s" repeatCount="indefinite" path={ROUTE} />
        </circle>
      )}
    </svg>
  );
}

function AuthPage({ title, lead, children, foot }: { title: string; lead: string; children: ReactNode; foot: ReactNode }) {
  return (
    <div className="auth">
      <aside className="auth-brand">
        <img src="./assets/img/fcl-logo-white.svg" alt="FCL — Fidahussein & Company Ltd" className="auth-logo" />
        <div className="auth-pitch">
          <h1>Fleet operations</h1>
          <p>Trucks, trips, fuel and costs on the Dar es Salaam – Kolwezi copper corridor, in one place.</p>
        </div>
        <Corridor />
        <div className="auth-brand-foot">Fidahussein &amp; Company Ltd · Plot 974, Vingunguti Industrial Area, Dar es Salaam</div>
      </aside>
      <main className="auth-main">
        <div className="auth-panel">
          <h2>{title}</h2>
          <p className="auth-lead">{lead}</p>
          {children}
          <div className="auth-foot">{foot}</div>
        </div>
      </main>
    </div>
  );
}

function Password({ value, onChange, label, autoFocus, autoComplete }: { value: string; onChange: (v: string) => void; label: string; autoFocus?: boolean; autoComplete: string }) {
  const [show, setShow] = useState(false);
  const [caps, setCaps] = useState(false);
  const key = (e: KeyboardEvent<HTMLInputElement>) => setCaps(e.getModifierState?.('CapsLock') || false);
  return (
    <label className="auth-field">
      <span>{label}</span>
      <div className="auth-pw">
        <input type={show ? 'text' : 'password'} autoComplete={autoComplete} required autoFocus={autoFocus} value={value} onChange={(e) => onChange(e.target.value)} onKeyUp={key} onKeyDown={key} />
        <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}>{show ? 'Hide' : 'Show'}</button>
      </div>
      {caps ? <em className="auth-caps">Caps Lock is on</em> : null}
    </label>
  );
}

const friendly = (x: unknown) => {
  const m = x instanceof Error ? x.message : String(x || '');
  if (/invalid login credentials|invalid.*password|user not found/i.test(m)) return 'Wrong username or password. Check them and try again.';
  if (/failed to fetch|network/i.test(m)) return 'No connection. Check the internet and try again.';
  if (/rate limit|too many/i.test(m)) return 'Too many tries. Wait a minute, then try again.';
  return m || 'Sign-in failed. Try again.';
};

/** Supabase mode: staff sign in with the username and password their head made in Users & access. */
export function Login() {
  const [user, setUser] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try { await signIn(user.trim(), pw); } catch (x) { setBusy(false); setErr(friendly(x)); }
  };
  return (
    <AuthPage title="Sign in" lead="Use the username and password your FCL head gave you."
      foot={<>Forgot your password, or need a login? Ask your FCL head: they can make logins and reset passwords in <b>Users &amp; access</b>.</>}>
      <form className="auth-form" onSubmit={submit} noValidate={false}>
        <label className="auth-field">
          <span>Username</span>
          <input type="text" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" required autoFocus placeholder="e.g. hassan" value={user} onChange={(e) => setUser(e.target.value)} />
        </label>
        <Password label="Password" value={pw} onChange={setPw} autoComplete="current-password" />
        <div className="auth-err" role="alert" aria-live="polite">{err}</div>
        <button type="submit" className="auth-btn" disabled={busy || !user.trim() || !pw}>{busy ? <><span className="auth-spin" aria-hidden />Signing in…</> : 'Sign in'}</button>
      </form>
    </AuthPage>
  );
}

/** Demo mode: the encrypted FCL snapshot needs the site's access password. */
export function Gate() {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pw) return;
    setBusy(true); setErr('');
    try { await unlock(pw); } catch { setBusy(false); setErr('That password is not correct.'); }
  };
  return (
    <AuthPage title="Open FCL Fleet" lead="This site holds FCL's operational data. Enter the access password to continue."
      foot={<>Don't have the access password? Ask the FCL Fleet team.</>}>
      <form className="auth-form" autoComplete="off" onSubmit={submit}>
        <Password label="Access password" value={pw} onChange={setPw} autoFocus autoComplete="off" />
        <div className="auth-err" role="alert" aria-live="polite">{err}</div>
        <button type="submit" className="auth-btn" disabled={busy || !pw}>{busy ? <><span className="auth-spin" aria-hidden />Opening…</> : 'Open'}</button>
      </form>
    </AuthPage>
  );
}

export const Loading = ({ text = 'Loading FCL Fleet…' }: { text?: string }) => (
  <div className="gate"><div className="gate-sub"><span className="auth-spin" aria-hidden />{text}</div></div>
);
