/* Opens the encrypted FCL snapshot (AES-256-GCM, key from the password with PBKDF2-SHA256),
   as written by the legacy tools/encrypt-data.js. Uses WebCrypto: works in browsers and Node 18+. */
import type { FclRaw } from './types';

/** v2 adds z: "gzip" — the JSON is gzip-compressed before it is encrypted (about 6× smaller). */
export interface EncPayload { v: number; iter: number; salt: string; iv: string; data: string; z?: "gzip" }

const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Throws if the password is wrong (GCM authentication fails). */
export async function decryptSnapshot(enc: EncPayload, password: string): Promise<FclRaw> {
  const subtle = globalThis.crypto.subtle;
  const base = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await subtle.deriveKey({ name: 'PBKDF2', salt: b64(enc.salt), iterations: enc.iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const plain = await subtle.decrypt({ name: 'AES-GCM', iv: b64(enc.iv) }, key, b64(enc.data));
  const bytes = enc.z === "gzip" ? await new Response(new Blob([plain]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer() : plain;
  return JSON.parse(new TextDecoder().decode(bytes)) as FclRaw;
}
