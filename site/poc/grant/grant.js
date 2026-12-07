// PoC 3 (Licence to Execute brief, Flow B, section 6.3): the grant page's checks, in twin mode.
// An agent commits an AWS request (6.2) and sends a link; this page fetches it at that commit and runs every
// check before anything is asked of Google or AWS: C1 (hash), the format, C2 to C8 (PoC 0), C5k (key named by the
// licence), and C6 for real (the key's own commit chain). Twin mode: no sign-in and no AWS call yet (PoC 5).
import { checkRequest, c3, c5k, c7a, LEDGER_URL, pinnedUrl, LICENCE_REPOS, KEY_REPOS } from '../lib/request-checks.mjs';
import { c6Check, keyRef, apiUrl, rawUrl, historyUrl } from '../lib/c6.mjs';
import { sealForAgent } from '../lib/envelope.mjs';   // PoC 4
if (window.top !== window.self) { document.body.textContent = 'This page will not run inside another page. Open it directly.'; throw new Error('framed'); }
const $ = id => document.getElementById(id);
const RAW = 'https://raw.githubusercontent.com/';
const REPOS = ['SovereignWebsite/Site__Agent__AWS'];
const PATH_RE = /^site\/factory\/[\w-]+\/[\w-]+\/[\w-]+\/requests\/[\w.-]+\.json$/;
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
    checks.push({ id: 'C9', ok: true, level: 'warn', message: 'which Google account signs is checked at sign-in (PoC 5); twin mode has no sign-in' });
  }
  $('checks').textContent = checks.map(c => (c.ok ? (c.level === 'warn' ? 'WARN ' : 'PASS ') : 'FAIL ') + c.id + ': ' + c.message).join('\n');
  if (!checks.every(c => c.ok)) return stop('the request did not pass its checks; nothing is asked of Google or AWS');
  const r = res.request;
  $('agent').textContent = r.agent; $('task').textContent = r.task;
  $('aws').textContent = `role ${r.aws.role}, ${r.aws.region}, account "${r.aws.account_label}", ${r.aws.duration_seconds} s, session name ${r.aws.role_session_name}\nactions: ` +
    r.aws.session_policy.Statement.flatMap(s => [].concat(s.Action)).join(', ');
  $('source').href = 'https://github.com/' + repo + '/blob/' + commit + '/' + path; $('source').textContent = repo + ' @ ' + commit.slice(0, 7);
  $('request').hidden = false;
  $('out').textContent = 'All checks passed. Twin mode: Google sign-in and the AWS call come in PoC 5.';
  // PoC 4: seal DUMMY credentials to the agent's published encryption key, as the real ones will be.
  $('seal').hidden = false;
  $('seal').addEventListener('click', async () => {
    $('seal').hidden = true;
    const rnd = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, '0')).join('');
    const dummy = { AccessKeyId: 'TWIN' + rnd(6).toUpperCase(), SecretAccessKey: 'twinsecret' + rnd(12), SessionToken: 'twintoken' + rnd(16),
      Expiration: new Date(Date.now() + r.aws.duration_seconds * 1000).toISOString() };
    const env = await sealForAgent({ encryptPem: key.bundle.encrypt, toFingerprint: key.fingerprint, requestSha256: h, credentials: dummy });
    for (const k of Object.keys(dummy)) dummy[k] = null;
    $('envelope').value = JSON.stringify(env);
    $('handback').hidden = false;
  });
}
main();
