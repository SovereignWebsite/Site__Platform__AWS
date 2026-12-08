// "Under the hood" for the grant page: a waterfall of every request the page makes, an inspector for each one,
// and a graph of how the data links up. Dinis Cruz, 8 Dec 2026 ~01:05 UTC, in cl-2.aws.dev's session: "see all the
// requests that were made ... explore the data ... a semantic graph version of this, where I can follow the hyperlink
// data, see exactly what's being sent, also like a full-blown explanation of what it is".
// Nothing secret is ever shown: the Google ID token, AWS secret keys, session tokens and request signatures are
// replaced by labelled placeholders before anything is stored here, and the Google account appears only as a hash.
const T0 = 0;   // times from the start of page load, as in the browser's network panel
const entries = [];
let onChange = () => {};
const $ = id => document.getElementById(id);
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// What each request is, in plain words, and which check uses it. Matched in order on the URL.
const KINDS = [
  { re: /^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/[0-9a-f]{40}\/.*\/requests\/[^/]+\.json$/, node: 'request', name: "The agent's request", checks: 'C1, F, C2, C7, C7a, C8',
    what: "The agent's request, fetched from GitHub at the exact commit in your link. Your browser hashes these bytes and compares the result with the hash in the link (C1), then reads what the agent asks for: one role, a session policy listing the allowed actions, a duration and a unique session name. No AWS account number is allowed in it: the agent names an account label, and this page decides which account that means." },
  { re: /\/licence\.json$/, node: 'licence', name: 'Licence to Operate', checks: 'C3, C5k',
    what: "The agent's Licence to Operate, issued by the licence agent in its own repository and pinned at a commit. It says who the agent is, which generation, and (agent_key) exactly which key file, at which commit, is the agent's. If the request names any other key, C5k fails." },
  { re: /\/ledger\.json$/, node: 'ledger', name: 'Licence ledger', checks: 'C4',
    what: "The licence issuer's ledger, read at the latest version (not pinned) so that a halt takes effect at once. C4 needs the licence to be listed as issued and no halt in force." },
  { re: /^https:\/\/raw\.githubusercontent\.com\/.*\/site\/keys\/[^/]+\.json$/, node: 'key', name: "Agent's public key", checks: 'C5, C5k, sealing',
    what: "The agent's public keys, published by the agent itself: a signing key (SSH, ECDSA P-256) that signs its commits, and an encryption key (RSA) that the credentials are sealed to. Only public halves: the private keys never leave the agent's container." },
  { re: /^https:\/\/api\.github\.com\/repos\/[^/]+\/[^/]+\/commits\/[0-9a-f]{40}$/, node: 'keycommit', name: 'Commit that published the key', checks: 'C6',
    what: "GitHub's record of the commit that published the key, including its SSH signature and the exact bytes that were signed. Your browser checks that signature itself, with the key the commit publishes: the key vouches for its own publication, and nobody else's key could have made it." },
  { re: /^https:\/\/api\.github\.com\/repos\/.*\/commits\?path=/, node: 'keyhistory', name: "Key file's history", checks: 'C6',
    what: "The key file's history before that commit. A first publication must have no earlier history; a later key swap must be signed by the key that came before it. This stops someone deleting a key and publishing their own in its place." },
  { re: /^https:\/\/www\.googleapis\.com\/oauth2\/v3\/certs$/, node: 'jwks', name: "Google's public keys", checks: 'C9',
    what: "Google's public signing keys (a JWKS). Your browser uses them to check the RS256 signature on the ID token Google gives you at sign-in, so the page does not have to trust anything it is merely told." },
  { re: /^google:id-token$/, node: 'idtoken', name: 'Google ID token (claims only)', checks: 'C9',
    what: "When you sign in, Google gives this page an ID token: a small signed statement saying which Google account signed in, for which app (aud), when, and with which nonce. The nonce is the request's hash, so this token is tied to this one request. The token itself is never shown: it is a bearer credential for its life. Only its checked claims are shown, with your account as a hash." },
  { re: /^https:\/\/sts\.amazonaws\.com\/?$/, node: 'sts', name: 'AWS STS: AssumeRoleWithWebIdentity', checks: 'grant',
    what: "The exchange at the heart of it. The page sends AWS the Google ID token, the role, the session name, the session policy and the duration. AWS checks the token against the role's trust policy (Google, this app, this person) and returns credentials that last 900 seconds and can do only what both the role and the session policy allow. In twin mode the twin inside this page answers; in real mode this is sts.amazonaws.com." },
  { re: /^https:\/\/lambda\.[a-z0-9-]+\.amazonaws\.com\/.*\/configuration$/, node: 'call2', name: 'A call the policy refuses', checks: 'least privilege',
    what: "The same credentials try an action the role allows but the session policy does not. AWS refuses it with an explicit 403, in IAM's own wording. This is the proof that the session policy narrows the role." },
  { re: /^https:\/\/lambda\.[a-z0-9-]+\.amazonaws\.com\/2015-03-31\/functions\/?$/, node: 'call1', name: 'A call the policy allows', checks: 'least privilege',
    what: "A request signed with the new credentials (AWS Signature Version 4) for the one action the session policy allows: list the Lambda functions. AWS answers 200." },
  { re: /^local:envelope$/, node: 'envelope', name: 'Sealed for the agent', checks: 'hand-back',
    what: "The credentials, encrypted in your browser to the agent's encryption key (RSA-OAEP wraps a fresh AES-256-GCM key). The request's hash and the expected identity are inside, so the agent can check it was sealed for this request. Only the agent's container holds the private key; the page forgets the credentials as soon as this is made." },
];
const FILES = {
  'grant.js': 'This page\'s own logic: it reads your link, runs the checks, asks Google, talks to STS and seals the result.',
  'explorer.mjs': 'This explorer: it records every request the page makes, with secrets removed.',
  'request-checks.mjs': 'The request checks (C1 to C8, C5k, C7a), shared with the agent\'s own tests.',
  'c6.mjs': 'C6: follows the key file\'s history and checks each commit\'s SSH signature.',
  'sshsig.mjs': 'SSH signature verification (ECDSA P-256) in your browser, with the Web Crypto API.',
  'verify-id-token.mjs': 'Checks Google\'s ID token: RS256 signature, issuer, audience, expiry, age and nonce.',
  'envelope.mjs': 'Seals the credentials to the agent\'s key: RSA-OAEP and AES-256-GCM.',
  'twin.js': 'The AWS twin: a model of STS, IAM and Lambda that runs inside this page, so nothing real is touched.',
  'twin-roles.js': 'The twin\'s roles and their trust policies.',
  'sigv4.js': 'AWS Signature Version 4: signs each AWS request with the temporary credentials.',
  'config.js': 'This site\'s settings, including its Google app (client) id.',
  'client': 'Google\'s sign-in library (Google Identity Services).',
};
const kindOf = url => {
  const k = KINDS.find(k => k.re.test(url)); if (k) return k;
  const f = (url.split('?')[0].split('/').pop() || url);
  return { node: null, name: f.slice(0, 60), checks: '', what: FILES[f] || 'A file this page needs to run: its code is public, open it to read it.' };
};

