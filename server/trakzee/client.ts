/* Trakzee (Uffizio) GPS: FCL's live truck positions, read with FCL's own Trakzee login.
   TRAKZEE_URL   the address FCL logs in at (only its origin is used, e.g. https://track.example.com)
   TRAKZEE_USER  the Trakzee username
   TRAKZEE_PASS  its password                                          All three: server only, Vercel.
   Uffizio documents several ways to read live data with a login (developers.uffizio.com/tracking-api):
     live    GET  /webservice?token=getLiveData&user=&pass=&format=json             (page 47)
     token   POST /webservice?token=generateAccessToken&username=&password=        (page 42), then
             POST /webservice?token=getTokenBaseLiveData, header auth-code: <token> (page 63)
     user    GET  /webservice?token=getUserWiseLiveData&user=&pass=                  (page 34, max 50 trucks)
   Which one an account may use is set by the Trakzee provider, so the test tries each. Uffizio allows
   about one call a minute. Errors never carry the URL, which holds the password. */

export type Method = 'live' | 'token' | 'user';
export interface Fix {
  plate: string; name: string; imei: string; lat: number; lng: number; speed: number; ign: boolean | null;
  /** GPS time as Trakzee gives it (DD-MM-YYYY HH:MM:SS, the account's time zone) and parsed to ISO (EAT). */
  rawTime: string; at: string | null; odometer: number | null; driver: string; location: string; status: string;
}

export const trakzeeConfigured = () => !!(process.env.TRAKZEE_URL && process.env.TRAKZEE_USER && process.env.TRAKZEE_PASS);

function origin() {
  const u = String(process.env.TRAKZEE_URL || '').trim();
  return new URL(/^https?:\/\//i.test(u) ? u : 'https://' + u).origin;
}
const enc = encodeURIComponent;

/** Calls Trakzee; returns the parsed JSON. Errors name the method, never the URL. */
async function call(method: 'GET' | 'POST', query: string, init: { headers?: Record<string, string>; body?: string } = {}) {
  let r: Response;
  try {
    r = await fetch(origin() + '/webservice?' + query, { method, headers: init.headers, body: init.body, signal: AbortSignal.timeout(12000) });
  } catch (e) {
    throw new Error('could not reach the Trakzee server (' + ((e as Error).name === 'TimeoutError' ? 'no answer in 12 s' : 'network error') + ')');
  }
  const text = await r.text();
  let j: unknown;
  try { j = JSON.parse(text); } catch { throw new Error('HTTP ' + r.status + ', not JSON: ' + text.replace(/\s+/g, ' ').slice(0, 120)); }
  return j as Record<string, unknown>;
}

/** Trakzee's error, in any of its documented shapes; '' when the answer is data. */
function errorOf(j: Record<string, unknown>): string {
  const root = j.root as Record<string, unknown> | undefined;
  if (root && typeof root.error === 'string') return root.error;
  if (j.result === 0 || j.result === '0') return String(j.message ?? j.Message ?? 'failed');
  if (j.RESULT === 'FAIL') return String(j.ERROR_MSG || 'failed');
  return '';
}

const num = (v: unknown) => { const n = parseFloat(String(v ?? '').replace(/,/g, '')); return Number.isFinite(n) ? n : null; };
/** "12-06-2024 17:39:02" → ISO, read as East Africa Time (UTC+3), FCL's account time. */
function isoOf(s: string): string | null {
  const m = /^(\d{1,2})-(\d{1,2})-(\d{4})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(s.trim());
  if (m) return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4] - 3, +m[5], +(m[6] || 0))).toISOString();
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

function toFix(v: Record<string, unknown>): Fix | null {
  const lat = num(v.Latitude ?? v.latitude), lng = num(v.Longitude ?? v.longitude);
  if (lat == null || lng == null || (lat === 0 && lng === 0)) return null;
  const ign = String(v.IGN ?? v.ignition ?? '').toUpperCase();
  const rawTime = String(v.GPSActualTime ?? v.Datetime ?? v.gps_date_time ?? '');
  return {
    plate: String(v.Vehicle_No ?? v.plate_no ?? v.Vehicle_Name ?? '').trim(),
    name: String(v.Vehicle_Name ?? '').trim(),
    imei: String(v.Imeino ?? '').trim(),
    lat, lng, speed: num(v.Speed ?? v.speed) ?? 0,
    ign: ign === 'ON' || ign === '1' || ign === 'TRUE' ? true : ign === 'OFF' || ign === '0' || ign === 'FALSE' ? false : null,
    rawTime, at: rawTime ? isoOf(rawTime) : null,
    odometer: num(v.Odometer),
    driver: [v.Driver_First_Name, v.Driver_Middle_Name, v.Driver_Last_Name].map((x) => String(x ?? '').trim()).filter((x) => x && x !== '--' && x.toLowerCase() !== 'null').join(' '),
    location: String(v.Location ?? v.location ?? '').trim(),
    status: String(v.Status ?? '').trim(),
  };
}

function vehiclesOf(j: unknown): Record<string, unknown>[] {
  if (Array.isArray(j)) return j as Record<string, unknown>[];
  const root = (j as Record<string, unknown>)?.root as Record<string, unknown> | undefined;
  const list = root?.VehicleData;
  return Array.isArray(list) ? (list as Record<string, unknown>[]) : list && typeof list === 'object' ? [list as Record<string, unknown>] : [];
}

export interface Read { method: Method; fixes: Fix[]; raw: number; fields: string[] }

/** Reads every truck's live position with one method. Throws Trakzee's own error message. */
export async function readLive(method: Method): Promise<Read> {
  const user = process.env.TRAKZEE_USER || '', pass = process.env.TRAKZEE_PASS || '';
  let j: Record<string, unknown>;
  if (method === 'live') j = await call('GET', `token=getLiveData&user=${enc(user)}&pass=${enc(pass)}&format=json`);
  else if (method === 'user') j = await call('GET', `token=getUserWiseLiveData&user=${enc(user)}&pass=${enc(pass)}`);
  else {
    const t = await call('POST', `token=generateAccessToken&username=${enc(user)}&password=${enc(pass)}`);
    const err = errorOf(t);
    if (err || typeof t.token !== 'string') throw new Error('login: ' + (err || 'no token returned'));
    j = await call('POST', 'token=getTokenBaseLiveData', { headers: { 'auth-code': t.token, 'content-type': 'application/json' }, body: JSON.stringify({ format: 'json' }) });
  }
  const err = errorOf(j);
  if (err) throw new Error(err);
  const list = vehiclesOf(j);
  return { method, raw: list.length, fixes: list.map(toFix).filter((x): x is Fix => !!x), fields: list[0] ? Object.keys(list[0]) : [] };
}
