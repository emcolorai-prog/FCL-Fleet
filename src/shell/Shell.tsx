/* Application shell: sidebar, top bar, data strip, command palette and keyboard shortcuts.
   Port of the legacy app.js shell. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router';
import { Avatar, Icon } from '../components/ui';
import { closeAll, closeFloating, openMenu, openModal, useOverlays, type MenuItem } from '../components/overlays/overlayStore';
import { confirm, openForm } from '../components/overlays/Overlays';
import { toast } from '../components/overlays/toast';
import { openDataSources, openNotifs } from '../actions/common';
import { openDriver, openVehicle } from '../actions/fleet';
import { openTrip } from '../actions/trips';
import { go, NAV, NAV_FOLDED, NAV_ITEMS } from '../app/nav';
import { signOut } from '../app/session';
import { BRANCHES, ROLES } from '../data/reference';
import { ago, date, longDate, money, time } from '../lib/format';
import { isFcl, setPrefs, setUi, toggleTheme, update, useStore } from '../store/store';
import type { Db } from '../data/types';
import type { IconName } from '../components/ui/Icon';
import { newDriver, newTrip, newVehicle } from '../actions/admin';
import { issueLPO, newJob } from '../actions/ops';
import { fuelRecs } from '../lib/fuel';
import { newCustomer, newInvoice, newOrder } from '../actions/biz';

const navCount = (d: Db, id: string): [number, boolean?] | null => {
  if (id === 'trips') { const n = d.trips.filter((t) => t.late > 0 && !['Delivered', 'Invoiced'].includes(t.status)).length; return n ? [n, true] : null; }
  if (id === 'fuel') { const n = fuelRecs(d.lpos).filter((r) => r.status === 'Requested' || r.status === 'Invoice differs').length; return n ? [n, true] : null; }
  if (id === 'workshop') { const n = d.jobCards.filter((j) => j.stage !== 'Closed').length; return n ? [n] : null; }
  if (id === 'compliance') { const n = d.documents.filter((x) => Math.ceil((Date.parse(x.expiry) - Date.now()) / 864e5) <= 7).length; return n ? [n, true] : null; }
  if (id === 'ai') { const n = d.inbox.filter((m) => !m.read).length; return n ? [n] : null; }
  return null;
};

function Sidebar() {
  const db = useStore((s) => s.db);
  const collapsed = useStore((s) => s.prefs.collapsed);
  const vs = db.vehicles;
  const online = vs.filter((v) => v.gps === 'Online').length;
  const liveSide = useStore((s) => !!s.ui.gpsLive);
  const route = useLocation().pathname.split('/')[1] || '';
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  return (
    <aside className="sidebar" aria-label="Main navigation">
      <NavLink className="brand" to="/dashboard" aria-label="FCL Fleet — home">
        <span className="brand-plate">
          <img className="brand-full" src="./assets/img/fcl-logo-white.svg" alt="FCL — Fidahussein & Company Ltd" />
          <img className="brand-small" src="./assets/img/fcl-mark-white.svg" alt="FCL" />
        </span>
        <span className="brand-text"><div className="brand-sub">Fleet operations</div></span>
      </NavLink>
      <nav className="side-scroll">
        {NAV.map(([group, items]) => {
          const folded = NAV_FOLDED.has(group);
          const open = !folded || collapsed || openGroups[group] || items.some((it) => it.id === route);
          return (
          <div key={group} className={'nav-group' + (folded ? ' folded' : '')}>
            {folded
              ? <button className="nav-label nav-fold" aria-expanded={open} onClick={() => setOpenGroups((o) => ({ ...o, [group]: !open }))}>
                  <span>{group}</span><Icon name={open ? 'chevronDown' : 'chevronRight'} size={13} />
                </button>
              : <div className="nav-label">{group}</div>}
            {open && items.map((it) => {
              const c = navCount(db, it.id);
              return (
                <NavLink key={it.id} to={'/' + it.id} className={({ isActive }) => 'nav-item' + (isActive ? ' active' : '')} title={it.label}>
                  <Icon name={it.icon} size={18} />
                  <span>{it.label}</span>
                  {c ? <b className={'nav-count ' + (c[1] ? 'hot' : '')}>{c[0]}</b> : null}
                </NavLink>
              );
            })}
          </div>
          );
        })}
      </nav>
      <div className="side-foot">
        <div className="side-card">
          <div className="row-between">
            <span style={{ color: '#E6E9ED', fontWeight: 600 }}>{isFcl(db) ? 'FCL data · ' + (liveSide ? 'live' : date(db.snap)) : 'No data loaded'}</span>
            <span>{online} / {vs.length}</span>
          </div>
          <div className="bar"><span style={{ width: (vs.length ? Math.round((online / vs.length) * 100) : 0) + '%' }} /></div>
          <div style={{ marginTop: 6 }}>Trucks reporting GPS</div>
        </div>
        <button className="collapse-btn" onClick={() => setPrefs({ collapsed: !collapsed })}>
          <Icon name="chevronsLeft" size={16} /><span>Collapse</span>
        </button>
      </div>
    </aside>
  );
}

/* ---------- quick create ---------- */
export function quickCreate(el: HTMLElement) {
  openMenu(el, [
    { head: 'Operations' },
    { label: 'New trip ticket', icon: 'route', on: () => newTrip() },
    { label: 'Add receipt (photo or WhatsApp)', icon: 'camera', on: () => go('receipts') },
    { label: 'Fuel request / LPO', icon: 'fuel', on: () => issueLPO() },
    { label: 'New job card', icon: 'wrench', on: () => newJob() },
    { head: 'Records' },
    { label: 'Add vehicle', icon: 'truck', on: () => newVehicle() },
    { label: 'Add driver', icon: 'user', on: () => newDriver() },
    { label: 'Add customer', icon: 'briefcase', on: () => newCustomer() },
    { head: 'Commercial' },
    { label: 'New quotation / order', icon: 'file', on: () => newOrder() },
    { label: 'Raise invoice', icon: 'receipt', on: () => newInvoice() },
    '-',
  ]);
}

