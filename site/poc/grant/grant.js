// PoC 3 (Licence to Execute brief, Flow B, section 6.3): the grant page's checks, in twin mode.
// An agent commits an AWS request (6.2) and sends a link; this page fetches it at that commit and runs every
// check before anything is asked of Google or AWS: C1 (hash), the format, C2 to C8 (PoC 0), C5k (key named by the
// licence), and C6 for real (the key's own commit chain). Twin mode: no sign-in and no AWS call yet (PoC 5).
import { mount as mountExplorer, wrapTwin, note, selectFirst, addExample } from './explorer.mjs';   // first: it records every request
import { checkRequest, c3, c5k, c7a, LEDGER_URL, pinnedUrl, LICENCE_REPOS, KEY_REPOS } from '../lib/request-checks.mjs';
import { c6Check, keyRef, apiUrl, rawUrl, historyUrl } from '../lib/c6.mjs';
import { sealForAgent } from '../lib/envelope.mjs';   // PoC 4
import { verifyIdToken, sha256Hex, JWKS_URL } from '../lib/verify-id-token.mjs';   // PoC 5: C9 at sign-in
if (window.top !== window.self) { document.body.textContent = 'This page will not run inside another page. Open it directly.'; throw new Error('framed'); }
const $ = id => document.getElementById(id);
const RAW = 'https://raw.githubusercontent.com/';
// Who may grant: full SHA-256 of the Google sub. Dinis Cruz, 7 Dec 2026, in cl-2.aws.dev's session: "use e1badfe9".
const GRANTERS = ['e1badfe925322d8229ff277e6f4af71c5928ac2f731c798c974b134e6fd33cae'];
const cfg = window.SITE_CONFIG || {};
const REPOS = ['SovereignWebsite/Site__Agent__AWS'];
const PATH_RE = /^site\/factory\/[\w-]+\/[\w-]+\/[\w-]+\/requests\/[\w.-]+\.json$/;
let KEY = null;
let REAL = null;
// PoC 6 delivery (Dinis Cruz, 8 Dec 2026, relayed ~02:56 UTC and confirmed in cl-2.aws.dev's session ~03:05 UTC): the
// agent gives a QR, not a link. It holds the request's pinned reference and the agent's vault append lane; the agent's
// public key is NOT taken from the QR but from its pinned, checked key file (C5, C5k, C6). After the grant the page
// appends the sealed credentials to that lane, so nothing is pasted back by hand.
let LANE = null;
const LANE_ENDPOINT = 'https://dev.send.sgraph.ai';
const b64uJson = t => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))));
function checkLane(l) {
  if (!l || typeof l !== 'object') return null;
  if (l.endpoint !== LANE_ENDPOINT) return null;
  if (!/^[a-z0-9]{6,32}$/.test(String(l.vault_id || ''))) return null;
  if (!/^[A-Za-z0-9_.:-]{8,256}$/.test(String(l.append_token || ''))) return null;
  return { endpoint: l.endpoint, vault_id: l.vault_id, append_token: l.append_token };
}
// The QR's text: 'sws-lte:' + base64url of { v: 1, repo, commit, path, h, lane: { endpoint, vault_id, append_token } }.
function readLteQr(text) {
  const m = String(text || '').trim().match(/^sws-lte:([A-Za-z0-9_-]+)$/); if (!m) return null;
  let o; try { o = b64uJson(m[1]); } catch { return null; }
  if (!o || o.v !== 1 || !o.repo || !o.commit || !o.path || !o.h) return null;
  const lane = checkLane(o.lane); if (!lane) return null;
  return { repo: o.repo, commit: o.commit, path: o.path, h: o.h, lane };
}
async function qrFromImage(file) {
  const bmp = await createImageBitmap(file);
  const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height;
  const cx = cv.getContext('2d'); cx.drawImage(bmp, 0, 0);
  const img = cx.getImageData(0, 0, cv.width, cv.height);
  const r = window.jsQR && window.jsQR(img.data, img.width, img.height); return r ? r.data : null;
}
function intake() {
  $('intake').hidden = false;
  const use = text => { const q = readLteQr(text);
    if (!q) { $('intakeOut').textContent = 'That is not an agent\'s request QR (it must start sws-lte: and name the sgraph append lane).'; return; }
    const lane = btoa(JSON.stringify(q.lane)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    location.hash = new URLSearchParams({ repo: q.repo, commit: q.commit, path: q.path, h: q.h, lane }).toString(); location.reload(); };
  $('intakeText').addEventListener('paste', e => { const f = [...(e.clipboardData && e.clipboardData.files || [])][0]; if (f) { e.preventDefault(); qrFromImage(f).then(t => t ? use(t) : ($('intakeOut').textContent = 'No QR code found in that picture.')); } });
  $('intakeGo').onclick = () => use($('intakeText').value);
  const dz = $('intake');
  dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('drag'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('drag'));
  dz.addEventListener('drop', e => { e.preventDefault(); dz.classList.remove('drag'); const f = e.dataTransfer.files[0]; if (f) qrFromImage(f).then(t => t ? use(t) : ($('intakeOut').textContent = 'No QR code found in that picture.')); });
  $('intakeFile').onchange = () => { const f = $('intakeFile').files[0]; if (f) qrFromImage(f).then(t => t ? use(t) : ($('intakeOut').textContent = 'No QR code found in that picture.')); };
}
// Append the sealed envelope to the agent's lane. Only sealed bytes leave; the append token is write-only.
async function deliver(env) {
  if (!LANE) return;
  $('delivery').hidden = false; $('delivery').textContent = 'Delivering to the agent\'s vault lane…';
  try {
    const payload = btoa(JSON.stringify(env));
    const r = await fetch(LANE.endpoint + '/api/vault/append/write/' + encodeURIComponent(LANE.vault_id), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ append_token: LANE.append_token, payload }) });
    if (!r.ok) throw new Error('the lane answered ' + r.status);
    $('delivery').textContent = 'Delivered to the agent\'s vault lane ' + LANE.vault_id + ' at ' + new Date().toISOString().slice(11, 16) + ' UTC, sealed to its key. Nothing to paste.';
    $('delivery').className = 'delivered';
  } catch (e) { $('delivery').textContent = 'Could not reach the agent\'s lane (' + (e && e.message) + '): use Copy and clear below instead.'; }
}   // PoC 6: { id, label } of a real account from this device, or null for the twin
// The six steps along the top: done, active or stopped.
let STEP = 1;
const flow = (n, state = 'active') => { STEP = n; for (let i = 1; i <= 6; i++) { const li = $('f' + i); if (!li) continue;
  li.className = i < n ? 'done' : i === n ? state : ''; } };
