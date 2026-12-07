// The signing client (config.js signClientId, aws-platform-sign) must never be trusted by an AWS role: its tokens leave the
// browser (poc/flow-a/). Any Google client id in a trust policy, template or twin fixture must be the platform client
// (googleClientId). Asked by cl-2.aws.iam gen 2, 7 Dec 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const cfg = readFileSync('site/config.js', 'utf8');
const platform = cfg.match(/googleClientId:\s*"([^"]+)"/)[1];
const sign = cfg.match(/signClientId:\s*"([^"]*)"/)[1];
const ID = /\d{6,}-[a-z0-9]+\.apps\.googleusercontent\.com/g;
function files(dir) {
  return readdirSync(dir).flatMap(f => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : [p]; });
}
const scanned = [...files('site/apply'), ...files('site/cloudformation'), 'site/twin.js', 'site/twin-roles.js'].filter(p => /\.(json|ya?ml|js)$/.test(p));

test('the two clients differ', () => { assert.ok(sign, 'signClientId set'); assert.notEqual(sign, platform); });
test('no trust policy, template or twin fixture names the signing client, or any client but the platform one', () => {
  assert.ok(scanned.length > 3);
  for (const p of scanned) {
    const s = readFileSync(p, 'utf8');
    assert.ok(!s.includes(sign), p + ' names the signing client');
    for (const id of s.match(ID) || []) assert.equal(id, platform, p + ' names another client: ' + id);
  }
});
