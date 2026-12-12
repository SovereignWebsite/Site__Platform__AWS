// Offline contract tests. Real plan, signer and Lambda parser, synthetic state only.
// Run with node --test test/send-lab/*.test.mjs at the repository root.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import '../../site/plan.js';
import '../../site/sigv4.js';
import '../../site/api/lambda-api.js';
import '../../site/poc/send-lab/bytes.js';
import '../../site/poc/send-lab/deployment.js';

const { createTwin, plan } = globalThis.SendDeployment;
const { sha256, digest, canonical, toHex, fromHex, base64ToHex, hexToBase64 } = globalThis.SendBytes;
const saved = ['twin-dev', 'eu-west-2'];
const fresh = ['twin-new', 'us-east-1'];
const direct = { route: 'direct', release: 'r18', memory: 1024 };
const pipeline = { ...direct, route: 'pipeline' };
const rollback = { ...pipeline, rollback: true };

test('raw release hash and CodeSha256 match a fixed binary vector including CR, NUL and non-UTF-8 bytes', async () => {
  const bytes = Uint8Array.of(0x50, 0x4b, 3, 4, 0, 0xff, 13, 10, 18);
  const hex = '95d26cbb5accf30b03a2fd1a84687145e3bf034eeca7bfa1e6e8f95a8aea1792';
  const base64 = 'ldJsu1rM8wsDov0ahGhxReO/A07sp7+h5uj5WorqF5I=';
  const fixture = await createTwin().prepare(...fresh, direct);
  assert.equal(fixture.definition.artifact.sha256, hex);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), hex);
  assert.equal(await sha256(bytes), hex);
  assert.equal(await sha256(bytes.buffer), hex);
  assert.equal(await sha256(Uint8Array.of(1, ...bytes, 2).subarray(1, -1)), hex);
  assert.notEqual(await sha256(bytes.filter(b => b !== 13)), hex);
  await assert.rejects(sha256(String(bytes)), /raw bytes/);
  assert.deepEqual(fromHex(toHex(bytes)), bytes);
  assert.equal(hexToBase64(hex.toUpperCase()), base64);
  assert.equal(base64ToHex(base64), hex);
  assert.throws(() => fromHex('xz'));
  assert.throws(() => hexToBase64('ff'));
  assert.throws(() => base64ToHex(base64.slice(0, -1)));
  assert.throws(() => base64ToHex(base64.slice(0, -2) + 'J='));
});

test('canonical UTF-8 preserves arrays, sorts keys recursively and binds the domain', async () => {
  const domain = 'send-lab/plan/0.2';
  const input = { z: { y: null, a: 'é' }, a: [2, 1] };
  const expected = '["send-lab/plan/0.2",{"a":[2,1],"z":{"a":"é","y":null}}]';
  const bytes = canonical(domain, input);
  assert.equal(new TextDecoder().decode(bytes), expected);
  const id = createHash('sha256').update(expected).digest('hex');
  assert.equal(await digest(domain, { a: [2, 1], z: { a: 'é', y: null } }), id);
  assert.notEqual(await digest('send-lab/other/0.2', input), id);
  assert.notEqual(await digest(domain, { ...input, a: [1, 2] }), id);
  assert.throws(() => canonical('', input));
  for (const invalid of [NaN, Infinity, undefined, [undefined], { a: undefined }, new Array(1), new Date()])
    assert.throws(() => canonical(domain, invalid));
});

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
  assert.equal(prepared.definition.bucket, 'sws-send-twin-new-us-east-1');
  assert.equal(prepared.definition.name, 'sg-send-user--dev');
  assert.doesNotMatch(JSON.stringify([blocked, prepared]), /admin/i);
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
  assert.equal(id, createHash('sha256').update(canonical('send-lab/plan/0.2', review)).digest('hex'));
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

test('the runner rejects dispatch to another region before a role exchange or version change', async () => {
  const twin = createTwin();
  const before = await twin.inspect(...saved);
  const p = await twin.prepare(...saved, pipeline);
  const events = [];
  await assert.rejects(twin.execute(p, p.id, 'dispatch', line => events.push(line)), /Runner rejected the dispatch/);
  assert.match(events.join(' '), /Queued/);
  assert.doesNotMatch(events.join(' '), /OIDC|Staged/);
  const after = await twin.inspect(...saved);
  assert.deepEqual(after.current, before.current);
  assert.equal(after.serial, before.serial);
  assert.equal(after.busy, false);
  await assert.rejects(twin.execute(p, p.id));
});