const stop = msg => { $('out').textContent = 'Stopped: ' + msg; $('out').className = 'stop'; flow(STEP, 'bad'); };
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Each check in plain words, for someone seeing this for the first time.
const EXPLAIN = {
  C1: ['Untouched', 'The request matches the fingerprint in your link, so nobody changed it after the agent sent it.'],
  F: ['Well formed', 'A valid request, with no account numbers and nothing extra hidden in it.'],
  C2: ['Fresh', 'Made in the last 15 minutes and not yet expired, so an old link cannot be replayed.'],
  C3: ['Licensed', "The agent holds a Licence to Operate, pinned at a commit in the licence issuer's repository."],
  C4: ['Not halted', 'The licence ledger says issued, and no stop order is in force.'],
  C5: ['Key active', "The agent's published key is active and is the one the request names."],
  C5k: ['Right key', 'The key is exactly the one the licence names: same file, same commit.'],
  C6: ['Key provenance', 'The key was published by a commit signed with that same key, checked through GitHub.'],
  C7: ['Least privilege', 'The role and actions are on the read-only allowlist, and nothing more.'],
  C7a: ['Known account', 'The account is a name this page knows, never a number supplied by the agent.'],
  C8: ['Short lived', 'At most 900 seconds: the credentials end on their own.'],
  C9: ['A person decides', "Only an approved Google account may grant. Checked when you sign in."],
};
// Grouped as four questions so they read as a story (design.b's idea).
const GROUPS = [['Is it genuine?', ['C1', 'F', 'C2']], ['Is the agent licensed?', ['C3', 'C4', 'C5']], ['Is it really the agent?', ['C5k', 'C6', 'C9']], ['Is it small?', ['C7', 'C7a', 'C8']]];
let LAST = [];
function renderChecks(list) {
  LAST = list;
  const by = Object.fromEntries(list.map(c => [c.id, c]));
  const card = id => { const c = by[id]; const [t, p] = EXPLAIN[id];
    const cls = !c ? '' : c.ok ? (c.level === 'warn' ? 'warn' : 'pass') : 'fail';
    const st = !c ? '' : c.ok ? (c.level === 'warn' ? 'AT SIGN-IN' : 'PASS') : 'FAIL';
    return `<div class="check ${cls}" id="ck-${id}"><span class="st">${st}</span><b>${id}</b><span class="t">${t}</span><p>${p}</p>${c ? `<span class="r">${esc(c.message)}</span>` : ''}</div>`; };
  $('checks').innerHTML = GROUPS.map(([q, ids]) => `<h3 class="cq">${q}</h3><div class="checks-row">${ids.map(card).join('')}</div>`).join('');
  const passed = list.filter(c => c.ok && c.level !== 'warn').length;
  if ($('proof')) $('proof').textContent = list.length ? passed + ' of 12 checks passed' + (list.some(c => !c.ok) ? ', one failed' : '') : '';
}
// Hover or focus on a part of the link lights the checks that rely on it (design.b's idea).
const PART_CHECKS = { repo: ['C1', 'F'], commit: ['C1', 'C2'], path: ['F', 'C3', 'C5'], hash: ['C1', 'C9'] };
function linkParts() {
  const on = (part, yes) => { for (const el of document.querySelectorAll(`[data-part="${part}"]`)) el.classList.toggle('hl', yes);
    for (const id of PART_CHECKS[part] || []) { const c = $('ck-' + id); if (c) c.classList.toggle('hl', yes); } };
  for (const ev of ['mouseover', 'focusin']) document.addEventListener(ev, e => { const t = e.target.closest && e.target.closest('[data-part]'); if (!t) return; on(t.dataset.part, true);
    // By keyboard, bring the first lit check into view (design.b round 2).
    if (ev === 'focusin') { const c = $('ck-' + (PART_CHECKS[t.dataset.part] || [])[0]); if (c) c.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); } });
  for (const ev of ['mouseout', 'focusout']) document.addEventListener(ev, e => { const t = e.target.closest && e.target.closest('[data-part]'); if (t) on(t.dataset.part, false); });
}
linkParts();
function renderUrl(repo, commit, path, h) {
  $('url').innerHTML = '<span class="k">' + esc(location.origin + location.pathname) + '#</span>' +
    'repo=<span class="p-repo" data-part="repo">' + esc(repo || '') + '</span>&amp;commit=<span class="p-commit" data-part="commit">' + esc(commit || '') + '</span>' +
    '&amp;path=<span class="p-path" data-part="path">' + esc(path || '') + '</span>&amp;h=<span class="p-hash" data-part="hash">' + esc(h || '') + '</span>';
}
const getJson = async u => { const r = await fetch(u); if (!r.ok) throw new Error(r.status); return r.json(); };

