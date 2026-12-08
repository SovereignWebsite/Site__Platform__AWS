// PoC 0 of the Licence to Execute brief (Site__Agent__AWS 8005646, cl-2.aws.iam):
// the request format (6.2) and the browser's checks C1 to C8 (6.3).
// Pure functions: no network, no OAuth, no AWS. Runs in node 18+ and in a browser
// (WebCrypto via globalThis.crypto). The caller fetches the request text, licence,
// ledger and key file at their commits and passes them in.

export const SCHEMA = 'licence-to-execute/request/0.1';
export const DURATION_SECONDS = 900;      // brief 6.2: shortest AWS allows [to confirm, section 11 item 7]
export const MAX_REQUEST_LIFE_MS = 15 * 60 * 1000;
export const CLOCK_SKEW_MS = 2 * 60 * 1000;

// Reads only in v1. Role -> actions the page allows in a session policy.
// PoC values for cl-2.aws.iam to review; the real list comes with PoC 3.
// Real accounts: only roles a reviewed template creates (cl-2.aws.iam gen 2 and cl-2.security gen 7, 8 Dec 2026:
// an allowlist names only roles that exist and were reviewed; test/poc-allowlist.test.mjs checks each against the
// platform template). PoC 6's first real call (Dinis Cruz, 8 Dec ~03:00 UTC: "List S3 bucket names"): names and
// creation dates only, no contents and no secret-bearing fields.
export const DEFAULT_ALLOWLIST = {
  'sws-aws-platform-read-s3-list': ['s3:ListAllMyBuckets'],
};
// The twin only (account label 'twin'): its demo role, which exists in the twin, never on a real account.
export const TWIN_ALLOWLIST = {
  'sws-aws-platform-read-lambda': ['lambda:ListFunctions'],
};

// Where the page fetches from (cl-2.aws.iam's review of PoC 0, point 1): the licence and key
// only from raw GitHub at a full 40-hex commit, in allowed repositories; the ledger only
// from this fixed URL at dev head, never from the request.
export const RAW = 'https://raw.githubusercontent.com/SovereignWebsite/';
export const LICENCE_REPOS = ['Site__Agent__Licence-to-Operate'];
export const KEY_REPOS = ['Site__Agent__AWS'];
export const LEDGER_URL = RAW + 'Site__Agent__Licence-to-Operate/dev/site/factory/dinis-cruz/cl-2/licence-to-operate/ledger.json';

export function pinnedUrl(url, repos, pathRe) {
  if (typeof url !== 'string' || !url.startsWith(RAW)) return false;
  const m = url.slice(RAW.length).match(/^([\w.-]+)\/([0-9a-f]{40})\/(.+)$/);
  return !!m && repos.includes(m[1]) && pathRe.test(m[3]) && !m[3].split('/').includes('..');
}

const REQUIRED = ['schema', 'agent', 'session', 'licence', 'key', 'key_signing_fingerprint',
  'task', 'aws', 'request_id', 'created_at', 'expires_at'];
const REQUIRED_AWS = ['account_label', 'role', 'region', 'session_policy', 'duration_seconds', 'role_session_name'];

export async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function parsedStrings(v, out = []) {
  if (v === null || v === undefined) return out;
  if (typeof v === 'object') { for (const [k, x] of Object.entries(v)) { out.push(k); parsedStrings(x, out); } }
  else out.push(String(v));
  return out;
}

const result = (id, ok, message, level = ok ? 'pass' : 'fail') => ({ id, ok, level, message });