test('the runner rebuilds from the captured selection and refuses changed raw object bytes before staging', async () => {
  const twin = createTwin();
  const selection = { ...pipeline };
  const pending = twin.prepare(...saved, selection);
  selection.release = 'r19';
  const p = await pending;
  assert.equal(p.definition.artifact.release, 'r18');
  const events = [];
  await assert.rejects(twin.execute(p, p.id, 'digest', line => events.push(line)), /Artefact digest mismatch/);
  assert.match(events.join(' '), /Queued/);
  assert.doesNotMatch(events.join(' '), /OIDC|Staged/);
  assert.equal((await twin.inspect(...saved)).serial, 17);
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
  assert.equal(restored.bucket, before.bucket);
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

test('a change to an existing regional storage binding blocks the update', async () => {
  const twin = createTwin();
  const inventory = await twin.inspect(...saved);
  const wrong = await twin.inspect('twin-dev', 'us-east-1');
  const update = await plan({ ...inventory, bucket: wrong.bucket }, direct);
  assert.match(update.blockers.join(' '), /storage binding/);
});

test('metadata reads address one published version, return only six fields and refuse a stale target', async t => {
  const twin = createTwin();
  const { current } = await twin.inspect(...saved);
  const api = globalThis.LambdaApi;
  const urls = [];
  t.mock.method(globalThis, 'LambdaApi', send => api(req => {
    urls.push(req.url);
    return send(req);
  }));
  const expected = { account: saved[0], region: saved[1], name: 'sg-send-user--dev', runtime: 'python3.13',
    version: '17', digest: current.artifact.sha256 };
  assert.deepEqual(await twin.observe(...saved, 'health', 'metadata', '17'), expected);
  assert.deepEqual(urls, ['https://lambda.eu-west-2.amazonaws.com/2015-03-31/functions/sg-send-user--dev%3A17/configuration']);
  await assert.rejects(twin.observe(...saved, 'none', 'full'), /profile/);
  await assert.rejects(twin.observe(...saved, 'none', 'verify', 'serving'), /version changed/);
  const update = await twin.prepare(...saved, pipeline);
  await twin.execute(update, update.id);
  for (const profile of ['metadata', 'verify'])
    await assert.rejects(twin.observe(...saved, 'none', profile, '17'), /version changed/);
  assert.equal(urls.length, 1);
  const full = await twin.observe(...saved, 'errors', 'verify', '18');
  assert.equal(full.errors, 2);
  assert.equal(full.version, '18');
  assert.equal(full.digest, update.definition.artifact.sha256);
});

test('the observer refuses a serving version change while its read is in progress', async t => {
  const twin = createTwin();
  const update = await twin.prepare(...saved, direct);
  const api = globalThis.LambdaApi;
  t.mock.method(globalThis, 'LambdaApi', send => api(async req => {
    await twin.execute(update, update.id);
    return send(req);
  }));
  await assert.rejects(twin.observe(...saved, 'none', 'metadata', '17'), /version changed/);
});

test('direct and pipeline produce the same observation across every account and region', async () => {
  const buckets = new Set();
  for (const account of ['twin-dev', 'twin-new']) {
    for (const region of ['eu-west-2', 'eu-west-1', 'us-east-1']) {
      const outcomes = await Promise.all([direct, pipeline].map(async choice => {
        const twin = createTwin();
        if (account === 'twin-new') await twin.onboard(account, region);
        const p = await twin.prepare(account, region, choice);
        assert.equal(p.definition.bucket, 'sws-send-' + account + '-' + region);
        buckets.add(p.definition.bucket);
        await twin.execute(p, p.id);
        assert.equal((await twin.inspect(account, region)).bucket, p.definition.bucket);
        const observed = await twin.observe(account, region);
        assert.equal(observed.storage, true);
        assert.equal(observed.account, account);
        assert.equal(observed.region, region);
        assert.equal(observed.digest, p.definition.artifact.sha256);
        return observed;
      }));
      assert.deepEqual(outcomes[0], outcomes[1]);
    }
  }
  assert.equal(buckets.size, 6);
});

test('the version-controlled installation fixture replays with the same definition on either route', async () => {
  const { readFile } = await import('node:fs/promises');
  const path = new URL('../../docs/send-lab/deployment.example.json', import.meta.url);
  const fixture = JSON.parse(await readFile(path, 'utf8'));
  assert.deepEqual([fixture.account, fixture.region, fixture.artifact.release, fixture.memory], [...fresh, 'r18', 1024]);
  for (const route of ['direct', 'pipeline']) {
    const twin = createTwin();
    const { account, region, artifact, memory } = fixture;
    await twin.onboard(account, region);
    const p = await twin.prepare(account, region, { release: artifact.release, memory, route });
    assert.deepEqual(p.definition, fixture);
  }
});