// The example view (/poc/grant/?example, design.b's ask): every step passed with clearly fake values, for design
// checks and screenshots. It makes no request, asks Google nothing and touches no AWS, real or twin.
function example() {
  document.title = 'Example, not a live grant: ' + document.title;
  $('exampleBanner').hidden = false;
  if (new URLSearchParams(location.search).has('card')) document.body.classList.add('sharecard');   // the share image
  const req = { agent: 'example.agent@team', task: 'Example: list the Lambda functions in eu-west-2, names and runtimes only',
    aws: { role: 'example-read-lambda', region: 'eu-west-2', account_label: 'example', duration_seconds: 900, role_session_name: 'example.agent.1a2b3c4d', session_policy: { Statement: [{ Action: ['lambda:ListFunctions'] }] } } };
  const H = '0000example0000example0000example0000example0000example00000000';
  renderUrl('ExampleOrg/Example__Agents', '1111111111111111111111111111111111111111', 'site/factory/example/team/agent/requests/example.json', H);
  const msg = { C1: 'request hash matches the link', F: 'format licence-to-execute/request/0.1', C2: 'request is live, under 15 minutes', C3: 'licence issued to example.agent@team gen 1',
    C4: 'ledger: issued, no halt', C5: 'key sha256:example0key0 active', C5k: 'key is the one the licence names (same file, same commit)', C6: 'key published by a commit signed with that key',
    C7: 'role and session policy within the read allowlist', C7a: 'account "example" is one this page knows', C8: 'duration 900 s', C9: 'a granter signed in (example)' };
  renderChecks(Object.entries(msg).map(([id, m]) => ({ id, ok: true, level: 'pass', message: m })));
  $('agent').textContent = req.agent; $('task').textContent = req.task; $('role').textContent = req.aws.role; $('sname').textContent = req.aws.role_session_name;
  $('actions').innerHTML = '<span class="chip">lambda:ListFunctions</span>'; $('account').textContent = '"example", eu-west-2'; $('duration').textContent = '900 seconds (15 minutes)';
  $('source').textContent = 'ExampleOrg/Example__Agents @ 1111111'; $('source').removeAttribute('href');
  $('request').hidden = false;
  const arn = 'arn:aws:sts::000000000000:assumed-role/example-read-lambda/example.agent.1a2b3c4d';
  $('twin').innerHTML = [[true, 'STS', 'Credentials issued for 900 seconds', arn + ' (example)'], [true, '200', 'lambda:ListFunctions: in the session policy, so allowed', 'allowed'],
    [false, '403', 'lambda:GetFunctionConfiguration: blocked, because you did not grant it', 'Blocked, as intended: the agent was not given this.']]
    .map(([ok, c, t, d]) => `<div class="res ${ok ? 'ok' : 'guard'}"><span class="code">${c}</span><div>${esc(t)}<small>${esc(d)}</small></div></div>`).join('');
  $('envelope').value = '{"schema":"licence-to-execute/grant/0.1","example":"not a real envelope","alg":"sgit-v2: RSA-OAEP-256 + A256GCM","payload":"EXAMPLE...EXAMPLE"}';
  $('handback').hidden = false; $('copy').disabled = true;
  $('out').textContent = 'Example: granted. In a live grant you would now hand the sealed credentials back to the agent.';
  $('proof').textContent = 'Example · 12 of 12 checks passed · a granter signed in · sealed to the agent\'s key · ends in 15 minutes';
  flow(6, 'done'); for (let i = 1; i <= 6; i++) $('f' + i).className = 'done';
  mountExplorer();
  const ex = (url, where, start, end, body, status = 200, sent = '') => ({ url, where, start, end, body, status, sent });
  addExample(([
    ex('https://raw.githubusercontent.com/ExampleOrg/Example__Agents/1111111111111111111111111111111111111111/site/factory/example/team/agent/requests/example.json', 'network', 400, 520, JSON.stringify({ schema: 'licence-to-execute/request/0.1', agent: req.agent, task: req.task, aws: { account_label: 'example', role: req.aws.role, region: 'eu-west-2', session_policy: { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: ['lambda:ListFunctions'], Resource: '*' }] }, duration_seconds: 900, role_session_name: req.aws.role_session_name }, request_id: '1a2b3c4d0000example', note: 'Example, not a live grant' }, null, 2)),
    ex('code:hash', 'code', 525, 526, JSON.stringify({ input: 'example.json, 1150 bytes, as fetched', sha256_computed: H, hash_in_your_link: H, they_match: true }, null, 2), 'ok'),
    ex('code:checks', 'code', 680, 681, JSON.stringify({ results: ['PASS C1: request hash matches the link', 'PASS F: format licence-to-execute/request/0.1', 'PASS C2: request is live, under 15 minutes', 'PASS C3: licence issued to example.agent@team gen 1', 'PASS C4: ledger: issued, no halt', 'PASS C5: key sha256:example0key0 active', 'PASS C7: role and session policy within the read allowlist', 'PASS C8: duration 900 s'] }, null, 2), 'ok'),
    ex('code:c6', 'code', 805, 806, JSON.stringify({ key_file: 'site/keys/example.agent.json', key_commit: '333333333333', signature_algorithm: 'SSH signature, ECDSA P-256 (Web Crypto)', signature_valid_and_chain_ok: true, result: 'key published by a commit signed with that key' }, null, 2), 'ok'),
    ex('code:google-prompt', 'code', 820, 821, JSON.stringify({ nonce: H, auto_select: true, client_id: 'example.apps.googleusercontent.com' }, null, 2), 'ok'),
    ex('code:verify-token', 'code', 2165, 2166, JSON.stringify({ signature_RS256_with_Google_key: true, issuer_is_Google: true, audience_is_this_app: true, not_expired: true, issued_under_10_minutes_ago: true, nonce_is_request_hash: true }, null, 2), 'ok'),
    ex('code:c9', 'code', 2172, 2173, JSON.stringify({ account: 'sha256 example...', allowed: true, how: 'its hash is in the list of granters' }, null, 2), 'ok'),
    ex('code:sigv4', 'code', 4345, 4346, JSON.stringify({ request: 'GET /2015-03-31/functions/', scope: '20261208/eu-west-2/lambda/aws4_request', signed_headers: 'host;x-amz-date;x-amz-security-token', algorithm: 'AWS4-HMAC-SHA256', signature: '[not shown]' }, null, 2), 'ok'),
    ex('code:seal', 'code', 4495, 4496, JSON.stringify({ to_key: 'sha256:example0enc0', data_cipher: 'AES-256-GCM, fresh key and 12-byte IV', key_wrap: 'RSA-OAEP with SHA-256', inside: 'credentials, the expected identity and the request hash', credentials_forgotten_by_this_page: true }, null, 2), 'ok'),
    ex('https://raw.githubusercontent.com/ExampleOrg/Example__Licences/2222222222222222222222222222222222222222/site/factory/example/licences/example.agent/gen1/licence.json', 'network', 530, 640, JSON.stringify({ agent: req.agent, generation: 1, agent_key: { file: 'site/keys/example.agent.json', commit: '3333333' }, note: 'Example' }, null, 2)),
    ex('https://raw.githubusercontent.com/ExampleOrg/Example__Licences/dev/ledger.json', 'network', 530, 650, JSON.stringify({ licences: [{ agent: req.agent, status: 'issued' }], halt: null, note: 'Example' }, null, 2)),
    ex('https://raw.githubusercontent.com/ExampleOrg/Example__Agents/3333333333333333333333333333333333333333/site/keys/example.agent.json', 'network', 530, 660, JSON.stringify({ agent: req.agent, status: 'active', signing_fingerprint: 'sha256:example0key0', ssh: 'ecdsa-sha2-nistp256 AAAA...EXAMPLE', note: 'public keys only' }, null, 2)),
    ex('https://api.github.com/repos/ExampleOrg/Example__Agents/commits/3333333333333333333333333333333333333333', 'network', 700, 760, JSON.stringify({ sha: '3333333', commit: { message: 'example.agent: publish my public key', verification: { verified: true, signature: '-----BEGIN SSH SIGNATURE-----EXAMPLE-----END SSH SIGNATURE-----' } } }, null, 2)),
    ex('https://api.github.com/repos/ExampleOrg/Example__Agents/commits?path=site/keys/example.agent.json&sha=3333333', 'network', 770, 800, '[]'),
    ex('https://www.googleapis.com/oauth2/v3/certs', 'network', 2100, 2160, JSON.stringify({ keys: [{ kty: 'RSA', alg: 'RS256', kid: 'example', n: 'EXAMPLE...', e: 'AQAB' }] }, null, 2)),
    ex('google:id-token', 'google', 2170, 2171, JSON.stringify({ signature: "RS256, verified with Google's key", iss: 'https://accounts.google.com', aud: 'example.apps.googleusercontent.com', sub: 'sha256 example... (the granter, as a hash)', nonce: H + ' (= the request hash)' }, null, 2), 'ok'),
    ex('https://sts.amazonaws.com/', 'twin', 4200, 4340, '<AssumeRoleWithWebIdentityResponse><AssumedRoleUser><Arn>' + arn + '</Arn></AssumedRoleUser><Credentials><AccessKeyId>[not shown]</AccessKeyId><SecretAccessKey>[not shown]</SecretAccessKey><SessionToken>[not shown]</SessionToken><Expiration>example</Expiration></Credentials></AssumeRoleWithWebIdentityResponse>', 200,
      JSON.stringify({ Action: 'AssumeRoleWithWebIdentity', RoleArn: 'arn:aws:iam::000000000000:role/example-read-lambda', RoleSessionName: req.aws.role_session_name, WebIdentityToken: '[WebIdentityToken: not shown]', DurationSeconds: '900', Policy: { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: ['lambda:ListFunctions'], Resource: '*' }] } }, null, 2)),
    ex('https://lambda.eu-west-2.amazonaws.com/2015-03-31/functions/', 'twin', 4350, 4450, JSON.stringify({ Functions: [{ FunctionName: 'example-handler', Runtime: 'nodejs22.x' }] }, null, 2)),
    ex('https://lambda.eu-west-2.amazonaws.com/2015-03-31/functions/example-handler/configuration', 'twin', 4460, 4470, JSON.stringify({ Message: 'User: ' + arn + ' is not authorized to perform: lambda:GetFunctionConfiguration' }, null, 2), 403),
    ex('local:envelope', 'browser', 4500, 4501, $('envelope').value, 'ok'),
  ]).sort((a, b) => a.start - b.start));
  selectFirst('sts');
}

