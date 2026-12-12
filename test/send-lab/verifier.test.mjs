// Offline only. Exercise the real platform format and denial checks alongside the twin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRequest, sha256Hex } from '../../site/poc/lib/request-checks.mjs';
import '../../site/poc/send-lab/bytes.js';
import '../../site/poc/send-lab/inventory.js';
import '../../site/poc/send-lab/verifier.js';

const { openSession, request, decide, status, verify, revoke } = globalThis.SendVerifier;
const { fixture } = globalThis.SendInventory;
const now = Date.parse('2026-12-12T12:00:00Z');
const clock = () => now;
const scope = { account: 'twin-dev', region: 'us-east-1', name: 'sg-send-user--dev' };
const target = { ...scope, version: '17', digest: 'a'.repeat(64), runtime: 'python3.13' };
const observed = { ...target, stack: true, storage: true, health: 'ok', limits: true, errors: 0 };
const sample = (session, profile = 'verify') => request(profile === 'inventory' ? scope : target, session, profile, now);

function frozen(value) {
  if (!value || typeof value !== 'object') return;
  assert.ok(Object.isFrozen(value));
  Object.values(value).forEach(frozen);
}

async function approval(profile = 'verify', kind = 'chatgpt') {
  const session = await openSession(kind);
  const grant = decide(sample(session, profile), true, now);
  return { session, grant, proof: await session.prove(grant) };
}

async function inspect(profile, data, kind) {
  const { grant, proof } = await approval(profile, kind);
  return verify(grant, proof, (approved, operation) => {
    assert.equal(approved, grant.request.target);
    assert.equal(operation, profile);
    assert.equal(status(grant, now), 'consumed');
    return data;
  }, clock);
}

test('both session labels use the platform format and every profile fails real trust and permissions checks', async () => {
  for (const [kind, agent] of [['claude', 'cl-2.aws.dev@dinis'], ['chatgpt', 'cg-1.aws.conductor@dinis']]) {
    const session = await openSession(kind);
    for (const profile of ['inventory', 'metadata', 'verify']) {
      const req = sample(session, profile);
      frozen(req);
      assert.equal(req.schema, 'licence-to-execute/request/0.1');
      assert.equal(req.simulated, true);
      assert.equal(req.agent, agent);
      assert.equal(req.session, session.session);
      assert.equal(req.key_signing_fingerprint, session.fingerprint);
      assert.match(req.request_id, /^[0-9a-f]{32}$/);
      assert.equal(req.aws.duration_seconds, 900);
      assert.equal(req.aws.role_session_name, agent.split('@')[0] + '.' + req.request_id.slice(0, 8));
      assert.ok(req.resources.every(s => s.startsWith('twin-dev/us-east-1/') && !s.includes('*')));
      assert.equal(req.operations.length, profile === 'verify' ? 6 : 1);
      assert.equal(req.resources.length, req.operations.length);
      assert.deepEqual(req.aws.session_policy.Statement, [
        { Effect: 'Allow', Action: 'fixture:' + profile, Resource: req.resources[0] }
      ]);
      const text = JSON.stringify(req);
      const result = await checkRequest({ text, h: await sha256Hex(text), now });
      const checks = Object.fromEntries(result.checks.map(({ id, ok }) => [id, ok]));
      assert.equal(result.ok, false);
      for (const id of ['F', 'C1', 'C2', 'C8']) assert.equal(checks[id], true, id);
      for (const id of ['C3', 'C4', 'C5', 'C7']) assert.equal(checks[id], false, id);
    }
  }
});

test('requests are independent snapshots and normalise digest case on input and observation', async () => {
  const session = await openSession('chatgpt');
  const input = { ...target, digest: target.digest.toUpperCase() };
  const req = request(input, session, 'verify', now);
  input.region = 'eu-west-1';
  assert.deepEqual(req.target, target);
  const other = sample(await openSession('chatgpt'));
  for (const key of ['session', 'request_id', 'key_signing_fingerprint']) assert.notEqual(req[key], other[key]);
  const grant = decide(req, true, now);
  frozen(grant);
  const result = await verify(grant, await session.prove(grant), () => observed, clock);
  assert.ok(result.ok);
  assert.ok((await inspect('metadata', { ...target, digest: target.digest.toUpperCase() })).ok);
});

