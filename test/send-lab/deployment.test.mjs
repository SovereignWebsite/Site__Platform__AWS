// Offline contract tests. Real plan, signer, Lambda parser and verifier, synthetic state only.
// Run with node --test test/send-lab/*.test.mjs at the repository root.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import '../../site/plan.js';
import '../../site/sigv4.js';
import '../../site/api/lambda-api.js';
import '../../site/poc/send-lab/deployment.js';
import '../../site/poc/send-lab/verifier.js';

const { createTwin, plan } = globalThis.SendDeployment;
const saved = ['twin-dev', 'eu-west-2'];
const fresh = ['twin-new', 'eu-west-1'];
const direct = { route: 'direct', release: 'r18', memory: 1024 };
const pipeline = { ...direct, route: 'pipeline' };
const rollback = { ...pipeline, rollback: true };

test('account bootstrap is explicit, scoped and separate from execution', async () => {
  const twin = createTwin();
  const blocked = await twin.prepare(...fresh, direct);
  assert.equal(blocked.action, 'install');
  assert.ok(blocked.blockers.length);
  await assert.rejects(twin.execute(blocked, blocked.id));
  await assert.rejects(twin.observe(...fresh));
  await twin.onboard(...fresh);
  await assert.rejects(twin.onboard(...fresh));
  await assert.rejects(twin.execute(blocked, blocked.id));
  assert.equal((await twin.inspect(...fresh)).ready, true);
  assert.equal((await twin.inspect(fresh[0], saved[1])).ready, false);
  assert.equal((await twin.inspect(saved[0], fresh[1])).current.version, '17');
  const prepared = await twin.prepare(...fresh, direct);
  assert.deepEqual(prepared.blockers, []);
  assert.notEqual(prepared.id, blocked.id);
  assert.equal(prepared.definition.urlAuth, 'AWS_IAM');
  assert.equal(prepared.definition.storage, 'private-retained');
  assert.equal(prepared.definition.simulated, true);
  assert.ok(prepared.changes.every(c => c.action === 'Add'));
  assert.deepEqual(prepared.changes.map(c => c.type).sort(), [
    'AWS::Lambda::Alias', 'AWS::Lambda::Function', 'AWS::Lambda::Url',
    'AWS::Lambda::Version', 'AWS::Logs::LogGroup', 'AWS::S3::Bucket'
  ]);
});

test('the reviewed digest pins the complete plan, including account, region, build, memory and route', async () => {
  const twin = createTwin();
  const inventory = await twin.inspect(...saved);
  const prepared = await twin.prepare(...saved, direct);
  assert.deepEqual(prepared, await plan(inventory, direct));
  assert.deepEqual(await twin.inspect(...saved), inventory);
  const { id, ...review } = prepared;
  assert.equal(id, createHash('sha256').update(JSON.stringify(review)).digest('hex'));
  assert.match(prepared.definition.artifact.sha256, /^[a-f0-9]{64}$/);
  assert.ok(prepared.definition.artifact.objectVersion);
  const alternatives = await Promise.all([
    twin.prepare(fresh[0], saved[1], direct),
    twin.prepare(saved[0], 'us-east-1', direct),
    twin.prepare(...saved, { ...direct, release: 'r19' }),
    twin.prepare(...saved, { ...direct, memory: 1536 }),
    twin.prepare(...saved, pipeline)
  ]);
  assert.equal(new Set([id, ...alternatives.map(p => p.id)]).size, alternatives.length + 1);
  assert.match(alternatives[1].definition.artifact.key, /us-east-1/);
  assert.deepEqual(alternatives.at(-1).definition, prepared.definition);
  assert.deepEqual(alternatives.at(-1).changes, prepared.changes);
});

test('invalid scope, route, release, memory and missing recovery point fail before staging', async () => {
  const twin = createTwin();
  await assert.rejects(twin.inspect('production', saved[1]));
  await assert.rejects(twin.onboard(fresh[0], '*'));
  for (const bad of [{ route: 'cli' }, { release: 'latest' }, { memory: '512' }, { rollback: true }])
    await assert.rejects(twin.prepare(...saved, { ...direct, ...bad }));
  const p = await twin.prepare(...saved, pipeline);
  await assert.rejects(twin.execute(p, p.id, 'unexpected'));
  await assert.rejects(twin.observe(...saved, 'invalid'));
  assert.equal((await twin.inspect(...saved)).revision, 0);
});

