// PoC 1 (Licence to Execute brief, Site__Agent__AWS 8005646): check a Google ID token in the
// browser, so it never has to leave it. Pure WebCrypto; the caller passes Google's keys (JWKS).
// Google's own words (read 7 Dec 2026, 15:50 UTC; brief section 11):
// - Discovery document (accounts.google.com/.well-known/openid-configuration): issuer https://accounts.google.com,
//   jwks_uri https://www.googleapis.com/oauth2/v3/certs, RS256.
// - verify-google-id-token: "The value of iss in the ID token is equal to accounts.google.com or https://accounts.google.com."
//   "The value of aud in the ID token is equal to one of your app's client IDs." "The expiry time ( exp ) of the ID token has
//   not passed." Keys: "These keys are regularly rotated; examine the Cache-Control header in the response to determine
//   when you should retrieve them again." (11.4: we fetch at each check, so no stale cache.)
// - js-reference, nonce: "This field is a random string used by the ID token to prevent replay attacks." Shown live on
//   7 Dec 2026: the token carried the page's nonce unchanged (11.1).
// - openid-connect, sub: "An identifier for the user, unique among all Google Accounts and never reused." Whether it is
//   the same for every client is not stated there (11.3, still to confirm; not relied on: approvers come from one client).
export const JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
export const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
export const MAX_AGE_S = 600;   // the brief: iat within 10 minutes

const b64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const json = s => JSON.parse(new TextDecoder().decode(b64u(s)));

export async function sha256Hex(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Returns { ok, reason?, claims? }. claims hold only what may be shown: iss, aud, sub hash, nonce match, times.
export async function verifyIdToken(token, { jwks, clientId, nonce, now = Date.now() }) {
  try {
    const parts = String(token).split('.');
    if (parts.length !== 3) return { ok: false, reason: 'not a JWT' };
    const header = json(parts[0]), p = json(parts[1]);
    if (header.alg !== 'RS256') return { ok: false, reason: 'alg is not RS256' };
    const jwk = (jwks && jwks.keys || []).find(k => k.kid === header.kid && k.kty === 'RSA');
    if (!jwk) return { ok: false, reason: 'no Google key with this kid' };
    const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const good = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
    if (!good) return { ok: false, reason: 'signature does not verify' };
    const t = Math.floor(now / 1000);
    if (!ISSUERS.includes(p.iss)) return { ok: false, reason: 'issuer is not Google' };
    if (p.aud !== clientId) return { ok: false, reason: 'token is for another client' };
    if (p.azp !== undefined && p.azp !== clientId) return { ok: false, reason: 'token was requested by another client (azp)' };
    if (typeof p.exp !== 'number' || p.exp <= t) return { ok: false, reason: 'token has expired' };
    if (typeof p.iat !== 'number' || p.iat > t + 60 || t - p.iat > MAX_AGE_S) return { ok: false, reason: 'token is older than 10 minutes' };
    if (!/^[0-9a-f]{64}$/.test(nonce || '') || p.nonce !== nonce) return { ok: false, reason: 'nonce does not match the statement hash' };
    const subHash = await sha256Hex(String(p.sub));
    return { ok: true, claims: { iss: p.iss, aud: p.aud, sub_sha256: subHash, sub_sha256_8: subHash.slice(0, 8),
      nonce_match: true, iat: new Date(p.iat * 1000).toISOString(), exp: new Date(p.exp * 1000).toISOString() } };
  } catch (e) { return { ok: false, reason: 'check threw: ' + (e && e.message) }; }
}