async function main() {
  if (new URLSearchParams(location.search).has('example')) return example();
  const q = new URLSearchParams(location.hash.slice(1));
  const repo = q.get('repo'), commit = q.get('commit'), path = q.get('path'), h = q.get('h');
  renderChecks([]); mountExplorer();
  if (q.get('lane')) { try { LANE = checkLane(b64uJson(q.get('lane'))); } catch { LANE = null; } if (!LANE) return stop('the agent\'s lane in this link is not one this page accepts'); }
  if (!repo) { $('out').textContent = 'Bring the agent\'s QR code (drop, paste or choose its picture), or open a link an agent gives you.'; intake(); return; }
  renderUrl(repo, commit, path, h); flow(2);
  if (!REPOS.includes(repo)) return stop('the request is not in an allowed repository');
  if (!/^[0-9a-f]{40}$/.test(commit || '')) return stop('the link does not pin a full commit');
  if (!PATH_RE.test(path || '') || path.split('/').some(s => s === '..' || s === '.')) return stop('the request path is not an agent requests path');
  let text;
  try { const r = await fetch(RAW + repo + '/' + commit + '/' + path); if (!r.ok) throw new Error(r.status); text = await r.text(); }
  catch (e) { return stop('could not fetch the request (' + e.message + ')'); }
  let req = null; try { req = JSON.parse(text); } catch { /* the format check says so */ }
  let licence = null, ledger = null, key = null, ref = null;
  if (req && pinnedUrl(req.licence, LICENCE_REPOS, /^site\/factory\/[\w./-]+\/licence\.json$/) && pinnedUrl(req.key, KEY_REPOS, /^site\/keys\/[\w.-]+\.json$/)) {
    ref = keyRef(req.key);
    [licence, ledger, key] = (await Promise.allSettled([getJson(req.licence), getJson(LEDGER_URL), getJson(req.key)])).map(r => r.status === 'fulfilled' ? r.value : null);
  }
  const own = await sha256Hex(text);
  note('code:hash', JSON.stringify({ input: path.split('/').pop() + ', ' + text.length + ' bytes, as fetched', sha256_computed: own, hash_in_your_link: h, they_match: own === h }, null, 2));
  const res = await checkRequest({ text, h, licence, ledger, key });
  note('code:checks', JSON.stringify({ results: res.checks.filter(c => c.id !== 'C6').map(c => (c.ok ? 'PASS ' : 'FAIL ') + c.id + ': ' + c.message) }, null, 2));
  const checks = res.checks.filter(c => c.id !== 'C6');
  if (res.request) {
    checks.push(c5k(licence, key, res.request, { strict: true }));
    // C7a: 'twin' is known to this page; any other label must be an account saved on this device by its owner (the
    // main page's sealed 'accounts' list). The account number comes from here, never from the request (R2).
    if (res.request.aws.account_label === 'twin') checks.push(c7a(res.request));
    else {
      let list = null; try { list = window.SealedStore && SealedStore.available() ? await SealedStore.open('accounts') : null; } catch { list = null; }
      const hit = (list || []).find(a => a && a.label === res.request.aws.account_label && /^\d{12}$/.test(String(a.id)));
      if (hit) { REAL = { id: String(hit.id), label: hit.label }; checks.push({ id: 'C7a', ok: true, level: 'pass', message: 'account "' + hit.label + '" is saved on this device (real AWS)' }); }
      else checks.push({ id: 'C7a', ok: false, level: 'fail', message: 'no account labelled "' + res.request.aws.account_label + '" is saved on this device: add it on the main page first' });
    }
    let c6 = { id: 'C6', ok: false, level: 'fail', message: 'key address is not pinned' };
    if (ref) {
      const api = async url => { const r = await fetch(url);
        if (r.status === 403 || r.status === 429) return { _error: "GitHub's API refused for now (rate limit: 60 an hour per address); try again later" };
        if (!r.ok) return { _error: 'GitHub answered ' + r.status }; return r.json(); };
      const gh = { commit: sha => api(apiUrl(ref.repo, sha)), file: (sha, p) => getJson(rawUrl(ref.repo, sha, p)).catch(() => null),
        lastCommit: async (p, sha) => { const l = await api(historyUrl(ref.repo, p, sha)); if (!Array.isArray(l)) return { _error: (l && l._error) || 'no history' }; return l[0] ? l[0].sha : null; } };
      try { c6 = await c6Check(res.request, key, gh); } catch { c6 = { id: 'C6', ok: false, level: 'fail', message: 'check threw' }; }
      note('code:c6', JSON.stringify({ key_file: ref.path, key_commit: ref.sha.slice(0, 12), signature_algorithm: 'SSH signature, ECDSA P-256 (Web Crypto)', signature_valid_and_chain_ok: c6.ok, result: c6.message }, null, 2));
    }
    checks.push(c6);
    checks.push({ id: 'C9', ok: true, level: 'warn', message: 'checked at sign-in: only a granter\'s Google account may grant' });
  }
  renderChecks(checks); selectFirst('request');
  if (!checks.every(c => c.ok)) return stop('the request did not pass its checks; nothing is asked of Google or AWS');
  const r = res.request;
  // Q1 (cl-2.security gen 7): a lane from the QR must be the one the agent committed in its hashed request.
  if (LANE && !(r.lane && r.lane.endpoint === LANE.endpoint && r.lane.vault_id === LANE.vault_id))
    return stop('the QR names a vault lane the agent did not commit in its request; nothing is asked of Google or AWS');
  $('agent').textContent = r.agent; $('task').textContent = r.task;
  $('role').textContent = r.aws.role; $('sname').textContent = r.aws.role_session_name;
  $('actions').innerHTML = r.aws.session_policy.Statement.flatMap(s => [].concat(s.Action)).map(a => '<span class="chip">' + esc(a) + '</span>').join('');
  $('account').textContent = '"' + r.aws.account_label + '", ' + r.aws.region;
  $('duration').textContent = r.aws.duration_seconds + ' seconds (' + Math.round(r.aws.duration_seconds / 60) + ' minutes)';
  $('source').href = 'https://github.com/' + repo + '/blob/' + commit + '/' + path; $('source').textContent = repo + ' @ ' + commit.slice(0, 7);
  $('request').hidden = false;
  KEY = key;
  if (REAL) { const b = document.querySelector('.badge.twin'); if (b) { b.textContent = 'Real AWS: account "' + REAL.label + '" from this device; the page may reach only AWS STS'; b.classList.add('real'); } }
  flow(3);
  $('out').textContent = 'Every check passed. Signing you in with Google…';
  // Google's script is loaded only now, when sign-in is needed (design.b round 1); the example view never loads it.
  if (!cfg.googleClientId) return stop('Google sign-in is not available here');
  if (!window.google) await new Promise(res => { const sc = document.createElement('script'); sc.src = 'https://accounts.google.com/gsi/client'; sc.async = true; sc.onload = res; sc.onerror = res; document.head.appendChild(sc); });
  if (!window.google) return stop('Google sign-in is not available here');
  // The platform client: its token is what AWS roles trust. It stays in this page's memory and goes only to STS (here,
  // the twin's STS inside this page). Sign-in is automatic where this browser has signed in here before (auto_select,
  // as on the main page, Dinis's ask 8 Dec 2026); granting still needs a deliberate click on the Grant button, and an
  // unused sign-in is dropped after 5 minutes.
  let pending = null, dropTimer = null;
  google.accounts.id.initialize({ client_id: cfg.googleClientId, nonce: h, auto_select: true, use_fedcm_for_prompt: true, cancel_on_tap_outside: false, callback: async resp => {
    let token = resp.credential;
    try {
      let jwks; try { jwks = await (await fetch(JWKS_URL)).json(); } catch { return stop("could not fetch Google's keys"); }
      const v = await verifyIdToken(token, { jwks, clientId: cfg.googleClientId, nonce: h });
      note('code:verify-token', JSON.stringify(v.ok ? { signature_RS256_with_Google_key: true, issuer_is_Google: true, audience_is_this_app: true, not_expired: true, issued_under_10_minutes_ago: true, nonce_is_request_hash: true }
        : { accepted: false, reason: v.reason }, null, 2));
      if (!v.ok) return stop('sign-in not accepted: ' + v.reason);
      const subHash = v.claims.sub_sha256;   // from the verified payload, never a second decode of the token
      note('google:id-token', JSON.stringify({ signature: 'RS256, verified with Google\'s key', iss: v.claims.iss, aud: v.claims.aud, sub: 'sha256 ' + subHash.slice(0, 8) + '... (your Google account, as a hash)', nonce: h + ' (= the request hash)', iat: v.claims.iat, exp: v.claims.exp }, null, 2));
      selectFirst('idtoken');
      if (!GRANTERS.includes(subHash)) {
        renderChecks(checks.map(c => c.id === 'C9' ? { id: 'C9', ok: false, level: 'fail', message: 'this Google account (' + subHash.slice(0, 8) + ') may not grant' } : c));
        google.accounts.id.disableAutoSelect();
        note('code:c9', JSON.stringify({ step: 'Is this Google account allowed to grant?', account: 'sha256 ' + subHash.slice(0, 8) + '...', allowed: false, granters: GRANTERS.length }, null, 2));
        $('out').className = 'stop'; flow(3, 'bad');
        $('out').textContent = 'Google signed you in as an account that may not grant (' + subHash.slice(0, 8) + '). Choose the granter\'s account in Google\'s box, or press the button below and pick another account.';
        // Ask Google again: with auto-select off, it shows the account chooser instead of picking the same account.
        setTimeout(() => { try { google.accounts.id.prompt(); } catch { /* the button still works */ } }, 400);
        return;
      }
      renderChecks(checks.map(c => c.id === 'C9' ? { id: 'C9', ok: true, level: 'pass', message: 'a granter signed in (' + subHash.slice(0, 8) + ')' } : c));
      note('code:c9', JSON.stringify({ account: 'sha256 ' + subHash.slice(0, 8) + '...', allowed: true, how: 'its hash is in the list of granters' }, null, 2));
      pending = token; token = null;
      $('out').className = ''; flow(3, 'active');
      $('out').textContent = 'Signed in as a granter (Google account ' + subHash.slice(0, 8) + '). Grant the agent this access?';
      $('button').hidden = true; $('grant').hidden = false;
      // G2 (cl-2.security gen 5): never focused, and clickable only after a second, so a stray Enter cannot grant.
      $('grant').disabled = true; setTimeout(() => { $('grant').disabled = false; }, 1000);
      $('summary').textContent = 'You are granting ' + r.agent + ': role ' + r.aws.role + ', only ' + r.aws.session_policy.Statement.flatMap(s => [].concat(s.Action)).join(', ') + ', account "' + r.aws.account_label + '", for ' + r.aws.duration_seconds + ' seconds.';
      $('summary').hidden = false;
      $('actionCard').scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      clearTimeout(dropTimer);
      dropTimer = setTimeout(() => { pending = null; $('grant').hidden = true; $('button').hidden = false; $('out').textContent = 'The sign-in was not used for 5 minutes and has been dropped. Sign in again to grant.'; }, 5 * 60 * 1000);
    } finally { token = null; }
  } });
  // A sign-in left behind in a hidden tab is dropped (cl-2.security gen 5 guidance).
  // Back on the tab with no sign-in held: ask Google again (automatic where this browser allows), so no extra click.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !pending && STEP === 3 && $('grant').hidden && $('handback').hidden) { try { google.accounts.id.prompt(); } catch { /* the button still works */ } } });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && pending) { pending = null; clearTimeout(dropTimer);
    $('grant').hidden = true; $('summary').hidden = true; $('button').hidden = false; $('out').textContent = 'For safety, the sign-in was dropped while this tab was hidden. Signing you in again…'; } });
  $('grant').onclick = async () => {
    if (!pending) return;
    const t = pending; pending = null; clearTimeout(dropTimer);
    $('grant').hidden = true; $('summary').hidden = true; flow(4);
    await (REAL ? grantReal(r, t, h) : grantTwin(r, t, h));
  };
  google.accounts.id.renderButton($('button'), { type: 'standard', theme: 'outline', size: 'large', text: 'signin_with' });
  note('code:google-prompt', JSON.stringify({ nonce: h, auto_select: true, client_id: cfg.googleClientId }, null, 2));
  google.accounts.id.prompt();
}