test('only named synthetic targets, real twin handles and fixed profiles can be requested', async () => {
  const session = await openSession('claude');
  for (const patch of [
    { account: 'prod' }, { name: '*' }, { version: '$LATEST' }, { digest: 'unverified' },
    { runtime: 'other' }, { region: '*' }, { version: 2 }, { extra: true }
  ]) assert.throws(() => request({ ...target, ...patch }, session, 'verify', now));
  await assert.rejects(openSession('constructor'));
  for (const forgery of ['claude', session.session, { ...session }]) assert.throws(() => sample(forgery));
  assert.throws(() => request(target, session, 'inventory', now));
  assert.throws(() => request(scope, session, 'metadata', now));
  assert.throws(() => sample(session, 'admin'));
  assert.throws(() => request(target, session, 'verify', NaN));
});

test('decision is explicit and cannot be replayed with a copied, widened or rejected request', async () => {
  const session = await openSession('chatgpt');
  const req = sample(session);
  assert.throws(() => decide(req, 'false', now));
  assert.throws(() => decide(req, true, now - 1));
  assert.throws(() => decide({ ...req, operations: ['write'] }, true, now));
  assert.throws(() => decide(JSON.parse(JSON.stringify(req)), true, now));
  const grant = decide(req, false, now);
  assert.equal(status(grant, now), 'rejected');
  assert.throws(() => decide(req, true, now));
  const proof = await session.prove(grant);
  await assert.rejects(verify(grant, proof, assert.fail, clock), /inactive/);
  await assert.rejects(verify({ ...grant, approved: true }, proof, assert.fail, clock), /Unknown grant/);
});

test('independent 900 second windows fail closed at expiry and on a reversed clock', async () => {
  const session = await openSession('chatgpt');
  const req = sample(session);
  assert.throws(() => decide(req, true, now + 900_000), /expired/);
  assert.throws(() => decide(req, true, now));
  const approved = now + 899_999;
  const grant = decide(sample(session), true, approved);
  const proof = await session.prove(grant);
  assert.equal(Date.parse(grant.expires_at), approved + 900_000);
  assert.throws(() => status(grant, NaN));
  await assert.rejects(verify(grant, proof, assert.fail, clock), /backwards/);
  assert.equal(status(grant, approved + 899_999), 'active');
  await assert.rejects(verify(grant, proof, assert.fail, () => approved + 900_000), /inactive/);
  assert.equal(status(grant, approved), 'expired');
});

test('expiry while proving blocks the read and expiry while reading withholds the result', async () => {
  for (const phase of ['proof', 'read']) {
    const { grant, proof } = await approval();
    const times = [now, phase === 'proof' ? now + 900_000 : now, now + 900_000];
    let reads = 0;
    const read = () => { reads++; return observed; };
    await assert.rejects(verify(grant, proof, read, () => times.shift()), phase === 'proof' ? /inactive/ : /outside/);
    assert.equal(reads, phase === 'proof' ? 0 : 1);
    assert.equal(status(grant, now + 900_000), phase === 'proof' ? 'expired' : 'consumed');
  }
});

test('early stop denies previously issued handles and copied grants have no standing', async () => {
  const { grant, proof } = await approval();
  assert.throws(() => decide(grant.request, true, now));
  await assert.rejects(verify({ ...grant }, proof, assert.fail, clock), /Unknown grant/);
  const stopped = revoke(grant, now + 1);
  assert.notEqual(stopped, grant);
  for (const handle of [stopped, grant]) {
    assert.equal(status(handle, now + 1), 'revoked');
    await assert.rejects(verify(handle, proof, assert.fail, () => now + 2), /inactive/);
  }
});

test('bearer labels, damaged proofs, substituted keys, other approvals and edited scope never trigger reads', async () => {
  const { session, grant, proof } = await approval();
  const second = decide(sample(session), true, now);
  const wrongKey = await openSession('chatgpt');
  const damaged = proof.slice(0);
  new Uint8Array(damaged)[0] ^= 1;
  let reads = 0;
  const read = () => { reads++; return observed; };
  for (const bad of [session.session, null, new ArrayBuffer(64), damaged, proof.slice(1), new Uint8Array(proof),
    await wrongKey.prove(grant), await session.prove(second), await session.prove({ ...grant, challenge: second.challenge }),
    await session.prove({ ...grant, request: { ...grant.request, profile: 'inventory' } })])
    await assert.rejects(verify(grant, bad, read, clock), /proof failed/);
  assert.equal(reads, 0);
  assert.equal(status(grant, now), 'active');
  assert.ok((await verify(grant, proof, read, clock)).ok);
  assert.equal(reads, 1);
});

