/* Trakzee (Uffizio) GPS: FCL's live truck positions, read with FCL's own Trakzee login.
   TRAKZEE_URL   the address FCL logs in at (only its origin is used, e.g. https://track.example.com)
   TRAKZEE_USER  the Trakzee username
   TRAKZEE_PASS  its password                                          All three: server only, Vercel.
   Uffizio's documented services (developers.uffizio.com/tracking-api):
     login   POST /webservice?token=generateAccessTokenDayWise   JSON {username, password, token_validity}  (page 68)
             POST /webservice?token=generateAccessToken&username=&password=&validity_key=           (page 42)
     data    POST /webservice?token=getUserVehicleLiveData&ProjectId=  (all trucks when no filter)   (page 70)
             POST /webservice?token=getTokenBaseLiveData&ProjectId=    header auth-code: <token>      (page 63)
   FCL's server answered (10 Dec 2026): getLiveData with user/pass "API Deprecated … security reasons";
   generateAccessToken without validity_key "Invalid parameter"; getUserWiseLiveData "Incorrect UserName
   and Password. Only 2 trial(s) left … blocked for 24 hours". So the old user/pass services are never
   called, and a login is tried at most once per attempt, a second time only when the first answer
   was "Invalid parameter" (the password was not checked). Errors never carry the password. */

export type Method = 'user-vehicle' | 'token-base' | 'token-base-37';
export interface Fix {
  plate: string; name: string; imei: string; lat: number; lng: number; speed: number; ign: boolean | null;
  /** GPS time as Trakzee gives it and parsed to ISO (read as East Africa Time when it has no zone). */
  rawTime: string; at: string | null; odometer: number | null; driver: string; location: string; status: string;
}

export const trakzeeConfigured = () => !!(process.env.TRAKZEE_URL && process.env.TRAKZEE_USER && process.env.TRAKZEE_PASS);
const user = () => String(process.env.TRAKZEE_USER || '').trim();
const pass = () => String(process.env.TRAKZEE_PASS || '').replace(/[\r\n]+$/, '');

function origin() {
  const u = String(process.env.TRAKZEE_URL || '').trim();
  return new URL(/^https?:\/\//i.test(u) ? u : 'https://' + u).origin;
}
const enc = encodeURIComponent;

/** Calls Trakzee; returns the parsed JSON. Errors never include the URL or body (they hold the password). */
async function call(query: string, init: { headers?: Record<string, string>; body?: string } = {}) {
  let r: Response;
  try {
    r = await fetch(origin() + '/webservice?' + query, { method: 'POST', headers: init.headers, body: init.body, signal: AbortSignal.timeout(12000) });
  } catch (e) {
    throw new Error('could not reach the Trakzee server (' + ((e as Error).name === 'TimeoutError' ? 'no answer in 12 s' : 'network error') + ')');
  }
  const text = await r.text();
  try { return JSON.parse(text) as Record<string, unknown>; } catch { throw new Error('HTTP ' + r.status + ', not JSON: ' + text.replace(/\s+/g, ' ').slice(0, 140)); }
}

/** Trakzee's error, in any of its documented shapes; '' when the answer is data. */
function errorOf(j: Record<string, unknown>): string {
  const root = j.root as Record<string, unknown> | undefined;
  if (root && typeof root.error === 'string') return root.error;
  if (j.result === 0 || j.result === '0') return String(j.message || j.Message || 'failed (result 0, no message)');
  if (j.RESULT === 'FAIL') return String(j.ERROR_MSG || 'failed');
  return '';
}

/** True when Trakzee says the username or password is wrong: such an answer uses up a login try. */
export const isBadLogin = (msg: string) => /incorrect|invalid user|wrong pass|password/i.test(msg) && !/invalid parameter/i.test(msg);

let cached: { token: string; at: number } | null = null;

/** Logs in and returns a token (kept for 6 h in this server instance). */
export async function login(fresh = false): Promise<{ token: string; how: string }> {
  if (!fresh && cached && Date.now() - cached.at < 6 * 3600e3) return { token: cached.token, how: 'cached' };
  const a = await call('token=generateAccessTokenDayWise', { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: user(), password: pass(), token_validity: '1' }) });
  const ta = (a.data as Record<string, unknown> | undefined)?.token ?? a.token;
  if (typeof ta === 'string' && ta) { cached = { token: ta, at: Date.now() }; return { token: ta, how: 'day-wise login' }; }
  const ea = errorOf(a) || 'no token returned';
  if (!/invalid parameter|not json/i.test(ea)) throw new Error('login: ' + ea);
  const b = await call(`token=generateAccessToken&username=${enc(user())}&password=${enc(pass())}&validity_key=1`);
  const tb = b.token ?? (b.data as Record<string, unknown> | undefined)?.token;
  if (typeof tb === 'string' && tb) { cached = { token: tb, at: Date.now() }; return { token: tb, how: 'standard login' }; }
  throw new Error('login: day-wise said "' + ea + '"; standard said "' + (errorOf(b) || 'no token returned') + '"');
}

