// PoC 1: the in-browser ID token check, with a key made here and dummy claims (no real token).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createSign } from 'node:crypto';
import { verifyIdToken, sha256Hex } from '../site/poc/lib/verify-id-token.mjs';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-kid', alg: 'RS256', use: 'sig' };
const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
const b64u = o => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
const NOW = Date.parse('2026-12-07T15:30:00Z'), T = NOW / 1000;
const CLIENT = 'test-client.example';
let NONCE;
function token(claims = {}, { kid = 'test-kid', key = privateKey, alg = 'RS256' } = {}) {
  const h = b64u({ alg, kid, typ: 'JWT' });
  const p = b64u({ iss: 'https://accounts.google.com', aud: CLIENT, sub: 'dummy-subject', iat: T - 30, exp: T + 3600, nonce: NONCE, ...claims });
  const s = createSign('RSA-SHA256').update(h + '.' + p).sign(key).toString('base64url');
  return h + '.' + p + '.' + s;
}
const check = (t, o = {}) => verifyIdToken(t, { jwks: { keys: [jwk] }, clientId: CLIENT, nonce: NONCE, now: NOW, ...o });

test('setup', async () => { NONCE = await sha256Hex('I approve: test statement'); });

test('a good token passes and shows only the sub hash', async () => {
  const r = await check(token());
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.claims.sub_sha256_8, (await sha256Hex('dummy-subject')).slice(0, 8));
  assert.equal(r.claims.sub_sha256, await sha256Hex('dummy-subject'));
  assert.ok(!JSON.stringify(r.claims).includes('dummy-subject'));
});
test('the short issuer form passes', async () => assert.equal((await check(token({ iss: 'accounts.google.com' }))).ok, true));

const bad = {
  'another statement': [() => token({ nonce: '0'.repeat(64) }), /nonce/],
  'no nonce': [() => token({ nonce: undefined }), /nonce/],
  'another client': [() => token({ aud: 'other-client' }), /another client/],
  'another azp': [() => token({ azp: 'other-client' }), /azp/],
  'not Google': [() => token({ iss: 'https://evil.example' }), /issuer/],
  'expired': [() => token({ exp: T - 1 }), /expired/],
  'too old': [() => token({ iat: T - 700 }), /10 minutes/],
  'from the future': [() => token({ iat: T + 300 }), /10 minutes/],
  'signed by another key': [() => token({}, { key: other }), /signature/],
  'unknown kid': [() => token({}, { kid: 'nope' }), /kid/],
  'alg none': [() => token({}, { alg: 'none' }), /RS256/],
  'payload changed after signing': [() => { const [h, p, s] = token().split('.'); return h + '.' + b64u({ ...JSON.parse(Buffer.from(p, 'base64url')), aud: CLIENT, sub: 'someone-else' }) + '.' + s; }, /signature/],
  'not a JWT': [() => 'abc', /JWT/],
  'garbage': [() => 'a.b.c', /threw|kid|RS256/],
};
for (const [name, [make, why]] of Object.entries(bad)) {
  test('refuses: ' + name, async () => { const r = await check(make()); assert.equal(r.ok, false); assert.match(r.reason, why); });
}
