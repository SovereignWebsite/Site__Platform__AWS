import test from 'node:test';
import assert from 'node:assert/strict';
import '../../site/poc/send-lab/inventory.js';

const { project, fixture } = globalThis.SendInventory;
const account = 'twin-dev', region = 'us-east-1', accountId = '1'.repeat(12);
const user = 'sg-send-user--dev';
const scope = { account, region, accountId, allowedNames: [user] };
const resource = name => ({ ResourceARN: 'arn:aws:lambda:' + region + ':' + accountId + ':function:' + name });
const page = (resources = [], token = '') => ({ ResourceTagMappingList: resources, PaginationToken: token });
const invalid = /^Error: Invalid inventory fixture or scope$/;

test('both twins support empty, populated and incomplete discovery', () => {
  for (const alias of ['twin-dev', 'twin-new']) {
    for (const hasUser of [true, false]) {
      const expected = { account: alias, region, names: hasUser ? [user] : [], matched: Number(hasUser) };
      assert.deepEqual(fixture(alias, region, hasUser), { ...expected, total: expected.matched, complete: true });
      assert.deepEqual(fixture(alias, region, hasUser, 'gap'), { ...expected, total: expected.matched + 1, complete: false });
    }
  }
  assert.throws(() => fixture(account, region, 'true'), invalid);
  assert.throws(() => fixture(account, region, true, 'unknown'), invalid);
});

test('deduplicates across pages before filtering and discards all tags, raw ARNs and cursors', () => {
  const item = { ...resource(user), Tags: [{ Key: 'example', Value: 'private-value' }] };
  const pages = [page([resource('other'), item], 'cursor'), page([], 'second'),
    { ResourceTagMappingList: [item, resource('other'), resource('third')] }];
  const result = project(scope, pages, 3);
  assert.deepEqual(result, { account, region, names: [user], matched: 3, total: 3, complete: true });
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.names));
  assert.deepEqual(project({ ...scope, allowedNames: [] }, pages, 3).names, []);
  assert.deepEqual(project({ ...scope, allowedNames: [user, 'other'] }, pages, 3).names, ['other', user]);
  for (const count of [0, 2, 4]) assert.equal(project(scope, pages, count).complete, false);
});

test('rejects a missing page, early end, unconsumed cursor, repeated cursor or malformed token', () => {
  for (const pages of [
    [], {}, [page([], 'unfinished')], [page(), page()], [page([], 'a'), page([], 'a'), page()],
    [page([], 'a'), page([], 'b'), page([], 'a'), page()], [page([], ' '), page()],
    [page([], null)], [page([], 0)], [null], [{}], [page({})], [page([null])],
    [{ ...page(), unexpected: true }], [page([{ ...resource(user), Tags: 'data' }])]
  ]) assert.throws(() => project(scope, pages, 0), invalid);
});

test('a single unexpected resource fails the whole observation even outside the approved names', () => {
  const arn = resource('other').ResourceARN;
  for (const ResourceARN of [
    arn.replace(accountId, '3'.repeat(12)), arn.replace(region, 'eu-west-1'), arn.replace(':lambda:', ':s3:'),
    arn.replace('function:', 'layer:'), arn + ':1', arn + ':serving', arn + '*', arn + '/x',
    arn.replace('other', ''), arn.replace('other', 'a'.repeat(65)), 123, null
  ]) assert.throws(() => project(scope, [page([resource(user), { ResourceARN }])], 1), invalid);
  const getter = { get ResourceARN() { throw new Error('must not be read'); } };
  assert.throws(() => project(scope, [page([getter])], 1), invalid);
  assert.throws(() => project(scope, [page([{ ...resource(user), Environment: {} }])], 1), invalid);
});

test('scope and counters are strict, with no wildcard, free-form account or numeric ID in approved names', () => {
  for (const change of [
    { account: 'production' }, { region: '*' }, { accountId: Number(accountId) }, { accountId: '1' },
    { allowedNames: '*' }, { allowedNames: ['*'] }, { allowedNames: [accountId] }, { allowedNames: [user + ':1'] }
  ]) assert.throws(() => project({ ...scope, ...change }, [page()], 0), invalid);
  for (const count of ['0', -1, 1.1, null, NaN, Infinity, 2 ** 53]) assert.throws(() => project(scope, [page()], count), invalid);
});
