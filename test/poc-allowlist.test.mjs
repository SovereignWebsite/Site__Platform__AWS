// Every role on the grant page's real-account allowlist must be created by a reviewed platform template (cl-2.aws.iam
// gen 2 and cl-2.security gen 7, 8 Dec 2026). Until a draft is applied and becomes bootstrap.yaml, its drafts count.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DEFAULT_ALLOWLIST, TWIN_ALLOWLIST } from '../site/poc/lib/request-checks.mjs';
const dir = new URL('../site/cloudformation/', import.meta.url);
const templates = readdirSync(dir).filter(f => /^bootstrap.*\.yaml$/.test(f)).map(f => readFileSync(new URL(f, dir), 'utf8'));
test('each real-account allowlist role is a RoleName in a platform template', () => {
  for (const role of Object.keys(DEFAULT_ALLOWLIST)) assert.ok(templates.some(t => t.includes('RoleName: ' + role)), role + ' is in no platform template');
});
test('the real-account and twin allowlists share no role', () => {
  for (const role of Object.keys(TWIN_ALLOWLIST)) assert.ok(!Object.hasOwn(DEFAULT_ALLOWLIST, role), role + ' is on both lists');
});