/* ---------- misc modals ---------- */
export const openShortcuts = () =>
  openModal({
    title: 'Keyboard shortcuts', size: 'sm',
    body: (
      <div className="col" style={{ gap: 2 }}>
        {[['Ctrl / ⌘ + K', 'Search & command palette'], ['?', 'Show shortcuts'], ['N', 'Quick create menu'], ['T', 'Toggle dark mode'], ['G then D', 'Go to Home'], ['G then T', 'Go to Trips'], ['G then F', 'Go to Trucks'], ['Esc', 'Close dialogs']].map(([k, v]) => (
          <div key={k} className="list-row"><span className="grow">{v}</span><kbd>{k}</kbd></div>
        ))}
      </div>
    ),
  });

const openProfile = () => {
  const me = useStore.getState().db.me;
  openForm({
    title: 'My profile', icon: 'user', submit: 'Save profile',
    fields: [
      { name: 'name', label: 'Full name', value: me.name, required: true },
      { name: 'email', label: 'Email', value: me.email, type: 'email', required: true },
      { name: 'role', label: 'Role', type: 'select', options: ROLES.map((r) => r.name), value: me.role },
    ],
    onSubmit: (d) => update((db) => { db.me = { name: d.name, email: d.email, role: d.role }; }, 'Profile updated'),
  });
};

const askSignOut = () => confirm({ title: 'Sign out?', text: 'You will need to sign in again to access FCL Fleet.', yes: 'Sign out', icon: 'logout', onYes: () => { closeAll(); void signOut(); } });