// Redaction: applied before anything is kept.
const SECRET_KEYS = /^(SecretAccessKey|SessionToken|WebIdentityToken|SubjectFromWebIdentityToken|credential|AccessKeyId|authorization|x-amz-security-token)$/i;
// Exported for tests (test/poc-explorer.test.mjs). Real STS answers also carry SubjectFromWebIdentityToken: the
// Google account id in clear, so it is hidden too. Tokens split across lines are caught; any AWS access key id shape
// anywhere is hidden as well.
const HIDE = 'SecretAccessKey|SessionToken|AccessKeyId|SubjectFromWebIdentityToken|WebIdentityToken';
export function redactText(t) {
  return String(t)
    // X2: opening tags may carry attributes (xmlns and the like); X1: any letter case.
    .replace(new RegExp(`(<(${HIDE})\\b[^>]*>)[^<]*(</)`, 'gi'), (m, open, k, close) => `${open}[${k}: not shown]${close}`)
    .replace(new RegExp(`("(?:${HIDE})"\\s*:\\s*")[^"]*"`, 'gi'), '$1[not shown]"')
    .replace(new RegExp(`((?:${HIDE})=)[^&\\s"]+`, 'gi'), '$1[not shown]')
    // ID tokens, whole or split across lines, with plain or URL-encoded dots; then any lone part.
    .replace(/eyJ[\w-]{5,}(?:\s*(?:\.|%2E)\s*[\w-]{5,}){1,2}/gi, '[Google ID token: not shown]')
    .replace(/eyJ[\w-]{20,}/g, '[token part: not shown]')
    .replace(/\b(?:AKIA|ASIA)[A-Z0-9]{12,}\b/g, '[access key id: not shown]')
    // Fallback: any long unbroken encoded run (the shape of a session token) is hidden.
    .replace(/[A-Za-z0-9+/=_-]{200,}/g, '[long encoded value: not shown]');
}
export function redactForm(body) {
  try { const f = new URLSearchParams(body); const o = {}; for (const [k, v] of f) o[k] = SECRET_KEYS.test(k) ? `[${k}: not shown]` : (k === 'Policy' ? JSON.parse(v) : v); return o; }
  catch { return redactText(body); }
}
export function redactHeaders(h) {
  // X3: plain objects, arrays of pairs and Headers objects are all normalised first.
  const pairs = Array.isArray(h) ? h : (typeof Headers !== 'undefined' && h instanceof Headers) ? [...h] : Object.entries(h || {});
  const o = {};
  for (const [k, v] of pairs) o[k] = SECRET_KEYS.test(k) ? (k.toLowerCase() === 'authorization' ? String(v).replace(/Credential=[^/]+/, 'Credential=[access key id: not shown]').replace(/Signature=\w+/, 'Signature=[not shown]') : '[not shown]') : redactText(v);
  return o;
}
const pretty = t => { try { return JSON.stringify(JSON.parse(t), null, 2); } catch { return t; } };

