import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createPublicKey, verify as checkSignature } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import '../../site/poc/send-lab/bytes.js';
import '../../site/poc/send-lab/receipt.js';

const { create, verify } = globalThis.SendReceipt;
const fixture = () => ({
  simulated: true,
  events: ['Started', 'Checked'].map(message => ({ time: '2026-12-12T12:00:00Z', scope: 'twin-dev/us-east-1', message })),
  requests: [{ profile: 'metadata' }], plans: [{ id: 'fixture' }], reports: [{ ok: false }]
});
const hash = value => createHash('sha256').update(value).digest('hex');

test('snapshot seals every event, exports only a public point and interoperates with Node raw r||s', async () => {
  const signer = await create();
  const journal = fixture();
  const snapshot = signer.seal(journal);
  journal.events[0].message = 'Modified during export';
  const exported = JSON.parse(JSON.stringify(await snapshot));
  const { receipt, ...data } = exported;
  assert.deepEqual(data, fixture());
  assert.equal(await verify(exported, signer.pin), true);
  let previous = null;
  for (const [index, { message, scope, time }] of data.events.entries())
    previous = hash(JSON.stringify(['send-lab/event/0.1', [index, previous, { message, scope, time }]]));
  assert.equal(receipt.head, previous);
  const { signature, ...header } = receipt;
  const raw = Buffer.from(header.public_key, 'hex');
  assert.equal(raw.length, 65);
  assert.equal(hash(raw), signer.pin);
  const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256',
    x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') } });
  const bytes = globalThis.SendBytes.canonical('send-lab/receipt/0.1', { data, header });
  assert.ok(checkSignature('sha256', bytes, { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'hex')));
});

test('a supplied pin is mandatory and a different tab cannot replace the whole export', async () => {
  const a = await create(), b = await create();
  const other = await b.seal(fixture());
  assert.notEqual(a.pin, b.pin);
  for (const wrong of [undefined, '', '0'.repeat(64), a.pin])
    assert.equal(await verify(other, wrong), false);
  assert.equal(await verify(other, b.pin), true);
});

test('tampering, truncation, reordering and receipt substitution fail even if the chain head is replaced', async () => {
  const signer = await create();
  const full = await signer.seal(fixture());
  const truncated = await signer.seal({ ...fixture(), events: fixture().events.slice(0, 1) });
  for (const edit of [
    x => x.events.reverse(), x => x.events.pop(), x => x.events.push(x.events[0]),
    x => { x.events = truncated.events; x.receipt.head = truncated.receipt.head; },
    x => { x.events[0].message += '.'; }, x => { x.reports[0].ok = true; },
    x => { x.requests[0].profile = 'verify'; }, x => { x.plans[0].id = 'other'; },
    x => { x.receipt = truncated.receipt; }, x => { x.receipt.signature = '0'.repeat(128); },
    x => { x.receipt.algorithm = 'other'; }, x => { x.receipt.simulated = true; },
    x => { x.receipt.public_key = '04'; }, x => { x.simulated = false; }
  ]) {
    const altered = structuredClone(full);
    edit(altered);
    assert.equal(await verify(altered, signer.pin), false);
  }
});

test('malformed and non-simulation inputs fail closed', async () => {
  const signer = await create();
  for (const bad of [null, 7, {}, { ...fixture(), simulated: false }, { ...fixture(), events: [{}] },
    { ...fixture(), plans: null }, { ...fixture(), extra: true }]) {
    await assert.rejects(signer.seal(bad));
    assert.equal(await verify(bad, signer.pin), false);
  }
  assert.equal(await verify(await signer.seal({ ...fixture(), events: [] }), signer.pin), true);
});

test('offline command prints verdict and counts only, including when the JSON is invalid', async t => {
  const signer = await create();
  const dir = mkdtempSync(join(tmpdir(), 'receipt-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'data.json');
  const cli = fileURLToPath(new URL('../../docs/send-lab/check-receipt.mjs', import.meta.url));
  const run = pin => spawnSync(process.execPath, [cli, file, pin], { encoding: 'utf8' });
  writeFileSync(file, JSON.stringify(await signer.seal(fixture())));
  const ok = run(signer.pin);
  assert.equal(ok.status, 0);
  assert.equal(ok.stdout.trim(), 'PASS simulated export integrity {"events":2,"plans":1,"requests":1,"reports":1}');
  assert.equal(ok.stderr, '');
  assert.equal(run('0'.repeat(64)).status, 1);
  writeFileSync(file, 'do not echo invalid data');
  const bad = run(signer.pin);
  assert.equal(bad.status, 1);
  assert.equal(bad.stdout, '');
  assert.equal(bad.stderr.trim(), 'FAIL simulated export integrity');
});