function Topbar() {
  const db = useStore((s) => s.db);
  const prefs = useStore((s) => s.prefs);
  const mode = useStore((s) => s.mode);
  const unread = db.notifications.filter((n) => !n.read).length;
  const me = db.me;
  const fcl = isFcl(db);
  const gpsLive = useStore((s) => s.ui.gpsLive) as { at: string; ok: boolean } | undefined;
  const theme = prefs.theme === 'dark' ? 'dark' : 'light';
  const branchMenu = (el: HTMLElement) =>
    openMenu(el, [{ head: 'Branch' } as MenuItem].concat(['All branches', ...BRANCHES.map((b) => b.name)].map((b) => ({
      label: b, icon: 'building' as IconName, check: prefs.branch === b,
      on: () => { setPrefs({ branch: b }); toast('Branch changed', 'Showing ' + b, 'info'); },
    }))));
  return (
    <>
      <header className="topbar">
        <button className="icon-btn mobile-only" aria-label="Open menu" onClick={() => document.body.classList.toggle('side-open')}><Icon name="menu" size={20} /></button>
        <button className="search-trigger" onClick={() => setUi({ palette: true })}>
          <Icon name="search" size={17} /><span className="st-text">Search trucks, trips, drivers, invoices…</span><kbd>Ctrl K</kbd>
        </button>
        <span className="tb-spacer" />
        <button className="demo-toggle" title="Where the fleet data comes from" onClick={openDataSources}>
          {gpsLive
            ? <span className="lbl"><span className={'gps-dot' + (gpsLive.ok ? '' : ' off')} />GPS live<small>updated {ago(gpsLive.at)}</small></span>
            : <span className="lbl">{fcl ? 'Fleet data' : 'Live workspace'}<small>{fcl ? 'Updated ' + date(db.snap) : 'No data loaded'}</small></span>}
          <Icon name="database" size={16} />
        </button>
        {BRANCHES.length > 1 ? (
          <button className="btn hide-sm" onClick={(e) => branchMenu(e.currentTarget)}><Icon name="building" size={16} /><span>{prefs.branch.replace(' (HQ)', '')}</span><Icon name="chevronDown" size={14} /></button>
        ) : null}
        <button className="btn primary" onClick={(e) => quickCreate(e.currentTarget)}><Icon name="plus" size={16} /><span className="hide-sm">Create</span></button>
        <span className="tb-divider hide-sm" />
        <button className="icon-btn" aria-label={`Notifications, ${unread} unread`} title="Notifications" onClick={(e) => openNotifs(e.currentTarget)}>
          <Icon name="bell" size={19} />
          {unread ? <span className="dot">{unread > 9 ? '9+' : unread}</span> : null}
        </button>
        <div className="seg theme-seg" role="group" aria-label="Colour theme">
          {([['light', 'sun', 'Light'], ['dark', 'moon', 'Dark']] as const).map(([k, icn, lab]) => (
            <button key={k} className={theme === k ? 'active' : ''} aria-pressed={theme === k} title={lab + ' mode'} onClick={() => theme !== k && toggleTheme()}>
              <Icon name={icn} size={15} /><span className="hide-sm">{lab}</span>
            </button>
          ))}
        </div>
        <button className="icon-btn hide-sm" title="Help & shortcuts" aria-label="Help" onClick={(e) => openMenu(e.currentTarget, [{ label: 'Keyboard shortcuts', icon: 'grid', kbd: '?', on: openShortcuts }])}><Icon name="help" size={19} /></button>
        <button className="user-btn" onClick={(e) => openMenu(e.currentTarget, [
          { head: me.email }, { label: 'My profile', icon: 'user', on: openProfile }, { label: 'Settings', icon: 'settings', on: () => go('settings') },
          { label: theme === 'dark' ? 'Light mode' : 'Dark mode', icon: theme === 'dark' ? 'sun' : 'moon', on: toggleTheme },
          { label: 'Keyboard shortcuts', icon: 'grid', on: openShortcuts }, '-', { label: 'Sign out', icon: 'logout', danger: true, on: askSignOut },
        ])}>
          <Avatar name={me.name} cls="sm" color="#C2410C" />
          <span className="u-txt" style={{ textAlign: 'left' }}><div className="u-name">{me.name}</div><div className="u-role">{me.role}</div></span>
          <Icon name="chevronDown" size={14} />
        </button>
      </header>
      {mode === 'supabase' ? null : fcl ? (
        <div className="env-strip fcl">
          <Icon name="database" size={15} />
          <span><b>FCL data</b> — trucks, GPS and finance are from the fcl-ops export of {date(db.snap, true)} (GPS to 3 Dec · tracking report to 24 Nov · Finance to 22 Nov), not live yet</span>
          <button onClick={openDataSources}>Data sources &amp; gaps</button>
        </div>
      ) : (
        <div className="env-strip live">
          <Icon name="checkCircle" size={15} />
          <span><b>Live workspace</b> — no sample data. Add records, import from Excel or connect your systems.</span>
        </div>
      )}
    </>
  );
}

/* ---------- command palette ---------- */
interface PItem { group: string; label: string; sub: string; icon: IconName; fn: () => void }

function buildPalette(db: Db, q: string): PItem[] {
  q = q.trim().toLowerCase();
  const out: PItem[] = [];
  const add = (group: string, label: string, sub: string, icon: IconName, fn: () => void) => out.push({ group, label, sub, icon, fn });
  NAV_ITEMS.forEach((n) => { if (!q || n.label.toLowerCase().includes(q)) add('Pages', n.label, 'Go to page', n.icon, () => go(n.id)); });
  ([['Toggle dark mode', 'moon', toggleTheme], ['Keyboard shortcuts', 'grid', openShortcuts], ['Data sources', 'database', openDataSources]] as const).forEach(([l, i, f]) => {
    if (!q || l.toLowerCase().includes(q)) add('Actions', l, 'Command', i, f);
  });
  if (q) {
    db.vehicles.filter((v) => v.plate.toLowerCase().includes(q) || v.model.toLowerCase().includes(q)).slice(0, 5).forEach((v) => add('Vehicles', v.plate, v.model + ' · ' + v.status, 'truck', () => openVehicle(v.plate)));
    db.trips.filter((t) => t.id.toLowerCase().includes(q) || t.route.toLowerCase().includes(q) || (t.customer || '').toLowerCase().includes(q)).slice(0, 5).forEach((t) => add('Trips', t.id, t.route + ' · ' + t.customer, 'route', () => openTrip(t.id)));
    db.drivers.filter((x) => x.name.toLowerCase().includes(q) || x.id.toLowerCase().includes(q)).slice(0, 5).forEach((x) => add('Drivers', x.name, x.id + ' · ' + x.status, 'user', () => openDriver(x.id)));
    db.customers.filter((c) => c.name.toLowerCase().includes(q)).slice(0, 4).forEach((c) => add('Customers', c.name, c.trips + ' trips · ' + money(c.revenue, 'k'), 'briefcase', () => go('customers')));
  }
  return out;
}

