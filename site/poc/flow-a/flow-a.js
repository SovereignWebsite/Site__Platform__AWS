// PoC 2 (Licence to Execute brief, Flow A): an agent commits a statement and sends a link; this page
// fetches the statement at that commit, checks its hash, and Dinis signs it with Google (nonce = hash).
// The signed bundle is handed back to the agent, so it must come from the SIGNING client, which no
// AWS role trusts: the page refuses if that client is missing or is the platform's own client.
import { verifyIdToken, sha256Hex, JWKS_URL } from '../sign/verify-id-token.mjs';
import { c3, c4, c5, c5k, LEDGER_URL, pinnedUrl, LICENCE_REPOS, KEY_REPOS } from '../lib/request-checks.mjs';   // PoC 0's checks
import { c6Check, keyRef, apiUrl, rawUrl, historyUrl } from '../lib/c6.mjs';   // PoC 3: the key's own commit signature, checked here
// Refuse to run inside another page's frame (cl-2.security: an overlay could draw the one click;
// GitHub Pages cannot send frame-ancestors as a header, so the page checks for itself).
if (window.top !== window.self) { document.body.textContent = 'This page will not run inside another page. Open it directly.'; throw new Error('framed'); }
const $ = id => document.getElementById(id);
const cfg = window.SITE_CONFIG || {};
const RAW = 'https://raw.githubusercontent.com/';
const REPOS = ['SovereignWebsite/Site__Agent__AWS'];
const PATH_RE = /^site\/factory\/[\w-]+\/[\w-]+\/[\w-]+\/statements\/[\w.-]+\.json$/;
const stop = msg => { $('out').textContent = 'Stopped: ' + msg; };

async function main() {
  const q = new URLSearchParams(location.hash.slice(1));
  const repo = q.get('repo'), commit = q.get('commit'), path = q.get('path'), h = q.get('h');
  if (!repo) { $('out').textContent = 'Open this page from a link an agent gives you.'; return; }
  if (!REPOS.includes(repo)) return stop('the statement is not in an allowed repository');
  if (!/^[0-9a-f]{40}$/.test(commit || '')) return stop('the link does not pin a full commit');
  if (!PATH_RE.test(path || '') || path.split('/').some(s => s === '..' || s === '.')) return stop('the statement path is not an agent statements path');
  if (!/^[0-9a-f]{64}$/.test(h || '')) return stop('the link has no statement hash');
  const url = RAW + repo + '/' + commit + '/' + path;
  let text;
  try { const r = await fetch(url); if (!r.ok) throw new Error(r.status); text = await r.text(); }
  catch (e) { return stop('could not fetch the statement (' + e.message + ')'); }
  if (await sha256Hex(text) !== h) return stop('the statement does not match the hash in the link: it was changed');
  let st; try { st = JSON.parse(text); } catch { return stop('the statement is not JSON'); }
  if (st.schema !== 'licence-to-execute/statement/0.1') return stop('unknown statement schema');
  const exp = Date.parse(st.expires_at);
  if (!(exp > Date.now()) || exp - Date.parse(st.created_at) > 15 * 60 * 1000) return stop('the statement has expired or lives longer than 15 minutes');
  // The agent's Licence to Operate and public key (Dinis, 7 Dec 2026: "we are going to use your public key and LtO"):
  // licence and key at the commits the statement pins, ledger at dev head; C6 (sshsig) comes in PoC 3.
  const getJson = async u => { const r = await fetch(u); if (!r.ok) throw new Error(u + ': ' + r.status); return r.json(); };
  let licence = null, ledger = null, key = null;
  if (!pinnedUrl(st.licence, LICENCE_REPOS, /^site\/factory\/[\w./-]+\/licence\.json$/) || !pinnedUrl(st.key, KEY_REPOS, /^site\/keys\/[\w.-]+\.json$/))
    return stop('the licence or key address is not pinned to a commit in an allowed repository');
  const ref = keyRef(st.key);
  // Each fetch on its own: one failure fails only its own check (the checks below say which).
  if (!ref) return stop('the key address is not pinned');
  const api = async url => { const r = await fetch(url);
    if (r.status === 403 || r.status === 429) return { _error: "GitHub's API refused for now (rate limit: 60 an hour per address); try again later" };
    if (!r.ok) return { _error: 'GitHub answered ' + r.status }; return r.json(); };
  const gh = {
    commit: sha => api(apiUrl(ref.repo, sha)),
    file: (sha, path) => getJson(rawUrl(ref.repo, sha, path)).catch(() => null),
    lastCommit: async (path, sha) => { const l = await api(historyUrl(ref.repo, path, sha)); if (!Array.isArray(l)) return { _error: (l && l._error) || 'no history' }; return l[0] ? l[0].sha : null; },
  };
  [licence, ledger, key] = (await Promise.allSettled([getJson(st.licence), getJson(LEDGER_URL), getJson(st.key)]))
    .map(r => r.status === 'fulfilled' ? r.value : null);
  const checks = [];
  for (const [id, f] of [['C3', () => c3(st, licence)], ['C4', () => c4(licence, ledger)], ['C5', () => c5(st, key)], ['C5k', () => c5k(licence, key, st)], ['C6', () => c6Check(st, key, gh)]]) {
    try { checks.push(await f()); } catch (e) { checks.push({ id, ok: false, level: 'fail', message: 'check threw' }); }
  }
  $('checks').textContent = checks.map(c => (c.ok ? (c.level === 'warn' ? 'WARN ' : 'PASS ') : 'FAIL ') + c.id + ': ' + c.message).join('\n');
  $('agent').textContent = st.agent; $('session').textContent = st.session;
  $('text').textContent = st.text; $('hash').textContent = h;
  $('source').href = 'https://github.com/' + repo + '/blob/' + commit + '/' + path; $('source').textContent = repo + ' @ ' + commit.slice(0, 7);
  $('statement').hidden = false;
  if (!checks.every(c => c.ok)) return stop('the agent did not pass its licence and key checks');
  if (!cfg.signClientId || cfg.signClientId === cfg.googleClientId)
    return stop('the signing client is not set up yet (config.js signClientId). The platform client is never used here, because its token opens AWS roles.');
  $('go').hidden = false;
  $('go').addEventListener('click', () => { $('go').hidden = true; sign(repo, commit, path, h); });
}

function sign(repo, commit, path, h) {
  if (!window.google) return stop('Google sign-in is not available here.');
  // The statement came from a link, so the signer confirms in Google's own prompt (no auto_select),
  // as cl-2.aws.iam and cl-2.security advise; quiet sign-in here is Dinis's call to make.
  google.accounts.id.initialize({ client_id: cfg.signClientId, nonce: h, auto_select: false, callback: async r => {
    let jwks;
    try { const res = await fetch(JWKS_URL); if (!res.ok) throw new Error(); jwks = await res.json(); }
    catch { return stop("could not fetch Google's keys"); }
    const v = await verifyIdToken(r.credential, { jwks, clientId: cfg.signClientId, nonce: h });
    if (!v.ok) return stop('not signed: ' + v.reason);
    const bundle = { schema: 'licence-to-execute/bundle/0.1', repo, commit, path, h, id_token: r.credential };
    $('bundle').value = JSON.stringify(bundle);
    $('signed').textContent = 'Signed. ' + JSON.stringify(v.claims, null, 2);
    $('handback').hidden = false;
  } });
  google.accounts.id.renderButton($('button'), { type: 'standard', text: 'signin_with' });
}
$('copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('bundle').value); $('copy').textContent = 'Copied'; } catch { $('bundle').select(); } });
main();
