/*
 * FCL Fleet — importer for the fcl-ops export (snapshot 2026-12-03).
 *
 *   node tools/build-fcl-data.cjs <path-to>/fcl-export-2026-12-03/csv
 *
 * Reads the 28 CSV tables and writes data/fcl-data.js (window.FCL_DATA, git-ignored), which tools/encrypt-data.cjs turns into the
 * encrypted public/data/fcl-data.enc.json the app
 * uses when "Demo data" is switched OFF. Nothing is invented here: every value comes from the
 * export. Missing master data (fuel, driver register, rates, trailer pairing) is left empty and
 * reported in FCL_DATA.meta.gaps.
 *
 * Conventions (see the export README):
 *   - timestamptz columns are UTC; dates are EAT calendar dates. We keep ISO UTC strings.
 *   - trip_financials currency is NOT stated; magnitudes suggest USD → flagged as unconfirmed.
 *   - trips.cargo says SULPHUR for inbound copper trips → we take cargo from the tracker instead.
 *   - WhatsApp senders that are @lid identifiers are shown as "Unregistered sender" unless
 *     whatsapp_contacts gives them a known name.
 *   - Manual corrections by FCL staff (corrections.csv) are applied on top of system values.
 *   - Not imported: parking_bills, trip_costs, trip_cost_ledger (empty in this export);
 *     db/ (same data as csv/); files/ tracker workbooks (already in trip_status_reports).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { readCsv, readAll } = require('./csvlib.cjs');

const SRC = process.argv[2];
if (!SRC || !fs.existsSync(path.join(SRC, 'trucks.csv'))) { console.error('Usage: node tools/build-fcl-data.cjs <export>/csv'); process.exit(1); }
const OUT = path.join(__dirname, '..', 'data', 'fcl-data.js');
fs.mkdirSync(path.dirname(OUT), { recursive: true });
const P = (t) => path.join(SRC, t + '.csv');
const SNAPSHOT = '2026-12-03T10:39:00Z';
const SNAP_MS = Date.parse(SNAPSHOT);

/* ---------- helpers ---------- */
const iso = (s) => { if (!s) return null; const t = Date.parse(s.replace(' ', 'T').replace(/\+00$/, 'Z')); return isNaN(t) ? null : new Date(t).toISOString(); };
const ms = (s) => (s ? Date.parse(s.replace(' ', 'T').replace(/\+00$/, 'Z')) : NaN);
const num = (s) => (s === '' || s == null || isNaN(+s) ? null : +s);
const r2 = (n) => (n == null ? null : Math.round(n * 100) / 100);
const r5 = (n) => Math.round(n * 1e5) / 1e5;
const fmtReg = (r) => (/^T\d{3}[A-Z]{3}$/.test(r) ? 'T ' + r.slice(1, 4) + ' ' + r.slice(4) : /^MC\d{3}[A-Z]{3}$/.test(r) ? 'MC ' + r.slice(2, 5) + ' ' + r.slice(5) : r);
const eatDay = (t) => new Date(t + 3 * 36e5).toISOString().slice(0, 10);
const title = (s) => (s || '').toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\bDrc\b/g, 'DRC').replace(/\bTz\b/g, 'TZ').replace(/\bKcc\b/g, 'KCC').replace(/\bMmt\b/g, 'MMT').replace(/\bTcc\b/g, 'TCC').replace(/\bLcs\b/g, 'LCS').replace(/\bHcm\b/g, 'HCM').replace(/\bTfm\b/g, 'TFM').replace(/\bKpm\b/g, 'KPM').replace(/\bKfm\b/g, 'KFM').replace(/\bKik\b/g, 'KIK').replace(/\bDcg\b/g, 'DCG').replace(/\bAficd\b/g, 'AFICD').replace(/\bKicd\b/g, 'KICD').replace(/\bWh\b/g, 'WH').replace(/\bGps\b/g, 'GPS').replace(/\bPod\b/g, 'POD').replace(/\bKmsa\b/g, 'KMSA');
const hav = (a, b, c, d) => { const R = 6371, toR = Math.PI / 180; const x = Math.sin(((c - a) * toR) / 2) ** 2 + Math.cos(a * toR) * Math.cos(c * toR) * Math.sin(((d - b) * toR) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
const CLIENT_CANON = { IMPERIAL: 'Imperial', IMPEIRAL: 'Imperial', 'IM[ERIAL': 'Imperial', POSEIDON: 'Poseidon', POSEIODN: 'Poseidon', 'WORLD CO': 'World Co', WORLDCO: 'World Co', RELOAD: 'Reload', POLYTRA: 'Polytra', ALISTAIR: 'Alistair', 'CROSS BORDER': 'Cross Border', VINMART: 'Vinmart', AGL: 'AGL', CBL: 'CBL', KHL: 'KHL', FCL: 'FCL' };
const canonClient = (s) => { const k = (s || '').trim().toUpperCase(); if (!k || k === 'EMPTY') return ''; return CLIENT_CANON[k] || null; };
const DEST_CANON = (s) => { const k = (s || '').toUpperCase().replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim(); if (!k || /^\d+$/.test(k)) return ''; if (/KOLWEZI/.test(k) && !/MINE/.test(k)) return 'Kolwezi'; if (/LUBUMBASHI|LUMUMBASHI/.test(k)) return 'Lubumbashi'; if (/LUSAKA/.test(k)) return 'Lusaka'; if (/NDOLA/.test(k)) return 'Ndola'; if (/LIKASI/.test(k)) return 'Likasi'; return title(k); };
const maskPhone = (s) => s.replace(/@\+?\d{6,}/g, '@member').replace(/\+?\d[\d\s-]{6,}\d/g, (m) => { const d = m.replace(/\D/g, ''); return '+' + d.slice(0, 3) + ' ••• ••• ' + d.slice(-3); });

/* WKB (hex, little/big endian, optional SRID) polygon → [[lng,lat],...] of the outer ring */
function wkbPolygon(hex) {
  const b = Buffer.from(hex, 'hex'); let o = 0; const le = b[o] === 1; o += 1;
  const u32 = () => { const v = le ? b.readUInt32LE(o) : b.readUInt32BE(o); o += 4; return v; };
  const f64 = () => { const v = le ? b.readDoubleLE(o) : b.readDoubleBE(o); o += 8; return v; };
  const type = u32(); if (type & 0x20000000) u32();
  const rings = u32(); const out = [];
  for (let r = 0; r < rings; r++) { const n = u32(); const ring = []; for (let i = 0; i < n; i++) ring.push([f64(), f64()]); if (r === 0) out.push(...ring); }
  return out;
}
const inPoly = (lng, lat, poly) => { let inside = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside; } return inside; };

(async () => {
  const t0 = Date.now();
  const log = (m) => console.log(((Date.now() - t0) / 1000).toFixed(1).padStart(6) + 's  ' + m);

  /* ---------- assets ---------- */
  const trucks = await readAll(P('trucks'));
  const byId = {}; trucks.forEach((t) => (byId[t.id] = t));
  const regOf = (id) => (byId[id] ? fmtReg(byId[id].registration) : null);
  log('trucks ' + trucks.length);

  /* insurance: latest check per asset */
  const ins = {}; await readCsv(P('insurance_checks'), (r) => { const p = ins[r.truck_id]; if (!p || ms(r.checked_at) > ms(p.checked_at)) ins[r.truck_id] = r; });
  /* police fines: latest confirmed check per truck */
  const fineChk = {}; await readCsv(P('fine_checks'), (r) => { if (r.status !== 'confirmed') return; const p = fineChk[r.truck_id]; if (!p || ms(r.checked_at) > ms(p.checked_at)) fineChk[r.truck_id] = r; });
  const parkChk = {}; await readCsv(P('parking_checks'), (r) => { const p = parkChk[r.truck_id]; if (!p || ms(r.checked_at) > ms(p.checked_at)) parkChk[r.truck_id] = r; });
  const notes = await readAll(P('truck_notes'));
  log('compliance checks');

  /* ---------- places ---------- */
  const geofences = (await readAll(P('geofences'))).map((g) => ({ id: +g.id, name: g.name, type: g.fence_type, poly: wkbPolygon(g.geom).map(([x, y]) => [r5(x), r5(y)]) }));
  const known = (await readAll(P('known_locations'))).map((k) => ({ name: title(k.name), lat: +k.lat, lng: +k.lng, radius: +k.radius_km }));
  const locMap = (await readAll(P('location_mappings'))).map((m) => ({ alias: m.location_string, region: m.region, aliasOf: m.alias_of }));
  log('places');

  /* ---------- GPS positions (streamed, ~1.5M rows) ---------- */
  const DAY = 864e5; const since24 = SNAP_MS - DAY; const since7 = SNAP_MS - 7 * DAY; const since30 = SNAP_MS - 30 * DAY;
  const hq = geofences.find((g) => g.type === 'yard'); const borders = geofences.filter((g) => g.type === 'border');
  const G = {}; const daily = {}; const drivers = {}; let posRows = 0; let minT = Infinity, maxT = 0;
  const gate = []; const borderVisits = [];
  /* report stats: one compact row per truck per EAT day with movement, plus yard/border visits */
  const gpsDays = {}; const geoV = [];
  const repDays = (id, R) => {
    if (R.km < 1 && !R.os.length) return;
    const drv = Object.entries(R.drv).sort((a, b) => b[1] - a[1])[0];
    (gpsDays[id] = gpsDays[id] || []).push([R.d, R.s[0], R.s[1], R.s[2], R.e[0], R.e[1], R.e[2], Math.round(R.km), Math.round(R.eng), Math.round(R.mot), Math.round(R.mx), R.odo ? Math.round(R.odo) : null, R.stops, R.parks,
      R.os.map((o) => [o[0], o[1], Math.round(o[2])]), Object.values(R.nt).map((n) => [n[0], Math.round(n[1] * 10) / 10, n[2], n[3], Math.round(n[4])]), drv ? drv[0] : null]);
  };
  await readCsv(P('positions'), (r) => {
    posRows++;
    const t = ms(r.recorded_at); const lat = +r.lat, lng = +r.lng; if (!isFinite(lat) || !isFinite(lng) || (lat === 0 && lng === 0)) return;
    if (t < minT) minT = t; if (t > maxT) maxT = t;
    let g = G[r.truck_id];
    if (!g) g = G[r.truck_id] = { n: 0, km24: 0, km7: 0, km30: 0, km90: 0, trail: [], prev: null, lastMove: null, inHQ: null, hqSince: null, inB: null, bSince: null, days: {} };
    g.n++;
    const sp = +r.speed_kmh || 0;
    if (g.prev) {
      const dt = (t - g.prev.t) / 36e5; let d = hav(g.prev.lat, g.prev.lng, lat, lng);
      if (dt > 0 && d / dt > 140) d = 0; // GPS jump: ignore
      if (d > 0.05) {
        g.km90 += d; if (t >= since30) g.km30 += d; if (t >= since7) g.km7 += d; if (t >= since24) g.km24 += d;
        const day = eatDay(t); g.days[day] = (g.days[day] || 0) + d;
      }
    }
    if (sp > 5) g.lastMove = t;
    if (t >= since24) { g.n24 = (g.n24 || 0) + 1; if (sp <= 140 && sp > (g.mx24 || 0)) g.mx24 = sp; if (!g.trail.length || t - g.trail[g.trail.length - 1][2] >= 5 * 6e4) g.trail.push([r5(lat), r5(lng), t, Math.round(Math.min(sp, 140))]); }
    /* yard gate (HQ geofence) */
    if (hq) { const inside = inPoly(lng, lat, hq.poly); if (g.inHQ !== null && inside !== g.inHQ) { gate.push({ truck: r.truck_id, type: inside ? 'Entry' : 'Exit', t, prevSince: g.hqSince }); g.hqSince = t; } if (g.inHQ === null) g.hqSince = t; g.inHQ = inside; }
    /* border dwell */
    let bn = null; for (const b of borders) if (inPoly(lng, lat, b.poly)) { bn = b.name; break; }
    if (bn !== g.inB) { if (g.inB && g.bSince) borderVisits.push({ truck: r.truck_id, border: g.inB, from: g.bSince, to: t }); g.inB = bn; g.bSince = bn ? t : null; }
    /* report stats */
    const dayK = eatDay(t); const mod = Math.floor(((t + 3 * 36e5) % DAY) / 6e4);
    let R = g.rep;
    if (!R || R.d !== dayK) { if (R) repDays(r.truck_id, R); R = g.rep = { d: dayK, s: [mod, r5(lat), r5(lng)], e: null, km: 0, eng: 0, mot: 0, mx: 0, odo: null, stops: 0, parks: 0, os: [], nt: {}, drv: {} }; g.osCur = null; }
    R.e = [mod, r5(lat), r5(lng)];
    const odoN = num(r.odometer_km); if (odoN) R.odo = odoN;
    const dn0 = (r.driver_name || '').trim().replace(/\s+/g, ' ').toUpperCase(); if (dn0) R.drv[dn0] = (R.drv[dn0] || 0) + 1;
    const spOk = sp <= 140;
    if (spOk && sp > R.mx) R.mx = sp;
    if (g.prev && t > g.prev.t) {
      const dtm = Math.min((t - g.prev.t) / 6e4, 30);
      let dd = hav(g.prev.lat, g.prev.lng, lat, lng); if (dd / ((t - g.prev.t) / 36e5) > 140) dd = 0;
      if (dd > 0.05) R.km += dd;
      if (g.prev.ign) R.eng += dtm;
      const moving = sp > 5 || g.prev.sp > 5;
      if (moving) R.mot += dtm;
      if (moving && dd > 0.05) { const h = Math.floor(mod / 60); if (h >= 18) { const n = R.nt[h] || (R.nt[h] = [h, 0, mod, mod, 0]); n[1] += dd; n[3] = mod; if (spOk) n[4] = Math.max(n[4], sp); } }
    }
    /* overspeed incidents (>= 80 km/h; the page filters by the chosen limit) */
    if (spOk && sp >= 80) { if (g.osCur && t - g.osCur.t <= 15 * 6e4) { g.osCur.o[1] = mod; g.osCur.o[2] = Math.max(g.osCur.o[2], sp); g.osCur.t = t; } else { const o = [mod, mod, sp]; R.os.push(o); g.osCur = { o, t }; } } else if (sp < 80) g.osCur = null;
    /* stops (5–60 min stationary) and parking (60 min +) */
    if (sp <= 5) { if (g.still == null) g.still = t; } else if (g.still != null) { const len = (t - g.still) / 6e4; if (len >= 60) R.parks++; else if (len >= 5) R.stops++; g.still = null; }
    /* yard / border visits */
    const zn = bn || (g.inHQ ? 'HQ yard' : null);
    if (zn !== g.zn) { if (g.zn) geoV.push([r.truck_id, g.zn, Math.round(g.znSince / 6e4), Math.round(g.znLast / 6e4), Math.round(g.znMov)]); g.zn = zn; g.znSince = t; g.znMov = 0; }
    if (zn) { if (g.prev && sp > 5) g.znMov += Math.min((t - g.prev.t) / 6e4, 30); g.znLast = t; }
    g.prev = { t, lat, lng, sp, ign: r.ignition === 't', fuel: num(r.fuel_pct), odo: num(r.odometer_km), drv: r.driver_name };
    /* drivers (Trakzee driver field) */
    const dn = (r.driver_name || '').trim().replace(/\s+/g, ' ').toUpperCase();
    if (dn) { let d = drivers[dn]; if (!d) d = drivers[dn] = { name: dn, first: t, last: t, trucks: {}, days: new Set() }; d.last = t; d.trucks[r.truck_id] = t; d.days.add(eatDay(t)); }
  });
  Object.values(G).forEach((g) => Object.entries(g.days).forEach(([d, km]) => { const x = (daily[d] = daily[d] || { km: 0, trucks: 0 }); x.km += km; if (km > 20) x.trucks++; }));
  Object.entries(G).forEach(([id, g]) => { if (g.rep) repDays(id, g.rep); if (g.zn) geoV.push([id, g.zn, Math.round(g.znSince / 6e4), null, Math.round(g.znMov)]); });
  log('positions ' + posRows + ' rows, ' + Object.keys(G).length + ' trucks with GPS · report days ' + Object.values(gpsDays).reduce((a, x) => a + x.length, 0) + ' · zone visits ' + geoV.length);

  /* ---------- tracking report (latest row per truck) + checkpoints ---------- */
  const snaps = await readAll(P('sharepoint_file_snapshots'));
  const tsrLatest = {}; const statusTrend = {};
  await readCsv(P('trip_status_reports'), (r) => {
    if (r.truck_id) { const p = tsrLatest[r.truck_id]; if (!p || +r.snapshot_id > +p.snapshot_id) tsrLatest[r.truck_id] = r; }
    const day = (r.captured_at || '').slice(0, 10); const st = (r.trip_status || '').replace(/[✔✘⚠]\s*/g, '').trim() || 'Unknown';
    const s = (statusTrend[r.snapshot_id] = statusTrend[r.snapshot_id] || { day, c: {} }); s.c[st] = (s.c[st] || 0) + 1;
  });
  const cps = {}; await readCsv(P('checkpoint_progress'), (r) => { const L = tsrLatest[r.truck_id]; if (!L || r.snapshot_id !== L.snapshot_id) return; (cps[r.truck_id] = cps[r.truck_id] || []).push({ leg: r.leg === 'return' ? 'Return' : 'Going', name: title(r.checkpoint_name).replace('Kasumbalesa/Sakania', 'Kasumbalesa / Sakania').replace('Offloading Point', 'Offloading point'), point: r.checkpoint_point || '', in: iso(r.in_at), out: iso(r.out_at) }); });
  const unmatched = await readAll(P('sharepoint_report_unmatched_trucks'));
  // one point per report day (last snapshot of the day)
  const trend = {}; Object.entries(statusTrend).sort((a, b) => +a[0] - +b[0]).forEach(([, v]) => (trend[v.day] = v.c));
  log('tracker reports');

  /* ---------- derived trips ---------- */
  const trips = (await readAll(P('trips'))).map((t) => ({ id: +t.id, truck: t.truck_id, dir: t.direction, tons: num(t.load_tons), origin: title(t.origin).replace('Reoad', 'Reload'), dest: DEST_CANON(t.destination), departed: iso(t.departed_at), planned: num(t.planned_days), arrived: iso(t.arrived_at), status: t.status, note: t.delay_reason }));

  /* ---------- finance ---------- */
  const fin = (await readAll(P('trip_financials'))).map((f) => ({ id: f.source_trip_id || 'ROW-' + f.source_row, truck: f.truck_id || null, reg: f.truck_id ? null : (f.truck_registration_raw || '').toUpperCase().replace(/\s+/g, ''), start: f.trip_start_date || null, end: f.trip_end_date || null, days: num(f.total_trip_days),
    outDest: DEST_CANON(f.outward_destination), outClient: canonClient(f.outward_client), outCargo: title(f.outward_cargo), outTons: num(f.outward_tons), outRate: num(f.outward_rate_per_mt), outRev: num(f.outward_revenue),
    retClient: canonClient(f.return_client), retClientRaw: f.return_client, retCargo: title(f.return_cargo), retTons: num(f.return_tons), retRate: num(f.return_rate_per_mt), retRev: num(f.return_revenue),
    other: num(f.other_income), rev: num(f.total_revenue), cost: { fuel: num(f.cost_fuel), driver: num(f.cost_driver), border: num(f.cost_border_clearing), road: num(f.cost_road_charges), repairs: num(f.cost_repairs), tyres: num(f.cost_tyres), overweight: num(f.cost_overweight_rearrange), penalty: num(f.cost_misc_penalty), other: num(f.cost_other) },
    costExRep: num(f.trip_cost_excl_repairs), demurrage: num(f.demurrage), standing: num(f.standing_charge), profit: num(f.core_profit), ppd: num(f.profit_per_day), row: +f.source_row }));
  fin.forEach((f) => { Object.keys(f.cost).forEach((k) => f.cost[k] == null && delete f.cost[k]); ['outRev', 'retRev', 'rev', 'profit', 'ppd', 'costExRep'].forEach((k) => (f[k] = r2(f[k]))); });
  log('financials ' + fin.length);

  /* ---------- breakdowns ---------- */
  const bdUpd = {}; await readCsv(P('breakdown_updates'), (u) => (bdUpd[u.breakdown_id] = bdUpd[u.breakdown_id] || []).push({ t: iso(u.reported_at), text: u.update_text }));
  const breakdowns = (await readAll(P('breakdowns'))).map((b) => ({ id: +b.id, truck: b.truck_id, issue: /^\d+$/.test(b.issue) ? 'Reported (no description)' : b.issue, loc: title(b.location_desc), reported: iso(b.reported_at), owner: b.owner_name, promised: num(b.promised_hours), resolved: iso(b.resolved_at), status: b.status, via: b.resolution_source, updates: (bdUpd[b.id] || []).sort((x, y) => (x.t < y.t ? -1 : 1)) }));
  const bdManual = (await readAll(P('breakdown_log_manual'))).map((b) => ({ truck: b.truck_id, reg: b.truck_registration_raw, date: b.date_reported, loc: title(b.location), cat: b.category, desc: b.description, status: b.status, cause: b.root_cause, action: b.first_action, upd: [[b.update_1_date, b.update_1_text], [b.update_2_date, b.update_2_text]].filter((u) => u[1]), eta: num(b.eta_until_moves), fixed: b.date_fixed || null, daysDown: num(b.days_down) }));
  // Manual corrections by FCL staff override system values (this export: breakdown status).
  const corrections = await readAll(P('corrections')); let corrApplied = 0;
  corrections.forEach((c) => {
    if (c.entity_type !== 'breakdown') return;
    const b = breakdowns.find((x) => String(x.id) === String(c.entity_id));
    if (!b || !(c.field in b)) return;
    b[c.field] = c.corrected_value;
    b.correction = { from: c.system_value, to: c.corrected_value, reason: c.reason, at: iso(c.corrected_at) };
    if (c.field === 'status' && c.corrected_value === 'resolved' && !b.resolved) b.resolved = iso(c.corrected_at);
    if (!b.via) b.via = 'manual correction';
    corrApplied++;
  });
  log('breakdowns ' + breakdowns.length + ' + manual ' + bdManual.length + ' · corrections applied ' + corrApplied + '/' + corrections.length);
  const contacts = {}; (await readAll(P('whatsapp_contacts'))).forEach((c) => { if (c.identifier && c.known_name) contacts[c.identifier] = c.known_name; });

  /* ---------- fines ---------- */
  const fines = (await readAll(P('fine_penalty_log_manual'))).map((f) => ({ truck: f.truck_id, reg: f.truck_registration_raw, date: f.incident_date || null, tripNo: f.trip_no, dir: f.direction, type: f.fine_type, loc: title(f.location), cur: f.currency, amount: num(f.fine_amount), rearr: num(f.rearrangement_cost), native: num(f.total_cost_native), tzs: num(f.total_cost_tzs), usd: r2(num(f.total_cost_usd)), resolved: f.date_resolved || null, downDays: num(f.down_days), notes: f.notes }));

  /* ---------- alerts ---------- */
  const alerts = (await readAll(P('alerts'))).map((a) => ({ id: +a.id, truck: a.truck_id, type: a.alert_type, sev: a.severity, msg: a.message, created: iso(a.created_at), ack: iso(a.acknowledged_at), resolved: iso(a.resolved_at) }));

  /* ---------- WhatsApp + extracted events ---------- */
  // Every captured message, compact, for the AI agents: g = group names, s = sender names,
  // m = [groupIndex, minutes since 1970 (UTC), senderIndex, text]. Phone numbers are masked above.
  const waLog = (list) => {
    const g = [], s = [], gi = {}, si = {};
    const ix = (arr, map, v) => (map[v] ??= arr.push(v) - 1);
    const m = list.filter((x) => (x.x || '').trim()).map((x) => [ix(g, gi, x.g), Math.round(x.t / 6e4), ix(s, si, x.s || ''), x.x.slice(0, 1500)]);
    return { g, s, m };
  };
  const allGroups = await readAll(P('whatsapp_groups'));
  const groups = allGroups.filter((g) => g.capture_enabled === 't').map((g) => ({ name: g.display_name, cat: g.category }));
  // only groups FCL switched on for capture; anything else (an unrelated group that slipped in) is left out
  const captured = new Set(allGroups.filter((g) => g.capture_enabled === 't').flatMap((g) => [g.display_name, g.jid]));
  const msgs = []; const msgDaily = {}; const msgByGroup = {};
  await readCsv(P('whatsapp_messages'), (m) => { if (!captured.has(m.group_name)) return; const t = ms(m.sent_at); const d = eatDay(t); msgDaily[d] = (msgDaily[d] || 0) + 1; msgByGroup[m.group_name] = (msgByGroup[m.group_name] || 0) + 1; msgs.push({ id: +m.id, g: m.group_name, s: contacts[m.sender] || (/@lid$|^\d{6,}@/.test(m.sender) || !m.sender ? '' : maskPhone(m.sender)), x: maskPhone(m.message_text || ''), t }); });
  msgs.sort((a, b) => b.t - a.t);
  const msgIdx = {}; msgs.forEach((m) => (msgIdx[m.id] = m));
  const evCount = {}; const evDaily = {}; const events = [];
  await readCsv(P('events'), (e) => { evCount[e.event_type] = (evCount[e.event_type] || 0) + 1; const t = ms(e.created_at); const d = eatDay(t); const x = (evDaily[d] = evDaily[d] || {}); x[e.event_type] = (x[e.event_type] || 0) + 1; if (e.event_type !== 'other') { let det = ''; try { det = JSON.parse(e.extracted_data).detail || ''; } catch (err) { /* ignore */ } events.push({ id: +e.id, msg: +e.whatsapp_message_id, truck: e.truck_id, type: e.event_type, loc: title(e.location_desc), conf: e.confidence, detail: maskPhone(det), t: iso(e.created_at) }); } });
  events.sort((a, b) => (a.t < b.t ? 1 : -1));
  log('whatsapp ' + msgs.length + ' messages, ' + events.length + ' non-"other" events');

  /* ---------- assemble assets ---------- */
  const assets = trucks.map((t) => {
    const g = G[t.id]; const p = g && g.prev; const i = ins[t.id]; const fc = fineChk[t.id]; const pk = parkChk[t.id]; const L = tsrLatest[t.id];
    const a = { id: t.id, reg: fmtReg(t.registration), type: t.asset_type, owner: t.owner_company, status: t.status, oosReason: t.out_of_service_reason || null, oosAt: t.out_of_service_at ? t.out_of_service_at.slice(0, 10) : null, gpsUnit: !!t.imei, year: num(t.manufacture_year), purchased: t.purchase_date || null,
      ins: i ? { status: i.status, insurer: title(i.insurer), start: i.cover_start || null, end: i.cover_end || null, note: i.cover_note_number, premium: num(i.premium_amount), cur: i.premium_currency, checked: iso(i.checked_at) } : null,
      fine: fc ? { has: fc.has_fine === 't', amount: num(fc.amount), count: num(fc.fine_count), checked: iso(fc.checked_at) } : null,
      parking: pk ? { status: pk.status, outstanding: num(pk.total_outstanding), checked: iso(pk.checked_at) } : null,
      note: (notes.find((n) => n.truck_id === t.id) || {}).note || null };
    if (p) a.gps = { lat: r5(p.lat), lng: r5(p.lng), t: new Date(p.t).toISOString(), speed: p.sp, ign: p.ign, fuel: p.fuel, driver: p.drv ? title(p.drv) : null, km24: Math.round(g.km24), km7: Math.round(g.km7), km30: Math.round(g.km30), km90: Math.round(g.km90), lastMove: g.lastMove ? new Date(g.lastMove).toISOString() : null, inYard: !!g.inHQ, border: g.inB || null, borderSince: g.bSince ? new Date(g.bSince).toISOString() : null, fixes: g.n,
      fixes24: g.n24 || 0, max24: Math.round(g.mx24 || 0),
      /* last-24 h route, one point every 5 min: [lat, lng, km/h, minutes since the epoch] */
      trail: g.trail.map((x) => [x[0], x[1], x[3], Math.round(x[2] / 6e4)]) };
    if (L) a.tracker = { snap: +L.snapshot_id, at: iso(L.captured_at), tripNo: L.trip_no, client: canonClient(L.client) || title(L.client), loc: L.location, phase: L.status, cargo: title(L.cargo), from: title(L.loading_point), to: DEST_CANON(L.destination), alloc: title(L.allocation), retClient: canonClient(L.return_client) || title(L.return_client), retCargo: (L.return_cargo || '').replace(/^Loose:\s*/i, ''), retTo: L.return_destination,
      dates: { wsIn: L.workshop_in, wsOut: L.workshop_out, atLoading: L.arrive_at_loading, loaded: L.loading_date, exitPort: L.exit_port, start: L.start_date, offloaded: L.offloaded_outbound, pod: L.pod, atMine: L.arrival_mine, loadedMine: L.loaded_mine, eseal: L.document_eseal, escortExit: L.escort_exit_mine, offloadedRet: L.offloaded_return },
      tripDays: num(L.total_trip_days_from_start) > 10000 ? null : num(L.total_trip_days_from_start), daysAtLoc: num(L.days_at_current_location), remarks: L.remarks, health: (L.trip_status || '').replace(/[✔✘⚠]\s*/g, '').trim() || null, tonsOut: num(L.outbound_tons), tonsIn: num(L.inbound_tons), cps: cps[t.id] || [] };
    return a;
  });

  /* gate log from HQ geofence crossings (last 30 days) */
  const gateLog = gate.filter((x) => x.t >= since30).sort((a, b) => b.t - a.t).map((x) => ({ truck: x.truck, type: x.type, t: new Date(x.t).toISOString(), mins: x.prevSince ? Math.round((x.t - x.prevSince) / 6e4) : null }));
  /* border dwell stats (last 30 days, visits > 30 min) */
  const bStats = {}; borderVisits.filter((v) => v.to >= since30 && v.to - v.from > 30 * 6e4).forEach((v) => { const s = (bStats[v.border] = bStats[v.border] || { n: 0, h: 0, max: 0 }); const h = (v.to - v.from) / 36e5; s.n++; s.h += h; s.max = Math.max(s.max, h); });
  Object.values(bStats).forEach((s) => { s.avg = r2(s.h / s.n); s.max = r2(s.max); delete s.h; });

  const driverList = Object.values(drivers).map((d) => { const lastTruck = Object.entries(d.trucks).sort((a, b) => b[1] - a[1])[0][0]; return { name: title(d.name), first: new Date(d.first).toISOString(), last: new Date(d.last).toISOString(), truck: lastTruck, trucks: Object.keys(d.trucks).length, days: d.days.size }; }).sort((a, b) => (a.last < b.last ? 1 : -1));

  const data = {
    meta: {
      company: 'Fidahussein & Company Ltd (FCL)', snapshot: SNAPSHOT, built: new Date().toISOString(), corridor: 'Dar es Salaam – Tunduma/Nakonde – Kasumbalesa – Kolwezi',
      gpsFrom: new Date(minT).toISOString(), gpsTo: new Date(maxT).toISOString(), gpsRows: posRows,
      trackerLast: iso(snaps.map((s) => s.downloaded_at).filter(Boolean).sort().pop()), trackerSnapshots: snaps.length,
      financeLastImport: '2026-11-22T12:00:00Z', currencyNote: 'Finance trip figures do not state a currency. Magnitudes indicate USD — to be confirmed by FCL Finance.',
      whatsappGaps: [['2026-10-14T07:45:00Z', '2026-10-15T12:54:00Z', 'Bridge phone changed'], ['2026-11-16T20:48:00Z', '2026-12-01T07:46:00Z', 'WhatsApp client outdated']],
      gaps: ['Truck–trailer pairing', 'Driver register (phone, licence, passport)', 'Agreed rates per route and client', 'Fuel consumption norms, fuel issues and LPOs', 'Chassis / VIN, make and model', 'Road licence and permit expiry', 'Geofences for loading and offloading sites', 'Customer master data (contacts, TIN, terms)'],
      quality: ['Tracking report import stopped on 24 Nov 2026 (SharePoint folder reorganised).', 'Finance and manual tracker imports stopped on 22 Nov 2026.', 'WhatsApp not captured 16 Nov – 1 Dec 2026.', 'Breakdowns and events extracted from WhatsApp are machine output — treat as leads.', 'Client and destination names are free text; variants have been merged.', 'T593EHR in manual trackers is a typo for T593EHF.', 'T916ETK GPS unit not mapped — no positions.', 'trips.cargo says SULPHUR for inbound copper trips; cargo is taken from the tracking report.'],
      unmatched: unmatched.map((u) => u.normalized_registration),
    },
    assets, trips, fin, breakdowns, bdManual, fines, alerts, gateLog, borderStats: bStats,
    drivers: driverList, geofences, known, locMap,
    gpsDays: (() => { const ix = {}; driverList.forEach((d, i) => { ix[d.name] = i; }); Object.values(gpsDays).forEach((rows) => rows.forEach((x) => { x[16] = x[16] != null && ix[title(x[16])] != null ? ix[title(x[16])] : null; })); return gpsDays; })(),
    geoVisits: geoV,
    gpsDaily: Object.keys(daily).sort().map((d) => [d, Math.round(daily[d].km), daily[d].trucks]),
    trackerTrend: Object.keys(trend).sort().map((d) => [d, trend[d]]),
    whatsapp: { groups: groups.map((g) => ({ ...g, msgs: msgByGroup[g.name] || 0 })), total: msgs.length, daily: Object.keys(msgDaily).sort().map((d) => [d, msgDaily[d]]), recent: msgs.slice(0, 400).map((m) => ({ g: m.g, s: m.s, x: m.x.slice(0, 600), t: new Date(m.t).toISOString() })), log: waLog(msgs) },
    events: { counts: evCount, daily: Object.keys(evDaily).sort().map((d) => [d, evDaily[d]]), recent: events.slice(0, 500).map((e) => ({ ...e, text: (msgIdx[e.msg] || {}).x ? msgIdx[e.msg].x.slice(0, 300) : '' })) },
  };
  const js = '/* Generated by tools/build-fcl-data.cjs from the fcl-ops export of ' + SNAPSHOT + '. Do not edit by hand.\n   Contains FCL personal data (driver names, WhatsApp messages): keep within the project. */\nwindow.FCL_DATA = ' + JSON.stringify(data) + ';\n';
  fs.writeFileSync(OUT, js);
  log('wrote ' + path.relative(process.cwd(), OUT) + ' · ' + (js.length / 1048576).toFixed(2) + ' MB');
  log('assets ' + assets.length + ' · with GPS ' + assets.filter((a) => a.gps).length + ' · with tracker ' + assets.filter((a) => a.tracker).length + ' · drivers ' + driverList.length + ' · gate moves ' + gateLog.length + ' · borders ' + JSON.stringify(bStats));
})().catch((e) => { console.error(e); process.exit(1); });
