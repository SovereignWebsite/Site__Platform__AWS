// PoC 3: SSH signature check and C6, with a key made here (no real key, commit or address).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createSign, createHash } from 'node:crypto';
import { verifySshSig } from '../site/poc/lib/sshsig.mjs';
import { c6Check } from '../site/poc/lib/c6.mjs';

const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const str = b => Buffer.concat([u32(b.length), Buffer.from(b)]);
const mpint = b => { let x = Buffer.from(b); while (x.length > 1 && x[0] === 0 && !(x[1] & 0x80)) x = x.subarray(1); if (x[0] & 0x80) x = Buffer.concat([Buffer.from([0]), x]); return str(x); };
function makeKey() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const point = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);
  const blob = Buffer.concat([str('ecdsa-sha2-nistp256'), str('nistp256'), str(point)]);
  return { privateKey, blob, ssh: 'ecdsa-sha2-nistp256 ' + blob.toString('base64') };
}
function sign(k, payload, ns = 'git', signer = k) {
  const h = createHash('sha512').update(payload).digest();
  const signed = Buffer.concat([Buffer.from('SSHSIG'), str(ns), str(''), str('sha512'), str(h)]);
  const der = createSign('SHA256').update(signed).sign({ key: signer.privateKey, dsaEncoding: 'ieee-p1363' });
  const sig = Buffer.concat([str('ecdsa-sha2-nistp256'), str(Buffer.concat([mpint(der.subarray(0, 32)), mpint(der.subarray(32))]))]);
  const body = Buffer.concat([Buffer.from('SSHSIG'), u32(1), str(k.blob), str(ns), str(''), str('sha512'), str(sig)]);
  return '-----BEGIN SSH SIGNATURE-----\n' + body.toString('base64').replace(/.{70}/g, '$&\n') + '\n-----END SSH SIGNATURE-----';
}
const A = makeKey(), B = makeKey();
const payload = 'tree 0\nparent 1\n\nexample: publish my key\n\nAgent: cl-2.aws.example@dinis\n';

test('a real-format signature verifies', async () => assert.deepEqual(await verifySshSig(sign(A, payload), payload, A.ssh), { ok: true }));
test('a changed payload fails', async () => assert.equal((await verifySshSig(sign(A, payload), payload + ' ', A.ssh)).ok, false));
test('another published key fails', async () => assert.match((await verifySshSig(sign(A, payload), payload, B.ssh)).reason, /another key/));
test('a signature that names key A but was made by B fails', async () => assert.equal((await verifySshSig(sign(A, payload, 'git', B), payload, A.ssh)).ok, false));
test('another namespace fails', async () => assert.match((await verifySshSig(sign(A, payload, 'file'), payload, A.ssh)).reason, /namespace/));
test('junk fails', async () => { assert.equal((await verifySshSig('nope', payload, A.ssh)).ok, false); assert.equal((await verifySshSig('-----BEGIN SSH SIGNATURE-----QUJD-----END SSH SIGNATURE-----', payload, A.ssh)).ok, false); });

const SHA = 'a'.repeat(40), PATH = 'site/keys/cl-2.aws.example.json';
const req = { agent: 'cl-2.aws.example@dinis', key: `https://raw.githubusercontent.com/SovereignWebsite/Site__Agent__AWS/${SHA}/${PATH}` };
const commit = (over = {}) => ({ sha: SHA, files: [{ filename: PATH, status: 'added' }], commit: { verification: { payload, signature: sign(A, payload) } }, ...over });
test('C6 passes for the commit that published the key, signed by it', async () => assert.equal((await c6Check(req, { ssh: A.ssh }, commit())).ok, true));
test('C6 fails if another key signed it', async () => assert.equal((await c6Check(req, { ssh: B.ssh }, commit())).ok, false));
test('C6 fails if the key was modified with no retired key', async () => assert.match((await c6Check(req, { ssh: A.ssh }, commit({ files: [{ filename: PATH, status: 'modified' }] }))).message, /retiring/));
test('C6 fails if the commit did not touch the key', async () => assert.match((await c6Check(req, { ssh: A.ssh }, commit({ files: [] }))).message, /publish or swap/));
const RET = 'site/keys/retired/cl-2.aws.example-gen1.json';
const swap = (over = {}) => commit({ files: [{ filename: PATH, status: 'modified' }, { filename: RET, status: 'added' }], ...over });
const getOld = (agent = req.agent, k = A) => async p => (p === RET ? { agent, ssh: k.ssh } : null);
test('C6 passes a swap signed by the retired key (B is the new key)', async () => { const r = await c6Check(req, { ssh: B.ssh }, swap(), getOld()); assert.equal(r.ok, true, r.message); assert.match(r.message, /gen 1/); });
test('C6 fails a swap signed by the new key instead', async () => assert.equal((await c6Check(req, { ssh: B.ssh }, swap({ commit: { verification: { payload, signature: sign(B, payload) } } }), getOld())).ok, false));
test('C6 fails a swap whose retired key is another agent', async () => assert.match((await c6Check(req, { ssh: B.ssh }, swap(), getOld('cl-2.aws.other@dinis'))).message, /another agent/));
test('C6 fails a swap with two retired keys', async () => assert.equal((await c6Check(req, { ssh: B.ssh }, swap({ files: [{ filename: PATH, status: 'modified' }, { filename: RET, status: 'added' }, { filename: RET.replace('gen1', 'gen2'), status: 'added' }] }), getOld())).ok, false));
test('C6 fails closed on a truncated file list', async () => assert.match((await c6Check(req, { ssh: A.ssh }, commit({ files: Array(300).fill({ filename: 'x', status: 'added' }) }))).message, /too many/));
test('C6 shows the rate-limit reason', async () => assert.match((await c6Check(req, { ssh: A.ssh }, { _error: "GitHub's API refused for now" })).message, /refused/));
test('C6 fails for a commit of another agent', async () => assert.match((await c6Check({ ...req, agent: 'cl-2.aws.other@dinis' }, { ssh: A.ssh }, commit())).message, /name this agent/));
test('C6 fails unsigned or unread', async () => { assert.equal((await c6Check(req, { ssh: A.ssh }, commit({ commit: { verification: {} } }))).ok, false); assert.equal((await c6Check(req, { ssh: A.ssh }, null)).ok, false); });
