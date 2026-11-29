import { createHash, timingSafeEqual } from 'node:crypto';

// API keys for partner systems that read the question API (/api/questions), such as a Colabs
// server configured with Codegrill as a problem source. PARTNER_API_KEYS is a comma-separated
// list; when it is empty the question API stays public (it only serves catalog data that
// /api/catalog already publishes). Keys are compared by SHA-256, in constant time.
const digest = (value) => createHash('sha256').update(String(value)).digest();

export function parsePartnerKeys(envValue = process.env.PARTNER_API_KEYS || '') {
  return String(envValue || '')
    .split(',')
    .map((k) => k.trim())
    .filter((k) => k.length >= 16)
    .map(digest);
}

export function partnerKeyFrom(headers = {}) {
  const auth = String(headers.authorization || '');
  const bearer = /^Bearer\s+(\S+)$/i.exec(auth)?.[1];
  return bearer || String(headers['x-api-key'] || '') || null;
}

// { ok: true } or { ok: false, status, error }.
export function checkPartnerKey(headers, keys) {
  if (!keys.length) return { ok: true, open: true };
  const key = partnerKeyFrom(headers);
  if (!key) return { ok: false, status: 401, error: 'Send a partner API key: Authorization: Bearer <key>' };
  const d = digest(key);
  return keys.some((k) => timingSafeEqual(k, d)) ? { ok: true } : { ok: false, status: 401, error: 'That partner API key is not valid.' };
}