// F: the request's own format; nothing else is checked if it fails.
export function checkFormat(text) {
  let req;
  try { req = JSON.parse(text); } catch { return [result('F', false, 'request is not JSON'), null]; }
  if (!req || typeof req !== 'object' || Array.isArray(req)) return [result('F', false, 'request is not an object'), null];
  const missing = REQUIRED.filter(k => req[k] === undefined || req[k] === null || req[k] === '');
  if (req.aws && typeof req.aws === 'object') missing.push(...REQUIRED_AWS.filter(k => req.aws[k] === undefined).map(k => 'aws.' + k));
  if (missing.length) return [result('F', false, 'missing: ' + missing.join(', ')), null];
  if (req.schema !== SCHEMA) return [result('F', false, `schema is not ${SCHEMA}`), null];
  if (!/^[0-9a-f]{32}$/.test(req.request_id)) return [result('F', false, 'request_id is not 128-bit hex'), null];
  // The agent's vault lane, when delivery is by QR (cl-2.security gen 7, Q1, Site__Agent__Security ba71490): the
  // endpoint and vault id are part of the committed, hashed request, so a QR cannot pair this request with another
  // lane. Only these two fields; the write-only append token stays outside the request.
  if (req.lane !== undefined) {
    const l = req.lane;
    if (!l || typeof l !== 'object' || Array.isArray(l) || Object.keys(l).some(k => k !== 'endpoint' && k !== 'vault_id')
      || l.endpoint !== 'https://dev.send.sgraph.ai' || !/^[a-z0-9]{6,32}$/.test(String(l.vault_id || '')))
      return [result('F', false, 'lane is not { endpoint: https://dev.send.sgraph.ai, vault_id }'), null];
  }
  // Our rule: no AWS account id anywhere in a request (brief 6.2). Tested on the parsed
  // keys and values, so JSON escapes cannot hide one (security review of PoC 0, point 1).
  if (parsedStrings(req).some(v => /(^|[^0-9])[0-9]{12}([^0-9]|$)/.test(v))) return [result('F', false, 'request holds a 12-digit number (an AWS account id?)'), null];
  // RoleSessionName: AWS pattern [\w+=,.@-]*, 2 to 64 characters [to confirm, section 11 item 7].
  // No @ either, so an email can never reach CloudTrail (security guidance).
  if (typeof req.aws.role_session_name !== 'string' || !/^[\w+=,.-]{2,64}$/.test(req.aws.role_session_name)) return [result('F', false, 'role_session_name does not match [\\w+=,.-]{2,64}'), null];
  // CloudTrail shows the session name: it must be the agent's own (iam review, point 2).
  // Unique per grant, so one grant can be revoked alone (a deny on aws:userid = role-id:session name): the agent name
  // before the @, a dot, and the first 8 hex of request_id (Dinis Cruz, 8 Dec 2026: "yes, use unique session names per grant").
  if (req.aws.role_session_name !== String(req.agent).split('@')[0] + '.' + req.request_id.slice(0, 8)) return [result('F', false, 'role_session_name is not the agent name and the first 8 hex of request_id'), null];
  return [result('F', true, 'format ' + SCHEMA), req];
}

export function c1(hash, h) {
  return /^[0-9a-f]{64}$/.test(h || '') && hash === h
    ? result('C1', true, 'request hash matches the link')
    : result('C1', false, 'request hash does not match the link: the request was changed');
}

export function c2(req, now) {
  const created = Date.parse(req.created_at), expires = Date.parse(req.expires_at);
  if (Number.isNaN(created) || Number.isNaN(expires)) return result('C2', false, 'created_at or expires_at is not a time');
  if (created > now + CLOCK_SKEW_MS) return result('C2', false, 'created_at is in the future');
  if (expires <= now) return result('C2', false, 'request has expired');
  if (expires <= created || expires - created > MAX_REQUEST_LIFE_MS) return result('C2', false, 'request lives longer than 15 minutes');
  return result('C2', true, 'request is live, under 15 minutes');
}

export function c3(req, licence) {
  if (!pinnedUrl(req.licence, LICENCE_REPOS, /^site\/factory\/[\w./-]+\/licence\.json$/))
    return result('C3', false, 'licence URL is not raw GitHub in an allowed repository at a full commit');
  if (!licence) return result('C3', false, 'no licence fetched');
  if (licence.agent !== req.agent) return result('C3', false, 'licence is for another agent');
  if (licence.session !== req.session) return result('C3', false, 'licence is for another session');
  if (licence.state !== 'issued' || licence.result !== 'licensed') return result('C3', false, `licence state is ${licence.state}/${licence.result}`);
  return result('C3', true, `licence issued to ${licence.agent} gen ${licence.generation}`);
}

export function c4(licence, ledger) {
  if (!ledger) return result('C4', false, 'no ledger fetched');
  if (ledger.halt !== null) return result('C4', false, 'ledger halt is set: all licences halted');
  const entry = (ledger.licences || []).find(l => licence && l.agent === licence.agent
    && l.generation === licence.generation && l.session === licence.session);
  if (!entry) return result('C4', false, 'licence not in the ledger');
  if (entry.state !== 'issued') return result('C4', false, `ledger says ${entry.state}`);
  return result('C4', true, 'ledger: issued, no halt');
}

export function c5(req, key) {
  if (!pinnedUrl(req.key, KEY_REPOS, /^site\/keys\/[\w.-]+\.json$/))
    return result('C5', false, 'key URL is not raw GitHub in an allowed repository at a full commit');
  if (!key) return result('C5', false, 'no key file fetched');
  if (key.agent !== req.agent) return result('C5', false, 'key file is for another agent');
  if (key.status !== 'active') return result('C5', false, `key status is ${key.status}`);
  if (key.session !== req.session) return result('C5', false, 'key file is for another session');
  if (key.signing_fingerprint !== req.key_signing_fingerprint) return result('C5', false, 'key fingerprint differs from the request');
  return result('C5', true, `key ${key.signing_fingerprint} active`);
}

