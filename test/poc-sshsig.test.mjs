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

const SHA = 'a'.repeat(40), PAR = 'b'.repeat(40), FIRST = 'c'.repeat(40), PATH = 'site/keys/cl-2.aws.example.json', RET = 'site/keys/retired/cl-2.aws.example-gen1.json';
const AG = 'cl-2.aws.example@dinis';
const req = { agent: AG, key: `https://raw.githubusercontent.com/SovereignWebsite/Site__Agent__AWS/${SHA}/${PATH}` };
const C = (sha, files, signer, parents = []) => ({ sha, parents: parents.map(s => ({ sha: s })), files, commit: { verification: { payload, signature: sign(signer, payload) } } });
// A world: first publication of key A at FIRST (self-signed), then a swap to key B at SHA (parent PAR), signed by A.
function world(over = {}) {
  const commits = { [FIRST]: C(FIRST, [{ filename: PATH, status: 'added' }], A), [SHA]: C(SHA, [{ filename: PATH, status: 'modified' }, { filename: RET, status: 'added' }], A, [PAR]), ...over.commits };
  const files = { [PAR + PATH]: { agent: AG, ssh: A.ssh }, [SHA + RET]: { agent: AG, ssh: A.ssh }, ...over.files };
  const FPAR = 'd'.repeat(40);
  if (commits[FIRST] && !commits[FIRST].parents.length) commits[FIRST].parents = [{ sha: FPAR }];
  const fs = { [FIRST + PATH]: { agent: AG, ssh: A.ssh }, ...files };
  return { commit: async s => commits[s] || null, file: async (s, p) => fs[s + p] || null, lastCommit: async (p, s) => (s === PAR ? FIRST : null), ...over.gh };
}
test('C6 first publication passes', async () => { const r = await c6Check({ ...req, key: req.key.replace(SHA, FIRST) }, { ssh: A.ssh }, world()); assert.equal(r.ok, true, r.message); });
test('C6 first publication that changes other files fails', async () => { const w = world({ commits: { [FIRST]: C(FIRST, [{ filename: PATH, status: 'added' }, { filename: 'x', status: 'added' }], A) } }); assert.match((await c6Check({ ...req, key: req.key.replace(SHA, FIRST) }, { ssh: A.ssh }, w)).message, /more than the key file/); });
test('C6 swap signed by the previous key, chained back to its first publication, passes', async () => { const r = await c6Check(req, { ssh: B.ssh }, world()); assert.equal(r.ok, true, r.message); assert.match(r.message, /1 swap/); });
test('C6 FORGERY: attacker adds a "retired" key of their own and signs with it: fails', async () => {
  const w = world({ commits: { [SHA]: C(SHA, [{ filename: PATH, status: 'modified' }, { filename: RET, status: 'added' }], B, [PAR]) }, files: { [SHA + RET]: { agent: AG, ssh: B.ssh } } });
  assert.equal((await c6Check(req, { ssh: B.ssh }, w)).ok, false);
});
test('C6 swap whose retired copy differs from the parent key fails', async () => { const w = world({ files: { [SHA + RET]: { agent: AG, ssh: B.ssh } } }); assert.match((await c6Check(req, { ssh: B.ssh }, w)).message, /retired copy/); });
test('C6 swap whose previous key was never validly published fails', async () => { const w = world({ commits: { [FIRST]: C(FIRST, [{ filename: PATH, status: 'added' }], B) } }); assert.equal((await c6Check(req, { ssh: B.ssh }, w)).ok, false); });
test('C6 swap with an extra file fails', async () => { const w = world({ commits: { [SHA]: C(SHA, [{ filename: PATH, status: 'modified' }, { filename: RET, status: 'added' }, { filename: 'y', status: 'added' }], A, [PAR]) } }); assert.match((await c6Check(req, { ssh: B.ssh }, w)).message, /only the key file/); });
test('C6 another agent in the trailer fails', async () => assert.match((await c6Check({ ...req, agent: 'cl-2.aws.other@dinis' }, { ssh: B.ssh }, world())).message, /name this agent/));
test('C6 a loop is cut at the depth limit', async () => { const w = world(); w.lastCommit = async () => SHA; w.file = async () => ({ agent: AG, ssh: A.ssh }); assert.equal((await c6Check(req, { ssh: B.ssh }, w)).ok, false); });
test('C6 FORGERY: delete and re-add with a new self-signed key fails', async () => { const w = world({ gh: { lastCommit: async (p, s) => 'e'.repeat(40) } }); assert.match((await c6Check({ ...req, key: req.key.replace(SHA, FIRST) }, { ssh: A.ssh }, w)).message, /re-added/); });
test('C6 history unreadable at a first publication fails closed', async () => { const w = world({ gh: { lastCommit: async () => ({ _error: 'x' }) } }); assert.equal((await c6Check({ ...req, key: req.key.replace(SHA, FIRST) }, { ssh: A.ssh }, w)).ok, false); });
test('C6 swap whose found commit does not hold the previous key fails', async () => { const w = world({ files: { [FIRST + PATH]: { agent: AG, ssh: B.ssh } } }); assert.match((await c6Check(req, { ssh: B.ssh }, w)).message, /not the one/); });
test('C6 rate limit fails closed with its reason', async () => { const w = world(); w.commit = async () => ({ _error: "GitHub's API refused for now" }); assert.match((await c6Check(req, { ssh: B.ssh }, w)).message, /refused/); });
test('C6 truncated file list fails closed', async () => { const w = world({ commits: { [SHA]: { ...C(SHA, [], A, [PAR]), files: Array(300).fill({ filename: 'x', status: 'added' }) } } }); assert.match((await c6Check(req, { ssh: B.ssh }, w)).message, /too many/); });