for (const choice of [direct, pipeline]) {
  test(choice.route + ' installs the reviewed build once and exposes only an intercepted receipt', async () => {
    const twin = createTwin();
    await twin.onboard(...fresh);
    const p = await twin.prepare(...fresh, choice);
    const log = [];
    const result = await twin.execute(p, p.id, 'none', message => log.push(message));
    assert.equal(result.status, 'promoted');
    assert.equal(result.version, '1');
    if (choice === direct) {
      assert.deepEqual(result.route, { kind: 'direct', changeSet: 'review-' + p.id });
      assert.match(log.join(' '), /ExecuteChangeSet/);
    } else {
      assert.deepEqual(result.route, { kind: 'pipeline', dispatch: {
        workflow: 'send-lab-only', planId: p.id, environment: fresh[0], region: fresh[1]
      } });
      assert.match(log.join(' '), /OIDC/);
    }
    assert.doesNotMatch(JSON.stringify({ p, log, result }), /Authorization|SecretAccessKey|SessionToken|Signature=/i);
    await assert.rejects(twin.execute(p, p.id));
    const current = await twin.observe(...fresh);
    assert.equal(current.version, '1');
    assert.equal(current.digest, p.definition.artifact.sha256);
    assert.equal(current.runtime, 'python3.13');
    const same = await twin.prepare(...fresh, choice);
    assert.equal(same.action, 'unchanged');
    assert.deepEqual(same.changes, []);
    await assert.rejects(twin.execute(same, same.id));
    await assert.rejects(twin.prepare(...fresh, rollback));
  });
}

test('a copied, edited, unissued, cross-twin or unapproved plan cannot execute', async () => {
  const twin = createTwin();
  const p = await twin.prepare(...saved, direct);
  const inventory = await twin.inspect(...saved);
  assert.throws(() => { p.definition.artifact.sha256 = '0'.repeat(64); });
  assert.throws(() => { p.changes.pop(); });
  assert.throws(() => { inventory.current.version = '99'; });
  await assert.rejects(twin.execute(p));
  await assert.rejects(twin.execute(p, (await twin.prepare(...saved, pipeline)).id));
  await assert.rejects(twin.execute(structuredClone(p), p.id));
  await assert.rejects(twin.execute({ ...p, route: 'pipeline' }, p.id));
  await assert.rejects(twin.execute(await plan(inventory, direct), p.id));
  await assert.rejects(createTwin().execute(p, p.id));
  assert.deepEqual(await twin.inspect(...saved), inventory);
});

test('only one operation can hold the scope, and a stale plan never overwrites the winner', async () => {
  const twin = createTwin();
  const first = await twin.prepare(...saved, direct);
  const second = await twin.prepare(...saved, pipeline);
  const stale = await twin.prepare(...saved, { ...pipeline, release: 'r19' });
  let paused = false;
  await twin.execute(first, first.id, 'none', async () => {
    if (paused) return;
    paused = true;
    assert.equal((await twin.inspect(...saved)).busy, true);
    await assert.rejects(twin.execute(second, second.id));
    await assert.rejects(twin.execute(first, first.id));
    assert.equal((await twin.observe(...saved)).version, '17');
    const other = await twin.prepare(saved[0], 'us-east-1', pipeline);
    assert.equal((await twin.execute(other, other.id)).status, 'promoted');
  });
  assert.equal(paused, true);
  await assert.rejects(twin.execute(stale, stale.id));
  assert.equal((await twin.observe(...saved)).version, '18');
});

test('a memory-only update publishes a new version, rollback changes just the alias and preserves numbering', async () => {
  const twin = createTwin();
  const before = await twin.inspect(...saved);
  const p = await twin.prepare(...saved, { ...direct, release: 'r17' });
  assert.equal(p.action, 'update');
  assert.equal(p.definition.artifact.sha256, before.current.artifact.sha256);
  assert.deepEqual(p.changes.map(c => c.type).sort(), ['AWS::Lambda::Alias', 'AWS::Lambda::Function', 'AWS::Lambda::Version']);
  await twin.execute(p, p.id);
  await assert.rejects(twin.prepare(...saved, { ...direct, rollback: 'false' }));
  const recovery = await twin.prepare(...saved, rollback);
  assert.equal(recovery.action, 'rollback');
  assert.deepEqual(recovery.changes, [{ logicalId: 'Serving', type: 'AWS::Lambda::Alias', action: 'Modify' }]);
  assert.deepEqual(recovery.definition.artifact, before.current.artifact);
  assert.equal(recovery.definition.memory, before.current.memory);
  await assert.rejects(twin.execute(recovery, p.id));
  await twin.execute(recovery, recovery.id);
  const restored = await twin.inspect(...saved);
  assert.deepEqual(restored.current, before.current);
  assert.equal(restored.previous.version, '18');
  assert.equal((await twin.prepare(...saved, direct)).definition.version, '19');
});

