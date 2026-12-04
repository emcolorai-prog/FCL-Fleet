/* FCL Fleet — pages: Command centre, Live tracking, Trips, Fleet, Drivers */
(function () {
  'use strict';
  const { esc, icon: ic, on, money, num } = UI;
  const A = App.A;
  const db = () => App.db;
  const ui = () => App.ui;
  const STATUS_C = { 'On trip': 'var(--c1)', Loading: 'var(--c7)', 'At border': 'var(--c3)', Idle: 'var(--c6)', Workshop: 'var(--c2)', Breakdown: 'var(--c5)' };
  const ACTIVE = ['Loading', 'In transit', 'At border'];
  const greet = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };

  /* ======================= COMMAND CENTRE ======================= */
  App.pages.dashboard = {
    title: 'Command centre',
    render() {
      const d = db();
      const head = UI.pageHead({ section: 'Overview', title: greet() + ', ' + d.me.name.split(' ').pop(), sub: `<span id="live-clock">${UI.longDate()}, ${UI.time(new Date())}</span> · ${App.prefs.branch}`,
        actions: ('') +
          UI.btn('Export', { icon: 'download', on: (el) => UI.menu(el, [{ label: 'Board pack (PDF)', icon: 'file', on: () => window.print() }, { label: 'KPI summary (CSV)', icon: 'download', on: () => { UI.download('kpi-summary.csv', 'KPI,Value\nRevenue,' + (0)); UI.toast('KPI summary downloaded'); } }, { label: 'Schedule email to managers', icon: 'mail', on: () => UI.toast('Scheduled', 'Board pack emailed every Monday 07:00', 'info') }]) }) +
          UI.btn('Customise', { icon: 'grid', on: customise }) });
      if (!d.vehicles.length) return head + onboarding();
      const hidden = App.prefs.hiddenWidgets || [];
      const show = (k) => !hidden.includes(k);
      const vs = App.byBranch(d.vehicles);
      const counts = {}; vs.forEach((v) => (counts[v.status] = (counts[v.status] || 0) + 1));
      const active = d.trips.filter((t) => ACTIVE.includes(t.status));
      const late = active.filter((t) => t.late > 0).sort((a, b) => b.late - a.late);
      const util = vs.length ? Math.round(((counts['On trip'] || 0) + (counts.Loading || 0) + (counts['At border'] || 0)) / vs.length * 100) : 0;
      const kpis = [
        { label: 'Active trips', value: active.length, icon: 'route', tone: 'blue' }, { label: 'Fleet utilisation', value: util + '%', icon: 'gauge', tone: 'purple' }, { label: 'Trucks', value: vs.length, icon: 'truck', tone: 'brand' }, { label: 'Drivers', value: d.drivers.length, icon: 'users', tone: 'green' },
      ];
      const fleetCard = UI.card({ title: 'Fleet status', sub: num(vs.length) + ' trucks · GPS live on ' + num(vs.filter((v) => v.gps === 'Online').length), actions: `<a href="#/tracking" class="btn sm ghost">${ic('map', 14)}Live map</a>`,
        body: UI.donut({ center: num(vs.length), centerSub: 'trucks', label: 'Fleet by status', segments: Object.keys(STATUS_C).map((s) => ({ label: s, value: counts[s] || 0, color: STATUS_C[s], on: () => { UI.tableState.fleet = Object.assign(UI.tableState.fleet || { q: '', page: 1, sel: new Set() }, { filter: s, page: 1 }); App.go('fleet'); } })) }) +
          `<div class="kv three" style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border)"><div><div class="k">Avg trip duration</div><div class="v">${'—'} days <span class="tx-green small">−0.3</span></div></div><div><div class="k">Idle &gt; 48 h</div><div class="v">${Math.round((counts.Idle || 0) * 0.31)} trucks</div></div><div><div class="k">Docs expiring (30 d)</div><div class="v tx-brand">${d.documents.filter((x) => UI.daysFrom(x.expiry) <= 30).length}</div></div></div>` });
      const chartMode = ui().chartMode || 'weeks';
      const revCard = UI.card({ title: 'Revenue vs expenditure', sub: chartMode === 'weeks' ? 'Last 12 weeks' : 'This year by month', actions: UI.seg([{ id: 'weeks', label: 'Weekly' }, { id: 'months', label: 'Monthly' }], chartMode, (x) => { ui().chartMode = x; App.render(); }),
        body: UI.empty({ icon: 'chart', title: 'No financial data yet', text: 'Connect Tally Prime or raise invoices to see revenue and costs here.', sm: true, actions: `<a class="btn sm" href="#/integrations">Connect Tally</a>` }) });
      const deadline = UI.card({ title: 'Deadline watch', sub: late.length + ' of ' + active.length + ' active trips forecast late', cls: 'flush', actions: `<a class="btn sm ghost" href="#/trips">All trips ${ic('arrowRight', 14)}</a>`, raw: true, body: `<div style="margin-top:12px">${UI.table({ id: 'dash-late', rows: late.slice(0, 6), tools: false, noPaging: true, compact: true, onRow: (t) => A.openTrip(t.id), empty: { icon: 'checkCircle', title: 'All trips on schedule', sm: true }, columns: [{ key: 'id', label: 'Ticket', render: (t) => `<span class="mono strong">${t.id}</span>` }, { key: 'plate', label: 'Truck', render: (t) => `<span class="mono">${esc(t.plate)}</span>` }, { key: 'route', label: 'Route' }, { key: 'deadline', label: 'Deadline', render: (t) => UI.date(t.deadline, true) }, { key: 'late', label: 'Forecast', render: A.forecast }, { key: 'why', label: 'Reason', render: (t) => `<span class="muted">${esc(t.why)}</span>` }] })}</div>` });
      const MODT = { fuel: ['FUEL', 'tone-brand'], trips: ['TRIPS', 'tone-blue'], gps: ['GPS', 'tone-blue'], drivers: ['DRIVER', 'tone-purple'], stock: ['STOCK', 'tone-amber'], workshop: ['WORKSHOP', 'tone-amber'], finance: ['FINANCE', 'tone-red'], compliance: ['COMPLY', 'tone-red'], ai: ['AI', 'tone-brand'] };
      const feed = UI.card({ title: 'Exceptions feed', sub: 'Across all modules · live', actions: `<button class="btn sm ghost" ${on((el) => App.notifs(el))}>View all</button>`, body: d.notifications.slice(0, 6).map((n) => { const t = MODT[n.mod] || ['INFO', 'tone-gray']; return `<div class="list-row" style="align-items:flex-start;cursor:pointer" ${on(() => App.go(n.route))}><span class="tag ${t[1]}" style="min-width:74px;justify-content:center">${t[0]}</span><div class="grow"><div style="line-height:1.45">${esc(n.text)}</div><div class="small muted" style="margin-top:2px">${UI.ago(n.time)}</div></div></div>`; }).join('') });
      const ranked = vs.filter((v) => v.revenueMtd > 0).slice().sort((a, b) => b.profitMtd - a.profitMtd);
      const pl = ranked.slice(0, 4).concat(ranked.slice(-3));
      const mx = Math.max(...pl.map((v) => Math.abs(v.profitMtd)), 1);
      const prof = UI.card({ title: 'Truck profitability', sub: 'Month to date · best and worst performers', actions: `<a class="btn sm ghost" href="#/finance">Full P&amp;L ${ic('arrowRight', 14)}</a>`, body: pl.map((v) => `<div class="hbar" style="grid-template-columns:96px minmax(0,1fr) 84px 52px;cursor:pointer" ${on(() => A.openVehicle(v.plate))}><span class="mono strong">${esc(v.plate)}</span><div class="track"><span style="width:${Math.max(3, (Math.abs(v.profitMtd) / mx) * 100)}%;background:${v.profitMtd < 0 ? 'var(--c5)' : v.profitMtd < 5000 ? 'var(--c2)' : 'var(--c1)'}"></span></div><span class="right num strong">${money(v.profitMtd)}</span><span class="right small strong ${v.profitMtd / (v.revenueMtd || 1) < 0.1 ? 'tx-red' : 'tx-green'}">${Math.round((v.profitMtd / (v.revenueMtd || 1)) * 100)}%</span></div>`).join('') });
      const conns = UI.card({ title: 'Data connections', sub: 'Integrations health', actions: `<a class="btn sm ghost" href="#/integrations">Manage ${ic('arrowRight', 14)}</a>`, body: d.integrations.slice(0, 6).map((i) => `<div class="list-row"><span class="int-logo" style="width:30px;height:30px;font-size:10px;border-radius:8px;background:${i.color}">${esc(i.logo)}</span><span class="grow strong">${esc(i.name)}</span><span class="small muted hide-sm">${esc(i.stat)}</span>${UI.badge(i.status)}</div>`).join('') });
      const quick = `<div class="row wrap" style="margin-bottom:18px;gap:8px">${[['New trip', 'route', A.newTrip], ['Issue LPO', 'fuel', A.issueLPO], ['Job card', 'wrench', A.newJob], ['Report breakdown', 'alert', A.breakdown], ['Raise invoice', 'receipt', A.newInvoice], ['Ask AI', 'sparkles', () => App.go('ai')]].map(([l, i, f]) => `<button class="chip" ${on(() => f())}>${ic(i, 14)}${l}</button>`).join('')}</div>`;
      return head + quick + (show('kpis') ? UI.kpis(kpis) : '') +
        (show('charts') ? `<div class="grid g-main-r" style="margin-bottom:16px">${fleetCard}${revCard}</div>` : '') +
        (show('ops') ? `<div class="grid g-main" style="margin-bottom:16px">${deadline}${feed}</div>` : '') +
        (show('profit') ? `<div class="grid g-main" style="margin-bottom:16px">${prof}${conns}</div>` : '') +
        (show('loaded') ? `<div class="grid g-2">${App.X.loadedByClient()}${App.X.gateCard(5)}</div>` : '');
    },
  };
  function customise() {
    const W = [['kpis', 'Key figures'], ['charts', 'Fleet status & revenue'], ['ops', 'Deadline watch & exceptions'], ['profit', 'Profitability & connections'], ['loaded', 'Loaded trucks by customer & yard gate']];
    const hidden = App.prefs.hiddenWidgets || [];
    UI.form({ title: 'Customise dashboard', icon: 'grid', sub: 'Choose which sections appear on your Command centre.', fields: W.map(([k, l]) => ({ name: k, type: 'checkbox', text: l, value: !hidden.includes(k), full: true })), submit: 'Save layout', onSubmit: (d) => { App.prefs.hiddenWidgets = W.map(([k]) => k).filter((k) => !d[k]); App.savePrefs(); App.render(); UI.toast('Dashboard layout saved'); } });
  }
  function onboarding() {
    const d = db();
    const steps = [
      ['Add your vehicles', 'Register trucks and trailers or import your fleet list from Excel.', d.vehicles.length > 0, () => A.newVehicle(), 'Add vehicle', () => A.importData()],
      ['Add your drivers', 'Driver profiles, licences and the FCL Driver app.', d.drivers.length > 0, () => A.newDriver(), 'Add driver'],
      ['Add customers', 'Customers, credit limits and the tracking portal.', d.customers.length > 0, () => A.newCustomer(), 'Add customer'],
      ['Connect GPS tracking', 'Live positions, odometer and fuel sensors from your provider.', d.integrations.some((i) => i.cat === 'Telematics' && i.status === 'Connected'), () => App.go('integrations'), 'Connect'],
      ['Connect Tally Prime', 'Two-way sync of invoices, payments and costs per truck.', d.integrations.some((i) => i.name === 'Tally Prime' && i.status === 'Connected'), () => App.go('integrations'), 'Connect'],
      ['Invite your team', 'Operations, workshop, accounts — each with the right access.', d.users.length > 1, () => A.inviteUser(), 'Invite'],
    ];
    const done = steps.filter((s) => s[2]).length;
    return `<div class="onboard" style="margin-bottom:18px">
      <div class="hero"><span class="ai-label" style="display:inline-flex;gap:7px;color:#FDBA74;font-size:12px;font-weight:700;letter-spacing:.05em;text-transform:uppercase">${ic('sparkles', 15)} Live workspace</span><h2 style="margin-top:10px">Welcome to FCL Fleet. Let's set up ${esc(d.company.name)}.</h2><p style="line-height:1.6">This is your clean production workspace — no sample data. Follow the steps to bring in your fleet.</p>
        <div class="row wrap" style="margin-top:18px"><button class="btn primary lg" ${on(() => A.newVehicle())}>${ic('plus', 16)}Add first vehicle</button><button class="btn lg" style="background:transparent;color:#fff;border-color:#475467" ${on(() => A.importData())}>${ic('upload', 16)}Import from Excel</button></div>
        <div style="margin-top:22px"><div class="row-between small" style="color:#C5CBD3"><span>Setup progress</span><span>${done} of ${steps.length} complete</span></div><div style="height:8px;background:#344054;border-radius:6px;margin-top:6px;overflow:hidden"><span style="display:block;height:100%;width:${(done / steps.length) * 100}%;background:linear-gradient(90deg,#FF8A2A,#E8590C)"></span></div></div></div>
      ${UI.card({ title: 'Getting started', sub: 'About 20 minutes to go live', body: `<div class="steps">${steps.map((s, i) => `<div class="step ${s[2] ? 'done' : ''}"><span class="step-n">${s[2] ? ic('check', 14) : i + 1}</span><div class="grow"><div class="strong">${s[0]}</div><div class="small muted">${s[1]}</div></div>${s[2] ? UI.badge('Done', 'green') : `<button class="btn sm" ${on(s[3])}>${s[4]}</button>`}</div>`).join('')}</div>` })}
    </div>` + UI.kpis([{ label: 'Active trips', value: '0', icon: 'route', tone: 'blue', sub: 'No trips yet' }, { label: 'Revenue (30 d)', value: '$0', icon: 'dollar', tone: 'green', sub: 'Connect Tally' }, { label: 'Fleet utilisation', value: '—', icon: 'gauge', tone: 'purple', sub: 'Add vehicles' }, { label: 'On-time delivery', value: '—', icon: 'clock', tone: 'amber', sub: 'No deliveries' }]) +
      `<div class="grid g-2">${UI.card({ title: 'Revenue vs expenditure', body: UI.empty({ icon: 'chart', title: 'Charts appear once data flows in', text: 'Revenue, costs and margin per truck are calculated from trips, LPOs, job cards and Tally.', sm: true }) })}${UI.card({ title: 'Exceptions feed', body: UI.empty({ icon: 'bell', title: 'No exceptions', text: 'Late trips, fuel discrepancies, expiring documents and overdue invoices will appear here.', sm: true }) })}</div>`;
  }

  /* ======================= LIVE TRACKING ======================= */
  const hash = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
  const mapTrucks = () => {
    const out = [];
    db().trips.forEach((t) => { if (ACTIVE.includes(t.status)) out.push({ plate: t.plate, x: t.x, y: t.y, status: t.status === 'In transit' ? (t.late > 0 ? 'Delayed' : 'Moving') : t.status, trip: t }); });
    db().vehicles.filter((v) => v.status === 'Breakdown').forEach((v) => { const h = hash(v.plate); const paths = Object.keys(DATA.PATHS); const p = DATA.pathPoint(paths[h % paths.length], ((h >> 4) % 90) / 100 + 0.05); out.push({ plate: v.plate, x: p[0], y: p[1], status: 'Breakdown' }); });
    return out;
  };
  const MC = { Moving: '#36BFFA', Delayed: '#FDB022', Loading: '#A6F4C5', 'At border': '#B692F6', Breakdown: '#F97066' };
  const mapSvg = () => {
    const C = DATA.CITIES; const f = ui().mapFilter || 'all'; const focus = ui().mapFocus;
    const vb = ui().mapVB || [0, 0, 1000, 580];
    const roads = Object.entries(DATA.PATHS).map(([, ids]) => ids.map((k, i) => (i ? 'L' : 'M') + C[k][1] + ' ' + C[k][2]).join(' '));
    const trucks = mapTrucks().filter((t) => f === 'all' || t.status === f || (f === 'Moving' && t.status === 'Delayed'));
    const borders = db().borders.length ? [['tun', 0], ['kas', 1], ['rus', 2]] : [];
    return `<svg id="mapsvg" viewBox="${vb.join(' ')}" role="img" aria-label="Corridor map with live truck positions" style="aspect-ratio:1000/580">
      <defs><radialGradient id="sea" cx="100%" cy="50%" r="40%"><stop offset="0" stop-color="#0B3A5B"/><stop offset="1" stop-color="#0E1419" stop-opacity="0"/></radialGradient><pattern id="gridp" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" fill="none" stroke="#18212B" stroke-width="1"/></pattern></defs>
      <rect x="-500" y="-500" width="2000" height="1600" fill="url(#gridp)"/><rect x="600" y="0" width="420" height="580" fill="url(#sea)"/>
      <g font-family="Inter,sans-serif" font-size="13" font-weight="800" fill="#263241" letter-spacing="6"><text x="640" y="250">TANZANIA</text><text x="150" y="505">ZAMBIA</text><text x="40" y="260">DR CONGO</text><text x="330" y="30">RWANDA</text><text x="760" y="40">KENYA</text><text x="960" y="420" transform="rotate(90 960 420)" fill="#1E3A52">INDIAN OCEAN</text></g>
      <g fill="none" stroke="#2A3542" stroke-width="1.2" stroke-dasharray="2 5"><path d="M330 340 Q 420 370 470 430 T 560 560"/><path d="M60 300 Q 150 360 230 380 T 300 330"/><path d="M360 30 Q 430 70 470 110"/><path d="M700 0 Q 760 70 850 120"/></g>
      <g fill="none" stroke-linecap="round" stroke-linejoin="round">${roads.map((d) => `<path d="${d}" stroke="#2C3846" stroke-width="9"/>`).join('')}${roads.map((d) => `<path d="${d}" stroke="#4A5868" stroke-width="1.4" stroke-dasharray="5 7"/>`).join('')}</g>
      <g font-family="Inter,sans-serif" font-size="12">${Object.entries(C).map(([k, c]) => { const big = ['dar', 'lus', 'lub', 'mwz', 'kgl', 'ndo'].includes(k); return `<circle cx="${c[1]}" cy="${c[2]}" r="${big ? 6 : 3.5}" fill="${k === 'dar' ? '#F76707' : big ? '#fff' : '#8C99A8'}"/>${ui().mapLabels === false ? '' : `<text x="${c[1] + 9}" y="${c[2] - 8}" fill="${big ? '#F2F4F7' : '#8C99A8'}" font-weight="${big ? 700 : 500}">${esc(c[0])}</text>`}`; }).join('')}</g>
      <g>${borders.map(([k, bi]) => { const c = C[k]; const b = db().borders[bi]; return `<g data-tip="${esc(b.name + ' border\n' + b.queue + ' FCL trucks waiting · avg ' + b.wait + ' h')}" style="cursor:help"><rect x="${c[1] - 10}" y="${c[2] - 10}" width="20" height="20" rx="5" fill="#B54708" stroke="#FDB022" stroke-width="2"/><text x="${c[1]}" y="${c[2] + 4}" text-anchor="middle" font-size="11" font-weight="800" fill="#fff" font-family="Inter">${b.queue}</text></g>`; }).join('')}</g>
      <g id="truck-layer">${trucks.map((t) => { const sel = focus === t.plate; return `${t.status === 'Breakdown' || sel ? `<circle cx="${t.x}" cy="${t.y}" r="7" fill="none" stroke="${MC[t.status]}" stroke-width="2" class="pulse"/>` : ''}<circle class="map-truck" data-plate="${esc(t.plate)}" cx="${t.x.toFixed(1)}" cy="${t.y.toFixed(1)}" r="${sel ? 8 : 4.6}" fill="${MC[t.status]}" stroke="#0E1419" stroke-width="1.5" data-tip="${esc(t.plate + ' · ' + t.status + (t.trip ? '\n' + t.trip.id + ' · ' + t.trip.route : ''))}"/>`; }).join('')}</g>
    </svg>`;
  };
  App.pages.tracking = {
    title: 'Live tracking',
    render() {
      const d = db();
      const head = UI.pageHead({ section: 'Overview', title: 'Live tracking', sub: 'Corridor view · GPS positions refresh every 30 seconds', actions: UI.btn('Geofences', { icon: 'layers', on: geofences }) + UI.btn('Route playback', { icon: 'play', on: () => playback() }) + UI.btn('Share live link', { icon: 'share', cls: 'primary', on: () => UI.form({ title: 'Share live tracking link', icon: 'share', fields: [{ name: 'who', label: 'Share with', type: 'select', options: d.customers.map((c) => c.name).concat(['Anyone with the link']) }, { name: 'scope', label: 'Show', type: 'select', options: ['Only their trucks', 'A single trip'] }, { name: 'exp', label: 'Link expires', type: 'select', options: ['When trip is delivered', 'In 24 hours', 'In 7 days'] }], submit: 'Create link', onSubmit: () => UI.toast('Share links come with the customer portal', 'The portal address is set up at go-live', 'info') }) }) });
      if (!d.vehicles.length) return head + UI.card({ body: UI.empty({ icon: 'map', title: 'No vehicles on the map yet', text: 'Add vehicles and connect your GPS provider to see live positions, border queues and alerts here.', actions: `<button class="btn primary" ${on(() => A.newVehicle())}>Add vehicle</button><a class="btn" href="#/integrations">Connect GPS</a>` }) });
      const trucks = mapTrucks(); const cnt = (s) => trucks.filter((t) => t.status === s).length;
      const f = ui().mapFilter || 'all';
      const list = trucks.filter((t) => f === 'all' || t.status === f || (f === 'Moving' && t.status === 'Delayed')).filter((t) => !ui().mapQ || t.plate.toLowerCase().includes(ui().mapQ.toLowerCase()) || (t.trip && t.trip.route.toLowerCase().includes(ui().mapQ.toLowerCase())));
      const focus = ui().mapFocus && trucks.find((t) => t.plate === ui().mapFocus);
      const zoom = (k) => { const vb = ui().mapVB || [0, 0, 1000, 580]; const cx = vb[0] + vb[2] / 2, cy = vb[1] + vb[3] / 2; const w = Math.max(250, Math.min(1000, vb[2] * k)), h = w * 0.58; ui().mapVB = [cx - w / 2, cy - h / 2, w, h]; App.render(); };
      return head + UI.kpis([
        { label: 'Moving now', value: num(cnt('Moving') + cnt('Delayed')), icon: 'navigation', tone: 'blue', sub: cnt('Delayed') + ' behind schedule' },
        { label: 'At border', value: num(cnt('At border')), icon: 'flag', tone: 'purple', sub: 'Tunduma worst · 16 h' },
        { label: 'Loading', value: num(cnt('Loading')), icon: 'package', tone: 'green' },
        { label: 'Breakdowns', value: num(cnt('Breakdown')), icon: 'alert', tone: 'red', sub: 'recovery dispatched' },
        { label: 'Geofence breaches today', value: '0', icon: 'pin', tone: 'amber' },
        { label: 'Overspeed events', value: '0', icon: 'gauge', tone: 'amber', sub: '> 80 km/h' },
      ]) + `<div class="grid" style="grid-template-columns:minmax(0,320px) minmax(0,1fr)">
        <section class="card" style="display:flex;flex-direction:column;max-height:720px">
          <div style="padding:14px;border-bottom:1px solid var(--border)" class="col gap-12"><div class="input-icon">${ic('search', 16)}<input id="map-q" class="input sm" placeholder="Find truck or route…" value="${esc(ui().mapQ || '')}" data-input="${UI.cb((el) => { ui().mapQ = el.value; App.render(); })}"></div>
          ${UI.chips([{ id: 'all', label: 'All' }, { id: 'Moving', label: 'Moving' }, { id: 'At border', label: 'Border' }, { id: 'Breakdown', label: 'Breakdown' }, { id: 'Loading', label: 'Loading' }], f, (x) => { ui().mapFilter = x; App.render(); })}</div>
          <div style="overflow-y:auto;flex:1">${list.slice(0, 80).map((t) => `<div class="list-row" style="padding:10px 14px;cursor:pointer;${ui().mapFocus === t.plate ? 'background:var(--brand-50)' : ''}" ${on(() => { ui().mapFocus = t.plate; App.render(); })}><span style="width:10px;height:10px;border-radius:50%;background:${MC[t.status]};flex:none"></span><div class="grow"><div class="row-between"><span class="mono strong">${esc(t.plate)}</span><span class="xs muted">${t.trip ? Math.round(t.trip.progress * 100) + '%' : ''}</span></div><div class="small muted" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${t.trip ? esc(t.trip.route) : 'Roadside breakdown'}</div></div></div>`).join('')}${list.length > 80 ? `<div class="small muted center" style="padding:12px">+ ${list.length - 80} more · refine your search</div>` : ''}${!list.length ? UI.empty({ icon: 'search', title: 'No trucks match', sm: true }) : ''}</div>
        </section>
        <section class="card" style="padding:12px">
          <div class="map-wrap" id="mapwrap">${mapSvg()}
            <div class="map-ctrl"><button title="Zoom in" ${on(() => zoom(0.7))}>${ic('plus', 16)}</button><button title="Zoom out" ${on(() => zoom(1.43))}>${ic('minus', 16)}</button><button title="Reset view" ${on(() => { ui().mapVB = null; ui().mapFocus = null; App.render(); })}>${ic('refresh', 15)}</button><button title="Layers" ${on((el) => UI.menu(el, [{ head: 'Layers' }, { label: 'City labels', icon: 'pin', check: ui().mapLabels !== false, on: () => { ui().mapLabels = ui().mapLabels === false; App.render(); } }, { label: 'Border queues', icon: 'flag', check: true, on: () => UI.toast('Border layer', 'Always on in corridor view', 'info') }, { label: 'Satellite imagery', icon: 'globe', on: () => UI.toast('Satellite layer', 'Requires map tiles key — enabled in production', 'info') }]))}>${ic('layers', 15)}</button><button title="Fullscreen" ${on(() => { const m = document.getElementById('mapwrap'); if (m.requestFullscreen) m.requestFullscreen(); })}>${ic('maximize', 15)}</button></div>
            <div class="map-legend">${Object.entries(MC).map(([k, c]) => `<span><i style="background:${c}"></i>${k}</span>`).join('')}</div>
            ${focus ? (() => { const vb = ui().mapVB || [0, 0, 1000, 580]; const px = ((focus.x - vb[0]) / vb[2]) * 100, py = ((focus.y - vb[1]) / vb[3]) * 100; const t = focus.trip; return `<div class="map-pop" style="left:${px}%;top:${py}%"><div class="row-between"><span class="mono strong">${esc(focus.plate)}</span><button class="icon-btn" style="width:24px;height:24px" ${on(() => { ui().mapFocus = null; App.render(); })}>${ic('x', 14)}</button></div>${t ? `<div class="small muted">${esc(t.id)} · ${esc(t.driver)}</div><div class="small" style="margin:6px 0">${esc(t.route)}</div><div class="row" style="margin-bottom:8px">${UI.badge(t.status)}${A.forecast(t)}</div>${UI.progress(t.progress * 100)}<div class="row" style="margin-top:10px;gap:6px"><button class="btn xs primary" ${on(() => A.openTrip(t.id))}>Trip ticket</button><button class="btn xs" ${on(() => A.messageDriver(t.driver, t.id))}>Message</button><button class="btn xs" ${on(() => A.openVehicle(focus.plate))}>Truck</button></div>` : `<div class="small tx-red strong" style="margin:6px 0">Breakdown · recovery dispatched</div><div class="row" style="gap:6px"><button class="btn xs primary" ${on(() => App.go('workshop'))}>Job card</button><button class="btn xs" ${on(() => A.openVehicle(focus.plate))}>Truck</button></div>`}</div>`; })() : ''}
          </div>
        </section></div>` + (d.dailyAlerts ? dailyAlerts(d) : '');
    },
    after() {
      clearInterval(App.ui.mapTimer);
      const svg = document.getElementById('mapsvg'); if (!svg) return;
      svg.addEventListener('click', (e) => { const c = e.target.closest('.map-truck'); if (c) { ui().mapFocus = c.dataset.plate; App.render(); } });
      // gently animate moving trucks along their corridors
      App.ui.mapTimer = setInterval(() => {
        if (App.route !== 'tracking' || ui().mapFocus || App.isFcl()) { if (App.isFcl()) clearInterval(App.ui.mapTimer); return; }
        db().trips.forEach((t) => {
          if (t.status !== 'In transit' || !t.path || !DATA.PATHS[t.path]) return;
          t.progress = Math.min(0.97, t.progress + 0.0009 + (hash(t.id) % 5) * 0.0002);
          const p = DATA.pathPoint(t.path, t.progress); t.x = p[0]; t.y = p[1];
          const el = document.querySelector(`.map-truck[data-plate="${CSS.escape(t.plate)}"]`); if (el) { el.setAttribute('cx', p[0].toFixed(1)); el.setAttribute('cy', p[1].toFixed(1)); }
        });
      }, 1200);
    },
  };
  function dailyAlerts(d) {
    const a = d.dailyAlerts; const day = ui().alertDay || new Date().toISOString().slice(0, 10); const k = day === new Date().toISOString().slice(0, 10) ? 1 : 0.6 + (hash(day) % 7) / 10;
    const items = [['Overspeed (> 80 km/h)', a.overspeed, 'gauge', 'red'], ['Stationary > 2 h', a.stationary, 'clock', 'amber'], ['Geofence enter / exit', a.geofence, 'pin', 'blue'], ['Route deviation', a.deviation, 'route', 'red'], ['Tyre change reported', a.tyre, 'tyre', 'amber'], ['Checkpoint passed late', a.checkpoint, 'flag', 'purple'], ['Transit overstay', a.overstay, 'alert', 'red']];
    return `<div class="grid g-3" style="margin-top:16px">${UI.card({ title: 'Fleet daily alerts', sub: 'GPS events for the selected day', actions: `<input type="date" class="input sm" style="width:150px" value="${day}" data-change="${UI.cb((el) => { ui().alertDay = el.value; App.render(); })}">`, body: items.map(([l, n, i, t]) => `<div class="list-row"><span class="kpi-ic tone-${t}" style="width:28px;height:28px">${ic(i, 14)}</span><span class="grow">${l}</span><span class="strong num">${Math.round(n * k)}</span></div>`).join('') })}${UI.card({ title: 'Route deviations', sub: 'Trucks that left their route corridor', body: a.deviations.map((x) => `<div class="list-row" style="align-items:flex-start;cursor:pointer" ${on(() => { ui().mapFocus = x.plate; App.render(); window.scrollTo(0, 0); })}><span class="kpi-ic tone-red" style="width:28px;height:28px">${ic('route', 13)}</span><div class="grow"><div><span class="mono strong">${esc(x.plate)}</span> <span class="small muted">· ${esc((DATA.ROUTES.find((r) => r.id === x.route) || {}).name || x.route)}</span></div><div class="small">${esc(x.text)}</div><div class="xs muted">${UI.ago(x.time)}</div></div></div>`).join('') })}${App.X.gateCard(5)}</div>`;
  }
  function geofences() {
    UI.modal({ title: 'Geofences', size: 'lg', sub: 'Alerts fire on WhatsApp when a truck enters, leaves or stops in a zone.', body: UI.table({ id: 'geof', exportable: false, rows: [['Approved stop · Makambako truck park', 'Stop zone', 'Stops allowed 8 h', 3], ['Tunduma border yard', 'Border', 'Queue tracking', 9], ['Kasumbalesa border', 'Border', 'Queue tracking', 6], ['Dar es Salaam port gate', 'Loading', 'Arrival / departure', 14], ['Mikumi National Park', 'Speed zone', 'Max 50 km/h', 2], ['No-stop: Iringa escarpment', 'No-stop', 'Alert after 15 min', 1]].map((g, i) => ({ id: i, name: g[0], type: g[1], rule: g[2], inside: 0 })), columns: [{ key: 'name', label: 'Zone', render: (g) => `<span class="strong">${esc(g.name)}</span>` }, { key: 'type', label: 'Type', render: (g) => UI.badge(g.type, 'gray', true) }, { key: 'rule', label: 'Rule' }, { key: 'inside', label: 'Trucks inside', align: 'right' }], rowMenu: (g) => [{ label: 'Edit zone', icon: 'edit', on: () => UI.toast('Zone editor', 'Draw on map in production build', 'info') }, { label: 'Delete', icon: 'trash', danger: true, on: () => UI.toast('Zone deleted', g.name, 'warn') }] }), foot: `<button class="btn" data-close>Close</button><button class="btn primary" ${on(() => UI.form({ title: 'New geofence', icon: 'pin', fields: [{ name: 'name', label: 'Zone name', required: true }, { name: 'type', label: 'Type', type: 'select', options: ['Stop zone', 'No-stop', 'Speed zone', 'Border', 'Loading'] }, { name: 'radius', label: 'Radius (m)', type: 'number', value: 500 }, { name: 'alert', label: 'Alert', type: 'select', options: ['On enter', 'On exit', 'Stopped longer than 15 min', 'Speed above limit'] }], submit: 'Create zone', onSubmit: (d) => UI.toast('Geofence created', d.name) }))}>${ic('plus', 15)}New geofence</button>` });
  }
  function playback() {
    UI.form({ title: 'Route playback', icon: 'play', fields: [{ name: 'plate', label: 'Truck', type: 'select', options: db().vehicles.slice(0, 300).map((v) => v.plate), required: true }, { name: 'from', label: 'From', type: 'datetime-local' }, { name: 'to', label: 'To', type: 'datetime-local' }, { name: 'speed', label: 'Playback speed', type: 'select', options: ['10×', '30×', '60×'] }], submit: 'Play', onSubmit: (d) => { ui().mapFocus = d.plate; App.render(); UI.toast('Playing route', d.plate + ' · stops and speed events shown on map', 'info'); } });
  }

  /* ======================= TRIPS ======================= */
  App.pages.trips = {
    title: 'Trips & dispatch',
    render() {
      const d = db(); const all = d.trips;
      const tab = ui().tripTab || 'active'; const view = ui().tripView || 'table';
      const active = all.filter((t) => ACTIVE.includes(t.status));
      const head = UI.pageHead({ section: 'Operations', title: 'Trips & dispatch', sub: num(active.length) + ' active trips · ' + all.filter((t) => t.status === 'Scheduled').length + ' scheduled', actions: UI.seg([{ id: 'table', label: 'Table' }, { id: 'board', label: 'Board' }], view, (v) => { ui().tripView = v; App.render(); }) + UI.btn('Export trip report', { icon: 'download', on: () => { UI.download('trip-report.csv', UI.csv(all, [{ key: 'id', label: 'Ticket' }, { key: 'plate', label: 'Truck' }, { key: 'driver', label: 'Driver' }, { key: 'customer', label: 'Customer' }, { key: 'route', label: 'Route' }, { key: 'status', label: 'Status' }, { key: 'deadline', label: 'Deadline' }, { key: 'late', label: 'Late (h)' }, { key: 'revenue', label: 'Revenue' }])); UI.toast('Trip report downloaded', all.length + ' trips'); } }) + UI.btn('New trip ticket', { icon: 'plus', cls: 'primary', on: () => A.newTrip() }) });
      if (!all.length) return head + UI.card({ body: UI.empty({ icon: 'route', title: 'No trips yet', text: 'Create a digital trip ticket to dispatch a truck. Drivers get instructions and their fuel LPO on WhatsApp.', actions: `<button class="btn primary" ${on(() => A.newTrip())}>${ic('plus', 15)}New trip ticket</button>` }) });
      const late = active.filter((t) => t.late > 0);
      const delivered = all.filter((t) => ['Delivered', 'Invoiced'].includes(t.status));
      const kpis = UI.kpis([
        { label: 'Active trips', value: num(active.length), icon: 'route', tone: 'blue', sub: num(active.filter((t) => t.status === 'In transit').length) + ' in transit' },
        { label: 'At border', value: active.filter((t) => t.status === 'At border').length, icon: 'flag', tone: 'purple' },
        { label: 'Forecast late', value: late.length, icon: 'clock', tone: 'red', sub: late.filter((t) => t.late >= 6).length + ' by 6 h+', action: on(() => { ui().tripTab = 'active'; UI.tableState.trips = Object.assign(UI.tableState.trips || { q: '', page: 1, sel: new Set() }, { filter: 'late' }); App.render(); }) },
        { label: 'On-time (delivered)', value: delivered.length ? Math.round((delivered.filter((t) => t.late <= 0).length / delivered.length) * 100) + '%' : '—', icon: 'checkCircle', tone: 'green' },
        { label: 'Revenue in transit', value: money(active.reduce((a, t) => a + t.revenue, 0), 'k'), icon: 'dollar', tone: 'brand' },
      ]);
      const sug = '';
      const tabs = UI.tabs([{ id: 'transit', label: 'Transit report', count: active.length, icon: 'navigation' }, { id: 'active', label: 'Active', count: active.length }, { id: 'scheduled', label: 'Scheduled', count: all.filter((t) => t.status === 'Scheduled').length }, { id: 'done', label: 'Delivered', count: delivered.length }, { id: 'all', label: 'All trips', count: all.length }], tab, (x) => { ui().tripTab = x; App.render(); });
      const rows = tab === 'active' ? active.slice().sort((a, b) => b.late - a.late) : tab === 'scheduled' ? all.filter((t) => t.status === 'Scheduled') : tab === 'done' ? delivered : all;
      if (tab === 'transit' && view !== 'board') return head + kpis + sug + tabs + App.X.transit();
      if (view === 'board') {
        const cols = ['Scheduled', 'Loading', 'In transit', 'At border', 'Delivered'];
        return head + kpis + sug + `<div class="kanban">${cols.map((c) => { const items = all.filter((t) => t.status === c || (c === 'Delivered' && t.status === 'Invoiced')); return `<div class="k-col"><div class="k-col-head"><span>${c}</span><span class="badge gray nodot">${items.length}</span></div>${items.slice(0, 7).map((t) => `<div class="k-card" ${on(() => A.openTrip(t.id))}><div class="row-between"><span class="mono strong">${t.id}</span>${A.forecast(t)}</div><div class="strong">${esc(t.route)}</div><div class="small muted">${esc(t.plate)} · ${esc(t.driver || 'No driver')}</div>${c !== 'Scheduled' && c !== 'Delivered' ? UI.progress(t.progress * 100) : ''}</div>`).join('')}${items.length > 7 ? `<button class="btn sm ghost" ${on(() => { ui().tripView = 'table'; App.render(); })}>+ ${items.length - 7} more</button>` : ''}</div>`; }).join('')}</div>`;
      }
      return head + kpis + sug + tabs + UI.tableCard({
        id: 'trips', rows, pageSize: 12, search: ['id', 'plate', 'driver', 'customer', 'route', 'cargo'], searchPlaceholder: 'Search ticket, truck, driver, customer…', onRow: (t) => A.openTrip(t.id), bulk: [{ label: 'Send WhatsApp update', icon: 'message', on: (ids) => UI.toast('Update sent to ' + ids.length + ' drivers', 'WhatsApp broadcast') }, { label: 'Share with customers', icon: 'share', on: (ids) => UI.toast('Tracking links sent', ids.length + ' trips') }],
        filter: tab === 'active' ? { options: [{ id: 'all', label: 'All' }, { id: 'late', label: 'Late' }, { id: 'border', label: 'At border' }, { id: 'ontime', label: 'On time' }], fn: (t, f) => (f === 'late' ? t.late > 0 : f === 'border' ? t.status === 'At border' : t.late <= 0) } : null,
        columns: [
          { key: 'id', label: 'Ticket', render: (t) => `<div class="mono strong">${t.id}</div><div class="cell-sub">${UI.date(t.created)}</div>` },
          { key: 'plate', label: 'Truck · driver', render: (t) => `<div class="mono strong">${esc(t.plate)}</div><div class="cell-sub">${esc(t.driver || '—')}</div>` },
          { key: 'customer', label: 'Customer · cargo', render: (t) => `<div class="cell-main">${esc(t.customer)}</div><div class="cell-sub">${esc(t.cargo)}</div>` },
          { key: 'route', label: 'Route' },
          { key: 'progress', label: 'Progress', sortVal: (t) => t.progress, render: (t) => `<div class="row" style="min-width:110px">${UI.progress(t.progress * 100)}<span class="small muted num">${Math.round(t.progress * 100)}%</span></div>` },
          { key: 'deadline', label: 'Deadline', render: (t) => `<span class="nowrap">${UI.date(t.deadline, true)}</span>` },
          { key: 'late', label: 'Forecast', render: A.forecast, sortVal: (t) => t.late },
          { key: 'status', label: 'Status', render: (t) => UI.badge(t.status) },
        ],
        rowMenu: (t) => [{ label: 'Open trip ticket', icon: 'eye', on: () => A.openTrip(t.id) }, { label: 'Show on map', icon: 'map', on: () => { ui().mapFocus = t.plate; App.go('tracking'); } }, { label: 'Message driver', icon: 'message', on: () => A.messageDriver(t.driver, t.id) }, { label: 'Issue fuel LPO', icon: 'fuel', on: () => A.issueLPO({ plate: t.plate, trip: t.id }) }, { label: 'Edit trip', icon: 'edit', on: () => A.editTrip(t) }, '-', { label: 'Raise invoice', icon: 'receipt', on: () => A.invoiceForTrip(t) }],
      });
    },
  };

  /* ======================= FLEET ======================= */
  const TRAILER_T = ['Flatbed 3-axle', 'Skeletal 40 ft', 'Side-tipper', 'Tanker 36,000 L', 'Drop-side', 'Low-bed'];
  App.pages.fleet = {
    title: 'Fleet',
    render() {
      const d = db(); const vs = App.byBranch(d.vehicles); const tab = ui().fleetTab || 'trucks';
      const head = UI.pageHead({ section: 'Operations', title: 'Fleet', sub: num(vs.length) + ' trucks · ' + num(vs.filter((v) => v.trailer).length) + ' trailers' + (App.prefs.branch !== 'All branches' ? ' · ' + App.prefs.branch : ''), actions: UI.btn('Import', { icon: 'upload', on: () => A.importData() }) + UI.btn('Service plans', { icon: 'calendar', on: () => App.go('workshop') }) + UI.btn('Add vehicle', { icon: 'plus', cls: 'primary', on: () => A.newVehicle() }) });
      if (!vs.length) return head + UI.card({ body: UI.empty({ icon: 'truck', title: 'Your fleet register is empty', text: 'Add trucks and trailers one by one, or import your existing list from Excel in a minute.', actions: `<button class="btn primary" ${on(() => A.newVehicle())}>${ic('plus', 15)}Add vehicle</button><button class="btn" ${on(() => A.importData())}>${ic('upload', 15)}Import from Excel</button>` }) });
      const c = (s) => vs.filter((v) => v.status === s).length;
      const busy = c('On trip') + c('Loading') + c('At border');
      const kpis = UI.kpis([
        { label: 'Total trucks', value: num(vs.length), icon: 'truck', tone: 'brand', sub: (() => { const ys = vs.filter((v) => v.year > 1980); return ys.length ? 'avg age ' + (new Date().getFullYear() - Math.round(ys.reduce((a, v) => a + v.year, 0) / ys.length)) + ' yrs' : 'model year not on file'; })() },
        { label: 'Utilisation', value: Math.round((busy / vs.length) * 100) + '%', icon: 'gauge', tone: 'purple', sub: num(busy) + ' working now' },
        { label: 'Off the road', value: c('Workshop') + c('Breakdown'), icon: 'wrench', tone: 'amber', sub: c('Breakdown') + ' breakdowns' },
        { label: 'Idle', value: c('Idle'), icon: 'clock', tone: 'gray', sub: 'ready for dispatch' },
        { label: 'Docs expiring / expired', value: vs.filter((v) => v.docs !== 'Valid').length, icon: 'shield', tone: 'red', action: on(() => App.go('compliance')) },
        { label: 'GPS online', value: num(vs.filter((v) => v.gps === 'Online').length), icon: 'navigation', tone: 'green', sub: vs.filter((v) => v.gps !== 'Online').length + ' offline' },
      ]);
      const models = {}; vs.forEach((v) => (models[v.model] = (models[v.model] || 0) + 1));
      const top = `<div class="grid g-2" style="margin-bottom:16px">${UI.card({ title: 'Fleet by model', sub: 'Count and fuel economy vs norm', body: UI.hbars(DATA.MODELS.map((m) => ({ label: m.name, value: models[m.name] || 0, text: (models[m.name] || 0) + ' · ' + m.actual + ' km/L', color: m.actual >= m.norm ? 'var(--c1)' : 'var(--c2)' })), { cols: 'minmax(110px,150px) minmax(0,1fr) 110px' }) })}${UI.card({ title: 'Fleet by status', body: UI.donut({ size: 150, center: Math.round((busy / vs.length) * 100) + '%', centerSub: 'utilised', segments: Object.keys(STATUS_C).map((s) => ({ label: s, value: c(s), color: STATUS_C[s], on: () => { UI.tableState.fleet = Object.assign(UI.tableState.fleet || { q: '', page: 1, sel: new Set() }, { filter: s, page: 1 }); ui().fleetTab = 'trucks'; App.render(); } })) }) })}</div>`;
      const tabs = UI.tabs([{ id: 'trucks', label: 'Trucks', count: vs.length, icon: 'truck' }, { id: 'trailers', label: 'Trailers', count: vs.filter((v) => v.trailer).length, icon: 'package' }], tab, (x) => { ui().fleetTab = x; App.render(); });
      if (tab === 'trailers') {
        const tr = vs.filter((v) => v.trailer).map((v) => ({ id: v.trailer, plate: v.trailer, type: TRAILER_T[hash(v.trailer) % TRAILER_T.length], linked: v.plate, status: v.status === 'Workshop' || v.status === 'Breakdown' ? 'Idle' : v.status, axles: 3, branch: v.branch, inspection: DATA.rel((hash(v.trailer) % 300) + 20) }));
        return head + kpis + tabs + UI.tableCard({ id: 'trailers', rows: tr, pageSize: 12, search: ['plate', 'type', 'linked'], columns: [{ key: 'plate', label: 'Trailer', render: (t) => `<span class="mono strong">${esc(t.plate)}</span>` }, { key: 'type', label: 'Type' }, { key: 'linked', label: 'Coupled to', render: (t) => `<a href="#" class="mono" ${on((el, e) => { e.preventDefault(); A.openVehicle(t.linked); })}>${esc(t.linked)}</a>` }, { key: 'axles', label: 'Axles', align: 'right' }, { key: 'branch', label: 'Branch' }, { key: 'inspection', label: 'Next inspection', render: (t) => UI.date(t.inspection) }, { key: 'status', label: 'Status', render: (t) => UI.badge(t.status) }], rowMenu: (t) => [{ label: 'Open coupled truck', icon: 'truck', on: () => A.openVehicle(t.linked) }, { label: 'Uncouple / swap', icon: 'refresh', on: () => UI.toast('Trailer swap', 'Select the new truck on the next screen in production', 'info') }, { label: 'Upload document', icon: 'upload', on: () => A.uploadDoc({ owner: t.plate }) }] });
      }
      return head + kpis + top + tabs + UI.tableCard({
        id: 'fleet', rows: vs, pageSize: 12, search: ['plate', 'model', 'trailer', 'branch', 'supervisor', (v) => (App.driver(v.driverId) || {}).name], searchPlaceholder: 'Search plate, model, driver…', onRow: (v) => A.openVehicle(v.plate),
        filter: { options: [{ id: 'all', label: 'All' }].concat(Object.keys(STATUS_C).map((s) => ({ id: s, label: s }))), fn: (v, f) => v.status === f },
        bulk: [{ label: 'Assign supervisor', icon: 'users', on: (ids) => A.assignSupervisor(vs.filter((v) => ids.includes(v.id)).map((v) => v.plate)) }, { label: 'Move to branch', icon: 'building', on: (ids) => UI.toast(ids.length + ' vehicles moved', 'Branch updated', 'info') }, { label: 'Schedule service', icon: 'calendar', on: (ids) => UI.toast('Service booked for ' + ids.length + ' trucks', 'Workshop notified') }, { label: 'Send to drivers', icon: 'message', on: (ids) => UI.toast('Message sent', ids.length + ' drivers on WhatsApp') }],
        columns: [
          { key: 'plate', label: 'Truck', render: (v) => `<div class="mono strong">${esc(v.plate)}</div><div class="cell-sub">${esc(v.model)} · ${v.year}</div>` },
          { key: 'status', label: 'Status', render: (v) => UI.badge(v.status) },
          { key: 'driverId', label: 'Driver', render: (v) => { const dr = App.driver(v.driverId); return dr ? `<div class="cell-main">${esc(dr.name)}</div><div class="cell-sub">${dr.id}</div>` : '<span class="faint">—</span>'; } },
          { key: 'supervisor', label: 'Supervisor', render: (v) => (v.supervisor ? `<span class="small">${esc(v.supervisor)}</span>` : '<span class="faint">—</span>') },
          { key: 'branch', label: 'Branch', render: (v) => `<span class="small">${esc(v.branch.replace(' (HQ)', ''))}</span>` },
          { key: 'odometer', label: 'Odometer', align: 'right', render: (v) => num(v.odometer) + ' km' },
          { key: 'nextService', label: 'Next service', align: 'right', render: (v) => (v.status === 'Workshop' ? '<span class="tx-amber strong">In workshop</span>' : `<span class="${v.nextService < 1000 ? 'tx-red strong' : ''}">${num(v.nextService)} km</span>`) },
          { key: 'kpl', label: 'km/L', align: 'right' },
          { key: 'profitMtd', label: 'Profit MTD', align: 'right', render: (v) => `<span class="${v.profitMtd < 0 ? 'tx-red' : ''} strong">${money(v.profitMtd)}</span>` },
          { key: 'docs', label: 'Docs', render: (v) => UI.badge(v.docs === 'Valid' ? 'Valid' : v.docs, v.docs === 'Valid' ? 'green' : v.docs === 'Expired' ? 'red' : 'amber') },
          { key: 'gps', label: 'GPS', render: (v) => `<span data-tip="Last ping ${UI.ago(v.lastPing)}">${UI.badge(v.gps)}</span>` },
        ],
        rowMenu: (v) => [{ label: 'Open truck file', icon: 'eye', on: () => A.openVehicle(v.plate) }, { label: 'Assign trip', icon: 'route', on: () => A.newTrip({ plate: v.plate }) }, { label: 'New job card', icon: 'wrench', on: () => A.newJob({ plate: v.plate }) }, { label: 'Issue LPO', icon: 'fuel', on: () => A.issueLPO({ plate: v.plate }) }, { label: 'Assign supervisor', icon: 'users', on: () => A.assignSupervisor([v.plate]) }, { label: 'Edit', icon: 'edit', on: () => A.editVehicle(v) }],
      });
    },
  };

  /* ======================= DRIVERS ======================= */
  App.pages.drivers = {
    title: 'Drivers',
    render() {
      const d = db(); const ds = App.byBranch(d.drivers); const tab = ui().drvTab || 'roster';
      const head = UI.pageHead({ section: 'Operations', title: 'Drivers', sub: 'Roster, settlements, safety and the FCL Driver app', actions: UI.btn('Broadcast', { icon: 'message', on: () => UI.form({ title: 'WhatsApp broadcast to drivers', icon: 'message', fields: [{ name: 'to', label: 'Send to', type: 'select', options: ['All drivers on trip', 'All available drivers', 'Drivers at Tunduma border', 'All drivers'] }, { name: 'msg', label: 'Message', type: 'textarea', full: true, required: true, value: 'Reminder: rest stops are mandatory after 4.5 h of driving. Drive safe — FCL Operations' }], submit: 'Send broadcast', onSubmit: (x) => UI.toast('Broadcast sent', x.to + ' · WhatsApp') }) }) + UI.btn('Issue advance', { icon: 'dollar', on: () => A.issueAdvance() }) + UI.btn('Add driver', { icon: 'plus', cls: 'primary', on: () => A.newDriver() }) });
      if (!ds.length) return head + UI.card({ body: UI.empty({ icon: 'users', title: 'No drivers yet', text: 'Add drivers to assign trips, track licences and send instructions through the FCL Driver app.', actions: `<button class="btn primary" ${on(() => A.newDriver())}>${ic('plus', 15)}Add driver</button><button class="btn" ${on(() => A.importData())}>Import from Excel</button>` }) });
      const exp30 = ds.filter((x) => UI.daysFrom(x.licExpiry) <= 30);
      const kpis = UI.kpis([
        { label: 'Drivers on payroll', value: num(ds.length), icon: 'users', tone: 'brand' },
        { label: 'On trip now', value: num(ds.filter((x) => x.status === 'On trip').length), icon: 'route', tone: 'blue', sub: Math.round((ds.filter((x) => x.status === 'On trip').length / ds.length) * 100) + '% of drivers' },
        { label: 'Available', value: num(ds.filter((x) => x.status === 'Available').length), icon: 'checkCircle', tone: 'green', sub: 'rested & ready' },
        { label: 'Avg safety score', value: Math.round(ds.reduce((a, x) => a + x.score, 0) / ds.length), delta: null, unit: '', icon: 'shield', tone: 'purple' },
        { label: 'Licences expiring (30 d)', value: exp30.length, icon: 'alert', tone: 'red', sub: exp30.filter((x) => UI.daysFrom(x.licExpiry) <= 7).length + ' within 7 days' },
        { label: 'Advances outstanding', value: money(ds.reduce((a, x) => a + x.advance, 0), 'k'), icon: 'dollar', tone: 'amber', sub: d.settlements.filter((s) => s.status !== 'Paid').length + ' trips unsettled' },
      ]);
      const tabs = UI.tabs([{ id: 'roster', label: 'Roster', count: ds.length }, { id: 'settle', label: 'Advances & settlements', count: d.settlements.length }, { id: 'safety', label: 'Safety' }, { id: 'app', label: 'Driver app' }], tab, (x) => { ui().drvTab = x; App.render(); });
      let body = '';
      if (tab === 'roster') body = UI.tableCard({ id: 'drivers', rows: ds, pageSize: 12, search: ['name', 'id', 'plate', 'licNo', 'phone'], searchPlaceholder: 'Search name, ID, truck…', onRow: (x) => A.openDriver(x.id),
        filter: { options: [{ id: 'all', label: 'All' }, { id: 'On trip', label: 'On trip' }, { id: 'Available', label: 'Available' }, { id: 'Resting', label: 'Resting' }, { id: 'On leave', label: 'On leave' }], fn: (x, f) => x.status === f },
        bulk: [{ label: 'Send WhatsApp', icon: 'message', on: (ids) => UI.toast('Message sent to ' + ids.length + ' drivers') }, { label: 'Book safety session', icon: 'calendar', on: (ids) => UI.toast('Session booked', ids.length + ' drivers invited for Monday 08:00') }],
        columns: [
          { key: 'name', label: 'Driver', render: (x) => UI.person(x.name, x.id + ' · ' + x.phone) },
          { key: 'licExpiry', label: 'Licence', render: (x) => { const dl = UI.daysFrom(x.licExpiry); return `<div>${esc(x.licClass)}</div><div class="cell-sub ${dl <= 7 ? 'tx-red strong' : dl <= 30 ? 'tx-amber strong' : ''}">expires ${UI.date(x.licExpiry)}</div>`; } },
          { key: 'plate', label: 'Truck', render: (x) => (x.plate ? `<span class="mono">${esc(x.plate)}</span>` : '<span class="faint">—</span>') },
          { key: 'status', label: 'Status', render: (x) => UI.badge(x.status) },
          { key: 'score', label: 'Safety', align: 'right', render: (x) => UI.score(x.score) },
          { key: 'ontime', label: 'On-time', align: 'right', render: (x) => Math.round(x.ontime * 100) + '%' },
          { key: 'trips30', label: 'Trips (30 d)', align: 'right' },
          { key: 'rest', label: 'Since rest', align: 'right', sortVal: (x) => x.rest || 0, render: (x) => (x.rest != null ? `<span class="${x.rest >= 9 ? 'tx-red strong' : ''}">${x.rest} h</span>` : '<span class="muted">Rested</span>') },
        ],
        rowMenu: (x) => [{ label: 'Open profile', icon: 'eye', on: () => A.openDriver(x.id) }, { label: 'Message', icon: 'message', on: () => A.messageDriver(x.name, x.id) }, { label: 'Issue advance', icon: 'dollar', on: () => A.issueAdvance({ driver: x.id }) }, { label: 'Upload document', icon: 'upload', on: () => A.uploadDoc({ owner: x.id + ' ' + x.name }) }] });
      if (tab === 'settle') body = UI.tableCard({ id: 'settle', title: 'Advances & trip settlements', sub: 'Posts to payroll and Tally on approval', rows: d.settlements, pageSize: 10, search: ['trip', 'driver'], empty: { icon: 'dollar', title: 'No settlements yet', text: 'Completed trips with advances appear here for approval.' },
        columns: [{ key: 'trip', label: 'Trip · driver', render: (s) => `<div class="mono strong">${s.trip}</div><div class="cell-sub">${esc(s.driver)}</div>` }, { key: 'advance', label: 'Advance', align: 'right', render: (s) => money(s.advance) }, { key: 'allowance', label: 'Allowance', align: 'right', render: (s) => money(s.allowance) }, { key: 'expenses', label: 'Expenses claimed', align: 'right', render: (s) => money(s.expenses) }, { key: 'receipts', label: 'Receipts', align: 'right', render: (s) => s.receipts + ' photos' }, { key: 'bal', label: 'Balance', align: 'right', sortVal: (s) => s.advance + s.allowance - s.expenses, render: (s) => { const b = s.advance + s.allowance - s.expenses; return b >= 0 ? `<span class="tx-amber strong">Driver owes ${money(b)}</span>` : `<span class="tx-green strong">Pay driver ${money(-b)}</span>`; } }, { key: 'status', label: 'Status', render: (s) => UI.badge(s.status) }, { key: 'act', label: '', sort: false, render: (s) => (s.status === 'Awaiting approval' || s.status.startsWith('Query') ? `<button class="btn xs primary" ${on(() => { s.status = 'Approved'; App.log('Approved settlement', s.trip); App.commit('Settlement approved', s.trip + ' · posted to payroll and Tally'); })}>Approve</button>` : s.status === 'Approved' ? `<button class="btn xs" ${on(() => { s.status = 'Paid'; App.log('Paid settlement', s.trip); App.commit('Settlement paid', 'via M-Pesa to ' + s.driver); })}>Pay</button>` : '') }],
        rowMenu: (s) => [{ label: 'View receipts', icon: 'camera', on: () => UI.modal({ title: 'Receipts · ' + s.trip, body: `<div class="grid g-3">${Array.from({ length: Math.min(6, s.receipts) }, (_, i) => `<div style="aspect-ratio:3/4;border-radius:10px;background:var(--surface-3);display:grid;place-items:center;color:var(--muted)">${ic('receipt', 28)}<span class="small">Receipt ${i + 1}</span></div>`).join('')}</div>` }) }, { label: 'Query driver', icon: 'message', on: () => { s.status = 'Query: receipts missing'; App.commit('Query sent to ' + s.driver, 'WhatsApp'); } }] });
      if (tab === 'safety') {

        const worst = ds.slice().sort((a, b) => a.score - b.score).slice(0, 6); const best = ds.slice().sort((a, b) => b.score - a.score).slice(0, 6);
        const lb = (list) => list.map((x, i) => `<div class="list-row" style="cursor:pointer" ${on(() => A.openDriver(x.id))}><span class="muted num" style="width:18px">${i + 1}</span>${UI.person(x.name, x.id)}<span class="grow"></span><span class="small muted">${x.harsh} harsh</span>${UI.score(x.score)}</div>`).join('');
        body = `<div class="grid g-3">${UI.card({ title: 'Safety events · this week', body: UI.empty({ icon: 'shield', title: 'No events yet', sm: true }) })}${UI.card({ title: 'Top drivers', sub: 'Highest safety score', body: lb(best) })}${UI.card({ title: 'Needs coaching', sub: 'Lowest safety score', actions: `<button class="btn sm" ${on(() => UI.toast('Coaching booked', '6 drivers invited for Monday 08:00'))}>Book all</button>`, body: lb(worst) })}</div>`;
      }
      if (tab === 'app') body = `<div class="grid g-2">${UI.card({ title: 'FCL Driver app', sub: 'Android · works offline · Kiswahili & English', body: `<div class="phone"><div class="phone-screen"><div class="phone-top"><div class="small" style="opacity:.85">Habari, R. Mushi</div><div style="font-size:18px;font-weight:700;margin-top:2px">Trip TT-10482</div><div class="small" style="margin-top:8px;opacity:.9">Dar → Lusaka · deliver by ${UI.date(DATA.rel(1, 18), true)}</div></div><div style="padding:12px 12px 0" class="small"><div class="row-between" style="padding:6px 0;border-bottom:1px solid #E4E7EC"><span style="color:#667085">Next stop</span><b>Nakonde clearing</b></div><div class="row-between" style="padding:6px 0"><span style="color:#667085">Fuel LPO</span><b>#2232 · 250 L</b></div></div><div class="phone-grid">${[['qr', 'Fuel LPO (QR)'], ['camera', 'Upload POD'], ['receipt', 'Add expense'], ['clipboard', 'Pre-trip check'], ['message', 'Chat with ops'], ['alert', 'Breakdown / SOS']].map(([i, l], k) => `<button class="${k === 5 ? 'sos' : ''}" ${on(() => UI.toast(l, 'Driver app action (preview)', 'info'))}>${ic(i, 20)}${l}</button>`).join('')}</div><div style="padding:0 12px 14px;font-size:11px;color:#667085">Checklist done 05:40 · 3 photos · tyres, lights, load straps ✓</div></div></div>` })}${UI.card({ title: 'Rollout', sub: 'Installed on ' + Math.round(ds.length * 0.94) + ' of ' + ds.length + ' drivers', body: [['Digital trip tickets & instructions', 'Replaces paper trip sheets'], ['LPO QR code for fuel', 'Station scans; litres reconciled with GPS'], ['Photo POD & seal photos', 'Customer gets e-POD instantly'], ['Expense claims with receipts', 'Settlements approved same day'], ['Pre-trip checklist', 'Tyres, lights, load straps, documents'], ['Breakdown & SOS button', 'Workshop and recovery alerted in < 5 min']].map(([a, b]) => `<div class="list-row">${ic('checkCircle', 18, 'style="color:var(--green);flex:none"')}<div><div class="strong">${a}</div><div class="small muted">${b}</div></div></div>`).join('') + `<div class="row" style="margin-top:14px"><button class="btn primary" ${on(() => UI.toast('App link sent', 'WhatsApp to ' + Math.round(ds.length * 0.06) + ' drivers without the app'))}>${ic('send', 15)}Send app link to remaining drivers</button><button class="btn" ${on(() => UI.toast('QR poster downloaded', 'Print for the yard notice board', 'info'))}>${ic('qr', 15)}QR poster</button></div>` })}</div>`;
      return head + kpis + tabs + body;
    },
  };
})();
