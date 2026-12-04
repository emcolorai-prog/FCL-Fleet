/* FCL Fleet — data layer: reference lists, empty workspace and browser persistence (FCL data is built in fcl-live.js) */
(function () {
  'use strict';
  const D = (window.DATA = {});

  /* ---------- reference data (routes, roles, modules) ---------- */
  D.CITIES = {
    dar: ['Dar es Salaam', 900, 330], mor: ['Morogoro', 800, 300], iri: ['Iringa', 660, 335], mak: ['Makambako', 590, 365], mby: ['Mbeya', 500, 350],
    tun: ['Tunduma', 420, 380], mpi: ['Mpika', 340, 430], kap: ['Kapiri Mposhi', 255, 470], lus: ['Lusaka', 205, 525], ndo: ['Ndola', 215, 415],
    kas: ['Kasumbalesa', 190, 372], lub: ['Lubumbashi', 140, 330], dod: ['Dodoma', 700, 225], sin: ['Singida', 610, 170], mwz: ['Mwanza', 585, 70],
    tng: ['Tanga', 905, 175], nze: ['Nzega', 520, 140], rus: ['Rusumo', 450, 95], kgl: ['Kigali', 395, 55], aru: ['Arusha', 790, 95],
  };
  D.PATHS = {
    lusaka: ['dar', 'mor', 'iri', 'mak', 'mby', 'tun', 'mpi', 'kap', 'lus'],
    lubumbashi: ['dar', 'mor', 'iri', 'mak', 'mby', 'tun', 'mpi', 'kap', 'ndo', 'kas', 'lub'],
    ndola: ['dar', 'mor', 'iri', 'mak', 'mby', 'tun', 'mpi', 'kap', 'ndo'],
    mbeya: ['dar', 'mor', 'iri', 'mak', 'mby'],
    mwanza: ['dar', 'mor', 'dod', 'sin', 'mwz'],
    kigali: ['tng', 'mor', 'dod', 'sin', 'nze', 'rus', 'kgl'],
    arusha: ['dar', 'tng', 'aru'],
  };
  D.ROUTES = [
    { id: 'R1', name: 'Dar es Salaam → Lusaka', path: 'lusaka', km: 1950, days: 5.1, fuel: 2650, border: 410, driver: 520, tolls: 180, price: 6800 },
    { id: 'R2', name: 'Dar es Salaam → Lubumbashi', path: 'lubumbashi', km: 2560, days: 6.4, fuel: 3480, border: 690, driver: 640, tolls: 240, price: 8900 },
    { id: 'R3', name: 'Tanga → Kigali', path: 'kigali', km: 1480, days: 3.2, fuel: 2010, border: 260, driver: 360, tolls: 120, price: 4300 },
    { id: 'R4', name: 'Dar es Salaam → Mwanza', path: 'mwanza', km: 1150, days: 2.4, fuel: 1560, border: 0, driver: 260, tolls: 90, price: 3900 },
    { id: 'R5', name: 'Dar es Salaam → Ndola', path: 'ndola', km: 2140, days: 5.6, fuel: 2900, border: 450, driver: 560, tolls: 200, price: 7200 },
    { id: 'R6', name: 'Dar es Salaam → Mbeya', path: 'mbeya', km: 828, days: 1.8, fuel: 1130, border: 0, driver: 190, tolls: 70, price: 2600 },
    { id: 'R7', name: 'Dar es Salaam → Arusha', path: 'arusha', km: 640, days: 1.4, fuel: 880, border: 0, driver: 150, tolls: 60, price: 2100 },
  ];
  D.MODELS = [
    { name: 'Scania G410', norm: 2.55, actual: 2.62, tank: 500 },
    { name: 'MAN TGS 33.440', norm: 2.5, actual: 2.51, tank: 450 },
    { name: 'HOWO A7', norm: 2.4, actual: 2.33, tank: 400 },
    { name: 'Shacman X3000', norm: 2.42, actual: 2.29, tank: 400 },
    { name: 'FAW J6P', norm: 2.35, actual: 2.18, tank: 400 },
  ];
  D.BRANCHES = [
    { id: 'dar', name: 'Dar es Salaam (HQ)', desc: 'Head office, main workshop', currency: 'TZS' },
  ];
  D.MODULES = ['Dashboard', 'Live tracking', 'Trips & dispatch', 'Fleet', 'Drivers', 'Fuel & LPO', 'Workshop', 'Inventory & tyres', 'Customers & orders', 'Finance', 'Compliance', 'Reports', 'AI & automation', 'Admin'];
  D.ROLES = [
    { name: 'Administrator', perms: 'AAAAAAAAAAAAAA' }, { name: 'Operations', perms: 'VVEEEVVVEVVVVN' }, { name: 'Fleet manager', perms: 'VVAEEAEEVVEVVN' },
    { name: 'Workshop', perms: 'NVNVNNEENNVNNN' }, { name: 'Accounts', perms: 'VNVVVVVVVAVVVN' }, { name: 'Stores', perms: 'NNNNNNVENNNNNN' },
    { name: 'Driver app', perms: 'NNONONNNNNONNN' }, { name: 'Customer portal', perms: 'NONNNNNNONNNNN' },
  ];
  D.APPROVALS = [
    { when: 'Fuel LPO above 400 L', who: 'Fleet manager approves', on: true }, { when: 'Driver advance above $500', who: 'Operations head + Accounts', on: true },
    { when: 'Purchase order above $2,000', who: 'Fleet manager + MD', on: true }, { when: 'Payment above $5,000', who: 'MD approves in app or WhatsApp', on: true },
    { when: 'Quotation margin below 15%', who: 'MD approves before sending', on: true }, { when: 'Truck with expired document', who: 'Dispatch blocked automatically', on: true },
  ];
  D.AUTOMATIONS = [
    ['Daily management brief', '06:00 · MD, operations, finance, workshop heads', 'WhatsApp'], ['Driver trip instructions', 'On trip ticket + LPO creation · route, stops, deadline', 'WhatsApp'],
    ['Deadline reminders', '24 h and 6 h before delivery · driver + ops', 'WhatsApp'], ['Document expiry alerts', '30 and 7 days before · licences, insurance, permits', 'Email + WhatsApp'],
    ['Breakdown escalation', 'Driver reports → workshop + recovery within 5 min', 'WhatsApp'], ['Fuel discrepancy alert', 'Instant · fleet manager + accounts', 'WhatsApp'],
    ['Customer payment reminders', 'At 30, 45 and 60 days · with invoice PDF', 'Email'], ['Customer delivery updates', 'At loading, border and delivery · with live link', 'WhatsApp'],
  ];
  D.INTEGRATIONS = [
    ['Tally Prime', 'Accounting', 'Two-way: sales, purchase and journal vouchers, ledgers, cost centres per truck.', 'Every 5 min', '#1D4ED8', 'TP'],
    ['GPS tracking providers', 'Telematics', 'Positions, odometer, ignition, geofences and fuel sensors from any provider with an API.', 'Every 30 s', '#067647', 'GPS'],
    ['WhatsApp Business API', 'Messaging', 'Templates, replies, photos and voice notes from drivers, stored on the record.', 'Real time', '#16A34A', 'WA'],
    ['Email (M365 / Google)', 'Messaging', 'Inbox indexing, attachments to records, invoice sending.', 'Real time', '#2563EB', '@'],
    ['Bank statements', 'Finance', 'CSV or bank API; auto-matches receipts to invoices.', 'Daily 08:00', '#0F766E', 'BK'],
    ['Fuel station portals', 'Fuel', 'LPO confirmation and pumped litres from station systems.', 'Hourly', '#C2410C', 'FS'],
    ['SFTP / file drops', 'Data', 'Scheduled export and import for customers, auditors and legacy software.', 'Scheduled', '#475467', 'FTP'],
    ['Open REST API & webhooks', 'Developer', 'Endpoints and webhooks for any third-party software.', 'On demand', '#7A5AF8', 'API'],
  ];
  D.REPORTS = [
    ['Trip performance report', 'Trips, on-time %, delays and reasons by route and customer', 'route', 'Operations'],
    ['Truck-wise P&L', 'Revenue, fuel, repairs, driver and border costs per truck', 'dollar', 'Finance'],
    ['Fuel reconciliation', 'Expected vs issued litres, flagged LPOs and recoveries', 'fuel', 'Fuel'],
    ['Driver scorecard', 'Safety score, harsh events, km/L and on-time by driver', 'users', 'Drivers'],
    ['Workshop & downtime', 'Job cards, repair cost, downtime days per truck', 'wrench', 'Workshop'],
    ['Stock valuation', 'Parts on hand, movements, reorder suggestions', 'box', 'Inventory'],
    ['Receivables ageing', 'Outstanding invoices by customer and age bucket', 'receipt', 'Finance'],
    ['Document expiry register', 'All licences, insurance and permits with days left', 'shield', 'Compliance'],
    ['Customer statement', 'Per-customer invoices, payments and balance', 'briefcase', 'Customers'],
    ['Tyre life & cost per km', 'Tyre serials, km run, tread and cost per 1,000 km', 'tyre', 'Inventory'],
    ['Border dwell time', 'Average waiting hours by border and clearing agent', 'flag', 'Compliance'],
    ['Management summary (PDF)', 'One-page monthly board pack', 'chart', 'Executive'],
  ];

  const now = () => new Date();
  const rel = (days, h, m) => { const d = now(); d.setDate(d.getDate() + days); if (h != null) d.setHours(h, m || 0, 0, 0); return d.toISOString(); };
  const relH = (hours) => new Date(Date.now() + hours * 36e5).toISOString();
  D.rel = rel; D.relH = relH;

  D.pathPoint = (pathId, t) => {
    const ids = D.PATHS[pathId]; const pts = ids.map((k) => [D.CITIES[k][1], D.CITIES[k][2]]);
    const seg = []; let tot = 0;
    for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); seg.push(l); tot += l; }
    let d = Math.max(0, Math.min(1, t)) * tot;
    for (let i = 0; i < seg.length; i++) { if (d <= seg[i]) { const f = d / seg[i]; return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f, ids[i], ids[i + 1]]; } d -= seg[i]; }
    const l = pts[pts.length - 1]; return [l[0], l[1], ids[ids.length - 1], ids[ids.length - 1]];
  };

  D.buildEmpty = function () {
    return {
      mode: 'live', vehicles: [], drivers: [], trips: [], customers: [], orders: [], invoices: [], payables: [], settlements: [], lpos: [], fuelChecks: [], stations: [],
      fuelRules: ['Consumption above route norm + 8%', 'Fill larger than tank capacity', 'Fill with no GPS stop at station', 'Odometer on LPO differs from GPS by > 2%', 'Fuel-level sensor drop while parked', 'Two fills within 150 km'].map((name) => ({ name, hits: 0, on: true })),
      jobCards: [], parts: [], tyres: [], services: [], purchaseOrders: [], documents: [], borders: [], incidents: [],
      users: [{ id: 'U-1', name: 'Workspace Admin', email: 'admin@yourcompany.com', role: 'Administrator', branch: 'Dar es Salaam (HQ)', status: 'Active', last: new Date().toISOString(), twofa: true }],
      audit: [{ id: 'A0', time: new Date().toISOString(), user: 'System', action: 'Workspace created', record: '—', device: 'Automatic' }],
      inbox: [], notifications: [{ id: 'N0', mod: 'ai', title: 'Welcome to FCL Fleet', text: 'Your live workspace is ready. Start by adding vehicles and drivers, or import them from Excel.', time: new Date().toISOString(), read: false, route: 'dashboard' }],
      metrics: null, supervisors: [], breakdowns: [], vouchers: [], gateLog: [], dailyAlerts: null,
      automations: D.AUTOMATIONS.map((a, i) => ({ id: 'AU' + i, name: a[0], desc: a[1], channel: a[2], on: false, sent: 0 })),
      integrations: D.INTEGRATIONS.map((x, i) => ({ id: 'I' + i, name: x[0], cat: x[1], desc: x[2], freq: x[3], color: x[4], logo: x[5], status: 'Not connected', last: null, stat: '—' })),
      approvals: D.APPROVALS.map((a) => ({ ...a })),
      company: { name: 'Your Company Ltd', fy: 'Jan – Dec', tally: 'Not linked', currency: 'USD', tz: 'Africa/Dar_es_Salaam', twofa: true, backups: 'Every 6 h · kept 90 days', retention: '7 years (tax)' },
      me: { name: 'Workspace Admin', role: 'Administrator', email: 'admin@yourcompany.com' },
    };
  };

  /* ---------- persistence ---------- */
  const K = { oldDemo: 'fcl.v3.demo', live: 'fcl.v3.live', prefs: 'fcl.v3.prefs' };
  const ls = { get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage full or blocked */ } } };
  // Remove the sample dataset older versions of the app saved in this browser.
  D.dropDemo = () => { try { localStorage.removeItem(K.oldDemo); } catch (e) { /* storage unavailable */ } };
  D.prefs = () => Object.assign({ theme: 'dark', collapsed: false, signedIn: true, branch: 'All branches' }, ls.get(K.prefs) || {});
  D.savePrefs = (p) => ls.set(K.prefs, p);
  // Live workspace = FCL's own data when the fcl-ops export is bundled (assets/js/fcl-data.js), else an empty workspace.
  D.buildLive = () => (D.buildFcl ? D.buildFcl() : D.buildEmpty());
  // Bump APP_SCHEMA when the app changes how it builds data, so copies saved in the browser are rebuilt.
  const APP_SCHEMA = 3;
  const stamp = (db) => Object.assign(db, { schema: APP_SCHEMA });
  const stale = (v) => !v || !v.vehicles || (v.source === 'fcl' && v.schema !== APP_SCHEMA) || (D.FCL && (v.source !== 'fcl' || v.snap !== D.FCL.meta.snapshot || (v.build || '') !== (D.FCL.meta.built || '')) && v.source !== 'empty');
  D.load = () => { const v = ls.get(K.live); if (!stale(v)) return v; const fresh = stamp(D.buildLive()); ls.set(K.live, fresh); return fresh; };
  D.save = (db) => ls.set(K.live, db);
  D.reset = () => { const fresh = stamp(D.buildLive()); ls.set(K.live, fresh); return fresh; };
  D.clearLive = () => { const fresh = Object.assign(D.buildEmpty(), { source: 'empty' }); ls.set(K.live, fresh); return fresh; };
})();