// C5k: the key is the one the licence names, bound by place (cl-2.aws.iam, cl-2.security gen 4 2ff128e): the
// request's key URL must be agent_key.repository at agent_key.commit and agent_key.file (licences carry agent_key from
// Site__Agent__Licence-to-Operate 122a639), so C5k and C6 cover the same bytes. The fingerprint fields are not compared:
// a key file declares them about itself. strict (the grant page): a licence without agent_key fails; else a warning.
export function c5k(licence, key, req, { strict = false } = {}) {
  const ak = licence && licence.agent_key;
  if (!ak) return strict ? result('C5k', false, 'the licence does not name its key (agent_key): re-issue it')
    : result('C5k', true, 'the licence does not name its key (issued before agent_key); key not bound to the licence', 'warn');
  const want = 'https://raw.githubusercontent.com/' + ak.repository + '/' + ak.commit + '/' + ak.file;
  if (!req || req.key !== want) return result('C5k', false, 'the request points at another key than the licence names');
  return result('C5k', true, 'key is the one the licence names (same file, same commit)');
}

// Account labels the page knows (cl-2.aws.iam): never free text; resolved by the page's own config, never the request.
export const ACCOUNT_LABELS = ['twin'];
export function c7a(req, labels = ACCOUNT_LABELS) {
  return labels.includes(req.aws.account_label) ? result('C7a', true, 'account "' + req.aws.account_label + '" is one this page knows')
    : result('C7a', false, 'unknown account label "' + req.aws.account_label + '"');
}

// C6 (sshsig over the key's commit) is built in PoC 3; until then a warning, not a pass.
export function c6() {
  return result('C6', true, 'key commit signature not checked in the browser yet (PoC 3); relying on the repository Signers check', 'warn');
}

export function c7(req, allowlist = req && req.aws && req.aws.account_label === 'twin' ? TWIN_ALLOWLIST : DEFAULT_ALLOWLIST) {
  // Own keys only: 'constructor' or '__proto__' must not reach the prototype (security, point 2).
  const allowed = Object.hasOwn(allowlist, req.aws.role) ? allowlist[req.aws.role] : null;
  if (!Array.isArray(allowed)) return result('C7', false, `role ${req.aws.role} is not on the allowlist`);
  const p = req.aws.session_policy;
  if (!p || p.Version !== '2012-10-17' || !Array.isArray(p.Statement) || !p.Statement.length)
    return result('C7', false, 'session policy is not a 2012-10-17 policy with statements');
  // AWS: the session policy's plaintext may be at most 2,048 characters (brief 11a, Site__Agent__AWS 66e3334).
  if (JSON.stringify(p).length > 2048) return result('C7', false, 'session policy is longer than 2,048 characters');
  for (const s of p.Statement) {
    if (!s || typeof s !== 'object' || Array.isArray(s)) return result('C7', false, 'session policy has a statement that is not an object');
    const keys = Object.keys(s).filter(k => !['Sid', 'Effect', 'Action', 'Resource'].includes(k));
    if (keys.length) return result('C7', false, 'session policy uses ' + keys.join(', ') + ' (only Sid, Effect, Action, Resource in v1)');
    if (s.Effect !== 'Allow') return result('C7', false, 'session policy has a statement that is not Allow');
    if (s.Resource === undefined) return result('C7', false, 'session policy statement has no Resource');
    const actions = Array.isArray(s.Action) ? s.Action : [s.Action];
    if (!actions.length) return result('C7', false, 'session policy statement has no actions');
    const bad = actions.filter(a => typeof a !== 'string' || !allowed.includes(a));
    if (bad.length) return result('C7', false, 'actions not allowed for this role: ' + bad.join(', '));
  }
  return result('C7', true, 'role and session policy within the read allowlist');
}

export function c8(req) {
  return req.aws.duration_seconds === DURATION_SECONDS
    ? result('C8', true, `duration ${DURATION_SECONDS} s`)
    : result('C8', false, `duration must be ${DURATION_SECONDS} s`);
}

// All checks, in order; ok only if none fails. The page shows every line, then the
// request in plain words, and only then the sign-in button.
export async function checkRequest({ text, h, licence, ledger, key, now = Date.now(), allowlist }) {
  // Any throw is a fail for that check, never a pass (security, point 2).
  const safe = (id, f) => { try { return f(); } catch (e) { return result(id, false, 'check threw: ' + (e && e.message)); } };
  const [format, req] = (() => { try { return checkFormat(text); } catch (e) { return [result('F', false, 'format threw'), null]; } })();
  const checks = [c1(await sha256Hex(String(text)), h), format];
  if (req) checks.push(safe('C2', () => c2(req, now)), safe('C3', () => c3(req, licence)), safe('C4', () => c4(licence, ledger)),
    safe('C5', () => c5(req, key)), c6(), safe('C7', () => c7(req, allowlist || undefined)), safe('C8', () => c8(req)));
  return { ok: checks.every(c => c.ok), checks, request: req };
}
