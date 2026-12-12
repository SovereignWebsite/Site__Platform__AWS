// Signing with Google sign-in (cl-2.aws.sign, plan S1). Pure WebCrypto, runs in the browser and in node.
// What is signed: the SHA-256 of an envelope's canonical bytes, passed to Google as the sign-in nonce.
// The bundle {envelope, id_token} is the signature: Google's RS256 signature over a token naming the
// signer, our signing client (aws-platform-sign, trusted by no AWS role) and that hash.
// Checking is "signed at iat": the signature, issuer, audience, azp and nonce must hold; expiry does not
// apply (a token expires for log-in, not as a signature).
export const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
export const ENVELOPE_TEXT = 'sign/text/0.1';
export const BUNDLE = 'sign/bundle/0.1';

const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const b64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const part = s => JSON.parse(new TextDecoder().decode(b64u(s)));

// SHA-256 of raw bytes (never via a string for files); strings are UTF-8 encoded as is.
export async function sha256Hex(data) {
  const bytes = typeof data === 'string' ? enc.encode(data) : data instanceof ArrayBuffer ? new Uint8Array(data) : data;
  return hex(await crypto.subtle.digest('SHA-256', bytes));
}

// Canonical JSON: object keys sorted, no spaces, only strings, finite numbers, booleans, null, arrays, plain objects.
export function canonical(v) {
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'number') { if (!Number.isFinite(v)) throw new Error('not a finite number'); return JSON.stringify(v); }
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype)
    return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  throw new Error('cannot encode ' + typeof v);
}

// A text envelope: line endings become \n; nothing else changes. created_at is ISO 8601 UTC.
export function textEnvelope(text, createdAt = new Date().toISOString()) {
  const t = String(text).replace(/\r\n?/g, '\n');
  if (!t.trim()) throw new Error('nothing to sign');
  return { schema: ENVELOPE_TEXT, text: t, created_at: createdAt };
}
export const envelopeHash = env => sha256Hex(canonical(env));

// Which key to use: Google's live set first, then our copy. Reports when the live set has keys our copy lacks.
export function pickKey(kid, live, copy) {
  const find = set => ((set && set.keys) || []).find(k => k.kid === kid && k.kty === 'RSA');
  const known = new Set(((copy && copy.keys) || []).map(k => k.kid));
  const missing = ((live && live.keys) || []).map(k => k.kid).filter(k => !known.has(k));
  const l = find(live), c = find(copy);
  return { jwk: l || c || null, source: l ? 'live' : c ? 'copy' : null, keysChanged: missing.length > 0, missing };
}

// Check a bundle. Returns { ok, reason?, signer?, hash, key }. signer: email (if in the token), email_verified,
// sub_sha256, signed_at. Never returns the token or the raw subject.
export async function verifyBundle(bundle, { clientId, live, copy, now = Date.now() }) {
  const key = { source: null, keysChanged: false, missing: [] };
  try {
    if (!bundle || bundle.schema !== BUNDLE) return { ok: false, reason: 'not a signed bundle (schema)', key };
    const env = bundle.envelope;
    if (!env || env.schema !== ENVELOPE_TEXT || typeof env.text !== 'string' || typeof env.created_at !== 'string')
      return { ok: false, reason: 'unknown envelope', key };
    const hash = await envelopeHash(env);
    const parts = String(bundle.id_token || '').split('.');
    if (parts.length !== 3) return { ok: false, reason: 'the token is not a JWT', hash, key };
    let h, p;
    try { h = part(parts[0]); p = part(parts[1]); } catch { return { ok: false, reason: 'the token is not readable', hash, key }; }
    if (h.alg !== 'RS256') return { ok: false, reason: 'token alg is not RS256', hash, key };
    const pick = pickKey(h.kid, live, copy);
    Object.assign(key, { source: pick.source, keysChanged: pick.keysChanged, missing: pick.missing });
    if (!pick.jwk) return { ok: false, reason: "no Google key with this token's kid, live or in our copy", hash, key };
    const k = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: pick.jwk.n, e: pick.jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5', k, b64u(parts[2]), enc.encode(parts[0] + '.' + parts[1])))
      return { ok: false, reason: "Google's signature does not verify", hash, key };
    if (!ISSUERS.includes(p.iss)) return { ok: false, reason: 'issuer is not Google', hash, key };
    if (!clientId || p.aud !== clientId) return { ok: false, reason: 'token is for another client', hash, key };
    if (p.azp !== undefined && p.azp !== clientId) return { ok: false, reason: 'token was requested by another client (azp)', hash, key };
    if (p.nonce !== hash) return { ok: false, reason: 'the signed hash does not match this text: it was changed, or signed for something else', hash, key };
    if (typeof p.iat !== 'number' || p.iat * 1000 > now + 60000) return { ok: false, reason: 'signing time is missing or in the future', hash, key };
    const signer = { email: typeof p.email === 'string' ? p.email : null, email_verified: p.email_verified === true,
      sub_sha256: await sha256Hex(String(p.sub)), signed_at: new Date(p.iat * 1000).toISOString() };
    return { ok: true, hash, signer, key };
  } catch (e) { return { ok: false, reason: 'check failed: ' + (e && e.message), key }; }
}

// Merge Google's live keys into our copy (public keys only). Returns { copy, added }.
export function mergeKeys(copy, live, seenAt) {
  const out = { about: (copy && copy.about) || '', keys: ((copy && copy.keys) || []).map(k => ({ ...k })) };
  const added = [];
  for (const k of (live && live.keys) || []) {
    if (k.kty !== 'RSA' || !k.kid || !k.n || !k.e) continue;
    const have = out.keys.find(x => x.kid === k.kid);
    if (have) { have.last_seen = seenAt; continue; }
    out.keys.push({ kid: k.kid, kty: 'RSA', alg: k.alg || 'RS256', use: k.use || 'sig', n: k.n, e: k.e, first_seen: seenAt, last_seen: seenAt });
    added.push(k.kid);
  }
  out.keys.sort((a, b) => a.first_seen < b.first_seen ? -1 : a.first_seen > b.first_seen ? 1 : a.kid < b.kid ? -1 : 1);
  return { copy: out, added };
}