// PoC 5, twin: AssumeRoleWithWebIdentity with the request's role, session name, session policy and 900 s, answered by
// the twin in this page; then one call the session policy allows and one it does not; then seal for the agent.
// PoC 6, real AWS: the same exchange against sts.amazonaws.com (the only AWS address this page may reach; R1). The
// role ARN's account is the one saved on this device (R2). No other AWS call is made here: the agent makes its own,
// with the sealed credentials, after checking their identity with STS from its container.
async function grantReal(r, token, h) {
  const roleArn = 'arn:aws:iam::' + REAL.id + ':role/' + r.aws.role;
  const form = new URLSearchParams({ Action: 'AssumeRoleWithWebIdentity', Version: '2011-06-15', RoleArn: roleArn,
    RoleSessionName: r.aws.role_session_name, WebIdentityToken: token, DurationSeconds: String(r.aws.duration_seconds), Policy: JSON.stringify(r.aws.session_policy) });
  token = null;
  let res, text;
  try { res = await fetch('https://sts.amazonaws.com/', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() }); text = await res.text(); }
  catch (e) { return stop('could not reach AWS STS (' + (e && e.message) + ')'); }
  const xml = new DOMParser().parseFromString(text, 'application/xml');
  const tag = n => (xml.getElementsByTagName(n)[0] || {}).textContent;
  if (!res.ok || !tag('AccessKeyId')) return stop('AWS STS refused: ' + (tag('Code') ? tag('Code') + ': ' : '') + (tag('Message') || res.status));
  let creds = { AccessKeyId: tag('AccessKeyId'), SecretAccessKey: tag('SecretAccessKey'), SessionToken: tag('SessionToken'), Expiration: tag('Expiration') };
  const arn = tag('Arn'), life = Math.round((Date.parse(creds.Expiration) - Date.now()) / 1000);
  const end = new Date(Date.parse(creds.Expiration)).toISOString().slice(11, 16);
  $('twin').innerHTML = `<div class="res ok"><span class="code">STS</span><div>Credentials issued by AWS for ${life} seconds<span class="tag real">real AWS</span><small>${esc(arn)}. Only ${esc(r.aws.session_policy.Statement.flatMap(x => [].concat(x.Action)).join(', '))}, whatever the role allows. The agent makes the call itself.</small></div></div>`;
  flow(5);
  const env = await sealForAgent({ encryptPem: KEY.bundle.encrypt, toFingerprint: KEY.fingerprint, requestSha256: h, credentials: creds, assumedRoleArn: arn });
  note('code:seal', JSON.stringify({ to_key: KEY.fingerprint, data_cipher: 'AES-256-GCM, fresh key and 12-byte IV', key_wrap: 'RSA-OAEP with SHA-256', inside: 'credentials, the expected identity and the request hash', credentials_forgotten_by_this_page: true }, null, 2));
  creds = null;
  note('local:envelope', JSON.stringify(env, null, 2)); selectFirst('sts');
  $('envelope').value = JSON.stringify(env);
  deliver(env);
  $('handback').hidden = false;
  KEY = null;
  const clear = () => { $('envelope').value = ''; $('handback').hidden = true; $('out').textContent = 'Handed back; the page has cleared the sealed credentials.'; flow(7); };
  $('copy').onclick = async () => { try { await navigator.clipboard.writeText($('envelope').value); clear(); } catch { $('out').textContent = 'Could not copy: select the text and copy it by hand.'; } };
  setTimeout(clear, Math.max(0, life) * 1000);
  $('out').textContent = 'Granted on your AWS account. Hand the sealed credentials back to the agent.';
  if ($('proof')) $('proof').textContent = '12 of 12 checks passed · a granter signed in · real AWS credentials sealed to the agent\'s key · they end at ' + end + ' UTC';
  flow(6);
}

