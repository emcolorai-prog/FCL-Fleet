/* FCL Fleet — application shell: routing, navigation, command palette, notifications */
(function () {
  'use strict';
  const { esc, icon: ic, on } = UI;
  const App = (window.App = { pages: {}, ui: {}, route: 'dashboard' });

  /* ---------- state ---------- */
  App.prefs = DATA.prefs();
  delete App.prefs.demo; DATA.dropDemo();
  App.db = DATA.load();
  App.save = () => DATA.save(App.db);
  App.savePrefs = () => DATA.savePrefs(App.prefs);
  App.isFcl = () => App.db.source === 'fcl';
  App.log = (action, record) => { App.db.audit.unshift({ id: UI.uid('A'), time: new Date().toISOString(), user: App.db.me.role + ' · ' + App.db.me.name, action, record: record || '—', device: 'Web · ' + (App.prefs.branch === 'All branches' ? 'Dar HQ' : App.prefs.branch) }); };
  App.notify = (mod, title, text, route) => { App.db.notifications.unshift({ id: UI.uid('N'), mod, title, text, time: new Date().toISOString(), read: false, route: route || App.route }); };
  App.commit = (msg, sub, tone) => { App.save(); App.render(); if (msg) UI.toast(msg, sub, tone); };
  App.byBranch = (list) => (App.prefs.branch === 'All branches' ? list : list.filter((x) => !x.branch || x.branch === App.prefs.branch || x.branch.startsWith(App.prefs.branch)));
  App.vehicle = (plate) => App.db.vehicles.find((v) => v.plate === plate);
  App.driver = (id) => App.db.drivers.find((d) => d.id === id);
  App.trip = (id) => App.db.trips.find((t) => t.id === id);
  App.customer = (name) => App.db.customers.find((c) => c.name === name || c.id === name);

  /* ---------- navigation ---------- */
  const NAV = [
    ['Overview', [['dashboard', 'Command centre', 'dashboard'], ['tracking', 'Live tracking', 'map']]],
    ['Operations', [['trips', 'Trips & dispatch', 'route'], ['fleet', 'Fleet', 'truck'], ['drivers', 'Drivers', 'users'], ['fuel', 'Fuel & LPO', 'fuel'], ['workshop', 'Workshop', 'wrench'], ['inventory', 'Inventory & tyres', 'box']]],
    ['Commercial', [['customers', 'Customers & orders', 'briefcase'], ['finance', 'Finance', 'dollar']]],
    ['Governance', [['compliance', 'Compliance', 'shield'], ['reports', 'Reports', 'chart']]],
    ['Intelligence', [['ai', 'AI assistant', 'sparkles'], ['automation', 'Automations', 'zap'], ['integrations', 'Integrations', 'plug']]],
    ['System', [['admin', 'Users & access', 'lock'], ['settings', 'Settings', 'settings']]],
  ];
  App.NAV = NAV;
  const navCount = (id) => {
    const d = App.db;
    if (id === 'trips') { const n = d.trips.filter((t) => t.late > 0 && !['Delivered', 'Invoiced'].includes(t.status)).length; return n ? [n, true] : null; }
    if (id === 'fuel') { const n = d.fuelChecks.filter((f) => f.status === 'Flagged').length + d.lpos.filter((l) => l.status === 'Pending approval').length; return n ? [n, true] : null; }
    if (id === 'workshop') { const n = d.jobCards.filter((j) => j.stage !== 'Closed').length; return n ? [n] : null; }
    if (id === 'compliance') { const n = d.documents.filter((x) => UI.daysFrom(x.expiry) <= 7).length; return n ? [n, true] : null; }
    if (id === 'ai') { const n = d.inbox.filter((m) => !m.read).length; return n ? [n] : null; }
    return null;
  };
  App.go = (r) => { location.hash = '#/' + r; };
  const parseRoute = () => { const r = (location.hash || '').replace(/^#\/?/, '').split('?')[0]; return App.pages[r] ? r : 'dashboard'; };

  /* ---------- shell ---------- */
  const sidebar = () => `
    <aside class="sidebar" aria-label="Main navigation">
      <a class="brand" href="#/dashboard" aria-label="FCL Fleet — home"><span class="brand-plate"><img class="brand-full" src="assets/img/fcl-logo-white.svg" alt="FCL — Fidahussein &amp; Company Ltd"><img class="brand-small" src="assets/img/fcl-mark-white.svg" alt="FCL"></span><span class="brand-text"><div class="brand-sub">Fleet operations</div></span></a>
      <nav class="side-scroll">
        ${NAV.map(([g, items]) => `<div class="nav-group"><div class="nav-label">${g}</div>${items.map(([id, label, icn]) => { const c = navCount(id); return `<a class="nav-item ${App.route === id ? 'active' : ''}" href="#/${id}" title="${esc(label)}" ${App.route === id ? 'aria-current="page"' : ''}>${ic(icn, 18)}<span>${esc(label)}</span>${c ? `<b class="nav-count ${c[1] ? 'hot' : ''}">${c[0]}</b>` : ''}</a>`; }).join('')}</div>`).join('')}
      </nav>
      <div class="side-foot">
        <div class="side-card"><div class="row-between">${(() => { const vs = App.db.vehicles; const on = vs.filter((v) => v.gps === 'Online').length; return `<span style="color:#E6E9ED;font-weight:600">${App.isFcl() ? 'FCL data · ' + UI.date(App.db.snap) : 'No data loaded'}</span><span>${on} / ${vs.length}</span></div><div class="bar"><span style="width:${vs.length ? Math.round((on / vs.length) * 100) : 0}%"></span></div><div style="margin-top:6px">Trucks reporting GPS</div></div>`; })()}
        <button class="collapse-btn" ${on(() => { document.body.classList.toggle('side-collapsed'); App.prefs.collapsed = document.body.classList.contains('side-collapsed'); App.savePrefs(); })}>${ic('chevronsLeft', 16)}<span>Collapse</span></button>
      </div>
    </aside>`;
  const topbar = () => {
    const unread = App.db.notifications.filter((n) => !n.read).length;
    const me = App.db.me;
    return `
    <header class="topbar">
      <button class="icon-btn mobile-only" aria-label="Open menu" ${on(() => document.body.classList.toggle('side-open'))}>${ic('menu', 20)}</button>
      <button class="search-trigger" ${on(() => App.palette())}>${ic('search', 17)}<span class="st-text">Search trucks, trips, drivers, invoices…</span><kbd>Ctrl K</kbd></button>
      <span class="tb-spacer"></span>
      <button class="demo-toggle" title="Data sources and snapshot dates" ${on(() => App.dataSources && App.dataSources())}><span class="lbl">${App.isFcl() ? 'FCL live data' : 'Live workspace'}<small>${App.isFcl() ? 'Snapshot · ' + UI.date(App.db.snap) : 'No data loaded'}</small></span>${ic('database', 16)}</button>
      ${DATA.BRANCHES.length > 1 ? `<button class="btn hide-sm" ${on((el) => UI.menu(el, [{ head: 'Branch' }].concat(['All branches'].concat(DATA.BRANCHES.map((b) => b.name)).map((b) => ({ label: b, icon: 'building', check: App.prefs.branch === b, on: () => { App.prefs.branch = b; App.savePrefs(); App.render(); UI.toast('Branch changed', 'Showing ' + b, 'info'); } })))))}>${ic('building', 16)}<span>${esc(App.prefs.branch.replace(' (HQ)', ''))}</span>${ic('chevronDown', 14)}</button>` : ''}
      <button class="btn primary" ${on((el) => App.quickCreate(el))}>${ic('plus', 16)}<span class="hide-sm">Create</span></button>
      <span class="tb-divider hide-sm"></span>
      <button class="icon-btn" aria-label="Notifications, ${unread} unread" title="Notifications" ${on((el) => App.notifs(el))}>${ic('bell', 19)}${unread ? `<span class="dot">${unread > 9 ? '9+' : unread}</span>` : ''}</button>
      <div class="seg theme-seg" role="group" aria-label="Colour theme">${[['light', 'sun', 'Light'], ['dark', 'moon', 'Dark']].map(([k, icn, lab]) => `<button class="${(App.prefs.theme === 'dark' ? 'dark' : 'light') === k ? 'active' : ''}" aria-pressed="${(App.prefs.theme === 'dark' ? 'dark' : 'light') === k}" title="${lab} mode" ${on(() => { if ((App.prefs.theme === 'dark' ? 'dark' : 'light') !== k) App.toggleTheme(); })}>${ic(icn, 15)}<span class="hide-sm">${lab}</span></button>`).join('')}</div>
      <button class="icon-btn hide-sm" title="Help & shortcuts" aria-label="Help" ${on((el) => UI.menu(el, [{ label: 'Keyboard shortcuts', icon: 'grid', kbd: '?', on: App.shortcuts }, { label: 'Product tour', icon: 'play', on: App.tour }]))}>${ic('help', 19)}</button>
      <button class="user-btn" ${on((el) => UI.menu(el, [{ head: me.email }, { label: 'My profile', icon: 'user', on: App.profile }, { label: 'Settings', icon: 'settings', on: () => App.go('settings') }, { label: App.prefs.theme === 'dark' ? 'Light mode' : 'Dark mode', icon: App.prefs.theme === 'dark' ? 'sun' : 'moon', on: App.toggleTheme }, { label: 'Keyboard shortcuts', icon: 'grid', on: App.shortcuts }, '-', { label: 'Sign out', icon: 'logout', danger: true, on: App.signOut }]))}>
        ${UI.avatar(me.name, 'sm', '#C2410C')}<span class="u-txt" style="text-align:left"><div class="u-name">${esc(me.name)}</div><div class="u-role">${esc(me.role)}</div></span>${ic('chevronDown', 14)}
      </button>
    </header>
      ${App.isFcl() ? `<div class="env-strip fcl">${ic('database', 15)}<span><b>FCL live data</b> — fcl-ops snapshot ${UI.date(App.db.snap, true)} · GPS to 3 Dec · tracking report to 24 Nov · Finance to 22 Nov</span><button ${on(() => App.dataSources())}>Data sources &amp; gaps</button></div>`
      : `<div class="env-strip live">${ic('checkCircle', 15)}<span><b>Live workspace</b> — no sample data. Add records, import from Excel or connect your systems.</span></div>`}`;
  };

  App.render = () => {
    UI.refTime = App.isFcl() && App.db.snap ? Date.parse(App.db.snap) : null;
    if (!App.prefs.signedIn) return App.renderLogin();
    UI.clearCbs();
    const routeChanged = App._lastRoute !== App.route; App._lastRoute = App.route;
    const a = document.activeElement; const fid = a && a.id; let sel = null; try { sel = a && a.selectionStart; } catch (e) { /* not a text field */ }
    const page = App.pages[App.route];
    let html;
    try { html = page.render(); } catch (err) { console.error(err); html = UI.empty({ icon: 'alert', title: 'Something went wrong', text: String(err.message || err) }); }
    document.getElementById('app').innerHTML = `<div class="app">${sidebar()}<div class="main">${topbar()}<main class="page ${routeChanged ? '' : 'noanim'}" id="page" ${routeChanged ? '' : 'style="animation:none"'}>${html}</main></div></div>`;
    if (fid) { const el = document.getElementById(fid); if (el) { el.focus(); try { if (sel != null) el.setSelectionRange(sel, sel); } catch (e) { /* ignore */ } } }
    document.title = (page.title || 'FCL Fleet') + ' · FCL Fleet';
    if (routeChanged) { window.scrollTo(0, 0); document.body.classList.remove('side-open'); }
    if (page.after) page.after();
  };

  /* ---------- theme ---------- */
  App.toggleTheme = () => { App.prefs.theme = App.prefs.theme === 'dark' ? 'light' : 'dark'; delete App.prefs.mapTheme; document.documentElement.dataset.theme = App.prefs.theme; App.savePrefs(); App.render(); };

  /* ---------- quick create ---------- */
  App.quickCreate = (el) => UI.menu(el, [
    { head: 'Operations' }, { label: 'New trip ticket', icon: 'route', on: () => A.newTrip() }, { label: 'Issue fuel LPO', icon: 'fuel', on: () => A.issueLPO() }, { label: 'New job card', icon: 'wrench', on: () => A.newJob() }, { label: 'Report breakdown', icon: 'alert', on: () => A.breakdown() },
    { head: 'Records' }, { label: 'Add vehicle', icon: 'truck', on: () => A.newVehicle() }, { label: 'Add driver', icon: 'user', on: () => A.newDriver() }, { label: 'Add customer', icon: 'briefcase', on: () => A.newCustomer() },
    { head: 'Commercial' }, { label: 'New quotation / order', icon: 'file', on: () => A.newOrder() }, { label: 'Raise invoice', icon: 'receipt', on: () => A.newInvoice() },
    '-', { label: 'Import from Excel / CSV', icon: 'upload', on: () => A.importData() },
  ]);
  const A = (App.A = {}); // actions registered in actions.js

  /* ---------- notifications ---------- */
  const MODIC = { fuel: ['fuel', 'brand'], trips: ['route', 'blue'], gps: ['navigation', 'blue'], drivers: ['user', 'purple'], stock: ['box', 'amber'], workshop: ['wrench', 'amber'], finance: ['dollar', 'red'], compliance: ['shield', 'red'], ai: ['sparkles', 'brand'] };
  App.notifs = (anchor) => {
    const list = App.db.notifications.slice(0, 12);
    const html = `<div class="pop-head"><div><div class="strong">Notifications</div><div class="small muted">${App.db.notifications.filter((n) => !n.read).length} unread</div></div><button class="btn sm ghost" ${on(() => { App.db.notifications.forEach((n) => (n.read = true)); App.save(); UI.closePopovers(); App.render(); UI.toast('All notifications marked as read'); })}>${ic('check', 14)}Mark all read</button></div>
      <div style="max-height:440px;overflow-y:auto">${list.length ? list.map((n) => { const m = MODIC[n.mod] || ['bell', 'gray']; return `<div class="notif ${n.read ? '' : 'unread'}" ${on(() => { n.read = true; App.save(); UI.closePopovers(); App.go(n.route); App.render(); })}><span class="kpi-ic tone-${m[1]}">${ic(m[0], 15)}</span><div class="grow"><div class="strong" style="font-size:13.5px">${esc(n.title)}</div><div class="small muted" style="margin-top:2px;line-height:1.45">${esc(n.text)}</div><div class="xs faint" style="margin-top:4px">${UI.ago(n.time)}</div></div>${n.read ? '' : '<span class="n-dot"></span>'}</div>`; }).join('') : UI.empty({ icon: 'bell', title: 'You are all caught up', sm: true })}</div>
      <div class="card-foot"><button class="btn sm ghost" ${on(() => { UI.closePopovers(); App.go('settings'); App.ui.settingsTab = 'notifications'; })}>${ic('settings', 14)}Notification settings</button><button class="btn sm" ${on(() => { UI.closePopovers(); App.allNotifs(); })}>View all</button></div>`;
    UI.popover(anchor, html, 420);
  };
  App.allNotifs = () => UI.modal({ title: 'All notifications', size: 'lg', body: UI.table({ id: 'notifs-all', rows: App.db.notifications, pageSize: 8, search: ['title', 'text', 'mod'], exportable: false, columns: [{ key: 'title', label: 'Alert', render: (n) => `<div class="cell-main">${esc(n.title)}</div><div class="cell-sub">${esc(n.text)}</div>` }, { key: 'mod', label: 'Module', render: (n) => UI.badge(n.mod.toUpperCase(), 'gray', true) }, { key: 'time', label: 'When', render: (n) => `<span class="muted nowrap">${UI.ago(n.time)}</span>` }] }) });

  /* ---------- command palette ---------- */
  App.palette = () => {
    UI.closePopovers();
    const w = document.createElement('div'); w.className = 'ov';
    w.innerHTML = `<div class="backdrop" data-close></div><div class="palette" role="dialog" aria-label="Search"><div class="p-input">${ic('search', 20)}<input placeholder="Search or type a command…" aria-label="Search"><kbd>Esc</kbd></div><div class="p-results"></div><div class="p-foot"><span><kbd>↑</kbd> <kbd>↓</kbd> navigate</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></div></div>`;
    document.getElementById('overlays').appendChild(w);
    const input = w.querySelector('input'); const res = w.querySelector('.p-results'); let items = []; let act = 0;
    const close = () => w.remove();
    w.querySelector('[data-close]').onclick = close;
    const build = (q) => {
      q = q.trim().toLowerCase(); const out = [];
      const add = (group, label, sub, icn, fn) => out.push({ group, label, sub, icn, fn });
      NAV.forEach(([, its]) => its.forEach(([id, label, icn]) => { if (!q || label.toLowerCase().includes(q)) add('Pages', label, 'Go to page', icn, () => App.go(id)); }));
      const acts = [['New trip ticket', 'route', A.newTrip], ['Issue fuel LPO', 'fuel', A.issueLPO], ['New job card', 'wrench', A.newJob], ['Add vehicle', 'truck', A.newVehicle], ['Add driver', 'user', A.newDriver], ['Raise invoice', 'receipt', A.newInvoice], ['New quotation', 'file', A.newOrder], ['Report incident', 'alert', A.newIncident], ['Upload document', 'upload', A.uploadDoc], ['Invite user', 'users', A.inviteUser], ['Toggle dark mode', 'moon', App.toggleTheme]];
      acts.forEach(([l, i, f]) => { if (!q || l.toLowerCase().includes(q)) add('Actions', l, 'Command', i, f); });
      if (q) {
        const d = App.db; let n = 0;
        d.vehicles.filter((v) => v.plate.toLowerCase().includes(q) || v.model.toLowerCase().includes(q)).slice(0, 5).forEach((v) => add('Vehicles', v.plate, v.model + ' · ' + v.status, 'truck', () => A.openVehicle(v.plate)));
        d.trips.filter((t) => t.id.toLowerCase().includes(q) || t.route.toLowerCase().includes(q) || t.customer.toLowerCase().includes(q)).slice(0, 5).forEach((t) => add('Trips', t.id, t.route + ' · ' + t.customer, 'route', () => A.openTrip(t.id)));
        d.drivers.filter((x) => x.name.toLowerCase().includes(q) || x.id.toLowerCase().includes(q)).slice(0, 5).forEach((x) => add('Drivers', x.name, x.id + ' · ' + x.status, 'user', () => A.openDriver(x.id)));
        d.customers.filter((c) => c.name.toLowerCase().includes(q)).slice(0, 4).forEach((c) => add('Customers', c.name, c.industry, 'briefcase', () => A.openCustomer(c.id)));
        d.invoices.filter((i) => i.id.toLowerCase().includes(q)).slice(0, 4).forEach((i) => add('Invoices', i.id, i.customer + ' · ' + UI.money(i.amount), 'receipt', () => A.openInvoice(i.id)));
        d.lpos.filter((l) => l.id.includes(q)).slice(0, 3).forEach((l) => add('Fuel LPOs', 'LPO ' + l.id, l.plate + ' · ' + l.status, 'fuel', () => A.openLPO(l.id)));
        d.jobCards.filter((j) => j.id.toLowerCase().includes(q)).slice(0, 3).forEach((j) => add('Job cards', j.id, j.plate + ' · ' + j.issue, 'wrench', () => A.openJob(j.id)));
        n = out.length; if (n < 30) add('Ask AI', 'Ask AI: “' + q + '”', 'Search across trips, LPOs, books, emails and WhatsApp', 'sparkles', () => { App.ui.aiPrefill = q; App.go('ai'); });
      }
      return out;
    };
    const draw = () => {
      let g = ''; res.innerHTML = items.length ? items.map((it, i) => { const head = it.group !== g ? `<div class="p-group">${esc(it.group)}</div>` : ''; g = it.group; return head + `<button class="p-item ${i === act ? 'active' : ''}" data-i="${i}"><span class="p-ic">${ic(it.icn, 16)}</span><span class="grow"><div>${esc(it.label)}</div><div class="small muted">${esc(it.sub)}</div></span>${i === act ? ic('arrowRight', 15) : ''}</button>`; }).join('') : UI.empty({ icon: 'search', title: 'No results', text: 'Try a plate number, trip ticket, driver or invoice.', sm: true });
      const a = res.querySelector('.p-item.active'); if (a) a.scrollIntoView({ block: 'nearest' });
    };
    const run = (i) => { const it = items[i]; if (!it) return; close(); it.fn(); };
    res.addEventListener('click', (e) => { const b = e.target.closest('.p-item'); if (b) run(+b.dataset.i); });
    input.addEventListener('input', () => { items = build(input.value); act = 0; draw(); });
    input.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { act = Math.min(items.length - 1, act + 1); draw(); e.preventDefault(); } else if (e.key === 'ArrowUp') { act = Math.max(0, act - 1); draw(); e.preventDefault(); } else if (e.key === 'Enter') run(act); else if (e.key === 'Escape') close(); });
    items = build(App.ui.paletteQ || ''); draw(); setTimeout(() => input.focus(), 10);
  };

  /* ---------- misc modals ---------- */
  App.shortcuts = () => UI.modal({ title: 'Keyboard shortcuts', size: 'sm', body: `<div class="col" style="gap:2px">${[['Ctrl / ⌘ + K', 'Search & command palette'], ['?', 'Show shortcuts'], ['N', 'Quick create menu'], ['T', 'Toggle dark mode'], ['G then D', 'Go to Command centre'], ['G then T', 'Go to Trips'], ['G then F', 'Go to Fleet'], ['Esc', 'Close dialogs']].map(([k, v]) => `<div class="list-row"><span class="grow">${v}</span><kbd>${k}</kbd></div>`).join('')}</div>` });
  App.profile = () => { const me = App.db.me; UI.form({ title: 'My profile', icon: 'user', fields: [{ name: 'name', label: 'Full name', value: me.name, required: true }, { name: 'email', label: 'Email', value: me.email, type: 'email', required: true }, { name: 'role', label: 'Role', type: 'select', options: DATA.ROLES.map((r) => r.name), value: me.role }, { name: 'phone', label: 'WhatsApp number', value: '+255 754 000 111' }, { name: 'lang', label: 'Language', type: 'select', options: ['English', 'Kiswahili', 'Français'], value: 'English' }, { name: 'tz', label: 'Time zone', type: 'select', options: ['Africa/Dar_es_Salaam (EAT)', 'Africa/Lusaka (CAT)', 'Africa/Lubumbashi (CAT)'] }], submit: 'Save profile', onSubmit: (d) => { Object.assign(me, { name: d.name, email: d.email, role: d.role }); App.commit('Profile updated'); } }); };
  App.support = () => UI.form({ title: 'Contact support', icon: 'message', sub: 'Our team replies within 2 business hours (Mon–Sat).', fields: [{ name: 'topic', label: 'Topic', type: 'select', options: ['Question', 'Bug report', 'Feature request', 'Billing'] }, { name: 'priority', label: 'Priority', type: 'select', options: ['Normal', 'High', 'Urgent'] }, { name: 'msg', label: 'Message', type: 'textarea', full: true, required: true, placeholder: 'Describe what you need…' }, { name: 'file', label: 'Screenshot', type: 'file', full: true }], submit: 'Send to support', onSubmit: () => UI.toast('Ticket #SUP-' + Math.floor(Math.random() * 9000 + 1000) + ' created', 'We will reply on email and WhatsApp') });
  App.whatsNew = () => UI.modal({ title: "What's new in FCL Fleet", body: [['AI daily brief on WhatsApp', 'Managers get a 06:00 summary with decisions needed today.'], ['Kilometre-based fuel reconciliation', 'Every LPO is checked against GPS kilometres and route norms.'], ['Drag-and-drop workshop board', 'Move job cards between stages; costs post to truck P&L.'], ['Customer tracking portal', 'Customers see live ETAs and download e-PODs and invoices.']].map(([t, d]) => `<div class="list-row" style="align-items:flex-start"><span class="kpi-ic tone-brand">${ic('sparkles', 15)}</span><div><div class="strong">${t}</div><div class="muted small">${d}</div></div></div>`).join('') });
  App.tour = () => {
    const steps = [['Command centre', 'Your business at a glance: revenue, margin, utilisation, deadlines and exceptions across all modules.', 'dashboard'], ['Live tracking', 'Every truck on the corridor, live from GPS, with border queues and alerts.', 'tracking'], ['Trips & dispatch', 'Digital trip tickets from loading to POD and invoice.', 'trips'], ['Fuel & LPO', 'Digital LPOs and automatic discrepancy detection.', 'fuel']];
    let i = 0;
    const show = () => { UI.closeAll(); const [t, d, r] = steps[i]; if (r) App.go(r); setTimeout(() => UI.modal({ title: t, size: 'sm', sub: `Step ${i + 1} of ${steps.length}`, iconHtml: `<div class="modal-ic tone-brand">${ic('play', 20)}</div>`, body: `<p style="margin:0;line-height:1.6">${d}</p>`, foot: `<button class="btn" data-close>Skip tour</button>${i < steps.length - 1 ? `<button class="btn primary" ${on(() => { i++; show(); })}>Next ${ic('arrowRight', 14)}</button>` : `<button class="btn primary" data-close>Finish</button>`}` }), 120); };
    show();
  };
  App.signOut = () => UI.confirm({ title: 'Sign out?', text: 'You will need to sign in again to access FCL Fleet.', yes: 'Sign out', icon: 'logout', onYes: () => { App.prefs.signedIn = false; App.savePrefs(); App.render(); } });
  App.renderLogin = () => {
    document.getElementById('app').innerHTML = `<div class="login">
      <div class="login-art"><div><span class="brand-plate lg"><img class="brand-full" src="assets/img/fcl-logo-white.svg" alt="FCL — Fidahussein &amp; Company Ltd"></span><div class="brand-sub" style="margin-top:10px">Fleet operations</div></div>
        <div><h2 style="font-size:36px;line-height:1.15;max-width:520px">Every truck, every litre, every shilling — in one place.</h2><p style="color:#C5CBD3;max-width:480px;font-size:15px;line-height:1.6">Trips, fuel, workshop, drivers, customers and finance for cross-border haulage, with AI that tells you what needs a decision today.</p>
        <div class="row" style="gap:28px;margin-top:28px">${[['441', 'trucks managed'], ['99.9%', 'uptime'], ['6', 'countries']].map(([a, b]) => `<div><div style="font-size:26px;font-weight:700;font-family:var(--font-display)">${a}</div><div style="color:#98A2B3;font-size:13px">${b}</div></div>`).join('')}</div></div>
        <div style="color:#667085;font-size:12px">© ${new Date().getFullYear()} FCL Fleet · ISO 27001 hosting · Data encrypted at rest</div></div>
      <div class="login-form"><form id="loginf"><div><h1 style="font-size:26px">Sign in</h1><p class="muted" style="margin:6px 0 0">Welcome back. Use your work account.</p></div>
        <div class="sso"><button type="button" class="btn lg" data-sso>${ic('globe', 16)}Google</button><button type="button" class="btn lg" data-sso>${ic('grid', 16)}Microsoft</button></div>
        <div class="divider">or with email</div>
        <div class="field"><label for="le">Work email</label><input id="le" class="input" type="email" value="${esc(App.db.me.email)}"></div>
        <div class="field"><label for="lp">Password</label><input id="lp" class="input" type="password" value="" placeholder="Your password"></div>
        <div class="row-between"><label class="check"><input type="checkbox" checked> Keep me signed in</label><a href="#" data-forgot>Forgot password?</a></div>
        <button class="btn primary lg block" type="submit">Sign in</button>
        <div class="muted small center">Protected by two-step verification · <a href="#" data-sso>Use SSO</a></div></form></div></div>`;
    const go = () => UI.busy(document.querySelector('#loginf button[type=submit]'), 700, () => { App.prefs.signedIn = true; App.savePrefs(); App._lastRoute = null; App.render(); UI.toast('Signed in', 'Welcome back, ' + App.db.me.name); });
    document.getElementById('loginf').addEventListener('submit', (e) => { e.preventDefault(); go(); });
    document.querySelectorAll('[data-sso]').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); go(); }));
    document.querySelector('[data-forgot]').addEventListener('click', (e) => { e.preventDefault(); UI.toast('Reset link sent', 'Check your email for a password reset link', 'info'); });
  };

  /* ---------- keyboard ---------- */
  let gPending = false;
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (App.prefs.signedIn) App.palette(); return; }
    if (e.target.closest('input,textarea,select,[contenteditable]') || document.querySelector('.ov') || !App.prefs.signedIn) return;
    if (gPending) { gPending = false; const m = { d: 'dashboard', t: 'trips', f: 'fleet', l: 'tracking', w: 'workshop', c: 'customers', a: 'ai' }[e.key.toLowerCase()]; if (m) App.go(m); return; }
    if (e.key === '?') App.shortcuts();
    else if (e.key.toLowerCase() === 'g') { gPending = true; setTimeout(() => (gPending = false), 900); }
    else if (e.key.toLowerCase() === 'n') { const b = document.querySelector('.topbar .btn.primary'); if (b) App.quickCreate(b); }
    else if (e.key.toLowerCase() === 't') App.toggleTheme();
  });

  /* ---------- boot ---------- */
  window.addEventListener('hashchange', () => { App.route = parseRoute(); UI.closeAll(); UI.closePopovers(); App.render(); });
  App.boot = () => {
    // every visit starts in dark mode; the Light/Dark switch still works for the rest of the visit
    App.prefs.theme = 'dark'; delete App.prefs.mapTheme;
    document.documentElement.dataset.theme = App.prefs.theme;
    if (App.prefs.collapsed) document.body.classList.add('side-collapsed');
    App.route = parseRoute();
    App.render();
    // live clock & ticking map
    setInterval(() => { const c = document.getElementById('live-clock'); if (c) c.textContent = UI.longDate() + ', ' + UI.time(new Date()); }, 15000);
  };
})();