function add(e) { e.id = entries.length; e.kind = kindOf(e.url); e.url = redactText(e.url); entries.push(e); onChange(); return e; }   // X4: the address too

// Every fetch the page makes passes through here.
const realFetch = typeof window !== 'undefined' ? window.fetch.bind(window) : null;
if (realFetch) window.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  const e = add({ url, method: (init.method || 'GET').toUpperCase(), start: performance.now() - T0, end: null, status: null, size: 0, sent: init.body ? redactText(init.body) : '', headers: redactHeaders(init.headers), body: '', where: 'network' });
  try {
    const r = await realFetch(input, init);
    const text = await r.clone().text().catch(() => '');
    Object.assign(e, { end: performance.now() - T0, status: r.status, size: text.length, body: redactText(pretty(text)).slice(0, 40000) }); onChange();
    return r;
  } catch (err) { Object.assign(e, { end: performance.now() - T0, status: 'error', body: redactText(String(err && err.message)) }); onChange(); throw err; }
};

// The twin answers AWS calls inside the page; record them the same way, marked as twin.
export function wrapTwin(T) {
  if (!T || T.__wrapped) return;
  const real = T.handle.bind(T);
  T.handle = async (url, init = {}) => {
    const isForm = /x-www-form-urlencoded/.test(JSON.stringify(init.headers || {}));
    const e = add({ url, method: (init.method || 'GET').toUpperCase(), start: performance.now() - T0, end: null, status: null, size: 0,
      sent: init.body ? (isForm ? JSON.stringify(redactForm(init.body), null, 2) : redactText(init.body)) : '', headers: redactHeaders(init.headers), body: '', where: 'twin' });
    const r = await real(url, init);
    const text = await r.clone().text().catch(() => '');
    Object.assign(e, { end: performance.now() - T0, status: r.status, size: text.length, body: redactText(pretty(text)).slice(0, 40000) }); onChange();
    return r;
  };
  T.__wrapped = true;
}

// Events that are not HTTP requests made by this page: the sign-in answer and the sealing.
export function note(url, body, sent = '') { const t = performance.now() - T0; add({ url, method: url.startsWith('google') ? 'SIGN-IN' : 'LOCAL', start: t, end: t + 1, status: 'ok', size: body.length, sent, headers: {}, body: redactText(body), where: url.startsWith('google') ? 'google' : 'browser' }); }

