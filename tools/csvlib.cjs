// Minimal streaming RFC-4180 CSV reader (handles quoted newlines). Usage: readCsv(path, onRow(obj)) -> Promise
const fs = require('fs');
function readCsv(file, onRow) {
  return new Promise((resolve, reject) => {
    const s = fs.createReadStream(file, { encoding: 'utf8', highWaterMark: 1 << 20 });
    let header = null, field = '', row = [], inQ = false, pendingQ = false, n = 0;
    const endRow = () => {
      row.push(field); field = '';
      if (!header) header = row.map((h) => h.replace(/^﻿/, ''));
      else if (!(row.length === 1 && row[0] === '')) { const o = {}; for (let i = 0; i < header.length; i++) o[header[i]] = row[i] === undefined ? '' : row[i]; n++; onRow(o); }
      row = [];
    };
    s.on('data', (chunk) => {
      for (let i = 0; i < chunk.length; i++) {
        const c = chunk[i];
        if (pendingQ) { pendingQ = false; if (c === '"') { field += '"'; continue; } inQ = false; }
        if (inQ) { if (c === '"') pendingQ = true; else field += c; continue; }
        if (c === '"') inQ = true;
        else if (c === ',') { row.push(field); field = ''; }
        else if (c === '\n') endRow();
        else if (c !== '\r') field += c;
      }
    });
    s.on('end', () => { if (pendingQ) inQ = false; if (field !== '' || row.length) endRow(); resolve(n); });
    s.on('error', reject);
  });
}
const readAll = async (file) => { const out = []; await readCsv(file, (r) => out.push(r)); return out; };
module.exports = { readCsv, readAll };
