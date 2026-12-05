/* FCL Fleet — UI toolkit: helpers, icons, components, tables, charts, overlays */
(function () {
  'use strict';
  const UI = (window.UI = {});

  /* ---------------- helpers ---------------- */
  const esc = (UI.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  UI.attr = (o) => Object.entries(o || {}).filter(([, v]) => v != null && v !== false).map(([k, v]) => (v === true ? k : `${k}="${esc(v)}"`)).join(' ');
  const money = (UI.money = (n, d) => {
    if (n == null || isNaN(n)) return '—';
    const neg = n < 0; const a = Math.abs(n);
    let s;
    if (d === 'k') s = a >= 1e6 ? '$' + (a / 1e6).toFixed(2) + 'M' : a >= 1e3 ? '$' + (a / 1e3).toFixed(a >= 1e5 ? 0 : 1) + 'k' : '$' + Math.round(a);
    else s = '$' + a.toLocaleString('en-US', { maximumFractionDigits: d == null ? 0 : d, minimumFractionDigits: d == null ? 0 : d });
    return (neg ? '−' : '') + s;
  });
  UI.num = (n, d = 0) => (n == null || isNaN(n) ? '—' : Number(n).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d }));
  UI.pct = (n, d = 0) => (n == null || isNaN(n) ? '—' : (n * 100).toFixed(d) + '%');
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  // FCL works in Tanzania: every date and time is shown in East Africa Time (UTC+3), whatever the viewer's computer is set to.
  UI.TZ_OFFSET = 3 * 36e5;
  UI.eat = (x) => { const t = new Date(x).getTime(); return new Date(t + UI.TZ_OFFSET); };
  const p2 = (n) => String(n).padStart(2, '0');
  UI.date = (iso, withTime) => {
    if (!iso) return '—';
    const t = new Date(iso); if (isNaN(t)) return iso;
    const d = /^\d{4}-\d{2}-\d{2}$/.test(String(iso)) ? t : UI.eat(t);
    const s = d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear();
    return withTime ? d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ', ' + p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()) : s;
  };
  UI.time = (iso) => { const d = UI.eat(iso); return p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()); };
  UI.longDate = (x = new Date()) => { const d = UI.eat(x); return DAY[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); };
  UI.eatHour = () => UI.eat(Date.now()).getUTCHours();
  // Reference 'now' for relative times. With a data snapshot loaded, times are measured from the snapshot,
  // so "2 h ago" stays true to the data however many days later the app is opened.
  UI.refTime = null;
  UI.now = () => (UI.refTime != null ? UI.refTime : Date.now());
  UI.daysFrom = (iso) => Math.ceil((new Date(iso) - UI.now()) / 864e5);
  UI.ago = (iso) => {
    const m = Math.round((UI.now() - new Date(iso)) / 6e4);
    if (m < 1) return 'just now'; if (m < 60) return m + ' min ago';
    const h = Math.round(m / 60); if (h < 24) return h + ' h ago';
    return Math.round(h / 24) + ' d ago';
  };
  UI.initials = (n) => String(n || '?').replace(/[^A-Za-z ]/g, ' ').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  UI.uid = (p) => p + Math.random().toString(36).slice(2, 7).toUpperCase();
  UI.debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  UI.download = (name, text, type = 'text/csv') => {
    const blob = new Blob([text], { type }); const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  };
  UI.csv = (rows, cols) => {
    const q = (v) => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    return [cols.map((c) => q(c.label)).join(',')].concat(rows.map((r) => cols.map((c) => q(c.csv ? c.csv(r) : r[c.key])).join(','))).join('\n');
  };

  /* ---------------- callbacks registry (for inline handlers) ---------------- */
  const CB = new Map(); let cbn = 0;
  UI.cb = (fn) => { const id = 'c' + ++cbn; CB.set(id, fn); return id; };
  UI.runCb = (id, el, ev) => { const f = CB.get(id); if (f) f(el, ev); };
  UI.clearCbs = () => { if (CB.size > 6000 && !document.querySelector('.ov')) CB.clear(); };
  UI.on = (fn) => `data-action="cb" data-cb="${UI.cb(fn)}"`;

  /* ---------------- icons (lucide-style strokes) ---------------- */
  const P = {
    dashboard: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
    map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>',
    route: '<circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/>',
    truck: '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.62l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    fuel: '<path d="M3 22h12M4 9h10M14 22V4a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v18"/><path d="M14 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 4 0V9.83a2 2 0 0 0-.59-1.42L18 5"/>',
    wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
    box: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/>',
    briefcase: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
    dollar: '<path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
    receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8M12 17.5v-11"/>',
    shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
    sparkles: '<path d="M12 3l1.8 4.6L18 9.5l-4.2 1.9L12 16l-1.8-4.6L6 9.5l4.2-1.9z"/><path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>',
    zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
    plug: '<path d="M12 22v-5M9 8V2M15 8V2M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8z"/>',
    chart: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9M13 17V5M8 17v-3"/>',
    settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    chevronDown: '<path d="m6 9 6 6 6-6"/>', chevronRight: '<path d="m9 18 6-6-6-6"/>', chevronLeft: '<path d="m15 18-6-6 6-6"/>', chevronsLeft: '<path d="m11 17-5-5 5-5M18 17l-5-5 5-5"/>',
    arrowUp: '<path d="m5 12 7-7 7 7M12 19V5"/>', arrowDown: '<path d="M12 5v14M19 12l-7 7-7-7"/>', arrowRight: '<path d="M5 12h14M12 5l7 7-7 7"/>',
    sort: '<path d="m7 15 5 5 5-5M7 9l5-5 5 5"/>',
    more: '<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>',
    moreH: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
    filter: '<path d="M22 3H2l8 9.46V19l4 2v-8.54z"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
    checkCircle: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
    xCircle: '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6M9 9l6 6"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
    eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
    file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4M10 13H8M16 17H8M16 13h-2"/>',
    printer: '<path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>',
    send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
    message: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
    mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
    phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>', sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
    help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
    database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5M3 12a9 3 0 0 0 18 0"/>',
    building: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M9 22v-4h6v4M8 6h.01M16 6h.01M12 6h.01M12 10h.01M12 14h.01M16 10h.01M16 14h.01M8 10h.01M8 14h.01"/>',
    key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3"/>',
    lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    gauge: '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
    tyre: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="4"/><path d="M12 2v6M12 16v6M2 12h6M16 12h6"/>',
    pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
    navigation: '<path d="m3 11 19-9-9 19-2-8z"/>',
    flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1zM4 22v-7"/>',
    layers: '<path d="m12 2 10 5-10 5L2 7z"/><path d="m2 17 10 5 10-5M2 12l10 5 10-5"/>',
    maximize: '<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>',
    minus: '<path d="M5 12h14"/>',
    play: '<path d="m6 3 14 9-14 9z"/>',
    share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.59 13.51 6.83 3.98M15.41 6.51l-6.82 3.98"/>',
    copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
    trendUp: '<path d="m22 7-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/>', trendDown: '<path d="m22 17-8.5-8.5-5 5L2 7"/><path d="M16 17h6v-6"/>',
    cart: '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
    card: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>',
    globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20"/>',
    smartphone: '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M12 18h.01"/>',
    camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3"/>',
    qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3"/>',
    star: '<path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z"/>',
    package: '<path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/>',
    clipboard: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="m9 14 2 2 4-4"/>',
    grid: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    hand: '<path d="M18 11V6a2 2 0 0 0-4 0v1M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>',
    border: '<path d="M4 22V4M20 22V4M4 12h16"/><circle cx="12" cy="7" r="2"/>',
    database2: '<path d="M4 6h16M4 12h16M4 18h7"/>',
    whatsapp: '<path d="M3 21l1.65-3.8a9 9 0 1 1 3.4 2.9z"/><path d="M9 10a.5.5 0 0 0 1 0V9a.5.5 0 0 0-1 0v1a5 5 0 0 0 5 5h1a.5.5 0 0 0 0-1h-1a.5.5 0 0 0 0 1"/>',
  };
  UI.icon = (name, size = 18, extra = '') => `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" ${extra}>${P[name] || P.info}</svg>`;
  const ic = UI.icon;

  /* ---------------- small components ---------------- */
  const TONES = {
    green: ['Active', 'Available', 'Valid', 'Paid', 'Approved', 'Cleared', 'Delivered', 'Online', 'Live', 'Connected', 'OK', 'Settled', 'Completed', 'On time', 'In stock', 'Filled', 'Released', 'Won', 'Enabled', 'Received', 'Done', 'Invoiced', 'Accepted', 'Early'],
    blue: ['Snapshot', 'On trip', 'In transit', 'Sent', 'Confirmed', 'In repair', 'Assigned', 'Scheduled', 'Invited', 'Ready', 'Running', 'Ordered', 'Truck assigned', 'Open'],
    amber: ['Requested', 'Ready · not sending', 'Loading', 'Pending', 'Pending approval', 'Awaiting approval', 'Review', 'Expiring', 'Due', 'Waiting parts', 'Diagnosed', 'Retrying', 'Low stock', 'Watch', 'Draft', 'Quotation', 'Resting', 'Assessor visit', 'With insurer', 'At risk', 'Partially paid', 'Rotate', 'Check alignment', 'Medium', 'Reorder'],
    red: ['Breakdown', 'Stopped', 'Expired', 'Overdue', 'Flagged', 'On hold', 'Rejected', 'Investigating', 'Late', 'Offline', 'Blocked', 'Replace', 'Critical', 'High', 'Failed', 'Out of stock', 'Suspended', 'Lost'],
    purple: ['At border', 'QC & release', 'Customs', 'Planned'],
    gray: ['Idle', 'On leave', 'Not connected', 'Inactive', 'Disabled', 'Low', 'Reported', 'Cancelled', 'Archived', 'Paused'],
  };
  UI.tone = (s) => { for (const t in TONES) if (TONES[t].includes(s)) return t; if (/^Query/.test(s)) return 'red'; if (/late/i.test(s)) return 'red'; return 'gray'; };
  UI.badge = (text, tone, nodot) => `<span class="badge ${tone || UI.tone(text)}${nodot ? ' nodot' : ''}">${esc(text)}</span>`;
  UI.scoreTone = (n) => (n >= 85 ? 'tone-green' : n >= 70 ? 'tone-amber' : 'tone-red');
  UI.score = (n) => `<span class="score ${UI.scoreTone(n)}">${n}</span>`;
  UI.delta = (v, opts = {}) => {
    if (v == null || v === '') return '';
    const n = typeof v === 'number' ? v : parseFloat(String(v).replace('−', '-'));
    const good = opts.invert ? n < 0 : n > 0;
    const cls = n === 0 || isNaN(n) ? 'flat' : good ? 'up' : 'down';
    const txt = typeof v === 'number' ? (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v) + (opts.unit || '%') : v;
    return `<span class="delta ${cls}">${n > 0 ? ic('arrowUp', 11) : n < 0 ? ic('arrowDown', 11) : ''}${esc(txt)}</span>`;
  };
  UI.kpi = (k) => `
    <div class="kpi${k.action ? ' clickable' : ''}" ${k.action || ''}>
      <div class="kpi-top"><span class="kpi-label">${esc(k.label)}</span>${k.icon ? `<span class="kpi-ic tone-${k.tone || 'gray'}">${ic(k.icon, 16)}</span>` : ''}</div>
      <div class="kpi-value">${k.value}</div>
      <div class="kpi-foot"><span>${k.delta != null ? UI.delta(k.delta, k) + ' ' : ''}${k.sub ? `<span>${esc(k.sub)}</span>` : ''}</span>${k.spark ? UI.spark(k.spark, k.sparkColor) : ''}</div>
    </div>`;
  UI.kpis = (list) => `<section class="kpis">${list.map(UI.kpi).join('')}</section>`;
  UI.card = (o) => `
    <section class="card ${o.cls || ''}" ${o.attrs || ''}>
      ${o.title ? `<div class="card-head"><div><div class="card-title">${o.title}</div>${o.sub ? `<div class="card-sub">${o.sub}</div>` : ''}</div>${o.actions ? `<div class="row wrap">${o.actions}</div>` : ''}</div>` : ''}
      ${o.raw ? o.body : `<div class="card-body">${o.body || ''}</div>`}
      ${o.foot ? `<div class="card-foot">${o.foot}</div>` : ''}
    </section>`;
  UI.btn = (label, o = {}) => `<button class="btn ${o.cls || ''}" ${o.on ? UI.on(o.on) : ''} ${o.attrs || ''} ${o.title ? `title="${esc(o.title)}"` : ''}>${o.icon ? ic(o.icon, o.iconSize || 16) : ''}${label ? `<span>${label}</span>` : ''}</button>`;
  UI.iconBtn = (icon, title, on, cls = '') => `<button class="icon-btn ${cls}" title="${esc(title)}" aria-label="${esc(title)}" ${on ? UI.on(on) : ''}>${ic(icon, 18)}</button>`;
  UI.switch = (on, fn, o = {}) => `<button class="switch ${o.cls || ''}" role="switch" aria-checked="${on ? 'true' : 'false'}" aria-label="${esc(o.label || 'Toggle')}" ${UI.on(fn)}></button>`;
  UI.tabs = (items, active, onPick) => `<div class="tabs" role="tablist">${items.map((t) => `<button class="tab${t.id === active ? ' active' : ''}" role="tab" aria-selected="${t.id === active}" ${UI.on(() => onPick(t.id))}>${t.icon ? ic(t.icon, 15) : ''}${esc(t.label)}${t.count != null ? `<span class="cnt">${t.count}</span>` : ''}</button>`).join('')}</div>`;
  UI.seg = (items, active, onPick) => `<div class="seg" role="group">${items.map((t) => `<button class="${t.id === active ? 'active' : ''}" aria-pressed="${t.id === active}" ${UI.on(() => onPick(t.id))}>${esc(t.label)}</button>`).join('')}</div>`;
  UI.chips = (items, active, onPick) => `<div class="row wrap">${items.map((t) => `<button class="chip${t.id === active ? ' active' : ''}" ${UI.on(() => onPick(t.id))}>${esc(t.label)}${t.count != null ? ` <span class="faint">${t.count}</span>` : ''}</button>`).join('')}</div>`;
  UI.progress = (p, color) => `<div class="progress"><span style="width:${Math.max(0, Math.min(100, p))}%;${color ? 'background:' + color : ''}"></span></div>`;
  UI.empty = (o) => `
    <div class="empty ${o.sm ? 'sm' : ''}">
      <div class="empty-ic">${ic(o.icon || 'database', 24)}</div>
      <h3>${esc(o.title || 'Nothing here yet')}</h3>
      ${o.text ? `<p>${esc(o.text)}</p>` : ''}
      ${o.actions ? `<div class="row wrap" style="justify-content:center">${o.actions}</div>` : ''}
    </div>`;
  UI.pageHead = (o) => `
    <div class="page-head">
      <div>
        <div class="crumbs">${ic('dashboard', 13)}<span>FCL Fleet</span>${ic('chevronRight', 12)}<span>${esc(o.section || '')}</span></div>
        <h1 class="page-title">${esc(o.title)}</h1>
        ${o.sub ? `<div class="page-sub">${o.sub}</div>` : ''}
      </div>
      <div class="page-actions">${o.actions || ''}</div>
    </div>`;
  UI.avatar = (name, cls = '', color) => `<span class="avatar ${cls}" ${color ? `style="background:${color}"` : ''}>${esc(UI.initials(name))}</span>`;
  const AV = ['#475467', '#C2410C', '#175CD3', '#067647', '#5925DC', '#B54708', '#0E7090'];
  UI.avColor = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return AV[h % AV.length]; };
  UI.person = (name, sub) => `<div class="row" style="gap:10px">${UI.avatar(name, 'sm', UI.avColor(name))}<div style="min-width:0"><div class="cell-main">${esc(name)}</div>${sub ? `<div class="cell-sub">${esc(sub)}</div>` : ''}</div></div>`;

  /* ---------------- data table ---------------- */
  // cfg: {id, columns:[{key,label,render,sort,align,cls,csv,width}], rows, search:[keys], filters:{key,options}, pageSize, onRow, rowMenu:(r)=>items, bulk:[{label,icon,on(ids)}], empty, toolbar, title}
  UI.tableState = {};
  UI.table = (cfg) => {
    const st = (UI.tableState[cfg.id] = UI.tableState[cfg.id] || { q: '', sort: cfg.defaultSort || null, dir: cfg.defaultDir || 'asc', page: 1, sel: new Set(), filter: 'all' });
    const rerender = () => window.App && App.render();
    let rows = cfg.rows.slice();
    if (cfg.filter && st.filter !== 'all') rows = rows.filter((r) => cfg.filter.fn(r, st.filter));
    if (st.q && cfg.search) {
      const q = st.q.toLowerCase();
      rows = rows.filter((r) => cfg.search.some((k) => String(typeof k === 'function' ? k(r) : r[k] ?? '').toLowerCase().includes(q)));
    }
    if (st.sort) {
      const col = cfg.columns.find((c) => c.key === st.sort);
      const get = col && col.sortVal ? col.sortVal : (r) => r[st.sort];
      rows.sort((a, b) => { const x = get(a), y = get(b); const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''), undefined, { numeric: true }); return st.dir === 'asc' ? r : -r; });
    }
    const total = rows.length; const ps = cfg.pageSize || 10; const pages = Math.max(1, Math.ceil(total / ps));
    if (st.page > pages) st.page = pages;
    const view = cfg.noPaging ? rows : rows.slice((st.page - 1) * ps, st.page * ps);
    const idKey = cfg.idKey || 'id';
    const allSel = view.length && view.every((r) => st.sel.has(r[idKey]));
    const exportCsv = () => { UI.download((cfg.exportName || cfg.id) + '.csv', UI.csv(rows, cfg.columns.filter((c) => c.label && c.csv !== false))); UI.toast('Export ready', total + ' rows downloaded as CSV', 'success'); };
    const searchId = 'tq-' + cfg.id;
    const tools = cfg.tools === false ? '' : `
      <div class="tbl-tools">
        <div class="row wrap" style="gap:10px">
          ${cfg.search ? `<div class="input-icon">${ic('search', 16)}<input id="${searchId}" class="input sm" placeholder="${esc(cfg.searchPlaceholder || 'Search…')}" value="${esc(st.q)}" data-input="${UI.cb((el) => { st.q = el.value; st.page = 1; rerender(); })}"></div>` : ''}
          ${cfg.filter ? UI.chips(cfg.filter.options.map((o) => ({ ...o, count: o.id === 'all' ? cfg.rows.length : cfg.rows.filter((r) => cfg.filter.fn(r, o.id)).length })), st.filter, (v) => { st.filter = v; st.page = 1; rerender(); }) : ''}
        </div>
        <div class="row">${cfg.toolbar || ''}${cfg.exportable !== false ? `<button class="btn sm" ${UI.on(exportCsv)}>${ic('download', 15)}<span>Export</span></button>` : ''}</div>
      </div>`;
    const bulk = cfg.bulk && st.sel.size ? `<div class="bulk-bar"><span>${st.sel.size} selected</span>${cfg.bulk.map((b) => `<button class="btn" ${UI.on(() => { b.on([...st.sel]); st.sel.clear(); rerender(); })}>${b.icon ? ic(b.icon, 14) : ''}${esc(b.label)}</button>`).join('')}<span class="grow"></span><button class="btn" ${UI.on(() => { st.sel.clear(); rerender(); })}>Clear</button></div>` : '';
    const head = `<tr>${cfg.bulk ? `<th class="cb"><input type="checkbox" aria-label="Select all" ${allSel ? 'checked' : ''} ${UI.on(() => { view.forEach((r) => (allSel ? st.sel.delete(r[idKey]) : st.sel.add(r[idKey]))); rerender(); })}></th>` : ''}${cfg.columns.map((c) => {
      const sortable = c.sort !== false && c.label;
      const sorted = st.sort === c.key;
      return `<th class="${sortable ? 'sortable' : ''} ${sorted ? 'sorted' : ''} ${c.align === 'right' ? 'right' : ''}" ${c.width ? `style="width:${c.width}"` : ''} ${sortable ? UI.on(() => { if (st.sort === c.key) st.dir = st.dir === 'asc' ? 'desc' : 'asc'; else { st.sort = c.key; st.dir = c.align === 'right' ? 'desc' : 'asc'; } rerender(); }) : ''}>${esc(c.label || '')}${sortable ? ic(sorted ? (st.dir === 'asc' ? 'arrowUp' : 'arrowDown') : 'sort', 12, 'class="sort-ic"') : ''}</th>`;
    }).join('')}${cfg.rowMenu ? '<th class="act"></th>' : ''}</tr>`;
    const body = view.map((r) => {
      const sel = st.sel.has(r[idKey]);
      return `<tr class="${cfg.onRow ? 'clickable' : ''} ${sel ? 'selected' : ''}" ${cfg.onRow ? UI.on((el, ev) => { if (ev.target.closest('.cb,.act,button,a,input')) return; cfg.onRow(r); }) : ''}>
        ${cfg.bulk ? `<td class="cb"><input type="checkbox" aria-label="Select row" ${sel ? 'checked' : ''} ${UI.on(() => { sel ? st.sel.delete(r[idKey]) : st.sel.add(r[idKey]); rerender(); })}></td>` : ''}
        ${cfg.columns.map((c) => `<td class="${c.align === 'right' ? 'right num' : ''} ${c.cls || ''}">${c.render ? c.render(r) : esc(r[c.key])}</td>`).join('')}
        ${cfg.rowMenu ? `<td class="act"><button class="icon-btn" style="width:32px;height:32px" aria-label="Row actions" ${UI.on((el) => UI.menu(el, cfg.rowMenu(r)))}>${ic('more', 16)}</button></td>` : ''}
      </tr>`;
    }).join('');
    const pagesBtns = () => {
      const out = []; const p = st.page;
      const push = (n) => out.push(`<button class="${n === p ? 'active' : ''}" ${UI.on(() => { st.page = n; rerender(); })}>${n}</button>`);
      for (let n = 1; n <= pages; n++) { if (n === 1 || n === pages || Math.abs(n - p) <= 1) push(n); else if (out[out.length - 1] !== '…') out.push('…'); }
      return out.map((x) => (x === '…' ? '<span class="faint">…</span>' : x)).join('');
    };
    const foot = cfg.noPaging || total <= ps ? (cfg.footNote ? `<div class="tbl-foot"><span>${cfg.footNote}</span></div>` : '') : `
      <div class="tbl-foot"><span>Showing ${(st.page - 1) * ps + 1}–${Math.min(total, st.page * ps)} of ${UI.num(total)}</span>
        <div class="pager"><button ${st.page === 1 ? 'disabled' : ''} aria-label="Previous" ${UI.on(() => { st.page--; rerender(); })}>${ic('chevronLeft', 14)}</button>${pagesBtns()}<button ${st.page === pages ? 'disabled' : ''} aria-label="Next" ${UI.on(() => { st.page++; rerender(); })}>${ic('chevronRight', 14)}</button></div></div>`;
    const emptyHtml = !cfg.rows.length ? UI.empty(cfg.empty || {}) : !total ? UI.empty({ icon: 'search', title: 'No matching records', text: 'Try a different search or clear the filters.', sm: true, actions: `<button class="btn sm" ${UI.on(() => { st.q = ''; st.filter = 'all'; rerender(); })}>Clear filters</button>` }) : '';
    return `${tools}${bulk}${emptyHtml || `<div class="tbl-wrap"><table class="tbl ${cfg.compact ? 'compact' : ''}"><thead>${head}</thead><tbody>${body}</tbody></table></div>${foot}`}`;
  };
  UI.tableCard = (cfg) => UI.card({ title: cfg.title, sub: cfg.sub, actions: cfg.actions, cls: 'flush', raw: true, body: `<div style="${cfg.title ? 'margin-top:14px;border-top:1px solid var(--border)' : ''}">${UI.table(cfg)}</div>` });

  /* ---------------- charts ---------------- */
  UI.spark = (vals, color = 'var(--c1)', w = 84, h = 28) => {
    if (!vals || !vals.length) return '';
    const mn = Math.min(...vals), mx = Math.max(...vals), r = mx - mn || 1;
    const pts = vals.map((v, i) => [(i / (vals.length - 1)) * w, h - 3 - ((v - mn) / r) * (h - 6)]);
    const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
    const gid = 'sg' + Math.random().toString(36).slice(2, 7);
    return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><defs><linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".25"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs><path d="${d} L${w} ${h} L0 ${h}Z" fill="url(#${gid})"/><path d="${d}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  };
  const niceMax = (v) => { const p = Math.pow(10, Math.floor(Math.log10(v || 1))); const n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p; };
  // grouped bars + optional line series
  UI.barChart = (o) => {
    const W = 760, H = o.height || 260, L = 48, R = 12, T = 12, B = 28;
    const n = o.labels.length; const bars = o.series.filter((s) => s.type !== 'line'); const lines = o.series.filter((s) => s.type === 'line');
    const mx = niceMax(Math.max(...o.series.flatMap((s) => s.values)) * 1.08);
    const y = (v) => T + (H - T - B) * (1 - v / mx); const slot = (W - L - R) / n; const bw = Math.min(22, (slot * 0.7) / bars.length);
    const fmt = o.format || ((v) => v);
    let g = '';
    for (let i = 0; i <= 4; i++) { const v = (mx / 4) * i; g += `<line class="grid-line" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${esc(fmt(v, true))}</text>`; }
    o.labels.forEach((lab, i) => {
      const cx = L + slot * i + slot / 2;
      const tip = o.labels[i] + '\n' + o.series.map((s) => s.name + ': ' + fmt(s.values[i])).join('\n');
      g += `<rect x="${L + slot * i}" y="${T}" width="${slot}" height="${H - T - B}" fill="transparent" data-tip="${esc(tip)}" class="hit"/>`;
      bars.forEach((s, j) => { const x = cx - (bw * bars.length) / 2 + j * bw + 1; const yy = y(s.values[i]); g += `<rect x="${x}" y="${yy}" width="${bw - 2}" height="${Math.max(0, H - B - yy)}" rx="3" fill="${s.color}" pointer-events="none"/>`; });
      const every = Math.ceil(n / 12); if (i % every === 0) g += `<text x="${cx}" y="${H - 8}" text-anchor="middle">${esc(lab)}</text>`;
    });
    lines.forEach((s) => {
      const pts = s.values.map((v, i) => [L + slot * i + slot / 2, y(v)]);
      g += `<path d="${pts.map((p, i) => (i ? 'L' : 'M') + p[0] + ' ' + p[1]).join(' ')}" fill="none" stroke="${s.color}" stroke-width="2.5" stroke-linejoin="round" pointer-events="none"/>`;
      pts.forEach((p) => (g += `<circle cx="${p[0]}" cy="${p[1]}" r="3.5" fill="var(--surface)" stroke="${s.color}" stroke-width="2" pointer-events="none"/>`));
    });
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.label || 'Chart')}">${g}</svg>`;
  };
  UI.areaChart = (o) => {
    const W = 760, H = o.height || 220, L = 44, R = 10, T = 10, B = 26;
    const all = o.series.flatMap((s) => s.values); const mx = niceMax(Math.max(...all) * 1.1);
    const n = o.labels.length; const x = (i) => L + ((W - L - R) * i) / (n - 1); const y = (v) => T + (H - T - B) * (1 - v / mx);
    const fmt = o.format || ((v) => v);
    let g = '';
    for (let i = 0; i <= 4; i++) { const v = (mx / 4) * i; g += `<line class="grid-line" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${esc(fmt(v, true))}</text>`; }
    o.series.forEach((s, k) => {
      const d = s.values.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join(' ');
      const gid = 'ag' + k + Math.random().toString(36).slice(2, 6);
      g += `<defs><linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${s.color}" stop-opacity=".22"/><stop offset="1" stop-color="${s.color}" stop-opacity="0"/></linearGradient></defs>`;
      g += `<path d="${d} L${x(n - 1)} ${H - B} L${x(0)} ${H - B}Z" fill="url(#${gid})"/><path d="${d}" fill="none" stroke="${s.color}" stroke-width="2.4" stroke-linejoin="round" ${s.dash ? 'stroke-dasharray="5 5"' : ''}/>`;
    });
    o.labels.forEach((lab, i) => {
      if (n > 14 && i % 2) return;
      g += `<text x="${x(i)}" y="${H - 7}" text-anchor="middle">${esc(lab)}</text>`;
    });
    o.labels.forEach((lab, i) => { const tip = lab + '\n' + o.series.map((s) => s.name + ': ' + fmt(s.values[i])).join('\n'); const w = (W - L - R) / (n - 1); g += `<rect x="${x(i) - w / 2}" y="${T}" width="${w}" height="${H - T - B}" fill="transparent" data-tip="${esc(tip)}"/>`; });
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.label || 'Chart')}">${g}</svg>`;
  };
  UI.donut = (o) => {
    const size = o.size || 170, r = size / 2 - 12, c = 2 * Math.PI * r, tot = o.segments.reduce((a, s) => a + s.value, 0) || 1;
    let off = 0;
    const segs = o.segments.map((s) => { const len = (s.value / tot) * c; const el = `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${s.color}" stroke-width="20" stroke-dasharray="${Math.max(0, len - 2)} ${c}" stroke-dashoffset="${-off}" transform="rotate(-90 ${size / 2} ${size / 2})" data-tip="${esc(s.label + ': ' + (o.fmt ? o.fmt(s.value) : s.value) + ' (' + Math.round((s.value / tot) * 100) + '%)')}" style="cursor:pointer"/>`; off += len; return el; }).join('');
    const svg = `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${esc(o.label || '')}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--surface-3)" stroke-width="20"/>${segs}<text x="50%" y="47%" text-anchor="middle" style="font-family:var(--font-display);font-size:24px;font-weight:700;fill:var(--text)">${esc(o.center || '')}</text><text x="50%" y="61%" text-anchor="middle" style="font-size:11px;fill:var(--muted)">${esc(o.centerSub || '')}</text></svg>`;
    const leg = `<div class="donut-legend">${o.segments.map((s) => `<div class="li" ${s.on ? UI.on(s.on) : ''}><i style="background:${s.color}"></i><span class="grow">${esc(s.label)}</span><span class="strong num">${o.fmt ? o.fmt(s.value) : UI.num(s.value)}</span><span class="muted small num" style="width:38px;text-align:right">${Math.round((s.value / tot) * 100)}%</span></div>`).join('')}</div>`;
    return `<div class="donut-wrap">${svg}${o.noLegend ? '' : leg}</div>`;
  };
  UI.hbars = (items, o = {}) => {
    const mx = o.max || Math.max(...items.map((i) => Math.abs(i.value))) || 1;
    return items.map((i) => `<div class="hbar" ${o.cols ? `style="grid-template-columns:${o.cols}"` : ''}><span class="${i.mono ? 'mono strong' : ''}" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(i.label)}</span><div class="track">${i.marker != null ? `<b style="position:absolute;top:-3px;bottom:-3px;width:3px;border-radius:2px;background:var(--text);left:${(i.marker / mx) * 100}%" title="Norm"></b>` : ''}<span style="width:${Math.max(2, (Math.abs(i.value) / mx) * 100)}%;background:${i.color || 'var(--c1)'}"></span></div><span class="right strong num ${i.cls || ''}">${i.text != null ? i.text : UI.num(i.value)}</span></div>`).join('');
  };
  UI.stackbar = (segs) => `<div class="stackbar">${segs.map((s) => `<div style="flex-grow:${s.value};background:${s.color}" data-tip="${esc(s.label + ': ' + s.text)}"></div>`).join('')}</div>`;

  /* ---------------- overlays ---------------- */
  const root = () => document.getElementById('overlays');
  let stack = [];
  UI.closeTop = () => { const t = stack.pop(); if (t) t.remove(); };
  UI.closeAll = () => { while (stack.length) UI.closeTop(); };
  const mount = (html, cls) => { const w = document.createElement('div'); w.className = 'ov ' + (cls || ''); w.innerHTML = html; root().appendChild(w); stack.push(w); return w; };
  UI.modal = (o) => {
    const w = mount(`<div class="backdrop" data-close></div><div class="modal ${o.size || ''}" role="dialog" aria-modal="true" aria-label="${esc(o.title)}">
      <div class="modal-head"><div>${o.iconHtml || ''}<h3>${esc(o.title)}</h3>${o.sub ? `<div class="muted" style="margin-top:4px;font-size:13.5px">${o.sub}</div>` : ''}</div><button class="icon-btn" data-close aria-label="Close">${ic('x', 18)}</button></div>
      <div class="modal-body">${o.body || ''}</div>
      ${o.foot !== false ? `<div class="modal-foot">${o.foot || `<button class="btn" data-close>Close</button>`}</div>` : ''}
    </div>`);
    const f = w.querySelector('input:not([type=checkbox]):not([type=hidden]),select,textarea'); if (f && o.autofocus !== false) setTimeout(() => f.focus(), 30);
    return w;
  };
  UI.confirm = (o) => {
    UI.modal({ title: o.title, size: 'sm', sub: o.text, iconHtml: `<div class="modal-ic tone-${o.danger ? 'red' : 'brand'}">${ic(o.icon || (o.danger ? 'alert' : 'info'), 22)}</div>`, body: o.body || '', foot: `<button class="btn" data-close>Cancel</button><button class="btn ${o.danger ? 'danger solid' : 'primary'}" ${UI.on(() => { UI.closeTop(); o.onYes && o.onYes(); })}>${esc(o.yes || 'Confirm')}</button>` });
  };
  // Form modal: fields [{name,label,type,options,required,value,placeholder,full,hint,min,step}]
  UI.field = (f) => {
    const id = 'f-' + f.name; const v = f.value == null ? '' : f.value;
    let ctl;
    if (f.type === 'select') ctl = `<select id="${id}" name="${f.name}" class="select">${f.placeholder ? `<option value="">${esc(f.placeholder)}</option>` : ''}${(f.options || []).map((o) => { const val = typeof o === 'object' ? o.value : o; const lab = typeof o === 'object' ? o.label : o; return `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(lab)}</option>`; }).join('')}</select>`;
    else if (f.type === 'textarea') ctl = `<textarea id="${id}" name="${f.name}" class="textarea" placeholder="${esc(f.placeholder || '')}">${esc(v)}</textarea>`;
    else if (f.type === 'file') ctl = `<label class="dropzone" for="${id}">${ic('upload', 22)}<div class="strong" style="margin-top:6px;color:var(--text)">Click to upload or drag and drop</div><div class="small">${esc(f.hint || 'PDF, JPG, PNG or XLSX up to 20 MB')}</div><div class="small tx-brand strong" data-fname></div><input id="${id}" name="${f.name}" type="file" class="sr-only" ${f.accept ? `accept="${f.accept}"` : ''} onchange="this.parentNode.querySelector('[data-fname]').textContent=this.files[0]?this.files[0].name:''"></label>`;
    else if (f.type === 'checkbox') ctl = `<label class="check"><input type="checkbox" id="${id}" name="${f.name}" ${v ? 'checked' : ''}> ${esc(f.text || '')}</label>`;
    else ctl = `<input id="${id}" name="${f.name}" class="input" type="${f.type || 'text'}" value="${esc(v)}" placeholder="${esc(f.placeholder || '')}" ${f.min != null ? `min="${f.min}"` : ''} ${f.step ? `step="${f.step}"` : ''}>`;
    return `<div class="field ${f.full ? 'full' : ''}" data-field="${f.name}">${f.type !== 'checkbox' ? `<label for="${id}">${esc(f.label)}${f.required ? ' <span class="tx-red">*</span>' : ''}</label>` : ''}${ctl}${f.hint && f.type !== 'file' ? `<span class="hint">${esc(f.hint)}</span>` : ''}<span class="err">${esc(f.label)} is required</span></div>`;
  };
  UI.form = (o) => {
    const w = UI.modal({
      title: o.title, sub: o.sub, size: o.size, iconHtml: o.icon ? `<div class="modal-ic tone-${o.tone || 'brand'}">${ic(o.icon, 22)}</div>` : '',
      body: `<form class="form-grid" novalidate>${o.intro ? `<div class="full">${o.intro}</div>` : ''}${o.fields.map(UI.field).join('')}</form>`,
      foot: `<button class="btn" data-close>Cancel</button>${o.secondary ? `<button class="btn" data-secondary>${esc(o.secondary)}</button>` : ''}<button class="btn primary" data-submit>${ic('check', 16)}<span>${esc(o.submit || 'Save')}</span></button>`,
    });
    const form = w.querySelector('form');
    const collect = () => { const d = {}; o.fields.forEach((f) => { const el = form.elements[f.name]; if (!el) return; d[f.name] = f.type === 'checkbox' ? el.checked : f.type === 'number' ? (el.value === '' ? '' : Number(el.value)) : f.type === 'file' ? (el.files[0] ? el.files[0].name : '') : el.value.trim(); }); return d; };
    const submit = (secondary) => {
      const d = collect(); let ok = true;
      o.fields.forEach((f) => { const box = form.querySelector(`[data-field="${f.name}"]`); const bad = f.required && (d[f.name] === '' || d[f.name] == null); box.classList.toggle('invalid', bad); if (bad) ok = false; });
      if (!ok) { const first = form.querySelector('.invalid input,.invalid select,.invalid textarea'); first && first.focus(); return; }
      const res = o.onSubmit(d, secondary); if (res !== false) UI.closeTop();
    };
    w.querySelector('[data-submit]').addEventListener('click', () => submit(false));
    const sec = w.querySelector('[data-secondary]'); if (sec) sec.addEventListener('click', () => submit(true));
    form.addEventListener('submit', (e) => { e.preventDefault(); submit(false); });
    if (o.onMount) o.onMount(form);
    return w;
  };
  UI.drawer = (o) => {
    const w = mount(`<div class="backdrop" data-close></div><aside class="drawer ${o.wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(o.title)}">
      <div class="drawer-head"><div class="row" style="gap:12px;align-items:flex-start">${o.lead || ''}<div><div class="small muted strong" style="letter-spacing:.05em;text-transform:uppercase">${esc(o.kicker || '')}</div><h3 style="font-size:20px;margin-top:2px">${esc(o.title)}</h3>${o.sub ? `<div class="row wrap" style="margin-top:6px">${o.sub}</div>` : ''}</div></div>
      <div class="row">${o.headActions || ''}<button class="icon-btn" data-close aria-label="Close">${ic('x', 18)}</button></div></div>
      ${o.tabs ? `<div style="padding:0 22px">${o.tabs}</div>` : ''}
      <div class="drawer-body">${o.body}</div>
      ${o.foot ? `<div class="drawer-foot">${o.foot}</div>` : ''}
    </aside>`);
    return w;
  };
  UI.refreshDrawer = (w, o) => { const b = w.querySelector('.drawer-body'); if (b) b.innerHTML = o; };
  UI.menu = (anchor, items) => {
    document.querySelectorAll('.menu-ov').forEach((m) => m.remove());
    const r = anchor.getBoundingClientRect();
    const el = document.createElement('div'); el.className = 'menu-ov';
    el.innerHTML = `<div class="menu" role="menu">${items.map((it) => (it === '-' ? '<hr>' : it.head ? `<div class="menu-head">${esc(it.head)}</div>` : `<button role="menuitem" class="${it.danger ? 'danger' : ''}" ${UI.on(() => { el.remove(); it.on && it.on(); })}>${it.icon ? ic(it.icon, 16) : ''}<span class="grow">${esc(it.label)}</span>${it.kbd ? `<kbd>${it.kbd}</kbd>` : ''}${it.check ? ic('check', 15) : ''}</button>`)).join('')}</div>`;
    document.body.appendChild(el);
    const m = el.firstChild; const mw = m.offsetWidth, mh = m.offsetHeight;
    let left = r.right - mw; if (left < 8) left = r.left; let top = r.bottom + 6; if (top + mh > innerHeight - 8) top = r.top - mh - 6;
    m.style.left = Math.max(8, left) + 'px'; m.style.top = Math.max(8, top) + 'px';
    setTimeout(() => { const close = (e) => { if (!m.contains(e.target)) { el.remove(); document.removeEventListener('mousedown', close); } }; document.addEventListener('mousedown', close); }, 0);
  };
  UI.popover = (anchor, html, width) => {
    document.querySelectorAll('.pop-ov').forEach((m) => m.remove());
    const r = anchor.getBoundingClientRect();
    const el = document.createElement('div'); el.className = 'pop-ov';
    el.innerHTML = `<div class="popover" ${width ? `style="width:${width}px"` : ''}>${html}</div>`;
    document.body.appendChild(el);
    const m = el.firstChild; m.style.top = r.bottom + 8 + 'px'; m.style.left = Math.max(8, Math.min(innerWidth - m.offsetWidth - 8, r.right - m.offsetWidth)) + 'px';
    setTimeout(() => { const close = (e) => { if (!m.contains(e.target) && !anchor.contains(e.target)) { el.remove(); document.removeEventListener('mousedown', close); } }; document.addEventListener('mousedown', close); }, 0);
    return el;
  };
  UI.closePopovers = () => document.querySelectorAll('.pop-ov,.menu-ov').forEach((m) => m.remove());
  UI.toast = (title, sub, tone = 'success') => {
    const box = document.getElementById('toasts');
    const t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status');
    const map = { success: ['checkCircle', '#12B76A'], info: ['info', '#2E90FA'], warn: ['alert', '#F79009'], error: ['xCircle', '#F04438'], ai: ['sparkles', '#F76707'] };
    const [i, c] = map[tone] || map.info;
    // Nothing outbound is connected yet (WhatsApp Business, email, Tally, insurers, payroll).
    // Any message that claims something left the system says so plainly instead of pretending.
    const OUTBOUND = /whatsapp|e-?mail|\bsms\b|tally|payroll|broadcast|notified|alerted|invite|reminder|statement sent|pdf sent|qr (re)?sent|link sent|message sent|update sent|query sent|po emailed|sent to (?!.*approval)|delivered on|posted to|count sheet sent|reply on|insurer/i;
    const said = (title || '') + ' ' + (sub || '');
    const offline = !UI.outboundLive && tone !== 'error' && OUTBOUND.test(said) && !/not sent|nothing is sent|not connected|once the system is live|go-live/i.test(said);
    t.innerHTML = `<span class="t-ic" style="color:${c}">${ic(i, 20)}</span><div class="grow"><div class="strong">${esc(title)}</div>${sub ? `<div class="t-sub">${esc(sub)}</div>` : ''}${offline ? `<div class="t-sub" style="color:#FDB022;font-weight:600;margin-top:3px">Not actually sent: messaging, email and Tally are not connected yet</div>` : ''}</div><button class="icon-btn" style="width:24px;height:24px;color:#98A2B3" aria-label="Dismiss">${ic('x', 14)}</button>`;
    box.appendChild(t);
    const kill = () => { t.classList.add('out'); setTimeout(() => t.remove(), 200); };
    t.querySelector('button').onclick = kill; setTimeout(kill, 4200);
  };
  UI.loading = (ms, fn) => { const v = document.createElement('div'); v.className = 'loading-veil'; v.innerHTML = '<div class="spinner"></div>'; document.body.appendChild(v); setTimeout(() => { v.remove(); fn && fn(); }, ms); };
  // simulate an async server action
  UI.busy = (btn, ms, fn) => { if (btn) { btn.disabled = true; btn.dataset.lbl = btn.innerHTML; btn.innerHTML = '<span class="spinner" style="width:16px;height:16px;border-width:2px"></span><span>Working…</span>'; } setTimeout(() => { if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = btn.dataset.lbl; } fn && fn(); }, ms); };

  /* ---------------- global event wiring ---------------- */
  document.addEventListener('click', (e) => {
    const closer = e.target.closest('[data-close]');
    if (closer) { const ov = closer.closest('.ov'); if (ov) { stack = stack.filter((x) => x !== ov); ov.remove(); } return; }
    const a = e.target.closest('[data-action="cb"]');
    if (a && !a.matches('input[type=text],input:not([type]),input[type=search]')) {
      if (a.tagName === 'INPUT' && a.type === 'checkbox') { UI.runCb(a.dataset.cb, a, e); return; }
      UI.runCb(a.dataset.cb, a, e);
    }
  });
  document.addEventListener('input', (e) => { const el = e.target.closest('[data-input]'); if (el) UI.runCb(el.dataset.input, el, e); });
  document.addEventListener('change', (e) => { const el = e.target.closest('[data-change]'); if (el) UI.runCb(el.dataset.change, el, e); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (document.querySelector('.pop-ov,.menu-ov')) return UI.closePopovers(); if (stack.length) UI.closeTop(); }
    if (e.key === 'Enter' && e.target.matches('[data-enter]')) UI.runCb(e.target.dataset.enter, e.target, e);
  });
  // tooltips
  let tip;
  document.addEventListener('mousemove', (e) => {
    const t = e.target.closest && e.target.closest('[data-tip]');
    if (!tip) { tip = document.createElement('div'); tip.className = 'tooltip'; document.body.appendChild(tip); }
    if (!t) { tip.classList.remove('show'); return; }
    tip.textContent = t.getAttribute('data-tip'); tip.classList.add('show');
    const w = tip.offsetWidth, h = tip.offsetHeight;
    let x = e.clientX + 14, y = e.clientY - h - 10; if (x + w > innerWidth - 8) x = e.clientX - w - 14; if (y < 8) y = e.clientY + 16;
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  });
})();
