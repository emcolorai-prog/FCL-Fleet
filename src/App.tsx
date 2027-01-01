import { Suspense, lazy, useEffect, type ComponentType } from 'react';
import { HashRouter, Navigate, Route, Routes, useNavigate } from 'react-router';
import { Overlays } from './components/overlays/Overlays';
import { NAV_ITEMS, navLabel, setNavigator } from './app/nav';
import { boot } from './app/session';
import { Shell } from './shell/Shell';
import { Gate, Loading, Login } from './shell/Gate';
import { Dashboard } from './pages/Dashboard';
import { Trips } from './pages/Trips';
import { TripTickets } from './pages/TripTickets';
import { Fleet } from './pages/Fleet';
import { Drivers } from './pages/Drivers';
import { useStore } from './store/store';
import { isSupabase } from './lib/supabase';

/* The busiest pages load with the app; the rest are in their own chunks, fetched in the background
   once the app is open (preloadPages), so a click on the sidebar does not wait for the network. */
const loaders: (() => Promise<unknown>)[] = [];
const page = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) => {
  let p: Promise<Record<K, ComponentType>> | undefined;
  const once = () => (p ??= load().catch((e) => { p = undefined; throw e; }));
  loaders.push(once);
  return lazy(() => once().then((m) => ({ default: m[name] })));
};
function preloadPages() {
  const idle = (f: () => void) => ('requestIdleCallback' in window ? window.requestIdleCallback(f, { timeout: 2000 }) : setTimeout(f, 300));
  const next = (i: number) => { if (i < loaders.length) idle(() => void loaders[i]().catch(() => undefined).finally(() => next(i + 1))); };
  next(0);
}
const Tracking = page(() => import('./pages/Tracking'), 'Tracking');
const Trackers = page(() => import('./pages/Trackers'), 'Trackers');
const Fuel = page(() => import('./pages/Fuel'), 'Fuel');
const Workshop = page(() => import('./pages/Workshop'), 'Workshop');
const Inventory = page(() => import('./pages/Inventory'), 'Inventory');
const Customers = page(() => import('./pages/Customers'), 'Customers');
const Finance = page(() => import('./pages/Finance'), 'Finance');
const Compliance = page(() => import('./pages/Compliance'), 'Compliance');
const Reports = page(() => import('./pages/Reports'), 'Reports');
const Ai = page(() => import('./pages/Ai'), 'Ai');
const Agents = page(() => import('./pages/Agents'), 'Agents');
const WhatsApp = page(() => import('./pages/WhatsApp'), 'WhatsApp');
const TruckCosts = page(() => import('./pages/TruckCosts'), 'TruckCosts');
const Receipts = page(() => import('./pages/Receipts'), 'Receipts');
const Automation = page(() => import('./pages/Automation'), 'Automation');
const Integrations = page(() => import('./pages/Integrations'), 'Integrations');
const Admin = page(() => import('./pages/Admin'), 'Admin');
const Settings = page(() => import('./pages/Settings'), 'Settings');

/** One component per nav entry. */
const PAGES: Record<string, ComponentType> = {
  dashboard: Dashboard,
  tracking: Tracking,
  trips: Trips,
  trackers: Trackers,
  tickets: TripTickets,
  fleet: Fleet,
  drivers: Drivers,
  fuel: Fuel,
  workshop: Workshop,
  inventory: Inventory,
  customers: Customers,
  finance: Finance,
  compliance: Compliance,
  reports: Reports,
  ai: Ai,
  agents: Agents,
  whatsapp: WhatsApp,
  costs: TruckCosts,
  receipts: Receipts,
  automation: Automation,
  integrations: Integrations,
  admin: Admin,
  settings: Settings,
};

function Page({ id }: { id: string }) {
  useEffect(() => { document.title = navLabel(id) + ' · FCL Fleet'; }, [id]);
  const P = PAGES[id];
  return P ? <Suspense fallback={<div className="page-loading" aria-label="Loading" />}><P /></Suspense> : <Navigate to="/dashboard" replace />;
}

function Routed() {
  const navigate = useNavigate();
  useEffect(() => setNavigator(navigate), [navigate]);
  useEffect(preloadPages, []);
  // demo mode: the WhatsApp group agent checks marked groups every minute while the app is open
  useEffect(() => {
    if (isSupabase) return;
    let stop: (() => void) | undefined, gone = false;
    void import('./lib/waGroups').then((m) => { if (!gone) stop = m.startPolling(); });
    return () => { gone = true; stop?.(); };
  }, []);
  return (
    <Shell>
      <Routes>
        {NAV_ITEMS.map((n) => <Route key={n.id} path={'/' + n.id} element={<Page id={n.id} />} />)}
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
    </Shell>
  );
}

export function App() {
  const phase = useStore((s) => s.phase);
  const error = useStore((s) => s.error);
  useEffect(() => { void boot(); }, []);
  let body;
  if (phase === 'boot') body = <Loading />;
  else if (phase === 'gate') body = <Gate />;
  else if (phase === 'login') body = <Login />;
  else if (phase === 'error') body = <Loading text={'FCL Fleet could not start: ' + error} />;
  else body = <Routed />;
  // Overlays sit inside the router so dialog content can use links.
  return (
    <HashRouter>
      {body}
      <Overlays />
    </HashRouter>
  );
}