// The graph: what links to what. Columns left to right; each node opens the matching request.
const NODES = [
  { id: 'link', label: 'Your link', col: 0, row: 1 },
  { id: 'request', label: 'Request', col: 1, row: 1 },
  { id: 'licence', label: 'Licence', col: 2, row: 0 },
  { id: 'key', label: 'Agent key', col: 2, row: 2 },
  { id: 'ledger', label: 'Ledger', col: 3, row: 0 },
  { id: 'keycommit', label: 'Signed commit', col: 3, row: 3 },
  { id: 'keyhistory', label: 'Key history', col: 4, row: 3 },
  { id: 'jwks', label: "Google's keys", col: 4, row: 0 },
  { id: 'idtoken', label: 'ID token', col: 4, row: 1 },
  { id: 'sts', label: 'AWS STS', col: 5, row: 1 },
  { id: 'call1', label: 'Allowed call', col: 6, row: 0 },
  { id: 'call2', label: 'Refused call', col: 6, row: 1 },
  { id: 'envelope', label: 'Sealed', col: 6, row: 2 },
];
const EDGES = [
  ['link', 'request', 'pins'], ['request', 'licence', 'names'], ['request', 'key', 'names'], ['licence', 'key', 'agent_key'],
  ['licence', 'ledger', 'listed in'], ['key', 'keycommit', 'published by'], ['keycommit', 'keyhistory', 'chains to'],
  ['request', 'idtoken', 'its hash is the nonce'], ['jwks', 'idtoken', 'verifies'], ['idtoken', 'sts', 'exchanged'],
  ['sts', 'call1', 'allowed'], ['sts', 'call2', 'refused'], ['sts', 'envelope', 'sealed'], ['key', 'envelope', 'encryption key'],
];
const XS = 196, YS = 78, NW = 124, NH = 42;
function graphSvg(selectedNode) {
  const pos = Object.fromEntries(NODES.map(n => [n.id, { x: 16 + n.col * XS, y: 16 + n.row * YS }]));
  const have = new Set(entries.map(e => e.kind.node).filter(Boolean)); have.add('link');
  const W = 16 + 7 * XS - (XS - NW) + 16, H = 16 + 4 * YS - (YS - NH) + 16;
  const edges = EDGES.map(([a, b, l]) => { const p = pos[a], q = pos[b]; const x1 = p.x + NW, y1 = p.y + NH / 2, x2 = q.x, y2 = q.y + NH / 2;
    const sameCol = Math.abs(p.x - q.x) < 2; const on = have.has(a) && have.has(b);
    const d = sameCol ? `M${p.x + NW / 2},${p.y + NH} L${q.x + NW / 2},${q.y}` : `M${x1},${y1} C${x1 + 30},${y1} ${x2 - 30},${y2} ${x2},${y2}`;
    const lx = sameCol ? p.x + NW / 2 + 6 : x1 + (x2 - x1) * (Math.abs(x2 - x1) > XS * 1.5 ? 0.62 : 0.5), ly = sameCol ? p.y + NH + 16 : (y1 + y2) / 2 - 5;
    return `<path d="${d}" class="e${on ? ' on' : ''}"/><text x="${lx}" y="${ly}" class="el"${sameCol ? '' : ' text-anchor="middle"'}>${esc(l)}</text>`; }).join('');
  const nodes = NODES.map(n => { const p = pos[n.id]; const on = have.has(n.id);
    return `<g class="n${on ? ' on' : ''}${selectedNode === n.id ? ' sel' : ''}" data-node="${n.id}" tabindex="0" role="button" aria-label="${esc(n.label)}"><rect x="${p.x}" y="${p.y}" width="${NW}" height="${NH}" rx="9"/><text x="${p.x + NW / 2}" y="${p.y + NH / 2 + 5}" text-anchor="middle">${esc(n.label)}</text></g>`; }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="graph" role="img" aria-label="How the data links up">${edges}${nodes}</svg>`;
}

let selected = null;
function render() {
  const box = $('xp'); if (!box) return;
  const max = Math.max(1000, ...entries.map(e => e.end || e.start));
  const scale = v => (v / max * 100).toFixed(2) + '%';
  $('xp-count').textContent = entries.length + ' requests and events, ' + Math.round(max) + ' ms';
  $('xp-list').innerHTML = entries.map(e => {
    const st = e.status === null ? '…' : e.status;
    const cls = e.where + (typeof e.status === 'number' && e.status >= 400 ? ' bad' : '') + (selected === e.id ? ' sel' : '');
    return `<button type="button" class="xr ${cls}" data-id="${e.id}"><span class="xn">${esc(e.kind.name)}</span><span class="xs">${esc(st)}</span><span class="xw">${esc(e.where)}</span><span class="xt">${e.end ? Math.round(e.end - e.start) + ' ms' : ''}</span><span class="xb"><i style="left:${scale(e.start)};width:max(3px,${scale((e.end || e.start) - e.start)})"></i></span></button>`; }).join('');
  const e = entries[selected];
  $('xp-graph').innerHTML = graphSvg(e && e.kind.node);
  if (!e) return;
  const links = [...new Set((e.body.match(/https:\/\/[^\s"'<>\\]+/g) || []))].slice(0, 12);
  const linked = links.map(u => { const m = entries.find(x => x.url === u);
    return m ? `<button type="button" class="chip-btn" data-id="${m.id}">${esc(m.kind.name)}</button>` : `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(u.replace(/^https:\/\//, '').slice(0, 70))}</a>`; }).join(' ');
  const gh = e.url.match(/^https:\/\/raw\.githubusercontent\.com\/([^/]+\/[^/]+)\/([0-9a-f]{40})\/(.*)$/);
  const ghLink = e.where === 'page' ? `<a href="${esc(e.url)}" target="_blank" rel="noopener">Read it</a>` : gh ? `<a href="https://github.com/${gh[1]}/blob/${gh[2]}/${gh[3]}" target="_blank" rel="noopener">Open on GitHub</a>` : '';
  $('xp-detail').innerHTML = `<p class="eyebrow">${esc(e.where === 'page' ? 'Part of this page' : e.where === 'twin' ? 'Answered by the twin inside this page' : e.where === 'google' ? 'From Google, at sign-in' : e.where === 'browser' ? 'Made in your browser' : 'Fetched over the network')}${e.kind.checks ? ' · used by ' + esc(e.kind.checks) : ''}</p>
<h3>${esc(e.kind.name)}</h3><p>${esc(e.kind.what)}</p>
<p class="mono xurl">${esc(e.method)} ${esc(e.url)} ${ghLink}</p>
${e.sent ? `<p class="eyebrow">Sent</p><pre>${esc(e.sent)}</pre>` : ''}
${Object.keys(e.headers || {}).length ? `<p class="eyebrow">Headers</p><pre>${esc(JSON.stringify(e.headers, null, 2))}</pre>` : ''}
<p class="eyebrow">Received${e.status !== null ? ' · ' + esc(e.status) : ''}${e.size ? ' · ' + e.size + ' bytes' : ''}</p><pre>${esc(e.body || '(nothing yet)')}</pre>
${links.length ? `<p class="eyebrow">Links in this data</p><p class="xlinks">${linked}</p>` : ''}`;
}
function selectId(id) { selected = id; render(); }
export function mount() {
  onChange = render;
  // The page's own files, loaded before this script ran: from the browser's timing records (no bodies kept).
  for (const r of performance.getEntriesByType('resource')) {
    if (r.initiatorType === 'fetch' || r.initiatorType === 'xmlhttprequest' || entries.some(e => e.url === r.name)) continue;
    const e = { url: r.name, method: 'GET', start: r.startTime, end: r.responseEnd || r.startTime, status: r.responseStatus || 200, size: r.encodedBodySize || 0, sent: '', headers: {}, body: 'Part of this page. Open the address above to read it.', where: 'page' };
    e.id = entries.length; e.kind = kindOf(e.url); entries.push(e);
  }
  document.addEventListener('click', ev => {
    const b = ev.target.closest('[data-id]'); if (b && $('xp').contains(b)) { selectId(+b.dataset.id); return; }
    const g = ev.target.closest('[data-node]'); if (g) { const n = g.dataset.node; const m = n === 'link' ? null : [...entries].reverse().find(x => x.kind.node === n); if (m) selectId(m.id); }
  });
  document.addEventListener('keydown', ev => { const g = ev.target.closest && ev.target.closest('[data-node]'); if (g && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); g.dispatchEvent(new MouseEvent('click', { bubbles: true })); } });
  render();
}
export function selectFirst(node) { const m = entries.find(x => x.kind.node === node); if (m) selectId(m.id); }
// The labelled example view (?example): synthetic entries, clearly fake, no network.
export function addExample(list) { for (const e of list) add({ method: 'GET', status: 200, size: (e.body || '').length, sent: '', headers: {}, body: '', ...e }); }