async function grantTwin(r, token, h) {
  const T = window.AwsTwin;
  if (!T) return stop('the twin is not loaded');
  wrapTwin(T);
  const form = new URLSearchParams({ Action: 'AssumeRoleWithWebIdentity', Version: '2011-06-15', RoleArn: 'arn:aws:iam::' + T.account + ':role/' + r.aws.role,
    RoleSessionName: r.aws.role_session_name, WebIdentityToken: token, DurationSeconds: String(r.aws.duration_seconds), Policy: JSON.stringify(r.aws.session_policy) });
  const res = await T.handle('https://sts.amazonaws.com/', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() });
  const xml = new DOMParser().parseFromString(await res.text(), 'application/xml');
  const tag = n => (xml.getElementsByTagName(n)[0] || {}).textContent;
  if (!res.ok || !tag('AccessKeyId')) return stop('STS (twin) refused: ' + (tag('Message') || res.status));
  let creds = { AccessKeyId: tag('AccessKeyId'), SecretAccessKey: tag('SecretAccessKey'), SessionToken: tag('SessionToken'), Expiration: tag('Expiration') };
  const arn = tag('Arn');
  const creds_end = new Date(Date.parse(tag('Expiration'))).toISOString().slice(11, 16);
  const life = Math.round((Date.parse(creds.Expiration) - Date.now()) / 1000);
  const rows = [];
  // cls: ok (allowed), guard (refused as intended: the session policy doing its job, not an error for you).
  const row = (cls, code, title, detail, tag = '') => rows.push(`<div class="res ${cls}"><span class="code">${esc(code)}</span><div>${esc(title)}${tag ? `<span class="tag">${esc(tag)}</span>` : ''}<small>${esc(detail)}</small></div></div>`);
  row('ok', 'STS', 'Credentials issued for ' + life + ' seconds', arn + '. 111122223333 is the twin\'s example account: real AWS comes in proof of concept 6.', 'twin');
  const call = async (path, label) => {
    const url = 'https://lambda.' + r.aws.region + '.amazonaws.com' + path;
    const headers = await SigV4.sign({ method: 'GET', url, headers: {}, body: '' }, { accessKeyId: creds.AccessKeyId, secretAccessKey: creds.SecretAccessKey, sessionToken: creds.SessionToken }, r.aws.region, 'lambda');
    { const au = String(headers.authorization || headers.Authorization || '');
      note('code:sigv4', JSON.stringify({ request: 'GET ' + url.replace(/^https:\/\/[^/]+/, ''), scope: (au.match(/Credential=[^/]+\/([^,]+)/) || [])[1] || '', signed_headers: (au.match(/SignedHeaders=([^,]+)/) || [])[1] || '', algorithm: 'AWS4-HMAC-SHA256', signature: '[not shown]' }, null, 2)); }
    const x = await T.handle(url, { method: 'GET', headers });
    const body = await x.text(); let msg = ''; try { msg = JSON.parse(body).message || JSON.parse(body).Message || ''; } catch { /* xml or empty */ }
    row(x.ok ? 'ok' : 'guard', String(x.status), label, x.ok ? 'allowed' : 'Blocked, as intended: the agent was not given this. AWS said: ' + msg.slice(0, 160), 'twin');
  };
  await call('/2015-03-31/functions/', 'lambda:ListFunctions: in the session policy, so allowed');
  await call('/2015-03-31/functions/demo-handler/configuration', 'lambda:GetFunctionConfiguration: blocked, because you did not grant it');
  $('twin').innerHTML = rows.join('');
  flow(5);
  const env = await sealForAgent({ encryptPem: KEY.bundle.encrypt, toFingerprint: KEY.fingerprint, requestSha256: h, credentials: creds, assumedRoleArn: arn });
  note('code:seal', JSON.stringify({ to_key: KEY.fingerprint, data_cipher: 'AES-256-GCM, fresh key and 12-byte IV', key_wrap: 'RSA-OAEP with SHA-256', inside: 'credentials, the expected identity and the request hash', credentials_forgotten_by_this_page: true }, null, 2));
  creds = null;
  note('local:envelope', JSON.stringify(env, null, 2)); selectFirst('sts');
  $('envelope').value = JSON.stringify(env);
  deliver(env);
  $('handback').hidden = false;
  KEY = null;   // the page keeps the agent's key no longer than the grant
  // The sealed text leaves the page by "Copy and clear", or is cleared when the credentials inside would expire.
  const clear = () => { $('envelope').value = ''; $('handback').hidden = true; $('out').textContent = 'Handed back; the page has cleared the sealed credentials.'; flow(7); };
  $('copy').onclick = async () => { try { await navigator.clipboard.writeText($('envelope').value); clear(); } catch { $('out').textContent = 'Could not copy: select the text and copy it by hand.'; } };
  setTimeout(clear, Math.max(0, life) * 1000);
  $('out').textContent = 'Granted on the twin. Hand the sealed credentials back to the agent.';
  if ($('proof')) $('proof').textContent = '12 of 12 checks passed · a granter signed in · credentials sealed to the agent\'s key · they end at ' + creds_end + ' UTC (twin)';
  flow(6);
}
main();