for (const fault of ['digest', 'denied', 'health', 'dependency']) {
  test(fault + ' leaves traffic on the last healthy release and forces a fresh review', async () => {
    const twin = createTwin();
    const before = await twin.inspect(...saved);
    const p = await twin.prepare(...saved, pipeline);
    await assert.rejects(twin.execute(p, p.id, fault));
    const after = await twin.inspect(...saved);
    assert.equal(after.busy, false);
    assert.deepEqual(after.current, before.current);
    assert.deepEqual(after.previous, before.previous);
    await assert.rejects(twin.execute(p, p.id));
    const retry = await twin.prepare(...saved, pipeline);
    assert.notEqual(retry.id, p.id);
    assert.equal(retry.definition.version, ['health', 'dependency'].includes(fault) ? '19' : '18');
    assert.equal((await twin.execute(retry, retry.id)).status, 'promoted');
  });
}

test('an unavailable dependency on a fresh installation leaves no version serving', async () => {
  const twin = createTwin();
  await twin.onboard(...fresh);
  const p = await twin.prepare(...fresh, direct);
  await assert.rejects(twin.execute(p, p.id, 'dependency'), /dependency/);
  await assert.rejects(twin.observe(...fresh));
  await assert.rejects(twin.prepare(...fresh, rollback));
  const retry = await twin.prepare(...fresh, pipeline);
  assert.equal(retry.action, 'install');
  assert.equal((await twin.execute(retry, retry.id)).version, '2');
});

test('a failed rollback keeps both the current and last known good releases', async () => {
  const twin = createTwin();
  const p = await twin.prepare(...saved, pipeline);
  await twin.execute(p, p.id);
  const recovery = await twin.prepare(...saved, rollback);
  await assert.rejects(twin.execute(recovery, recovery.id, 'health'));
  const after = await twin.inspect(...saved);
  assert.equal(after.current.version, '18');
  assert.equal(after.previous.version, '17');
  const retry = await twin.prepare(...saved, rollback);
  assert.equal((await twin.execute(retry, retry.id)).version, '17');
});

test('an interrupted monitor releases the lock without promoting a candidate', async () => {
  const twin = createTwin();
  const p = await twin.prepare(...saved, direct);
  await assert.rejects(twin.execute(p, p.id, 'none', async () => { throw new Error('monitor stopped'); }), /monitor stopped/);
  const after = await twin.inspect(...saved);
  assert.equal(after.busy, false);
  assert.equal(after.current.version, '17');
});

test('a separate grant compares observed serving state to the reviewed build and catches later drift', async () => {
  const twin = createTwin();
  const p = await twin.prepare(...saved, direct);
  await twin.execute(p, p.id);
  const { account, region, name, version, runtime, artifact } = p.definition;
  const expected = { account, region, name, version, runtime, digest: artifact.sha256 };
  const { request, decide, verify } = globalThis.SendVerifier;
  const req = request(expected, 'chatgpt', 'verify', 0);
  const grant = decide(req, true, 1);
  assert.ok(verify(grant, req.session, await twin.observe(...saved), 2).ok);
  for (const fault of ['health', 'errors', 'version'])
    assert.equal(verify(grant, req.session, await twin.observe(...saved, fault), 3).ok, false);
  const update = await twin.prepare(...saved, { ...pipeline, release: 'r19' });
  await twin.execute(update, update.id);
  const observed = await twin.observe(...saved);
  assert.equal(verify(grant, req.session, observed, 4).ok, false);
  assert.throws(() => verify(grant, req.session, observed, 900001));
});

test('direct and pipeline produce the same observation across every account and region', async () => {
  for (const account of ['twin-dev', 'twin-new']) {
    for (const region of ['eu-west-2', 'eu-west-1', 'us-east-1']) {
      const outcomes = await Promise.all([direct, pipeline].map(async choice => {
        const twin = createTwin();
        if (account === 'twin-new') await twin.onboard(account, region);
        const p = await twin.prepare(account, region, choice);
        await twin.execute(p, p.id);
        const observed = await twin.observe(account, region);
        assert.equal(observed.account, account);
        assert.equal(observed.region, region);
        assert.equal(observed.digest, p.definition.artifact.sha256);
        return observed;
      }));
      assert.deepEqual(outcomes[0], outcomes[1]);
    }
  }
});

test('the version-controlled installation fixture replays with the same definition on either route', async () => {
  const { readFile } = await import('node:fs/promises');
  const path = new URL('../../docs/send-lab/deployment.example.json', import.meta.url);
  const fixture = JSON.parse(await readFile(path, 'utf8'));
  for (const route of ['direct', 'pipeline']) {
    const twin = createTwin();
    const { account, region, artifact, memory } = fixture;
    await twin.onboard(account, region);
    const p = await twin.prepare(account, region, { release: artifact.release, memory, route });
    assert.deepEqual(p.definition, fixture);
  }
});
