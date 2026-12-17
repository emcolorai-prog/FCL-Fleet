/* Reads an Excel workbook (.xlsx) with no libraries, in the browser and in Node 18+ (both have
   DecompressionStream). Returns every sheet as rows of plain values, the values Excel last worked out
   for formulas included:
   - text as text, numbers as numbers, TRUE/FALSE as booleans, error cells (#REF!…) as null;
   - a number in a date format as 'YYYY-MM-DD' (with ' HH:MM' when it has a time of day), so a date
     Excel understood can be told from one typed as text ('11/15/2025' stays text).
   Also when the file was last saved and by whom (docProps/core.xml). */

export type Cell = string | number | boolean | null;
export interface XlsxSheet { name: string; rows: Cell[][] }
export interface XlsxBook { sheets: XlsxSheet[]; modified: string | null; modifiedBy: string | null }

/* ---------- zip ---------- */
async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  const out = new Response(new Blob([data as BlobPart]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}

/** The files of a zip archive (only the ones `want` asks for), by name. */
async function unzip(buf: Uint8Array, want: (name: string) => boolean): Promise<Map<string, Uint8Array>> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  // end of central directory: the last 0x06054b50 within the final 64 KB
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Not an Excel (.xlsx) file');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const out = new Map<string, Uint8Array>();
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('Damaged .xlsx file');
    const method = dv.getUint16(p + 10, true);
    const size = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (!want(name)) continue;
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const raw = buf.subarray(start, start + size);
    if (method === 0) out.set(name, raw);
    else if (method === 8) out.set(name, await inflate(raw));
    else throw new Error('Unsupported compression in ' + name);
  }
  return out;
}

/* ---------- XML ---------- */
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
  e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()]);
const attr = (tag: string, name: string) => { const m = tag.match(new RegExp('\\s' + name + '="([^"]*)"')); return m ? unxml(m[1]) : null; };
/** The text of an element's <t> runs (phonetic <rPh> runs left out). */
const textOf = (xml: string) => {
  let s = '';
  const body = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  for (const m of body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)) s += m[1] ? unxml(m[1]) : '';
  return s;
};

/** Column index (0-based) of a cell reference such as 'AB12'. */
const colOf = (ref: string) => { let c = 0; for (const ch of ref) { const k = ch.charCodeAt(0); if (k < 65 || k > 90) break; c = c * 26 + k - 64; } return c - 1; };

/* ---------- dates ---------- */
const BUILTIN_DATES = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);
const isDateFormat = (code: string) => /[dmyhs]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '').replace(/General/gi, ''));
const pad = (n: number) => String(n).padStart(2, '0');
/** An Excel serial day number as 'YYYY-MM-DD' (+ ' HH:MM' when not midnight). */
export function serialToDate(serial: number, date1904 = false): string {
  const ms = Math.round((serial + (date1904 ? 1462 : 0)) * 864e5) + Date.UTC(1899, 11, 30);
  const d = new Date(ms);
  const day = d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  const hm = d.getUTCHours() * 60 + d.getUTCMinutes();
  return hm ? day + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) : day;
}

/* ---------- workbook ---------- */
export async function readXlsx(bytes: Uint8Array | ArrayBuffer): Promise<XlsxBook> {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const files = await unzip(buf, (n) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$|^docProps\/core\.xml$/.test(n));
  const dec = new TextDecoder();
  const text = (n: string) => { const f = files.get(n); return f ? dec.decode(f) : ''; };

  const wb = text('xl/workbook.xml');
  if (!wb) throw new Error('Not an Excel workbook (xl/workbook.xml missing)');
  const date1904 = /<workbookPr\b[^>]*\bdate1904="(1|true)"/.test(wb);
  const rels = new Map<string, string>();
  for (const m of text('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], 'Id'), target = attr(m[0], 'Target');
    if (id && target) rels.set(id, target.replace(/^\/?xl\//, '').replace(/^\//, ''));
  }

  const shared: string[] = [];
  for (const m of text('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)) shared.push(m[1] ? textOf(m[1]) : '');

  // which cell styles are dates
  const styles = text('xl/styles.xml');
  const custom = new Map<number, string>();
  for (const m of styles.matchAll(/<numFmt\b[^>]*>/g)) custom.set(+(attr(m[0], 'numFmtId') || -1), attr(m[0], 'formatCode') || '');
  const xfs = (styles.match(/<cellXfs\b[\s\S]*?<\/cellXfs>/) || [''])[0];
  const dateStyle: boolean[] = [];
  for (const m of xfs.matchAll(/<xf\b[^>]*>/g)) {
    const id = +(attr(m[0], 'numFmtId') || 0);
    dateStyle.push(BUILTIN_DATES.has(id) || (custom.has(id) && isDateFormat(custom.get(id)!)));
  }

  const sheets: XlsxSheet[] = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const name = attr(m[0], 'name') || '';
    const rid = attr(m[0], 'r:id');
    const target = rid ? rels.get(rid) : null;
    const xml = target ? text('xl/' + target) : '';
    const rows: Cell[][] = [];
    for (const r of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const rn = +(attr(r[0], 'r') || rows.length + 1) - 1;
      const row: Cell[] = [];
      let next = 0;
      for (const c of (r[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const head = '<c' + c[1] + '>';
        const ref = attr(head, 'r');
        const ci = ref ? colOf(ref) : next;
        next = ci + 1;
        const body = c[2] || '';
        const t = attr(head, 't') || 'n';
        const v = (body.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
        let val: Cell = null;
        if (t === 's') val = v != null ? shared[+v] ?? null : null;
        else if (t === 'inlineStr') val = textOf((body.match(/<is>([\s\S]*?)<\/is>/) || ['', ''])[1]);
        else if (t === 'str') val = v != null ? unxml(v) : null;
        else if (t === 'b') val = v === '1';
        else if (t === 'e') val = null;
        else if (v != null && v !== '') {
          const n = +v;
          const s = +(attr(head, 's') || 0);
          val = isFinite(n) && dateStyle[s] ? serialToDate(n, date1904) : n;
        }
        if (typeof val === 'string' && val === '') val = null;
        row[ci] = val;
      }
      for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = null;
      rows[rn] = row;
    }
    for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
    sheets.push({ name, rows });
  }

  const core = text('docProps/core.xml');
  const tag = (t: string) => { const m = core.match(new RegExp('<' + t + '\\b[^>]*>([\\s\\S]*?)</' + t + '>')); return m ? unxml(m[1]).trim() || null : null; };
  return { sheets, modified: tag('dcterms:modified'), modifiedBy: tag('cp:lastModifiedBy') };
}
