// Run with node --test test/send-lab/verifier.test.mjs. No network or AWS setup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRequest, sha256Hex } from '../../site/poc/lib/request-checks.mjs';
import '../../site/poc/send-lab/verifier.js';

const { request, decide, status, verify, revoke } = globalThis.SendVerifier;
const now = Date.parse('2026-12-12T12:00:00Z');
const target = {
  account: 'twin-new', region: 'eu-west-2', name: 'sg-send-user--dev',
  version: '2', digest: 'a'.repeat(64), runtime: 'python3.13'
};
const observed = { ...target, stack: true, storage: true, health: 'ok', limits: true, errors: 0 };
const sample = () => request(target, 'chatgpt', 'verify', now);

test('fresh per-session requests are frozen snapshots and fail the real grant checker', async () => {
  const input = { ...target };
  const req = request(input, 'chatgpt', 'verify', now);
  input.region = 'us-east-1';
  assert.deepEqual(req.target, target);
  for (const item of [req, req.target, req.operations, req.resources]) assert.ok(Object.isFrozen(item));
  const other = sample();
  assert.notEqual(req.session, other.session);
  assert.notEqual(req.request_id, other.request_id);
  assert.match(req.request_id, /^[0-9a-f]{32}$/);
  assert.equal(req.duration_seconds, 900);
  assert.ok(req.resources.every(s => s.startsWith('twin-new/eu-west-2/') && !s.includes('*')));
  const text = JSON.stringify(req);
  const result = await checkRequest({ text, h: await sha256Hex(text), now });
  assert.equal(result.ok, false);
  assert.ok(result.checks.some(c => c.id === 'F' && !c.ok));
});

test('only the named synthetic targets and fixed profiles can be requested', () => {
  for (const patch of [
    { account: 'prod' }, { name: '*' }, { version: '$LATEST' }, { digest: 'unverified' },
    { runtime: 'other' }, { region: '*' }, { version: 2 }, { extra: true }
  ]) assert.throws(() => request({ ...target, ...patch }, 'claude', 'verify', now));
  assert.throws(() => request(target, 'constructor', 'verify', now));
  assert.throws(() => request(target, 'claude', 'admin', now));
  assert.throws(() => request(target, 'claude', 'verify', NaN));
});

test('explicit decision is single-use and cannot be replayed with a copied or widened request', () => {
  const req = sample();
  assert.throws(() => decide(req, 'false', now));
  assert.throws(() => decide({ ...req, operations: ['write'] }, true, now));
  assert.throws(() => decide(JSON.parse(JSON.stringify(req)), true, now));
  const grant = decide(req, false, now);
  assert.equal(status(grant, now), 'rejected');
  assert.throws(() => decide(req, true, now));
  assert.throws(() => verify(grant, req.session, observed, now));
  assert.throws(() => verify({ ...grant, approved: true }, req.session, observed, now));
});

test('request and grant have independent 900 second windows and fail closed at the boundary', () => {
  const req = sample();
  assert.throws(() => decide(req, true, now + 900_000));
  assert.throws(() => decide(req, true, now)); // Cannot revive an expired request.
  const approved = now + 899_999;
  const grant = decide(sample(), true, approved);
  assert.equal(Date.parse(grant.expires_at), approved + 900_000);
  assert.throws(() => status(grant, NaN));
  assert.throws(() => verify(grant, grant.request.session, observed, now));
  assert.equal(status(grant, approved + 899_999), 'active');
  assert.equal(status(grant, approved + 900_000), 'expired');
  assert.throws(() => verify(grant, grant.request.session, observed, approved + 900_000));
  assert.equal(status(grant, approved), 'expired');
});

test('early stop denies previously issued handles and copied grants have no standing', () => {
  const req = sample();
  const grant = decide(req, true, now);
  assert.throws(() => decide(req, true, now));
  assert.throws(() => verify({ ...grant }, req.session, observed, now));
  const stopped = revoke(grant, now + 1);
  assert.notEqual(stopped, grant);
  for (const handle of [stopped, grant]) {
    assert.equal(status(handle, now + 1), 'revoked');
    assert.throws(() => verify(handle, req.session, observed, now + 2));
  }
});

test('changing session, account, region or function is refused before reporting', () => {
  const req = sample();
  const grant = decide(req, true, now);
  assert.throws(() => verify(grant, sample().session, observed, now));
  for (const patch of [{ account: 'twin-dev' }, { region: 'eu-west-1' }, { name: 'other' }])
    assert.throws(() => verify(grant, req.session, { ...observed, ...patch }, now));
  assert.throws(() => verify(grant, req.session, { ...observed, environment: {} }, now));
  assert.throws(() => verify(grant, req.session, { ...observed, get health() { return 'ok'; } }, now));
});

test('only filtered checks cross the evidence boundary, with separate failures for drift and health', () => {
  const req = sample();
  const grant = decide(req, true, now);
  const report = verify(grant, req.session, observed, now);
  assert.equal(report.ok, true);
  assert.equal(report.simulated, true);
  assert.equal(report.checks.length, 9);
  assert.equal(report.request_id, req.request_id);
  for (const patch of [
    { version: '3' }, { runtime: 'other' }, { digest: 'b'.repeat(64) }, { health: 'sensitive-text' },
    { stack: false }, { storage: false }, { limits: false }, { errors: 2 }, { errors: null }
  ]) {
    const result = verify(grant, req.session, { ...observed, ...patch }, now);
    assert.equal(result.ok, false);
    assert.equal(result.checks.filter(c => !c.ok).length, 1);
    assert.ok(!JSON.stringify(result).includes('sensitive-text'));
  }
});

test('metadata alone reveals no stack, storage, endpoint or error result', () => {
  const req = request(target, 'claude', 'metadata', now);
  const grant = decide(req, true, now);
  assert.equal(req.operations.length, 1);
  assert.equal(req.resources.length, 1);
  const report = verify(grant, req.session, { ...observed, errors: 1, health: 'down' }, now);
  assert.equal(report.ok, true);
  assert.deepEqual(report.checks.map(c => c.name), ['Function', 'Version', 'Runtime', 'Code digest']);
  assert.equal(report.profile, 'metadata');
});
