// PoC 3 (Licence to Execute brief, Flow B, section 6.3): the grant page's checks, in twin mode.
// An agent commits an AWS request (6.2) and sends a link; this page fetches it at that commit and runs every
// check before anything is asked of Google or AWS: C1 (hash), the format, C2 to C8 (PoC 0), C5k (key named by the
// licence), and C6 for real (the key's own commit chain). Twin mode: no sign-in and no AWS call yet (PoC 5).
import { mount as mountExplorer, wrapTwin, note, selectFirst } from './explorer.mjs';   // first: it records every request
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
function renderUrl(repo, commit, path, h) {
  $('url').innerHTML = '<span class="k">' + esc(location.origin + location.pathname) + '#</span>' +
    'repo=<span class="p-repo">' + esc(repo || '') + '</span>&amp;commit=<span class="p-commit">' + esc(commit || '') + '</span>' +
    '&amp;path=<span class="p-path">' + esc(path || '') + '</span>&amp;h=<span class="p-hash">' + esc(h || '') + '</span>';
}
const getJson = async u => { const r = await fetch(u); if (!r.ok) throw new Error(r.status); return r.json(); };

async function main() {
  const q = new URLSearchParams(location.hash.slice(1));
  const repo = q.get('repo'), commit = q.get('commit'), path = q.get('path'), h = q.get('h');
  renderChecks([]); mountExplorer();
  if (!repo) { $('out').textContent = 'Open this page from a link an agent gives you.'; return; }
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
  const res = await checkRequest({ text, h, licence, ledger, key });
  const checks = res.checks.filter(c => c.id !== 'C6');
  if (res.request) {
    checks.push(c5k(licence, key, res.request, { strict: true }));
    checks.push(c7a(res.request));
    let c6 = { id: 'C6', ok: false, level: 'fail', message: 'key address is not pinned' };
    if (ref) {
      const api = async url => { const r = await fetch(url);
        if (r.status === 403 || r.status === 429) return { _error: "GitHub's API refused for now (rate limit: 60 an hour per address); try again later" };
        if (!r.ok) return { _error: 'GitHub answered ' + r.status }; return r.json(); };
      const gh = { commit: sha => api(apiUrl(ref.repo, sha)), file: (sha, p) => getJson(rawUrl(ref.repo, sha, p)).catch(() => null),
        lastCommit: async (p, sha) => { const l = await api(historyUrl(ref.repo, p, sha)); if (!Array.isArray(l)) return { _error: (l && l._error) || 'no history' }; return l[0] ? l[0].sha : null; } };
      try { c6 = await c6Check(res.request, key, gh); } catch { c6 = { id: 'C6', ok: false, level: 'fail', message: 'check threw' }; }
    }
    checks.push(c6);
    checks.push({ id: 'C9', ok: true, level: 'warn', message: 'checked at sign-in: only a granter\'s Google account may grant' });
  }
  renderChecks(checks); selectFirst('request');
  if (!checks.every(c => c.ok)) return stop('the request did not pass its checks; nothing is asked of Google or AWS');
  const r = res.request;
  $('agent').textContent = r.agent; $('task').textContent = r.task;
  $('role').textContent = r.aws.role; $('sname').textContent = r.aws.role_session_name;
  $('actions').innerHTML = r.aws.session_policy.Statement.flatMap(s => [].concat(s.Action)).map(a => '<span class="chip">' + esc(a) + '</span>').join('');
  $('account').textContent = '"' + r.aws.account_label + '", ' + r.aws.region;
  $('duration').textContent = r.aws.duration_seconds + ' seconds (' + Math.round(r.aws.duration_seconds / 60) + ' minutes)';
  $('source').href = 'https://github.com/' + repo + '/blob/' + commit + '/' + path; $('source').textContent = repo + ' @ ' + commit.slice(0, 7);
  $('request').hidden = false;
  KEY = key;
  flow(3);
  $('out').textContent = 'Every check passed. Signing you in with Google…';
  if (!window.google || !cfg.googleClientId) return stop('Google sign-in is not available here');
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
      if (!v.ok) return stop('sign-in not accepted: ' + v.reason);
      const subHash = v.claims.sub_sha256;   // from the verified payload, never a second decode of the token
      note('google:id-token', JSON.stringify({ signature: 'RS256, verified with Google\'s key', iss: v.claims.iss, aud: v.claims.aud, sub: 'sha256 ' + subHash.slice(0, 8) + '... (your Google account, as a hash)', nonce: h + ' (= the request hash)', iat: v.claims.iat, exp: v.claims.exp }, null, 2));
      selectFirst('idtoken');
      if (!GRANTERS.includes(subHash)) {
        renderChecks(checks.map(c => c.id === 'C9' ? { id: 'C9', ok: false, level: 'fail', message: 'this Google account (' + subHash.slice(0, 8) + ') may not grant' } : c));
        google.accounts.id.disableAutoSelect();
        $('out').className = 'stop'; flow(3, 'bad');
        $('out').textContent = 'This Google account (' + subHash.slice(0, 8) + ') may not grant. Choose the granter\'s account:';
        return;
      }
      renderChecks(checks.map(c => c.id === 'C9' ? { id: 'C9', ok: true, level: 'pass', message: 'a granter signed in (' + subHash.slice(0, 8) + ')' } : c));
      pending = token; token = null;
      $('out').className = ''; flow(3, 'active');
      $('out').textContent = 'Signed in as a granter (Google account ' + subHash.slice(0, 8) + '). Grant the agent this access?';
      $('button').hidden = true; $('grant').hidden = false;
      // G2 (cl-2.security gen 5): never focused, and clickable only after a second, so a stray Enter cannot grant.
      $('grant').disabled = true; setTimeout(() => { $('grant').disabled = false; }, 1000);
      $('summary').textContent = 'You are granting ' + r.agent + ': role ' + r.aws.role + ', only ' + r.aws.session_policy.Statement.flatMap(s => [].concat(s.Action)).join(', ') + ', account "' + r.aws.account_label + '", for ' + r.aws.duration_seconds + ' seconds.';
      $('summary').hidden = false;
      clearTimeout(dropTimer);
      dropTimer = setTimeout(() => { pending = null; $('grant').hidden = true; $('button').hidden = false; $('out').textContent = 'The sign-in was not used for 5 minutes and has been dropped. Sign in again to grant.'; }, 5 * 60 * 1000);
    } finally { token = null; }
  } });
  // A sign-in left behind in a hidden tab is dropped (cl-2.security gen 5 guidance).
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && pending) { pending = null; clearTimeout(dropTimer);
    $('grant').hidden = true; $('summary').hidden = true; $('button').hidden = false; $('out').textContent = 'The sign-in was dropped when this tab was hidden. Sign in again to grant.'; } });
  $('grant').onclick = async () => {
    if (!pending) return;
    const t = pending; pending = null; clearTimeout(dropTimer);
    $('grant').hidden = true; $('summary').hidden = true; flow(4);
    await grantTwin(r, t, h);
  };
  google.accounts.id.renderButton($('button'), { type: 'standard', theme: 'outline', size: 'large', text: 'signin_with' });
  google.accounts.id.prompt();
}