test('concurrent replay has one winner and the grant is consumed before invoking the reader', async () => {
  const { grant, proof } = await approval();
  let reads = 0;
  const read = async () => {
    assert.equal(status(grant, now), 'consumed');
    reads++;
    return observed;
  };
  const run = () => verify(grant, proof, read, clock);
  const results = await Promise.allSettled([run(), run(), run()]);
  assert.equal(results.filter(x => x.status === 'fulfilled' && x.value.ok).length, 1);
  assert.equal(results.filter(x => x.status === 'rejected' && /inactive/.test(x.reason.message)).length, 2);
  await assert.rejects(run(), /inactive/);
  assert.equal(reads, 1);
});

test('a failed read still spends the grant', async () => {
  const { grant, proof } = await approval();
  await assert.rejects(verify(grant, proof, async () => { throw new Error('Read failed'); }, clock), /Read failed/);
  assert.equal(status(grant, now), 'consumed');
  await assert.rejects(verify(grant, proof, () => observed, clock), /inactive/);
});

test('each profile refuses extra, missing, cross-scope and accessor fields', async () => {
  for (const patch of [{ account: 'twin-new' }, { region: 'eu-west-1' }, { name: 'other' },
    { environment: {} }, { digest: '?' }]) await assert.rejects(inspect('verify', { ...observed, ...patch }));
  await assert.rejects(inspect('verify', { ...observed, get health() { assert.fail(); } }), /data field/);
  await assert.rejects(inspect('verify', target), /shape/);
  await assert.rejects(inspect('metadata', observed), /shape/);
  await assert.rejects(inspect('inventory', target), /data field/);
  const inventory = fixture(scope.account, scope.region, true);
  for (const patch of [{ account: 'twin-new' }, { region: 'eu-west-1' }, { names: ['other'] },
    { names: [scope.name, 'other'] }, { total: -1 }, { matched: 0 }, { matched: '1' }, { complete: false },
    { tags: {} }]) await assert.rejects(inspect('inventory', { ...inventory, ...patch }));
});

test('inventory reports name and regional counts separately and flags coverage gaps', async () => {
  for (const present of [true, false]) for (const scenario of ['none', 'gap']) {
    const report = await inspect('inventory', fixture(scope.account, scope.region, present, scenario));
    assert.deepEqual(report.target, scope);
    assert.deepEqual(report.checks.map(c => c.ok), [present, scenario === 'none']);
    assert.equal(report.ok, present && scenario === 'none');
    if (scenario === 'gap') assert.match(report.checks[1].detail, /coverage gap/i);
    assert.doesNotMatch(JSON.stringify(report), /ResourceARN|Tags|PaginationToken|omitted|CodeSha256/);
  }
});

test('metadata alone reveals no stack, storage, endpoint or error result', async () => {
  const report = await inspect('metadata', target, 'claude');
  assert.equal(report.ok, true);
  assert.deepEqual(report.checks.map(c => c.name), ['Function', 'Version', 'Runtime', 'Code digest']);
  assert.equal(report.profile, 'metadata');
  assert.equal(report.agent, 'cl-2.aws.dev@dinis');
});

test('only filtered checks cross the evidence boundary, with separate failures for drift and health', async () => {
  const { grant, proof } = await approval();
  const report = await verify(grant, proof, () => observed, clock);
  frozen(report);
  assert.equal(report.ok, true);
  assert.equal(report.simulated, true);
  assert.equal(report.checks.length, 9);
  assert.equal(report.request_id, grant.request.request_id);
  for (const patch of [
    { version: '3' }, { runtime: 'other' }, { digest: 'b'.repeat(64) }, { health: 'sensitive-text' },
    { stack: false }, { storage: false }, { limits: false }, { errors: 2 }, { errors: null }
  ]) {
    const result = await inspect('verify', { ...observed, ...patch });
    assert.equal(result.ok, false);
    assert.equal(result.checks.filter(c => !c.ok).length, 1);
    assert.doesNotMatch(JSON.stringify(result), /sensitive-text/);
  }
});
