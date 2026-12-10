/* Fills cells of an existing .xlsx (e.g. FCL's LPO form, public/templates/fcl-lpo.xlsx) and keeps
   everything else as it is: letterhead pictures, styles, merged cells, print area, formulas.
   No libraries: the zip is read with the browser's DecompressionStream('deflate-raw') and written
   back stored (uncompressed), which every Excel version opens. */

type Entry = { name: string; data: Uint8Array };

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const s = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

/** Every file in a zip. */
export async function unzip(buf: ArrayBuffer): Promise<Entry[]> {
  const v = new DataView(buf), u8 = new Uint8Array(buf), dec = new TextDecoder();
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Not a zip file');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const out: Entry[] = [];
  for (let n = 0; n < count; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('Bad zip directory');
    const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true);
    const nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true), off = v.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
    const start = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true);
    const raw = u8.subarray(start, start + csize);
    if (!name.endsWith('/')) out.push({ name, data: method === 0 ? raw.slice() : method === 8 ? await inflate(raw) : (() => { throw new Error('Unsupported zip method ' + method); })() });
    p += 46 + nlen + xlen + clen;
  }
  return out;
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b: Uint8Array) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/** A zip of the given files, stored. */
export function zipStored(files: Entry[], when = new Date()): Uint8Array {
  const enc = new TextEncoder(); const parts: Uint8Array[] = []; const central: Uint8Array[] = []; let off = 0;
  const d = when, time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const f of files) {
    const nb = enc.encode(f.name), crc = crc32(f.data), len = f.data.length;
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(10, time, true); h.setUint16(12, date, true);
    h.setUint32(14, crc, true); h.setUint32(18, len, true); h.setUint32(22, len, true); h.setUint16(26, nb.length, true);
    parts.push(new Uint8Array(h.buffer), nb, f.data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(12, time, true); c.setUint16(14, date, true);
    c.setUint32(16, crc, true); c.setUint32(20, len, true); c.setUint32(24, len, true); c.setUint16(28, nb.length, true); c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), nb);
    off += 30 + nb.length + len;
  }
  const csize = central.reduce((a, b) => a + b.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, csize, true); e.setUint32(16, off, true);
  const all = [...parts, ...central, new Uint8Array(e.buffer)];
  const out = new Uint8Array(all.reduce((a, b) => a + b.length, 0));
  let q = 0; for (const b of all) { out.set(b, q); q += b.length; }
  return out;
}

// eslint-disable-next-line no-control-regex
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

/** A value for a cell: text, a number, or null to empty it. A cell with a formula keeps it and gets the number as its cached value. */
export type CellVal = string | number | null;

/** Sets cells in one worksheet's XML. Each cell must already exist in the sheet (it keeps its style). */
export function setCells(xml: string, cells: Record<string, CellVal>): string {
  for (const [ref, val] of Object.entries(cells)) {
    const re = new RegExp(`<c r="${ref}"([^>]*?)(?:/>|>([\\s\\S]*?)</c>)`);
    const m = re.exec(xml);
    if (!m) throw new Error('Cell ' + ref + ' is not in the template');
    const attrs = m[1].replace(/\s+t="[^"]*"/, '');
    const f = /<f[\s\S]*?(?:\/>|<\/f>)/.exec(m[2] || '')?.[0] || '';
    let cell: string;
    if (val == null || val === '') cell = f ? `<c r="${ref}"${attrs}>${f}<v>0</v></c>` : `<c r="${ref}"${attrs}/>`;
    else if (typeof val === 'number') cell = `<c r="${ref}"${attrs}>${f}<v>${val}</v></c>`;
    else cell = `<c r="${ref}"${attrs} t="inlineStr"><is><t xml:space="preserve">${esc(val)}</t></is></c>`;
    xml = xml.slice(0, m.index) + cell + xml.slice(m.index + m[0].length);
  }
  return xml;
}

/** Opens the template, sets cells on its first sheet, and returns the new file's bytes.
    Excel recalculates formulas on opening. */
export async function fillTemplate(url: string, cells: Record<string, CellVal>, sheet = 'xl/worksheets/sheet1.xml'): Promise<Uint8Array> {
  const r = await fetch(url);
  if (!r.ok) throw new Error('Template not found (' + r.status + ')');
  const files = await unzip(await r.arrayBuffer());
  const dec = new TextDecoder(), enc = new TextEncoder();
  const out = files
    .filter((f) => f.name !== 'xl/calcChain.xml')
    .map((f) => {
      if (f.name === sheet) return { name: f.name, data: enc.encode(setCells(dec.decode(f.data), cells)) };
      if (f.name === 'xl/workbook.xml') {
        let w = dec.decode(f.data);
        w = /<calcPr[^>]*\/>/.test(w) ? w.replace(/<calcPr([^>]*?)\s*\/>/, (_m, a: string) => `<calcPr${a.replace(/\s+fullCalcOnLoad="[^"]*"/, '')} fullCalcOnLoad="1"/>`) : w.replace('</workbook>', '<calcPr fullCalcOnLoad="1"/></workbook>');
        return { name: f.name, data: enc.encode(w) };
      }
      if (f.name === '[Content_Types].xml') return { name: f.name, data: enc.encode(dec.decode(f.data).replace(/<Override PartName="\/xl\/calcChain\.xml"[^>]*\/>/, '')) };
      if (f.name === 'xl/_rels/workbook.xml.rels') return { name: f.name, data: enc.encode(dec.decode(f.data).replace(/<Relationship [^>]*Target="calcChain\.xml"[^>]*\/>/, '')) };
      return f;
    });
  return zipStored(out);
}

export function download(bytes: Uint8Array, fileName: string, type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 800);
}