// PoC 5, twin: AssumeRoleWithWebIdentity with the request's role, session name, session policy and 900 s, answered by
// the twin in this page; then one call the session policy allows and one it does not; then seal for the agent.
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
  const row = (ok, code, title, detail) => rows.push(`<div class="res ${ok ? 'ok' : 'no'}"><span class="code">${esc(code)}</span><div>${esc(title)}<small>${esc(detail)}</small></div></div>`);
  row(true, 'STS', 'Credentials issued for ' + life + ' seconds', arn);
  const call = async (path, label) => {
    const url = 'https://lambda.' + r.aws.region + '.amazonaws.com' + path;
    const headers = await SigV4.sign({ method: 'GET', url, headers: {}, body: '' }, { accessKeyId: creds.AccessKeyId, secretAccessKey: creds.SecretAccessKey, sessionToken: creds.SessionToken }, r.aws.region, 'lambda');
    const x = await T.handle(url, { method: 'GET', headers });
    const body = await x.text(); let msg = ''; try { msg = JSON.parse(body).message || JSON.parse(body).Message || ''; } catch { /* xml or empty */ }
    row(x.ok, String(x.status), label, x.ok ? 'allowed' : 'refused: ' + msg.slice(0, 160));
  };
  await call('/2015-03-31/functions/', 'lambda:ListFunctions: in the session policy, so allowed');
  await call('/2015-03-31/functions/demo-handler/configuration', 'lambda:GetFunctionConfiguration: the role allows it, the session policy does not');
  $('twin').innerHTML = rows.join('');
  flow(5);
  const env = await sealForAgent({ encryptPem: KEY.bundle.encrypt, toFingerprint: KEY.fingerprint, requestSha256: h, credentials: creds, assumedRoleArn: arn });
  creds = null;
  note('local:envelope', JSON.stringify(env, null, 2)); selectFirst('sts');
  $('envelope').value = JSON.stringify(env);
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
