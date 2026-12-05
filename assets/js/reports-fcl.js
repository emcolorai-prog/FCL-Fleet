/* FCL Fleet — Reports (FCL data).
   Fleet analytics from the GPS history (General · Overspeed · Night driving · Geofence), Driver performance,
   Fleet status, Transit position, Standard registers. Every table exports to a branded Excel workbook
   with the same rows that are on screen. All times are East Africa Time (EAT, UTC+3). */
(function () {
  'use strict';
  const { esc, icon: ic, on, num } = UI;
  const F = () => DATA.FCL;
  const db = () => App.db;
  const S = () => (App.ui.rp = App.ui.rp || { tab: 'fleet', sub: 'general', preset: 'yesterday', scope: 'fleet', truck: '', limit: 85, curfew: 21, group: 'truck', zone: 'all', dgrade: 'all' });
  const set = (k, v) => { S()[k] = v; App.render(); };
  const ACTIVE = ['Loading', 'In transit', 'At border'];

  /* ---------- time helpers (EAT) ---------- */
  const EAT = 3 * 36e5, DAYMS = 864e5;
  const snapMs = () => Date.parse(F().meta.snapshot);
  const eatDate = (ms) => new Date(ms + EAT).toISOString().slice(0, 10);
  const today = () => eatDate(snapMs());
  const firstDay = () => eatDate(Date.parse(F().meta.gpsFrom));
  const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAYMS).toISOString().slice(0, 10);
  const dayStartMs = (d) => Date.parse(d + 'T00:00:00Z') - EAT;
  const dots = (d) => d.slice(8, 10) + '.' + d.slice(5, 7) + '.' + d.slice(0, 4);
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dm = (d) => +d.slice(8, 10) + ' ' + MON[+d.slice(5, 7) - 1];
  const hm = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(Math.round(m) % 60).padStart(2, '0');
  const fmtMs = (ms) => { const d = eatDate(ms); const m = Math.floor(((ms + EAT) % DAYMS) / 6e4); return dm(d) + ' ' + hm(m); };
  const hrs = (min) => Math.round((min / 60) * 10) / 10;
  const snapLabel = () => fmtMs(snapMs()) + ' EAT';

  const period = () => {
    const s = S(), t = today();
    if (s.preset === 'today') return { from: t, to: t, label: 'Today, ' + dm(t) + ' (to ' + hm(Math.floor(((snapMs() + EAT) % DAYMS) / 6e4)) + ')' };
    if (s.preset === 'week') return { from: addDays(t, -6), to: t, label: 'Last 7 days' };
    if (s.preset === 'month') return { from: addDays(t, -29), to: t, label: 'Last 30 days' };
    if (s.preset === 'day' && s.day) return { from: s.day, to: s.day, label: dm(s.day) };
    if (s.preset === 'range' && s.from && s.to) return { from: s.from, to: s.to, label: 'Custom range' };
    const y = addDays(t, -1); return { from: y, to: y, label: 'Yesterday, ' + dm(y) };
  };
  const single = (p) => p.from === p.to;
  const periodText = (p) => (single(p) ? dots(p.from) : dots(p.from) + ' – ' + dots(p.to));

  /* ---------- data ---------- */
  const regOf = (() => { let m = null; return (id) => { if (!m) { m = {}; F().assets.forEach((a) => { m[a.id] = a.reg; }); } return m[id] || '#' + id; }; })();
  const drvName = (i) => (i != null && F().drivers[i] ? F().drivers[i].name : null);
  const place = (lat, lng) => { const n = DATA.FCLMAP.nearest(lat, lng); return n.km <= 8 ? n.name : n.km + ' km from ' + n.name; };
  const gmap = (lat, lng, label) => `<a href="https://www.google.com/maps?q=${lat},${lng}" target="_blank" rel="noopener" title="Open this position in Google Maps">${esc(label)}</a>`;
  const onMap = (plate) => () => { App.ui.mapFocus = plate; App.go('tracking'); };
  const truckList = () => Object.keys(F().gpsDays || {}).map(regOf).sort();

  function dayRows(p) {
    const s = S(); const out = [];
    Object.entries(F().gpsDays || {}).forEach(([tid, rows]) => {
      const reg = regOf(tid);
      if (s.scope === 'truck' && reg !== s.truck) return;
      rows.forEach((r) => {
        if (r[0] < p.from || r[0] > p.to) return;
        out.push({ id: tid + '|' + r[0], tid, plate: reg, date: r[0], sMin: r[1], sLat: r[2], sLng: r[3], eMin: r[4], eLat: r[5], eLng: r[6], km: r[7], eng: r[8], mot: r[9], mx: r[10], odo: r[11], stops: r[12], parks: r[13], os: r[14], nt: r[15], drv: r[16] });
      });
    });
    return out;
  }
  const bdCount = (plate, p) => (db().breakdowns || []).filter((b) => b.plate === plate && b.reported && (() => { const d = eatDate(Date.parse(b.reported)); return d >= p.from && d <= p.to; })()).length;
  const osOf = (r, lim) => r.os.filter((o) => o[2] > lim);
  const osMin = (list) => list.reduce((a, o) => a + Math.max(1, o[1] - o[0]), 0);
  const mode = (arr) => { const c = {}; let best = null; arr.forEach((v) => { if (v == null) return; c[v] = (c[v] || 0) + 1; if (best == null || c[v] > c[best]) best = v; }); return best; };

  // General: per truck (aggregated over the period) or per truck per day
  function general(p) {
    const s = S(); const rows = dayRows(p); const lim = +s.limit;
    const byDay = single(p) || s.group === 'day';
    const make = (list) => {
      list.sort((a, b) => (a.date < b.date ? -1 : 1));
      const f = list[0], l = list[list.length - 1]; const os = list.flatMap((r) => osOf(r, lim).map((o) => ({ d: r.date, o })));
      return { id: byDay ? f.id : f.tid, tid: f.tid, plate: f.plate, date: f.date, dateTo: l.date, days: list.length, driver: drvName(mode(list.map((r) => r.drv))),
        start: (byDay ? '' : dm(f.date) + ' ') + hm(f.sMin), startLoc: place(f.sLat, f.sLng), sLat: f.sLat, sLng: f.sLng,
        end: (byDay ? '' : dm(l.date) + ' ') + hm(l.eMin), endLoc: place(l.eLat, l.eLng), eLat: l.eLat, eLng: l.eLng,
        eng: list.some((r) => r.eng > 0) ? hrs(list.reduce((a, r) => a + r.eng, 0)) : null, mot: hrs(list.reduce((a, r) => a + r.mot, 0)), odo: [...list].reverse().find((r) => r.odo != null)?.odo ?? null,
        km: list.reduce((a, r) => a + r.km, 0), mx: Math.max(...list.map((r) => r.mx)), os: os.length, osMin: os.reduce((a, x) => a + Math.max(1, x.o[1] - x.o[0]), 0), osList: os,
        stops: list.reduce((a, r) => a + r.stops, 0), parks: list.reduce((a, r) => a + r.parks, 0), bd: bdCount(f.plate, byDay ? { from: f.date, to: f.date } : p) };
    };
    const g = {}; rows.forEach((r) => { const k = byDay ? r.id : r.tid; (g[k] = g[k] || []).push(r); });
    return Object.values(g).map(make);
  }

  function nights(p) {
    const cf = +S().curfew; const out = [];
    dayRows(p).forEach((r) => {
      const hs = r.nt.filter((n) => n[0] >= cf); if (!hs.length) return;
      const km = Math.round(hs.reduce((a, n) => a + n[1], 0) * 10) / 10; if (km < 1) return;
      out.push({ id: r.id, plate: r.plate, date: r.date, driver: drvName(r.drv), first: Math.min(...hs.map((n) => n[2])), last: Math.max(...hs.map((n) => n[3])), km, mx: Math.max(...hs.map((n) => n[4])), dayKm: r.km, breach: km >= 5 });
    });
    return out;
  }

  function visits(p) {
    const s = S(); const a = dayStartMs(p.from) / 6e4, b = (dayStartMs(p.to) + DAYMS) / 6e4, snap = snapMs() / 6e4;
    return (F().geoVisits || []).map((v, i) => ({ v, i })).filter(({ v }) => { const exit = v[3] == null ? snap : v[3]; return v[2] < b && exit >= a && exit - v[2] >= 10 && (s.scope !== 'truck' || regOf(v[0]) === s.truck); })
      .map(({ v, i }) => { const exit = v[3] == null ? snap : v[3]; return { id: 'gv' + i, plate: regOf(v[0]), zone: v[1].replace('/Sakania', ' / Sakania'), kind: v[1] === 'HQ yard' ? 'Yard' : 'Border', entry: v[2] * 6e4, exit: v[3] == null ? null : v[3] * 6e4, dur: hrs(exit - v[2]), mov: hrs(v[4]) }; });
  }

  function drivers(p) {
    const lim = +S().limit, cf = +S().curfew; const g = {};
    dayRows(p).forEach((r) => {
      if (r.drv == null) return;
      const d = (g[r.drv] = g[r.drv] || { id: 'd' + r.drv, name: drvName(r.drv), trucks: new Set(), days: 0, km: 0, os: 0, nights: 0, mx: 0, eng: 0 });
      d.trucks.add(r.plate); d.days++; d.km += r.km; d.os += osOf(r, lim).length; d.mx = Math.max(d.mx, r.mx); d.eng += r.eng;
      if (r.nt.filter((n) => n[0] >= cf).reduce((a, n) => a + n[1], 0) >= 5) d.nights++;
    });
    return Object.values(g).map((d) => {
      const osRate = d.km ? (d.os / d.km) * 1000 : 0, ntRate = d.days ? (d.nights / d.days) * 10 : 0;
      const score = Math.max(0, Math.round(100 - Math.min(40, osRate * 8) - Math.min(30, ntRate * 6) - (d.mx >= 100 ? 10 : 0)));
      return { ...d, trucks: [...d.trucks], score, osRate: Math.round(osRate * 10) / 10, ntRate: Math.round(ntRate * 10) / 10, grade: score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 70 ? 'C' : score >= 60 ? 'D' : 'F' };
    });
  }

  /* ---------- Excel ---------- */
  const titleOf = (name, p) => name.toUpperCase() + ' - ' + periodText(p) + (S().scope === 'truck' && S().truck ? ' · ' + S().truck : '');
  const fileOf = (name, p) => name + ' - ' + (single(p) ? dots(p.from) : dots(p.from) + '_to_' + dots(p.to)) + (S().scope === 'truck' && S().truck ? ' - ' + S().truck.replace(/\s/g, '') : '') + '.xlsx';
  const NOTE = () => 'Source: FCL GPS history (Trakzee, via fcl-ops export of ' + dots(today()) + ') · all times East Africa Time (EAT) · generated by FCL Fleet';
  const xl = (file, sheets, n) => { UI.xlsx(file, sheets); UI.toast('Excel report downloaded', file + ' · ' + n + ' rows'); };
  const xlBtn = (fn, disabled) => `<button class="btn sm primary" ${disabled ? 'disabled' : on(fn)}>${ic('download', 15)}<span>Export Excel</span></button>`;

  /* ---------- page pieces ---------- */
  const pill = (label, active, fn) => `<button class="rp-pill${active ? ' active' : ''}" ${on(fn)}>${esc(label)}</button>`;

  function periodCard(p, withGroup) {
    const s = S(); const min = firstDay(), max = today();
    const trucks = truckList();
    const scopeBad = s.scope === 'truck' && !s.truck;
    const custom = s.preset === 'range' || s.showRange;
    return `<section class="card rp-period"><div class="card-body">
      <div class="rp-row"><div><div class="card-title">Reporting period</div><div class="card-sub">Every time on this page and in the exports is East Africa Time (EAT).</div></div>
        <span class="rp-clock">${ic('clock', 14)} Data to ${esc(snapLabel())}</span></div>
      <div class="rp-row wrap" style="margin-top:14px;gap:8px">
        ${pill('Yesterday', s.preset === 'yesterday', () => { S().showRange = false; set('preset', 'yesterday'); })}
        ${pill('Today', s.preset === 'today', () => { S().showRange = false; set('preset', 'today'); })}
        ${pill('Weekly', s.preset === 'week', () => { S().showRange = false; set('preset', 'week'); })}
        ${pill('Monthly', s.preset === 'month', () => { S().showRange = false; set('preset', 'month'); })}
        <span class="rp-sep"></span>
        <label class="rp-lab">Pick a day <input type="date" class="input sm" min="${min}" max="${max}" value="${s.preset === 'day' && s.day ? s.day : ''}" data-change="${UI.cb((el) => { if (el.value) { S().day = el.value; S().showRange = false; set('preset', 'day'); } })}"></label>
        ${pill('Custom range', custom, () => set('showRange', !s.showRange))}
      </div>
      ${custom ? `<div class="rp-range"><label class="rp-lab">Start date <input type="date" id="rp-from" class="input sm" min="${min}" max="${max}" value="${s.from || ''}"></label>
        <label class="rp-lab">End date <input type="date" id="rp-to" class="input sm" min="${min}" max="${max}" value="${s.to || ''}"></label>
        <button class="btn sm primary" ${on(() => { const f = document.getElementById('rp-from').value, t = document.getElementById('rp-to').value; if (!f) return UI.toast('Start date is required', '', 'warning'); if (!t) return UI.toast('End date is required', '', 'warning'); if (t < f) return UI.toast('End date cannot be before the start date', '', 'warning'); Object.assign(S(), { from: f, to: t, showRange: false }); set('preset', 'range'); })}>Apply range</button>
        ${s.preset === 'range' ? `<span class="small muted">Custom range: ${esc(dots(s.from))} – ${esc(dots(s.to))}</span>` : ''}</div>` : ''}
      <div class="rp-row wrap" style="margin-top:14px;gap:18px;align-items:flex-end">
        <fieldset class="rp-field"><legend>Report scope</legend>${UI.seg([{ id: 'fleet', label: 'Whole fleet' }, { id: 'truck', label: 'Single truck' }], s.scope, (v) => set('scope', v))}</fieldset>
        ${s.scope === 'truck' ? `<label class="rp-lab">Truck <select class="input sm" data-change="${UI.cb((el) => set('truck', el.value))}"><option value="">Select one truck</option>${trucks.map((t) => `<option ${t === s.truck ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>` : ''}
        <label class="rp-lab">Speed limit <select class="input sm" data-change="${UI.cb((el) => set('limit', +el.value))}">${[80, 85, 90, 100].map((v) => `<option value="${v}" ${v === +s.limit ? 'selected' : ''}>${v} km/h</option>`).join('')}</select></label>
        <label class="rp-lab">Night curfew from <select class="input sm" data-change="${UI.cb((el) => set('curfew', +el.value))}">${[18, 19, 20, 21, 22].map((v) => `<option value="${v}" ${v === +s.curfew ? 'selected' : ''}>${v}:00</option>`).join('')}</select></label>
        ${withGroup && !single(p) ? `<fieldset class="rp-field"><legend>Rows</legend>${UI.seg([{ id: 'truck', label: 'One per truck' }, { id: 'day', label: 'Truck per day' }], s.group, (v) => set('group', v))}</fieldset>` : ''}
      </div>
      <div class="rp-meta ${scopeBad ? 'bad' : ''}">${scopeBad ? 'Select exactly one truck to run this report.' : `${esc(p.label)} · ${esc(periodText(p))} · ${s.scope === 'truck' ? 'single truck ' + esc(s.truck) : trucks.length + ' trucks with GPS'} · speed limit ${s.limit} km/h · curfew ${s.curfew}:00`}</div>
    </div></section>`;
  }

  const kpiRow = (p) => {
    const rows = dayRows(p); const lim = +S().limit; const trucks = new Set(rows.map((r) => r.tid)).size;
    const km = rows.reduce((a, r) => a + r.km, 0); const os = rows.reduce((a, r) => a + osOf(r, lim).length, 0); const nt = nights(p);
    return UI.kpis([
      { label: 'Trucks that moved', value: num(trucks), sub: 'of ' + truckList().length + ' with GPS', icon: 'truck', tone: 'blue' },
      { label: 'Distance driven', value: num(km) + ' km', sub: rows.length ? num(km / rows.length) + ' km per truck-day' : 'no movement', icon: 'route', tone: 'green' },
      { label: 'Overspeed incidents', value: num(os), sub: 'above ' + lim + ' km/h', icon: 'gauge', tone: os ? 'red' : 'green' },
      { label: 'Night driving', value: num(nt.filter((n) => n.breach).length), sub: 'nights driven after ' + S().curfew + ':00', icon: 'moon', tone: nt.length ? 'amber' : 'green' },
    ]);
  };

  const emptyRow = (p, what) => UI.empty({ icon: 'calendar', title: what + ' for ' + periodText(p), text: S().scope === 'truck' ? 'The selected truck has no GPS movement in this period.' : 'Try another day or a longer period.', sm: true });

  /* ---- General ---- */
  function generalTab(p) {
    const lim = +S().limit; const rows = general(p); const byDay = single(p) || S().group === 'day';
    const exp = () => {
      const sorted = [...rows].sort((a, b) => b.km - a.km);
      xl(fileOf('General Report', p), [{ name: 'General', title: titleOf('General report', p), sub: 'Speed limit ' + lim + ' km/h · ' + (byDay ? 'one row per truck per day' : 'one row per truck for the period'),
        cols: [{ label: 'S/No.', width: 6 }].concat(byDay && !single(p) ? [{ label: 'Date', width: 11 }] : [], [{ label: 'Truck No.', width: 12 }, { label: 'Driver (GPS)', width: 22, align: 'left' }, { label: 'Start Time', width: 13 }, { label: 'Start Location', width: 24, align: 'left' }, { label: 'End Time', width: 13 }, { label: 'End Location', width: 24, align: 'left' }, { label: 'Engine Hrs', width: 9 }, { label: 'Motion Hrs', width: 9 }, { label: 'Odometer (km)', width: 11 }, { label: 'Total KM', width: 9 }, { label: 'Max Speed', width: 9 }, { label: 'Overspeed', width: 11 }, { label: 'Time Overspeeding (min)', width: 14 }, { label: 'Stops', width: 7 }, { label: 'Parking', width: 8 }, { label: 'Breakdowns', width: 12 }] ),
        rows: sorted.map((r, i) => [i + 1].concat(byDay && !single(p) ? [dots(r.date)] : [], [r.plate, r.driver || '—', r.start, r.startLoc, r.end, r.endLoc, r.eng, r.mot, r.odo, Math.round(r.km), r.mx, r.os, r.osMin, r.stops, r.parks, r.bd])),
        fill: (ri, ci, v) => { const off = byDay && !single(p) ? 1 : 0; if (ci === 11 + off && v > lim) return 'red'; if (ci === 10 + off && single(p) && v >= 400) return 'green'; if ((ci === 12 + off || ci === 13 + off) && v > 0) return 'red'; return null; },
        total: [''].concat(byDay && !single(p) ? [''] : [], ['TOTAL', '', '', '', '', '', Math.round(rows.reduce((a, r) => a + (r.eng || 0), 0)), Math.round(rows.reduce((a, r) => a + r.mot, 0)), '', Math.round(rows.reduce((a, r) => a + r.km, 0)), rows.length ? Math.max(...rows.map((r) => r.mx)) : '', rows.reduce((a, r) => a + r.os, 0), rows.reduce((a, r) => a + r.osMin, 0), rows.reduce((a, r) => a + r.stops, 0), rows.reduce((a, r) => a + r.parks, 0), rows.reduce((a, r) => a + r.bd, 0)]),
        note: NOTE() + ' · Engine Hrs blank: the GPS unit does not report ignition' }], rows.length);
    };
    if (!rows.length) return UI.card({ title: 'General report', sub: 'No GPS movement in this period', actions: xlBtn(exp, true), body: emptyRow(p, 'No movement') });
    return UI.tableCard({ id: 'rp-general', title: 'General report', sub: `${rows.length} ${byDay ? 'truck-days' : 'trucks'} with movement · ${esc(periodText(p))} · locations are the nearest town on the corridor · stops 5–60 min, parking over 60 min · — means the GPS unit does not report ignition`, actions: xlBtn(exp), rows, pageSize: 15, search: ['plate', 'driver', 'startLoc', 'endLoc'], searchPlaceholder: 'Search truck, driver, place…', defaultSort: 'km', defaultDir: 'desc', exportable: false,
      columns: [
        { key: 'plate', label: 'Truck', render: (r) => `<div class="mono strong">${esc(r.plate)}</div><div class="cell-sub">${byDay ? esc(dm(r.date)) : r.days + ' day' + (r.days > 1 ? 's' : '') + ' active'}</div>` },
        { key: 'driver', label: 'Driver (GPS)', render: (r) => esc(r.driver || '—') },
        { key: 'start', label: 'Start', render: (r) => `<div class="cell-main mono">${esc(r.start)}</div><div class="cell-sub">${gmap(r.sLat, r.sLng, r.startLoc)}</div>` },
        { key: 'end', label: 'End', render: (r) => `<div class="cell-main mono">${esc(r.end)}</div><div class="cell-sub">${gmap(r.eLat, r.eLng, r.endLoc)}</div>` },
        { key: 'mot', label: 'Engine · motion h', align: 'right', render: (r) => `${r.eng == null ? '<span class="faint" title="This GPS unit does not report ignition">—</span>' : r.eng} · ${r.mot}` },
        { key: 'km', label: 'Total km', align: 'right', render: (r) => `<span class="strong">${num(r.km)}</span>` },
        { key: 'mx', label: 'Max speed', align: 'right', render: (r) => (r.mx > lim ? `<span class="badge red nodot">${r.mx} km/h</span>` : r.mx + ' km/h') },
        { key: 'os', label: 'Overspeed', align: 'right', render: (r) => (r.os ? `<span class="badge red nodot">${r.os}</span>` : '<span class="faint">0</span>') },
        { key: 'stops', label: 'Stops · parking', align: 'right', render: (r) => r.stops + ' · ' + r.parks },
        { key: 'bd', label: 'Breakdowns', align: 'right', render: (r) => (r.bd ? `<span class="badge amber nodot">${r.bd}</span>` : '<span class="faint">0</span>') },
      ] });
  }

  /* ---- Overspeed ---- */
  function overspeedTab(p) {
    const lim = +S().limit; const rows = general(p).filter((r) => r.os > 0); const byDay = single(p) || S().group === 'day';
    const exp = () => {
      const sorted = [...rows].sort((a, b) => b.mx - a.mx);
      xl(fileOf('Overspeed Report', p), [
        { name: 'O.S ' + (single(p) ? dots(p.from) : 'period'), title: titleOf('Overspeed records', p), sub: 'Limit ' + lim + ' km/h · ranked by highest speed', cols: [{ label: 'S/No.', width: 6 }, { label: 'Truck No.', width: 12 }, { label: 'Driver (GPS)', width: 22, align: 'left' }, { label: byDay ? 'Date' : 'Days active', width: 11 }, { label: 'Mileage (km)', width: 11 }, { label: 'Max Speed', width: 10 }, { label: 'Incidents', width: 10 }, { label: 'Time Overspeeding (min)', width: 13 }],
          rows: sorted.map((r, i) => [i + 1, r.plate, r.driver || '—', byDay ? dots(r.date) : r.days, Math.round(r.km), r.mx, r.os, r.osMin]), fill: (ri, ci, v) => (ci === 5 && v >= lim ? 'red' : null), note: NOTE() },
        { name: 'Incidents', title: titleOf('Overspeed incidents', p), cols: [{ label: 'Truck No.', width: 12 }, { label: 'Incident No.', width: 10 }, { label: 'Date', width: 11 }, { label: 'Started', width: 9 }, { label: 'Ended', width: 9 }, { label: 'Duration (min)', width: 11 }, { label: 'Max Speed', width: 10 }],
          rows: sorted.flatMap((r) => r.osList.map((x, i) => [r.plate, i + 1, dots(x.d), hm(x.o[0]), hm(x.o[1]), Math.max(1, x.o[1] - x.o[0]), x.o[2]])), fill: (ri, ci) => (ci === 6 ? 'red' : null), note: NOTE() },
      ], rows.length);
    };
    if (!rows.length) return UI.card({ title: 'Overspeed', sub: 'Limit ' + lim + ' km/h', actions: xlBtn(exp, true), body: emptyRow(p, 'No overspeeding above ' + lim + ' km/h') });
    return UI.tableCard({ id: 'rp-os', title: 'Overspeed', sub: `Ranked highest → lowest speed · limit ${lim} km/h · an incident is a run of consecutive GPS readings above the limit (readings are about 6 min apart)`, actions: xlBtn(exp), rows, pageSize: 15, search: ['plate', 'driver'], defaultSort: 'mx', defaultDir: 'desc', exportable: false,
      columns: [
        { key: 'plate', label: 'Truck', render: (r) => `<div class="mono strong">${esc(r.plate)}</div><div class="cell-sub">${byDay ? esc(dm(r.date)) : r.days + ' days active'}</div>` },
        { key: 'driver', label: 'Driver (GPS)', render: (r) => esc(r.driver || '—') },
        { key: 'km', label: 'Total km', align: 'right', render: (r) => num(r.km) },
        { key: 'mx', label: 'Highest speed', align: 'right', render: (r) => `<span class="badge red nodot">${r.mx} km/h</span>` },
        { key: 'os', label: 'Incidents', align: 'right', render: (r) => `<span class="strong">${r.os}</span>` },
        { key: 'osMin', label: 'Time over limit', align: 'right', render: (r) => `<span style="color:var(--red)">${r.osMin} min</span>` },
        { key: 'list', label: 'When', render: (r) => `<div class="rp-chips">${r.osList.slice(0, 4).map((x) => `<span class="rp-chip">${esc((byDay ? '' : dm(x.d) + ' ') + hm(x.o[0]))} · ${x.o[2]} km/h</span>`).join('')}${r.osList.length > 4 ? `<span class="rp-chip more">+${r.osList.length - 4} more</span>` : ''}</div>` },
      ] });
  }

  /* ---- Night driving ---- */
  function nightTab(p) {
    const cf = +S().curfew; const rows = nights(p);
    const exp = () => xl(fileOf('Night Driving', p), [{ name: 'Night Driving', title: titleOf('Night driving', p), sub: 'Movement after ' + cf + ':00 EAT · moves under 1 km ignored', cols: [{ label: 'S/No.', width: 6 }, { label: 'Date', width: 11 }, { label: 'Truck No.', width: 12 }, { label: 'Driver (GPS)', width: 22, align: 'left' }, { label: 'First Move', width: 10 }, { label: 'Last Move', width: 10 }, { label: 'KM after curfew', width: 11 }, { label: 'Max Speed', width: 10 }, { label: 'Day KM', width: 9 }, { label: 'Curfew Breach', width: 12 }],
      rows: [...rows].sort((a, b) => (a.date < b.date ? 1 : -1)).map((r, i) => [i + 1, dots(r.date), r.plate, r.driver || '—', hm(r.first), hm(r.last), r.km, r.mx, r.dayKm, r.breach ? 'Yes' : 'Short move']), fill: (ri, ci, v) => (ci === 5 ? 'red' : ci === 9 && v === 'Yes' ? 'red' : null), note: NOTE() }], rows.length);
    if (!rows.length) return UI.card({ title: 'Night driving', sub: 'After ' + cf + ':00', actions: xlBtn(exp, true), body: emptyRow(p, 'No night driving after ' + cf + ':00') });
    const br = rows.filter((r) => r.breach).length;
    return UI.tableCard({ id: 'rp-night', title: 'Night driving', sub: `${br} curfew breach${br === 1 ? '' : 'es'} · ${rows.length - br} short move${rows.length - br === 1 ? '' : 's'} under 5 km · movement after ${cf}:00 EAT, parked trucks and GPS drift excluded`, actions: xlBtn(exp), rows, pageSize: 15, search: ['plate', 'driver'], defaultSort: 'date', defaultDir: 'desc', exportable: false,
      columns: [
        { key: 'date', label: 'Night of', render: (r) => esc(dm(r.date)) },
        { key: 'plate', label: 'Truck', render: (r) => `<span class="mono strong">${esc(r.plate)}</span>` },
        { key: 'driver', label: 'Driver (GPS)', render: (r) => esc(r.driver || '—') },
        { key: 'first', label: 'First move', render: (r) => `<span class="mono">${hm(r.first)}</span>` },
        { key: 'last', label: 'Last move', render: (r) => `<span class="mono">${hm(r.last)}</span>${r.last >= 23 * 60 + 40 ? '<div class="cell-sub">continued past midnight</div>' : ''}` },
        { key: 'km', label: 'km after curfew', align: 'right', render: (r) => `<span class="strong">${r.km}</span>` },
        { key: 'mx', label: 'Max speed', align: 'right', render: (r) => r.mx + ' km/h' },
        { key: 'breach', label: 'Curfew', sortVal: (r) => (r.breach ? 1 : 0), render: (r) => (r.breach ? `<span class="badge red">Drove until ${hm(r.last)}</span>` : `<span class="badge amber">Short move · stopped ${hm(r.last)}</span>`) },
      ] });
  }

  /* ---- Geofence ---- */
  function geofenceTab(p) {
    const s = S(); const all = visits(p); const rows = all.filter((v) => s.zone === 'all' || v.kind.toLowerCase() === s.zone);
    const flag = (v) => (v.kind === 'Border' ? (v.dur > 72 ? 'red' : v.dur > 24 ? 'amber' : null) : null);
    const bord = all.filter((v) => v.kind === 'Border' && v.exit);
    const exp = () => xl(fileOf('Geofence Report', p), [{ name: 'Geofence', title: titleOf('Geofence report', p), sub: 'HQ yard and border-crossing geofences · visits of 10 min or more', cols: [{ label: 'S/No.', width: 6 }, { label: 'Truck No.', width: 12 }, { label: 'Geofence', width: 22, align: 'left' }, { label: 'Kind', width: 9 }, { label: 'Entry (EAT)', width: 14 }, { label: 'Exit (EAT)', width: 14 }, { label: 'Duration (h)', width: 11 }, { label: 'Moving inside (h)', width: 12 }],
      rows: [...rows].sort((a, b) => b.entry - a.entry).map((v, i) => [i + 1, v.plate, v.zone, v.kind, fmtMs(v.entry), v.exit ? fmtMs(v.exit) : 'Still inside', v.dur, v.mov]), fill: (ri, ci, v, row) => (ci === 6 && row[3] === 'Border' ? (v > 72 ? 'red' : v > 24 ? 'amber' : null) : null), note: NOTE() }], rows.length);
    const tiles = `<div class="rp-mini">${[['Visits', all.length], ['Border crossings completed', bord.length], ['Average border time', bord.length ? hrs(bord.reduce((a, v) => a + v.dur * 60, 0) / bord.length) + ' h' : '—'], ['Longest at a border', bord.length ? Math.max(...bord.map((v) => v.dur)) + ' h' : '—'], ['Inside a zone at data time', all.filter((v) => !v.exit).length]].map(([k, v]) => `<div><div class="k">${esc(k)}</div><div class="v">${esc(String(v))}</div></div>`).join('')}</div>`;
    const chips = UI.chips([{ id: 'all', label: 'All zones', count: all.length }, { id: 'yard', label: 'Yard', count: all.filter((v) => v.kind === 'Yard').length }, { id: 'border', label: 'Border', count: all.filter((v) => v.kind === 'Border').length }], s.zone, (v) => set('zone', v));
    if (!all.length) return UI.card({ title: 'Geofence', actions: xlBtn(exp, true), body: emptyRow(p, 'No geofence visits') });
    return tiles + `<div style="margin:12px 0">${chips}</div>` + UI.tableCard({ id: 'rp-geo', title: 'Geofence visits', sub: 'FCL\'s geofences: HQ yard, Tunduma, Nakonde, Kasumbalesa / Sakania · border time over 24 h amber, over 72 h red · loading and offloading sites need geofences from FCL', actions: xlBtn(exp), rows, pageSize: 15, search: ['plate', 'zone'], defaultSort: 'entry', defaultDir: 'desc', exportable: false,
      columns: [
        { key: 'plate', label: 'Truck', render: (v) => `<span class="mono strong">${esc(v.plate)}</span>` },
        { key: 'zone', label: 'Geofence', render: (v) => esc(v.zone) },
        { key: 'kind', label: 'Kind', render: (v) => `<span class="rp-kind ${v.kind.toLowerCase()}">${esc(v.kind)}</span>` },
        { key: 'entry', label: 'Entry', render: (v) => `<span class="mono">${esc(fmtMs(v.entry))}</span>` },
        { key: 'exit', label: 'Exit', sortVal: (v) => v.exit || 9e15, render: (v) => (v.exit ? `<span class="mono">${esc(fmtMs(v.exit))}</span>` : '<span class="badge blue">Still inside</span>') },
        { key: 'dur', label: 'Duration', align: 'right', render: (v) => { const f = flag(v); return f ? `<span class="badge ${f} nodot">${v.dur} h</span>` : v.dur + ' h'; } },
        { key: 'mov', label: 'Moving inside', align: 'right', render: (v) => v.mov + ' h' },
      ] });
  }

  /* ---- Driver performance ---- */
  function driverTab(p) {
    const s = S(); const all = drivers(p); const rows = all.filter((d) => s.dgrade === 'all' || ['C', 'D', 'F'].includes(d.grade)).sort((a, b) => a.score - b.score || b.km - a.km);
    const avg = all.length ? Math.round(all.reduce((a, d) => a + d.score, 0) / all.length) : null;
    const exp = () => xl(fileOf('Driver Performance', p), [{ name: 'Driver Performance', title: titleOf('Driver performance', p), sub: 'Score = 100 − 8 × overspeed incidents per 1,000 km (max 40) − 6 × night drives per 10 days driven (max 30) − 10 if top speed ≥ 100 km/h', cols: [{ label: 'S/No.', width: 6 }, { label: 'Driver (GPS)', width: 24, align: 'left' }, { label: 'Truck(s)', width: 18, align: 'left' }, { label: 'Days Driven', width: 9 }, { label: 'KM', width: 9 }, { label: 'Overspeed', width: 10 }, { label: 'Night Drives', width: 10 }, { label: 'Max Speed', width: 10 }, { label: 'Score', width: 8 }, { label: 'Grade', width: 8 }],
      rows: [...all].sort((a, b) => b.score - a.score).map((d, i) => [i + 1, d.name, d.trucks.join(', '), d.days, Math.round(d.km), d.os, d.nights, d.mx, d.score, d.grade]), fill: (ri, ci, v) => (ci === 9 ? (v === 'A' || v === 'B' ? 'green' : v === 'C' ? 'amber' : 'red') : null), note: NOTE() }], all.length);
    const kp = UI.kpis([
      { label: 'Drivers analysed', value: num(all.length), sub: 'named on the GPS units', icon: 'users', tone: 'blue' },
      { label: 'Overspeed incidents', value: num(all.reduce((a, d) => a + d.os, 0)), sub: 'above ' + s.limit + ' km/h', icon: 'gauge', tone: 'red' },
      { label: 'Night drives', value: num(all.reduce((a, d) => a + d.nights, 0)), sub: 'after ' + s.curfew + ':00, 5 km or more', icon: 'moon', tone: 'amber' },
      { label: 'Average score', value: avg == null ? '—' : avg + '/100', sub: all.filter((d) => ['A', 'B'].includes(d.grade)).length + ' drivers graded A or B', icon: 'star', tone: 'green' },
    ]);
    const card = (d) => `<div class="rp-dcard"><div class="rp-row"><div style="min-width:0"><div class="strong rp-ellip">${esc(d.name)}</div><div class="cell-sub mono">${esc(d.trucks.join(' · '))}</div></div><span class="rp-grade g${d.grade}">${d.grade}</span></div>
      <div class="rp-score"><b>${d.score}</b>/100</div>${UI.progress(d.score, d.score >= 80 ? 'var(--green)' : d.score >= 70 ? 'var(--amber)' : 'var(--red)')}
      <div class="rp-dstats"><div><span>Distance</span><b>${num(d.km)} km</b></div><div><span>Days driven</span><b>${d.days}</b></div><div><span>Overspeed</span><b class="${d.os ? 'red' : ''}">${d.os} <small>(${d.osRate}/1,000 km)</small></b></div><div><span>Night drives</span><b class="${d.nights ? 'amber' : ''}">${d.nights}</b></div></div>
      <div class="cell-sub" style="margin-top:8px">Top speed ${d.mx} km/h</div></div>`;
    return kp + `<div class="rp-row wrap" style="margin:16px 0 12px;gap:10px">${UI.chips([{ id: 'all', label: 'All drivers', count: all.length }, { id: 'low', label: 'Needs attention (C or below)', count: all.filter((d) => ['C', 'D', 'F'].includes(d.grade)).length }], s.dgrade, (v) => set('dgrade', v))}<span style="flex:1"></span>${xlBtn(exp, !all.length)}</div>` +
      (rows.length ? `<div class="rp-dgrid">${rows.map(card).join('')}</div>` : UI.card({ body: emptyRow(p, s.dgrade === 'all' ? 'No driver activity' : 'No drivers below grade B') })) +
      `<div class="src-note" style="margin-top:14px">${ic('info', 14)}<span>How the score works: start at 100, minus 8 for every overspeed incident per 1,000 km driven (max 40), minus 6 for every night drive after the curfew per 10 days driven (max 30), minus 10 if the top speed reached 100 km/h. Using rates keeps long-distance drivers comparable with short-distance ones. Grades: A 90+, B 80+, C 70+, D 60+, F below 60. Driver names come from the GPS units, so a driver who did not log in on the unit is not counted. The weights are a proposal for FCL to adjust.</span></div>`;
  }

  /* ---- Fleet status (latest GPS) ---- */
  function statusTab() {
    const s = S(); const vs = db().vehicles.filter((v) => v.lat != null); const snap = snapMs();
    const moving = vs.filter((v) => v.speed > 5), over = vs.filter((v) => v.speed > 80);
    const f = s.fstat || 'all';
    const rows = vs.filter((v) => f === 'all' || (f === 'over' ? v.speed > 80 : f === 'moving' ? v.speed > 5 : v.speed <= 5)).map((v) => ({ ...v, id: v.plate, drv: (App.driver(v.driverId) || {}).name || '—', loc: v.border ? 'At ' + v.border.replace('/Sakania', ' / Sakania') + ' border' : v.inYard ? 'HQ yard, Dar es Salaam' : v.near ? (v.near.km <= 8 ? v.near.name : v.near.km + ' km from ' + v.near.name) : '—', age: (snap - Date.parse(v.lastPing)) / 6e4 }));
    const exp = () => xl('Fleet Status - ' + dots(today()) + '.xlsx', [{ name: 'Fleet Status', title: 'FLEET STATUS - ' + dots(today()) + ' ' + hm(Math.floor(((snap + EAT) % DAYMS) / 6e4)) + ' EAT', sub: 'Latest GPS position of each truck in FCL\'s export', cols: [{ label: 'S/No.', width: 6 }, { label: 'Truck No.', width: 12 }, { label: 'Driver (GPS)', width: 22, align: 'left' }, { label: 'Speed (km/h)', width: 10 }, { label: 'KM last 24 h', width: 10 }, { label: 'Location', width: 28, align: 'left' }, { label: 'Last GPS fix (EAT)', width: 15 }],
      rows: [...rows].sort((a, b) => b.speed - a.speed).map((v, i) => [i + 1, v.plate, v.drv, v.speed, v.km24 == null ? null : Math.round(v.km24), v.loc, fmtMs(Date.parse(v.lastPing))]), fill: (ri, ci, v) => (ci === 3 && v > 80 ? 'red' : null), note: NOTE() }], rows.length);
    return `<div class="rp-banner">${ic('activity', 16)}<b>GPS · latest positions</b><span>${moving.length} moving</span><span>${vs.length - moving.length} stopped</span><span>${vs.length} tracked</span><span class="muted">positions as of ${esc(snapLabel())} (FCL export) · a live feed starts once FCL gives Trakzee API access</span></div>` +
      UI.kpis([
        { label: 'Trucks tracked', value: num(vs.length), sub: 'with a GPS position', icon: 'truck', tone: 'blue' },
        { label: 'Moving', value: num(moving.length), sub: 'above 5 km/h at the last fix', icon: 'navigation', tone: 'green' },
        { label: 'Over 80 km/h', value: num(over.length), sub: 'at the last fix', icon: 'gauge', tone: over.length ? 'red' : 'green' },
        { label: 'Distance, last 24 h', value: num(vs.reduce((a, v) => a + (v.km24 || 0), 0)) + ' km', sub: 'whole fleet', icon: 'route', tone: 'gray' },
      ]) +
      `<div style="margin:14px 0 12px">${UI.chips([{ id: 'all', label: 'All', count: vs.length }, { id: 'over', label: 'Over 80', count: over.length }, { id: 'moving', label: 'Moving', count: moving.length }, { id: 'stopped', label: 'Stopped', count: vs.length - moving.length }], f, (v) => set('fstat', v))}</div>` +
      UI.tableCard({ id: 'rp-status', title: 'Fleet status', sub: `Showing ${rows.length} of ${vs.length} trucks · sorted by speed · click a truck to see it on the map`, actions: xlBtn(exp, !rows.length), rows, pageSize: 15, search: ['plate', 'drv', 'loc'], defaultSort: 'speed', defaultDir: 'desc', exportable: false, onRow: (v) => onMap(v.plate)(),
        columns: [
          { key: 'plate', label: 'Truck', render: (v) => `<span class="rp-dot ${v.speed > 5 ? 'on' : ''}"></span><span class="mono strong">${esc(v.plate)}</span>` },
          { key: 'drv', label: 'Driver (GPS)', render: (v) => esc(v.drv) },
          { key: 'speed', label: 'Speed', align: 'right', render: (v) => `<span class="badge ${v.speed > 80 ? 'red' : v.speed > 5 ? 'green' : 'gray'} nodot">${num(v.speed)} km/h</span>` },
          { key: 'km24', label: 'km 24 h', align: 'right', render: (v) => (v.km24 == null ? '—' : num(v.km24)) },
          { key: 'loc', label: 'Location', render: (v) => (v.lat != null ? gmap(v.lat, v.lng, v.loc) : esc(v.loc)) },
          { key: 'age', label: 'Last fix', render: (v) => `<span class="mono">${esc(fmtMs(Date.parse(v.lastPing)))}</span>${v.age > 30 ? ` <span class="small" style="color:var(--amber)">· ${v.age > 1440 ? Math.round(v.age / 1440) + ' d' : Math.round(v.age / 60) + ' h'} old</span>` : ''}` },
          { key: 'map', label: '', render: (v) => `<button class="btn xs" ${on((el, e) => { e.stopPropagation(); onMap(v.plate)(); })}>${ic('map', 13)}<span>Map</span></button>` },
        ] });
  }

  /* ---- Transit position (live matrix from the tracking data) ---- */
  const STAGES = ['Dar es Salaam area', 'Tanzania · on the road', 'Tunduma / Nakonde border', 'Zambia · on the road', 'Kasumbalesa / Sakania border', 'DR Congo · Lubumbashi – Kolwezi'];
  const NONPERF = ['In workshop', 'Breakdown', 'No GPS fix in 24 h', 'No active trip'];
  function transitData() {
    const M = DATA.FCLMAP; const C = M.CITIES; const fT = M.along(C.tun[1], C.tun[2]), fK = M.along(C.kas[1], C.kas[2]);
    const trips = db().trips.filter((t) => ACTIVE.includes(t.status)); const tripOf = (p) => trips.find((t) => t.plate === p);
    const snap = snapMs();
    return db().vehicles.map((v) => {
      const t = tripOf(v.plate); const leg = t ? (t.direction === 'Return' ? 'Return' : 'Going') : null;
      let np = null;
      if (v.status === 'Workshop') np = 'In workshop'; else if (v.status === 'Breakdown') np = 'Breakdown'; else if (!v.lastPing || snap - Date.parse(v.lastPing) > DAYMS) np = 'No GPS fix in 24 h'; else if (!t) np = 'No active trip';
      let stage = null;
      if (!np) {
        if (v.border && /Tunduma|Nakonde/.test(v.border)) stage = STAGES[2]; else if (v.border) stage = STAGES[4];
        else { const f = v.x != null ? M.along(v.x, v.y) : 0; stage = v.inYard || f < 0.02 ? STAGES[0] : f < fT ? STAGES[1] : f < fK ? STAGES[3] : STAGES[5]; }
      }
      return { plate: v.plate, leg, np, stage, near: v.near ? v.near.name : '', status: v.status, client: t ? t.customer : '', day: t ? t.day : null, tstatus: t ? t.tstatus || '' : '' };
    });
  }
  function transitTab() {
    const data = transitData();
    const cell = (list, label) => (list.length ? `<button class="rp-num" title="${esc(list.map((x) => x.plate).join(', '))}" ${on(() => UI.modal({ title: label, sub: list.length + ' truck' + (list.length > 1 ? 's' : ''), body: `<div class="list">${list.map((x) => `<div class="list-row"><span class="mono strong" style="min-width:96px">${esc(x.plate)}</span><span class="grow small">${esc([x.client, x.near && 'near ' + x.near, x.day != null && 'day ' + x.day, x.tstatus].filter(Boolean).join(' · '))}</span><button class="btn xs" ${on(() => { UI.closeAll(); onMap(x.plate)(); })}>${ic('map', 13)}<span>Map</span></button></div>`).join('')}</div>` }))}>${list.length}</button>` : '<span class="faint">0</span>');
    const row = (name, list, cls) => `<tr class="${cls || ''}"><td>${esc(name)}</td><td class="r">${cell(list.filter((x) => x.leg === 'Going'), name + ' · going')}</td><td class="r">${cell(list.filter((x) => x.leg === 'Return'), name + ' · return')}</td><td class="r strong">${cell(list, name)}</td></tr>`;
    const perf = data.filter((x) => !x.np), np = data.filter((x) => x.np);
    const npRow = (name, list) => `<tr><td>${esc(name)}</td><td class="r faint">—</td><td class="r faint">—</td><td class="r strong">${cell(list, name)}</td></tr>`;
    const exp = () => {
      const r = STAGES.map((s) => { const l = perf.filter((x) => x.stage === s); return [s, l.filter((x) => x.leg === 'Going').length, l.filter((x) => x.leg === 'Return').length, l.length]; });
      const rows = r.concat([['TOTAL', perf.filter((x) => x.leg === 'Going').length, perf.filter((x) => x.leg === 'Return').length, perf.length], ['', '', '', ''], ['NON-PERFORMING UNITS', '', '', '']], NONPERF.map((n) => [n, '', '', np.filter((x) => x.np === n).length]), [['TOTAL', '', '', np.length], ['GRAND TOTAL', '', '', data.length]]);
      xl('Transit Position - ' + dots(today()) + '.xlsx', [
        { name: 'Transit Position', title: 'TRANSIT POSITION REPORT - ' + dots(today()), sub: 'Where every truck is on the corridor · GPS positions as of ' + snapLabel(), cols: [{ label: 'Stage', width: 32, align: 'left' }, { label: 'Going', width: 10 }, { label: 'Return', width: 10 }, { label: 'Trucks', width: 10 }], rows, fill: (ri, ci, v, row) => (/TOTAL|NON-PERFORMING/.test(row[0]) ? 'amber' : null), note: NOTE() },
        { name: 'Truck Details', title: 'TRUCK DETAILS - ' + dots(today()), cols: [{ label: 'Truck No.', width: 12 }, { label: 'Stage', width: 30, align: 'left' }, { label: 'Leg', width: 9 }, { label: 'Client', width: 22, align: 'left' }, { label: 'Near', width: 16, align: 'left' }, { label: 'Trip day', width: 9 }, { label: 'Transit status', width: 26, align: 'left' }],
          rows: data.map((x) => [x.plate, x.stage || x.np, x.leg || '—', x.client || '—', x.near || '—', x.day, x.tstatus || '—']), note: NOTE() },
      ], data.length);
    };
    return UI.card({ title: 'Transit position', sub: `Where every truck is on the Dar es Salaam – Kolwezi corridor · built from GPS positions and the tracking report as of ${esc(snapLabel())} · click a number to see the trucks`, actions: xlBtn(exp), body:
      `<div class="tbl-wrap"><table class="tbl rp-matrix"><thead><tr><th>Stage</th><th class="r">Going</th><th class="r">Return</th><th class="r">Trucks</th></tr></thead><tbody>
        ${STAGES.map((s) => row(s, perf.filter((x) => x.stage === s))).join('')}
        ${row('TOTAL', perf, 'tot')}
        <tr class="band"><td colspan="4">NON-PERFORMING UNITS</td></tr>
        ${NONPERF.map((n) => npRow(n, np.filter((x) => x.np === n))).join('')}
        <tr class="tot"><td>TOTAL</td><td></td><td></td><td class="r">${cell(np, 'Non-performing units')}</td></tr>
        <tr class="grand"><td>GRAND TOTAL</td><td></td><td></td><td class="r">${cell(data, 'All trucks')}</td></tr>
      </tbody></table></div>` });
  }

  /* ---- Standard registers ---- */
  function standardTab() {
    const R = App.X.registers ? App.X.registers() : [];
    return `<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(300px,1fr))">${R.map((r) => `<div class="int-card"><div class="row" style="gap:12px"><span class="kpi-ic tone-brand" style="width:40px;height:40px">${ic(r[2], 18)}</span><div><div class="strong">${esc(r[0])}</div><div class="small muted">${esc(r[3])}</div></div></div><div class="small" style="color:var(--text-2);line-height:1.5;flex:1">${esc(r[1])}</div><div class="row" style="gap:8px"><button class="btn sm primary" ${on(() => { App.X.regFmt = 'xlsx'; App.X.regTitle = r[0]; try { r[4](); } finally { App.X.regFmt = null; App.X.regTitle = null; } })}>${ic('download', 14)}<span>Excel</span></button><button class="btn sm" ${on(() => r[4]())}>CSV</button></div></div>`).join('')}</div>` +
      `<div class="src-note" style="margin-top:14px">${ic('info', 14)}<span>Registers come straight from FCL's export. Finance amounts: currency not stated by Finance (magnitudes indicate USD, to be confirmed).</span></div>`;
  }

  /* ---------- page ---------- */
  function render() {
    const s = S(); const p = period();
    const tabs = UI.tabs([{ id: 'fleet', label: 'Fleet analytics', icon: 'chart' }, { id: 'drivers', label: 'Driver performance', icon: 'users' }, { id: 'status', label: 'Fleet status', icon: 'activity' }, { id: 'transit', label: 'Transit position', icon: 'route' }, { id: 'standard', label: 'Standard reports', icon: 'file' }], s.tab, (v) => set('tab', v));
    const head = UI.pageHead({ section: 'Governance', title: 'Fleet reports', sub: 'Built from FCL\'s GPS history (' + dm(firstDay()) + ' – ' + dm(today()) + ' ' + today().slice(0, 4) + '), tracking report and registers · every report exports to Excel', actions: UI.btn('Data sources', { icon: 'database', on: App.dataSources }) });
    let body = '';
    const blocked = s.scope === 'truck' && !s.truck;
    if (s.tab === 'fleet') {
      const sub = UI.seg([{ id: 'general', label: 'General' }, { id: 'overspeed', label: 'Overspeed' }, { id: 'night', label: 'Night driving' }, { id: 'geofence', label: 'Geofence' }], s.sub, (v) => set('sub', v));
      body = periodCard(p, s.sub === 'general' || s.sub === 'overspeed') + (blocked ? '' : kpiRow(p) + `<div style="margin:16px 0 12px">${sub}</div>` + (s.sub === 'overspeed' ? overspeedTab(p) : s.sub === 'night' ? nightTab(p) : s.sub === 'geofence' ? geofenceTab(p) : generalTab(p)));
    } else if (s.tab === 'drivers') body = periodCard(p, false) + (blocked ? '' : driverTab(p));
    else if (s.tab === 'status') body = statusTab();
    else if (s.tab === 'transit') body = transitTab();
    else body = standardTab();
    return head + tabs + `<div class="rp-body">${body}</div>`;
  }

  const pg = App.pages.reports; const base = pg.render;
  pg.render = function () { return App.isFcl() && F() && F().gpsDays ? render() : base.call(this); };
  App.X.reports = { period, general, nights, visits, drivers, transitData };
})();
