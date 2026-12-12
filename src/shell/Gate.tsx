/* Sign-in pages: Supabase sign-in (staff logins made by the head) and the access-password gate
   (demo mode). One full-page layout: FCL brand panel with a convoy of FCL trucks on
   the left, the form on the right; stacked on phones. */
import { useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { signIn, unlock } from '../app/session';

/* One FCL rig, side view, facing right: tractor with the orange stripe and a flatbed of copper
   cathode bundles (what FCL carries back from the mines). 270 × 96 units, wheels on y = 86. */
function Rig({ x, y, s, dim = false }: { x: number; y: number; s: number; dim?: boolean }) {
  const wheel = (cx: number) => (
    <g key={cx} transform={`translate(${cx} 86)`}>
      <g className="auth-wheel">
        <circle r="10" fill="#04071C" />
        <circle r="6" fill="#2C3672" />
        <path d="M-5.5 0H5.5M0-5.5V5.5" stroke="#04071C" strokeWidth="1.6" />
        <circle r="1.8" fill="#AEB6E8" />
      </g>
    </g>
  );
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`} opacity={dim ? 0.55 : 1}>
      <ellipse cx="135" cy="97" rx="140" ry="5" fill="#000" opacity=".45" />
      <g className="auth-bob">
        <path d="M262 58 L420 30 L420 92 Z" fill="url(#auth-beam)" />
        {[10, 64, 118].map((bx) => (
          <g key={bx}>
            <rect x={bx} y="38" width="46" height="24" rx="2" fill="url(#auth-copper)" />
            <path d={`M${bx + 2} 45H${bx + 44}M${bx + 2} 52H${bx + 44}M${bx + 2} 58H${bx + 44}`} stroke="rgba(60,25,5,.35)" strokeWidth="1" />
            <rect x={bx + 21} y="35" width="4" height="28" rx="1" fill="#141B45" />
          </g>
        ))}
        <rect x="2" y="62" width="192" height="8" rx="1.5" fill="#17205A" />
        <rect x="2" y="66" width="192" height="1.6" fill="#F6901A" />
        <rect x="16" y="70" width="182" height="5" fill="#080D33" />
        <rect x="150" y="70" width="3.5" height="15" fill="#080D33" />
        <rect x="0" y="63" width="3" height="5" rx="1" fill="#F04438" className="auth-tail" />
        <rect x="190" y="70" width="16" height="4" fill="#080D33" />
        <rect x="196" y="6" width="3.2" height="32" rx="1.2" fill="#2A3470" />
        <path d="M201 80V30Q201 22 209 22H237Q241 22 244 26L257 44Q260 48 260 54V80Z" fill="url(#auth-cab)" />
        <path d="M237 28L252 46H229Q227 46 227 44V30Q227 28 229 28Z" fill="url(#auth-glass)" />
        <rect x="207" y="28" width="15" height="15" rx="2" fill="url(#auth-glass)" opacity=".75" />
        <rect x="201" y="58" width="59" height="3.5" fill="#F6901A" />
        <text x="208" y="53" className="auth-door">FCL</text>
        <rect x="215" y="72" width="20" height="8" rx="3" fill="#2A3470" />
        <rect x="255" y="66" width="7" height="12" rx="1.5" fill="#080D33" />
        <rect x="257" y="57" width="4.5" height="4" rx="1" fill="#FFF1CF" className="auth-lamp" />
        {[24, 46, 68, 214, 246].map(wheel)}
      </g>
    </g>
  );
}

/* Hills with flat-topped acacias, drawn twice side by side so the strip can scroll without a seam. */
const hills = (base: number, amp: number, seed: number) => {
  let d = `M0 ${base}`;
  for (let k = 0; k <= 16; k++) d += ` Q${k * 80 + 40} ${base - amp * (0.6 + 0.4 * Math.sin((k % 8) * 1.7 + seed))} ${k * 80 + 80} ${base}`;
  return d + ` V320 H0 Z`;
};
const ACACIAS = [70, 255, 410, 560];
const acacia = (x: number, y: number, s: number) => (
  <g key={x} transform={`translate(${x} ${y}) scale(${s})`}>
    <path d="M0 0 L1 -22 M1 -14 L-8 -24 M1 -16 L9 -25" stroke="currentColor" strokeWidth="2" fill="none" />
    <ellipse cx="0" cy="-26" rx="22" ry="5" fill="currentColor" />
    <ellipse cx="-8" cy="-29" rx="11" ry="3.5" fill="currentColor" />
  </g>
);

const STARS: [number, number, number][] = [[40, 40, 1], [120, 90, .8], [210, 30, 1.2], [300, 70, .7], [380, 24, 1], [520, 60, .9], [600, 34, 1.1], [80, 150, .7], [250, 140, .9], [580, 120, .7], [440, 110, .8], [160, 190, .6]];

/* The brand panel's scene: an FCL convoy on the corridor road at dusk. Only decoration. */
function Convoy() {
  return (
    <svg className="auth-scene" viewBox="0 0 640 320" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
      <defs>
        <radialGradient id="auth-glow" cx="50%" cy="50%" r="50%"><stop offset="0" stopColor="#F6901A" stopOpacity=".55" /><stop offset=".45" stopColor="#F6901A" stopOpacity=".16" /><stop offset="1" stopColor="#F6901A" stopOpacity="0" /></radialGradient>
        <linearGradient id="auth-copper" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#F7B26A" /><stop offset=".5" stopColor="#C8702F" /><stop offset="1" stopColor="#8A4519" /></linearGradient>
        <linearGradient id="auth-cab" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#2E3C9C" /><stop offset="1" stopColor="#101A5C" /></linearGradient>
        <linearGradient id="auth-glass" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#B9CCFF" stopOpacity=".75" /><stop offset="1" stopColor="#3B4FB0" stopOpacity=".35" /></linearGradient>
        <linearGradient id="auth-beam" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#FFE9B8" stopOpacity=".5" /><stop offset="1" stopColor="#FFE9B8" stopOpacity="0" /></linearGradient>
        <linearGradient id="auth-road" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#0A1040" /><stop offset="1" stopColor="#04071F" /></linearGradient>
      </defs>
      {STARS.map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} className="auth-star" style={{ animationDelay: (i % 5) * 0.7 + 's' }} />)}
      <ellipse cx="470" cy="214" rx="360" ry="92" fill="url(#auth-glow)" />
      <circle cx="470" cy="206" r="26" fill="#FFB25E" opacity=".85" />
      <g className="auth-par far"><path d={hills(214, 34, 0)} fill="#16206A" opacity=".9" /><g color="#16206A">{ACACIAS.map((x) => [acacia(x + 20, 205, 0.55), acacia(x + 20 + 640, 205, 0.55)])}</g></g>
      <g className="auth-par near"><path d={hills(236, 22, 2)} fill="#0D1550" /><g color="#0D1550">{ACACIAS.map((x) => [acacia(x + 120, 232, 0.9), acacia(x + 120 + 640, 232, 0.9)])}</g></g>
      <rect x="0" y="236" width="640" height="84" fill="url(#auth-road)" />
      <path d="M0 238H640" stroke="rgba(255,255,255,.14)" strokeWidth="1.2" />
      <path d="M-60 276H700" className="auth-lane" />
      <path d="M0 318H640" stroke="rgba(246,144,26,.35)" strokeWidth="1.5" />
      <Rig x={18} y={195} s={0.5} dim />
      <Rig x={190} y={196} s={0.5} dim />
      <Rig x={300} y={200} s={1.08} />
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
        <ul className="auth-chips"><li>Live GPS</li><li>WhatsApp groups</li><li>Trip tickets</li><li>Fuel &amp; costs</li></ul>
        <div className="auth-brand-foot">Fidahussein &amp; Company Ltd · Plot 974, Vingunguti Industrial Area, Dar es Salaam</div>
        <Convoy />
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
