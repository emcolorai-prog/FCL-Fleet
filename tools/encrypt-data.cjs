/* Encrypts data/fcl-data.js into public/data/fcl-data.enc.json for hosting.
   The app asks for this password before it can read any FCL data, and the WhatsApp assistant
   backend opens the file with the same password (FCL_SITE_PASSWORD in Vercel).
   AES-256-GCM, key from the password with PBKDF2-SHA256 (310 000 rounds).

   Usage:  npm run data:encrypt               (uses the password in .site-password, creates one if missing)
           npm run data:encrypt -- "new pass" (sets a new password)
   .site-password and data/ are git-ignored; only the encrypted file is committed. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const root = path.join(__dirname, '..');
const pwFile = path.join(root, '.site-password');
const src = path.join(root, 'data/fcl-data.js');
const out = path.join(root, 'public/data/fcl-data.enc.json');

if (!fs.existsSync(src)) {
  console.error('No ' + path.relative(root, src) + ' on this computer: build it first with npm run data:build -- <export>/csv');
  process.exit(1);
}

let pw = process.argv[2];
if (!pw && fs.existsSync(pwFile)) pw = fs.readFileSync(pwFile, 'utf8').trim();
if (!pw) {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const r = crypto.randomBytes(15);
  const s = [...r].map((b) => A[b % A.length]).join('');
  pw = 'FCL-' + s.slice(0, 5) + '-' + s.slice(5, 10) + '-' + s.slice(10, 15);
}
fs.writeFileSync(pwFile, pw + '\n');

const js = fs.readFileSync(src, 'utf8');
const start = js.indexOf('window.FCL_DATA = ');
if (start < 0) throw new Error('fcl-data.js: window.FCL_DATA not found');
const json = js.slice(start + 'window.FCL_DATA = '.length).trim().replace(/;\s*$/, '');
JSON.parse(json); // must be valid JSON

const ITER = 310000;
const salt = crypto.randomBytes(16);
const iv = crypto.randomBytes(12);
const key = crypto.pbkdf2Sync(pw, salt, ITER, 32, 'sha256');
const c = crypto.createCipheriv('aes-256-gcm', key, iv);
// gzip first (v2): the app and the WhatsApp backend decompress after decrypting
const packed = zlib.gzipSync(Buffer.from(json, 'utf8'), { level: 9 });
const body = Buffer.concat([c.update(packed), c.final(), c.getAuthTag()]);

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ v: 2, z: 'gzip', iter: ITER, salt: salt.toString('base64'), iv: iv.toString('base64'), data: body.toString('base64') }));
console.log('wrote', path.relative(root, out), Math.round(fs.statSync(out).size / 1024) + ' KB');
console.log('password saved in .site-password');
