/* Sends requests to the WhatsApp assistant backend (server/api/fleet-chat.ts) without a server, the way n8n
   would, and prints the replies.
   Run: npm run try-chat -- <intent> '<params json>' [phone]
   e.g. npm run try-chat -- current_vehicle_location '{"vehicle_plate":"T 100 KLM"}'
   It uses the same env vars as the deployed function; .env.local is read for convenience.
   With no FLEET_CHAT_KEY / FLEET_CHAT_PHONES set, a temporary key and the given phone are allowed. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { POST } from '../server/api/fleet-chat.ts';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const f of ['.env', '.env.local']) {
  const p = path.join(root, f);
  if (!fs.existsSync(p)) continue;
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const [intent = 'fleet_status', params = '{}', phone = '255700000001'] = process.argv.slice(2);
process.env.FLEET_CHAT_KEY ||= 'local-test-key';
process.env.FLEET_CHAT_PHONES ||= phone + ':manager';

const res = await POST(new Request('http://localhost/api/fleet-chat', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-fleet-chat-key': process.env.FLEET_CHAT_KEY },
  body: JSON.stringify({ intent, phone, params: JSON.parse(params) }),
}));
const body = (await res.json()) as { status: string; message: string; file?: { url: string }; image?: { url: string; caption: string } };
console.log(`HTTP ${res.status} · ${body.status}\n${body.message}${body.file ? '\nfile: ' + body.file.url : ''}${body.image ? '\nimage: ' + body.image.url + '\ncaption: ' + body.image.caption : ''}`);
