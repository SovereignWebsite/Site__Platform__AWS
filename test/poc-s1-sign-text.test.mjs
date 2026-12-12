// S1 (cl-2.aws.sign): sign a text with Google sign-in, check it in the browser. Keys made here, dummy claims, no real token.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { canonical, textEnvelope, envelopeHash, sha256Hex, verifyBundle, pickKey, mergeKeys, BUNDLE } from '../site/poc/sign/lib/sign-core.mjs';

const mk = kid => { const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return { privateKey, jwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' } }; };
const A = mk('kid-a'), B = mk('kid-b'), EVIL = mk('kid-a');
const b64u = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const NOW = Date.parse('2026-12-12T22:00:00Z'), T = NOW / 1000;
const CLIENT = 'sign-client.example', DUMMY = 'dummy.signer@example.invalid';
function token(claims, { key = A } = {}) {
  const h = b64u({ alg: 'RS256', kid: key.jwk.kid, typ: 'JWT' });
  const p = b64u({ iss: 'https://accounts.google.com', aud: CLIENT, azp: CLIENT, sub: 'dummy-subject', email: DUMMY, email_verified: true, iat: T - 30, exp: T + 3600, ...claims });
  return h + '.' + p + '.' + createSign('RSA-SHA256').update(h + '.' + p).sign(key.privateKey).toString('base64url');
}
const live = { keys: [A.jwk] }, copy = { keys: [A.jwk] };
const env = textEnvelope('I agree to the plan.\r\nSecond line.', '2026-12-12T21:59:00.000Z');
async function bundle(claims = {}, opts) { return { schema: BUNDLE, envelope: env, id_token: token({ nonce: await envelopeHash(env), ...claims }, opts) }; }
const check = (b, o = {}) => verifyBundle(b, { clientId: CLIENT, live, copy, now: NOW, ...o });

test('canonical encoding sorts keys and is stable', () => {
  assert.equal(canonical({ b: 1, a: [true, null, 's'], c: { z: 0, y: 'x' } }), '{"a":[true,null,"s"],"b":1,"c":{"y":"x","z":0}}');
  assert.equal(canonical({ x: 1, y: 2 }), canonical({ y: 2, x: 1 }));
  assert.throws(() => canonical({ n: NaN })); assert.throws(() => canonical({ d: new Date() }));
});
test('text envelope normalises line endings only, and refuses empty text', () => {
  assert.equal(env.text, 'I agree to the plan.\nSecond line.');
  assert.throws(() => textEnvelope('   '));
});
test('sha256 of bytes and strings (known vector)', async () => {
  assert.equal(await sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(await sha256Hex(new Uint8Array([0x61, 0x62, 0x63])), await sha256Hex('abc'));
  assert.notEqual(await sha256Hex(new Uint8Array([13, 10])), await sha256Hex(new Uint8Array([10])));
});
test('a good bundle passes and shows the signer email, time and only a hash of the subject', async () => {
  const r = await check(await bundle());
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.signer.email, DUMMY); assert.equal(r.signer.email_verified, true);
  assert.equal(r.signer.signed_at, new Date((T - 30) * 1000).toISOString());
  assert.equal(r.signer.sub_sha256, await sha256Hex('dummy-subject'));
  assert.ok(!JSON.stringify(r).includes('dummy-subject')); assert.ok(!JSON.stringify(r).includes('eyJ'));
  assert.equal(r.key.source, 'live');
});
test('an expired token still verifies as a signature (signed at iat)', async () => {
  assert.equal((await check(await bundle({ exp: T - 7200, iat: T - 9000 }))).ok, true);
});
test('a changed text fails', async () => {
  const b = await bundle(); b.envelope = { ...env, text: env.text + '!' };
  assert.match((await check(b)).reason, /does not match/);
});
test('a changed time fails', async () => {
  const b = await bundle(); b.envelope = { ...env, created_at: '2026-12-12T21:58:00.000Z' };
  assert.match((await check(b)).reason, /does not match/);
});
const bad = {
  'another client': [{ aud: 'other' }, /another client/],
  'another azp': [{ azp: 'other' }, /azp/],
  'not Google': [{ iss: 'https://evil.example' }, /issuer/],
  'signed in the future': [{ iat: T + 3600 }, /future/],
  'another nonce': [{ nonce: '0'.repeat(64) }, /does not match/],
};
for (const [name, [claims, re]] of Object.entries(bad)) test('refused: ' + name, async () => assert.match((await check(await bundle(claims))).reason, re));
test('refused: forged signature (a key with the same kid)', async () => assert.match((await check(await bundle({}, { key: EVIL }))).reason, /signature/));
test('refused: unknown key, wrong schema, garbage', async () => {
  assert.match((await check(await bundle({}, { key: B }))).reason, /no Google key/);
  assert.match((await check({ ...(await bundle()), schema: 'x' })).reason, /schema/);
  assert.equal((await check({ schema: BUNDLE, envelope: env, id_token: 'a.b' })).ok, false);
  assert.equal((await check(null)).ok, false);
});
test('a rotated-out key verifies from our copy, and a new live key is flagged', async () => {
  const r = await check(await bundle(), { live: { keys: [B.jwk] }, copy: { keys: [A.jwk] } });
  assert.equal(r.ok, true, r.reason); assert.equal(r.key.source, 'copy');
  assert.equal(r.key.keysChanged, true); assert.deepEqual(r.key.missing, ['kid-b']);
  assert.equal((await check(await bundle())).key.keysChanged, false);
});
test('offline: no live keys, the copy still works', async () => {
  const r = await check(await bundle(), { live: null }); assert.equal(r.ok, true); assert.equal(r.key.source, 'copy');
});
test('mergeKeys adds new public keys only and records when seen', () => {
  const { copy: c, added } = mergeKeys({ about: 'x', keys: [] }, { keys: [A.jwk, { kid: 'bad', kty: 'EC' }] }, '2026-12-12T22:00Z');
  assert.deepEqual(added, ['kid-a']); assert.equal(c.keys.length, 1);
  assert.deepEqual(Object.keys(c.keys[0]).sort(), ['alg', 'e', 'first_seen', 'kid', 'kty', 'last_seen', 'n', 'use']);
  const again = mergeKeys(c, { keys: [A.jwk] }, '2026-12-13T00:00Z');
  assert.deepEqual(again.added, []); assert.equal(again.copy.keys[0].first_seen, '2026-12-12T22:00Z'); assert.equal(again.copy.keys[0].last_seen, '2026-12-13T00:00Z');
});
test('pickKey prefers live', () => assert.equal(pickKey('kid-a', live, copy).source, 'live'));
test('the committed key copy holds public RSA keys only', () => {
  const c = JSON.parse(readFileSync(new URL('../site/poc/sign/google-keys.json', import.meta.url)));
  assert.ok(c.keys.length > 0);
  for (const k of c.keys) { assert.equal(k.kty, 'RSA'); for (const f of ['d', 'p', 'q', 'dp', 'dq', 'qi']) assert.ok(!(f in k), 'private field ' + f); }
});
test('no token, email or subject in the shipped files', () => {
  for (const f of ['lib/sign-core.mjs', 'text/text.js', 'text/index.html', 'verify/verify.js', 'verify/index.html', 'google-keys.json']) {
    const s = readFileSync(new URL('../site/poc/sign/' + f, import.meta.url), 'utf8');
    assert.ok(!/eyJ[\w-]{10,}\.eyJ/.test(s), f + ' has a token'); assert.ok(!/@(gmail|googlemail)\.com/i.test(s), f + ' has an email');
  }
});
