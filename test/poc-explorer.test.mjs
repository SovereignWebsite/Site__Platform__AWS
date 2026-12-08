// The grant page's request explorer must never show a secret. Dummy values only, built at run time.
// cl-2.security gen 5 asked for: a real-shaped STS XML answer, a JSON one, and tokens split across lines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redactText, redactForm, redactHeaders } from '../site/poc/grant/explorer.mjs';
const rnd = (n, a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567') => Array.from({ length: n }, () => a[Math.floor(Math.random() * a.length)]).join('');
const b64u = n => rnd(n, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_');
const AKID = 'ASIA' + rnd(16), SECRET = b64u(40), STOKEN = b64u(300), SUB = String(1e20 + Math.floor(Math.random() * 1e15));
const JWT = 'eyJ' + b64u(30) + '.' + 'eyJ' + b64u(200) + '.' + b64u(342);
const secrets = [AKID, SECRET, STOKEN, SUB, JWT.split('.')[1], JWT.split('.')[2]];
const none = (out, what) => { for (const v of secrets) assert.ok(!out.includes(v), what + ' still holds a secret: ' + v.slice(0, 8)); };

test('real-shaped STS XML answer', () => {
  const xml = `<AssumeRoleWithWebIdentityResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><AssumeRoleWithWebIdentityResult>
<SubjectFromWebIdentityToken>${SUB}</SubjectFromWebIdentityToken><Audience>client.apps.googleusercontent.com</Audience>
<AssumedRoleUser><Arn>arn:aws:sts::111122223333:assumed-role/r/s</Arn><AssumedRoleId>AROAX:s</AssumedRoleId></AssumedRoleUser>
<Credentials><SessionToken>${STOKEN}</SessionToken><SecretAccessKey>${SECRET}</SecretAccessKey><Expiration>2026-12-08T01:30:00Z</Expiration><AccessKeyId>${AKID}</AccessKeyId></Credentials>
<Provider>accounts.google.com</Provider></AssumeRoleWithWebIdentityResult></AssumeRoleWithWebIdentityResponse>`;
  const out = redactText(xml); none(out, 'XML');
  assert.match(out, /<Expiration>2026-12-08T01:30:00Z</); assert.match(out, /assumed-role\/r\/s/);
});
test('STS JSON answer, compact and pretty', () => {
  const o = { AssumeRoleWithWebIdentityResponse: { AssumeRoleWithWebIdentityResult: { SubjectFromWebIdentityToken: SUB,
    Credentials: { AccessKeyId: AKID, SecretAccessKey: SECRET, SessionToken: STOKEN, Expiration: 1797000000 } } } };
  none(redactText(JSON.stringify(o)), 'compact JSON'); none(redactText(JSON.stringify(o, null, 2)), 'pretty JSON');
});
test('ID tokens: whole, split across lines, around dots, and a lone part', () => {
  none(redactText('token=' + JWT), 'whole');
  none(redactText(JWT.replace(/\./g, '.\n')), 'split after dots');
  none(redactText(JWT.replace(/\./g, '\n.\n  ')), 'split around dots');
  none(redactText('part: ' + JWT.split('.')[1]), 'lone payload');
});
test('the STS request form and SigV4 headers', () => {
  const form = new URLSearchParams({ Action: 'AssumeRoleWithWebIdentity', WebIdentityToken: JWT, RoleSessionName: 'a.b', Policy: '{"Version":"2012-10-17"}' }).toString();
  const f = JSON.stringify(redactForm(form)); none(f, 'form'); assert.match(f, /a\.b/);
  const h = JSON.stringify(redactHeaders({ authorization: `AWS4-HMAC-SHA256 Credential=${AKID}/20261208/eu-west-2/lambda/aws4_request, SignedHeaders=host, Signature=${'a'.repeat(64)}`, 'x-amz-security-token': STOKEN, host: 'lambda' }));
  none(h, 'headers'); assert.ok(!h.includes('a'.repeat(64)), 'signature shown'); assert.match(h, /lambda/);
});