const num = (v: unknown) => { const n = parseFloat(String(v ?? '').replace(/,/g, '')); return Number.isFinite(n) ? n : null; };
/** "12-06-2024 17:39:02" (DD-MM-YYYY) or "2024-06-12 17:39:02" → ISO, read as EAT (UTC+3) when no zone is given. */
function isoOf(s: string): string | null {
  const t = s.trim();
  let m = /^(\d{1,2})-(\d{1,2})-(\d{4})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(t);
  if (m) return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4] - 3, +m[5], +(m[6] || 0))).toISOString();
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(t);
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 3, +m[5], +(m[6] || 0))).toISOString();
  const p = Date.parse(t);
  return Number.isFinite(p) ? new Date(p).toISOString() : null;
}

function toFix(v: Record<string, unknown>): Fix | null {
  const g = (v.gps && typeof v.gps === 'object' ? v.gps : v) as Record<string, unknown>;
  const lat = num(g.latitude ?? g.Latitude), lng = num(g.longitude ?? g.Longitude);
  if (lat == null || lng == null || (lat === 0 && lng === 0)) return null;
  const ign = String(g.ignition ?? g.IGN ?? '').toUpperCase();
  const rawTime = String(g.gps_actual_date_time ?? g.GPSActualTime ?? g.Datetime ?? g.gps_received_date_time ?? '');
  const obd = Array.isArray(v.can_or_obd_parameters) ? Object.assign({}, ...(v.can_or_obd_parameters as object[])) as Record<string, unknown> : {};
  const dist = num(obd['Total Vehicle Distance']);
  return {
    plate: String(v.plate_no ?? v.Vehicle_No ?? v.Vehicle_Name ?? '').trim(),
    name: String(v.Vehicle_Name ?? v.plate_no ?? '').trim(),
    imei: String(v.imei_no ?? v.Imeino ?? '').trim(),
    lat, lng, speed: num(g.speed ?? g.Speed) ?? 0,
    ign: /^(ON|1|TRUE)$/.test(ign) ? true : /^(OFF|0|FALSE)$/.test(ign) ? false : null,
    rawTime, at: rawTime ? isoOf(rawTime) : null,
    odometer: num(v.Odometer) ?? (dist != null ? Math.round(dist / 1000) : null),
    driver: [v.Driver_First_Name, v.Driver_Middle_Name, v.Driver_Last_Name].map((x) => String(x ?? '').trim()).filter((x) => x && x !== '--' && x.toLowerCase() !== 'null').join(' '),
    location: String(g.location ?? g.Location ?? '').trim(),
    status: String(v.Status ?? '').trim(),
  };
}

function vehiclesOf(j: Record<string, unknown>): Record<string, unknown>[] {
  if (Array.isArray(j.data)) return j.data as Record<string, unknown>[];
  const list = (j.root as Record<string, unknown> | undefined)?.VehicleData;
  return Array.isArray(list) ? (list as Record<string, unknown>[]) : list && typeof list === 'object' ? [list as Record<string, unknown>] : [];
}

export interface Read { method: Method; fixes: Fix[]; raw: number; fields: string[] }

const DATA: Record<Method, string> = {
  'user-vehicle': 'token=getUserVehicleLiveData&ProjectId=37',
  'token-base': 'token=getTokenBaseLiveData',
  'token-base-37': 'token=getTokenBaseLiveData&ProjectId=37',
};

/** Every truck's live position with one data service (a token is needed; these calls do not check the password). */
export async function readLive(method: Method, token: string): Promise<Read> {
  const j = await call(DATA[method], { headers: { 'auth-code': token, 'content-type': 'application/json' }, body: JSON.stringify(method === 'user-vehicle' ? {} : { format: 'json' }) });
  const err = errorOf(j);
  if (err) throw new Error(err);
  const list = vehiclesOf(j);
  return { method, raw: list.length, fixes: list.map(toFix).filter((x): x is Fix => !!x), fields: list[0] ? Object.keys(list[0]).concat(list[0].gps && typeof list[0].gps === 'object' ? Object.keys(list[0].gps as object).map((k) => 'gps.' + k) : []) : [] };
}
export const METHODS: Method[] = ['user-vehicle', 'token-base', 'token-base-37'];