function Palette() {
  const db = useStore((s) => s.db);
  const [q, setQ] = useState('');
  const [act, setAct] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const resRef = useRef<HTMLDivElement>(null);
  const items = buildPalette(db, q);
  const close = () => setUi({ palette: false });
  const run = (i: number) => { const it = items[i]; if (!it) return; close(); it.fn(); };
  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => { resRef.current?.querySelector('.p-item.active')?.scrollIntoView({ block: 'nearest' }); }, [act]);
  let g = '';
  return (
    <div className="ov">
      <div className="backdrop" onClick={close} />
      <div className="palette" role="dialog" aria-label="Search">
        <div className="p-input">
          <Icon name="search" size={20} />
          <input ref={inputRef} placeholder="Search or type a command…" aria-label="Search" value={q}
            onChange={(e) => { setQ(e.target.value); setAct(0); }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { setAct((a) => Math.min(items.length - 1, a + 1)); e.preventDefault(); }
              else if (e.key === 'ArrowUp') { setAct((a) => Math.max(0, a - 1)); e.preventDefault(); }
              else if (e.key === 'Enter') { run(act); e.preventDefault(); }
              else if (e.key === 'Escape') { close(); e.stopPropagation(); }
            }} />
          <kbd>Esc</kbd>
        </div>
        <div className="p-results" ref={resRef}>
          {items.length ? items.map((it, i) => {
            const head: ReactNode = it.group !== g ? <div className="p-group">{it.group}</div> : null;
            g = it.group;
            return (
              <span key={it.group + it.label + i} style={{ display: 'contents' }}>
                {head}
                <button className={'p-item ' + (i === act ? 'active' : '')} onClick={() => run(i)} onMouseEnter={() => setAct(i)}>
                  <span className="p-ic"><Icon name={it.icon} size={16} /></span>
                  <span className="grow"><div>{it.label}</div><div className="small muted">{it.sub}</div></span>
                  {i === act ? <Icon name="arrowRight" size={15} /> : null}
                </button>
              </span>
            );
          }) : (
            <div className="empty sm"><div className="empty-ic"><Icon name="search" size={24} /></div><h3>No results</h3><p>Try a plate number, trip ticket or driver.</p></div>
          )}
        </div>
        <div className="p-foot"><span><kbd>↑</kbd> <kbd>↓</kbd> navigate</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></div>
      </div>
    </div>
  );
}

/* ---------- keyboard ---------- */
function useShortcuts() {
  useEffect(() => {
    let gPending = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); closeFloating(); setUi({ palette: true }); return; }
      const t = e.target as Element;
      if (t.closest?.('input,textarea,select,[contenteditable]') || useOverlays.getState().stack.length || useStore.getState().ui.palette) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (gPending) {
        gPending = false;
        const m = ({ d: 'dashboard', t: 'trips', f: 'fleet', l: 'tracking', w: 'workshop', c: 'customers', a: 'ai' } as Record<string, string>)[k];
        if (m) go(m);
        return;
      }
      if (e.key === '?') openShortcuts();
      else if (k === 'g') { gPending = true; clearTimeout(timer); timer = setTimeout(() => (gPending = false), 900); }
      else if (k === 'n') { const b = document.querySelector<HTMLElement>('.topbar .btn.primary'); if (b) quickCreate(b); }
      else if (k === 't') toggleTheme();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
}

/** Live clock text, refreshed every 15 s. */
export function LiveClock() {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 15000); return () => clearInterval(t); }, []);
  return <span>{longDate()}, {time(new Date())}</span>;
}

export function Shell({ children }: { children: ReactNode }) {
  const collapsed = useStore((s) => s.prefs.collapsed);
  const palette = useStore((s) => s.ui.palette);
  const loc = useLocation();
  useShortcuts();
  useEffect(() => { document.body.classList.toggle('side-collapsed', collapsed); }, [collapsed]);
  useEffect(() => {
    window.scrollTo(0, 0);
    document.body.classList.remove('side-open');
    closeAll();
  }, [loc.pathname]);
  return (
    <div className="app">
      <Sidebar />
      <div className="main">
        <Topbar />
        <main className="page" id="page" key={loc.pathname}>{children}</main>
      </div>
      {palette ? <Palette /> : null}
    </div>
  );
}
