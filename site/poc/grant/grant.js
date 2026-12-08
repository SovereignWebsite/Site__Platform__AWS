// PoC 3 (Licence to Execute brief, Flow B, section 6.3): the grant page's checks, in twin mode.
// An agent commits an AWS request (6.2) and sends a link; this page fetches it at that commit and runs every
// check before anything is asked of Google or AWS: C1 (hash), the format, C2 to C8 (PoC 0), C5k (key named by the
// licence), and C6 for real (the key's own commit chain). Twin mode: no sign-in and no AWS call yet (PoC 5).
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
const stop = msg => { $('out').textContent = 'Stopped: ' + msg; };
const getJson = async u => { const r = await fetch(u); if (!r.ok) throw new Error(r.status); return r.json(); };

async function main() {
  const q = new URLSearchParams(location.hash.slice(1));
  const repo = q.get('repo'), commit = q.get('commit'), path = q.get('path'), h = q.get('h');
  if (!repo) { $('out').textContent = 'Open this page from a link an agent gives you.'; return; }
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
  $('checks').textContent = checks.map(c => (c.ok ? (c.level === 'warn' ? 'WARN ' : 'PASS ') : 'FAIL ') + c.id + ': ' + c.message).join('\n');
  if (!checks.every(c => c.ok)) return stop('the request did not pass its checks; nothing is asked of Google or AWS');
  const r = res.request;
  $('agent').textContent = r.agent; $('task').textContent = r.task;
  $('aws').textContent = `role ${r.aws.role}, ${r.aws.region}, account "${r.aws.account_label}", ${r.aws.duration_seconds} s, session name ${r.aws.role_session_name}\nactions: ` +
    r.aws.session_policy.Statement.flatMap(s => [].concat(s.Action)).join(', ');
  $('source').href = 'https://github.com/' + repo + '/blob/' + commit + '/' + path; $('source').textContent = repo + ' @ ' + commit.slice(0, 7);
  $('request').hidden = false;
  KEY = key;
  $('out').textContent = 'All checks passed. Sign in with Google to grant (twin: the AWS answers come from the twin in this page; this page cannot reach real AWS).';
  if (!window.google || !cfg.googleClientId) return stop('Google sign-in is not available here');
  // The platform client: its token is what AWS roles trust. It stays in this function and is never shown, kept or sent
  // anywhere but to STS (here, the twin's STS inside this page).
  google.accounts.id.initialize({ client_id: cfg.googleClientId, nonce: h, auto_select: false, callback: async resp => {
    let token = resp.credential;
    try {
      let jwks; try { jwks = await (await fetch(JWKS_URL)).json(); } catch { return stop("could not fetch Google's keys"); }
      const v = await verifyIdToken(token, { jwks, clientId: cfg.googleClientId, nonce: h });
      if (!v.ok) return stop('sign-in not accepted: ' + v.reason);
      const subHash = v.claims.sub_sha256;   // from the verified payload, never a second decode of the token
      if (!GRANTERS.includes(subHash)) return stop('C9: this Google account (' + subHash.slice(0, 8) + ') may not grant');
      $('checks').textContent = $('checks').textContent.replace(/^WARN C9:.*$/m, 'PASS C9: a granter signed in (' + subHash.slice(0, 8) + ')');
      await grantTwin(r, token, h);
    } finally { token = null; }
  } });
  google.accounts.id.renderButton($('button'), { type: 'standard', text: 'signin_with' });
}

// PoC 5, twin: AssumeRoleWithWebIdentity with the request's role, session name, session policy and 900 s, answered by
// the twin in this page; then one call the session policy allows and one it does not; then seal for the agent.
async function grantTwin(r, token, h) {
  const T = window.AwsTwin;
  if (!T) return stop('the twin is not loaded');
  const form = new URLSearchParams({ Action: 'AssumeRoleWithWebIdentity', Version: '2011-06-15', RoleArn: 'arn:aws:iam::' + T.account + ':role/' + r.aws.role,
    RoleSessionName: r.aws.role_session_name, WebIdentityToken: token, DurationSeconds: String(r.aws.duration_seconds), Policy: JSON.stringify(r.aws.session_policy) });
  const res = await T.handle('https://sts.amazonaws.com/', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() });
  const xml = new DOMParser().parseFromString(await res.text(), 'application/xml');
  const tag = n => (xml.getElementsByTagName(n)[0] || {}).textContent;
  if (!res.ok || !tag('AccessKeyId')) return stop('STS (twin) refused: ' + (tag('Message') || res.status));
  let creds = { AccessKeyId: tag('AccessKeyId'), SecretAccessKey: tag('SecretAccessKey'), SessionToken: tag('SessionToken'), Expiration: tag('Expiration') };
  const arn = tag('Arn');
  const life = Math.round((Date.parse(creds.Expiration) - Date.now()) / 1000);
  const lines = ['STS (twin): role ' + r.aws.role + ', identity ' + arn + ', expires in ' + life + ' s'];
  const call = async (path, label) => {
    const url = 'https://lambda.' + r.aws.region + '.amazonaws.com' + path;
    const headers = await SigV4.sign({ method: 'GET', url, headers: {}, body: '' }, { accessKeyId: creds.AccessKeyId, secretAccessKey: creds.SecretAccessKey, sessionToken: creds.SessionToken }, r.aws.region, 'lambda');
    const x = await T.handle(url, { method: 'GET', headers });
    const body = await x.text(); let msg = ''; try { msg = JSON.parse(body).message || JSON.parse(body).Message || ''; } catch { /* xml or empty */ }
    lines.push(label + ': HTTP ' + x.status + (x.ok ? ' (allowed)' : ' (refused: ' + msg.slice(0, 160) + ')'));
  };
  await call('/2015-03-31/functions/', 'lambda:ListFunctions, in the session policy');
  await call('/2015-03-31/functions/demo-handler/configuration', 'lambda:GetFunctionConfiguration, allowed by the role but not by the session policy');
  $('twin').textContent = lines.join('\n');
  const env = await sealForAgent({ encryptPem: KEY.bundle.encrypt, toFingerprint: KEY.fingerprint, requestSha256: h, credentials: creds, assumedRoleArn: arn });
  creds = null;
  $('envelope').value = JSON.stringify(env);
  $('handback').hidden = false;
  KEY = null;   // the page keeps the agent's key no longer than the grant
  // The sealed text leaves the page by "Copy and clear", or is cleared when the credentials inside would expire.
  const clear = () => { $('envelope').value = ''; $('handback').hidden = true; $('out').textContent = 'Handed back; the page has cleared the sealed credentials.'; };
  $('copy').onclick = async () => { try { await navigator.clipboard.writeText($('envelope').value); clear(); } catch { $('out').textContent = 'Could not copy: select the text and copy it by hand.'; } };
  setTimeout(clear, Math.max(0, life) * 1000);
  $('out').textContent = 'Granted on the twin. Hand the sealed credentials back to the agent.';
}
main();
