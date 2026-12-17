// Offline extension to the platform request. Nothing here issues an AWS credential.
import { SCHEMA, checkFormat, c2, c8 } from '../lib/request-checks.mjs';
const { SendBytes: bytes, crypto } = globalThis;
const lifetime = 900_000;
const sessions = new WeakMap(), pending = new WeakMap(), grants = new WeakMap();
const algorithm = { name: 'ECDSA', hash: 'SHA-256' };
const scope = ['account', 'region', 'name'];
const targets = scope.concat('version', 'digest', 'runtime');
const metrics = ['stack', 'storage', 'health', 'limits', 'errors'];
const freeze = Object.freeze;

function requireThat(ok, reason) {
  if (!ok) throw new Error(reason);
}
function id() {
  // The existing format check refuses 12-digit runs even in otherwise random fields.
  let value;
  do { value = bytes.toHex(crypto.getRandomValues(new Uint8Array(16))); } while (/\d{12}/.test(value));
  return value;
}
function clock(now) {
  requireThat(Number.isSafeInteger(now) && now >= 0 && now <= 8.64e15 - lifetime, 'Invalid clock');
  return new Date(now).toISOString();
}
function fields(input, names) {
  requireThat(input && typeof input === 'object' && Object.getPrototypeOf(input) === Object.prototype
    && Reflect.ownKeys(input).length === names.length, 'Unexpected record shape');
  const result = {};
  for (const name of names) {
    const field = Object.getOwnPropertyDescriptor(input, name);
    requireThat(field && Object.hasOwn(field, 'value'), 'Expected a data field');
    result[name] = field.value;
  }
  return result;
}
function normalDigest(hex) {
  requireThat(typeof hex === 'string' && /^[0-9a-f]{64}$/i.test(hex), 'Invalid code digest');
  return hex.toLowerCase();
}

// The twin creates isolated handles. A real verifier resolves a reviewed session
// key from a pinned licence and a current registry, never from a caller's JSON.
async function openSession(kind) {
  requireThat(['claude', 'chatgpt'].includes(kind), 'Unknown simulated agent');
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  const fp = await bytes.sha256(await crypto.subtle.exportKey('spki', pair.publicKey));
  const handle = freeze({
    agent: kind === 'chatgpt' ? 'cg-1.aws.conductor@dinis' : 'cl-2.aws.dev@dinis',
    session: 'fixture-' + id(), fingerprint: 'sha256:' + fp.match(/.{8}/g).join(':'),
    prove: grant => crypto.subtle.sign(algorithm, pair.privateKey, bytes.canonical('send-lab/read-once/0.2', grant))
  });
  sessions.set(handle, pair.publicKey);
  return handle;
}

function request(input, session, profile, now) {
  requireThat(sessions.has(session), 'Unknown session handle');
  requireThat(['inventory', 'metadata', 'verify'].includes(profile), 'Unknown read profile');
  const discovery = profile === 'inventory';
  const target = fields(input, discovery ? scope : targets);
  const { account, region, name, version, runtime } = target;
  requireThat(['twin-new', 'twin-dev'].includes(account)
    && ['eu-west-2', 'eu-west-1', 'us-east-1'].includes(region) && name === 'sg-send-user--dev',
    'Unsupported twin target');
  if (!discovery) {
    requireThat(runtime === 'python3.13' && typeof version === 'string' && /^[1-9][0-9]{0,9}$/.test(version),
      'Unsupported twin version');
    target.digest = normalDigest(target.digest);
  }
  const base = account + '/' + region + '/';
  const fn = base + 'function/' + name + (discovery ? '' : ':' + version);
  const operations = discovery ? ['Match approved name and compare regional counts'] : ['Read version, runtime and code digest'];
  const resources = [fn];
  if (profile === 'verify') {
    operations.push('Check stack status', 'Check storage binding', 'GET /api/info/health',
      'GET /api/vault/append/limits', 'Read aggregate error count');
    resources.push(base + 'stack/sws-send-dev', base + 'binding/sws-send-dev/vault',
      fn + '/api/info/health', fn + '/api/vault/append/limits', fn + '/metrics/errors');
  }

  // Deliberately non-redeemable fixture references, role, operation and resource.
  // Never pass this simulated policy to STS or widen the real page's allowlist.
  const rid = id();
  const statement = freeze({ Effect: 'Allow', Action: 'fixture:' + profile, Resource: fn });
  const req = freeze({
    schema: SCHEMA, simulated: true, request_id: rid, agent: session.agent, session: session.session,
    licence: 'fixture:unlicensed', key: 'fixture:ephemeral', key_signing_fingerprint: session.fingerprint,
    task: 'SG/Send User Lambda inspection rehearsal', profile, target: freeze(target),
    purpose: discovery ? 'Discover one approved name and check coverage' :
      profile === 'metadata' ? 'Compare published function metadata' : 'Verify the release and its health',
    operations: freeze(operations), resources: freeze(resources),
    aws: freeze({ account_label: account, region, role: 'fixture-filtered-read', duration_seconds: lifetime / 1000,
      role_session_name: session.agent.split('@')[0] + '.' + rid.slice(0, 8),
      session_policy: freeze({ Version: '2012-10-17', Statement: freeze([statement]) }) }),
    created_at: clock(now), expires_at: clock(now + lifetime)
  });
  const [format] = checkFormat(JSON.stringify(req));
  requireThat(format.ok && c2(req, now).ok && c8(req).ok, 'Platform request format or time refused');
  pending.set(req, { created: now, key: sessions.get(session) });
  return req;
}

function decide(req, approved, now) {
  const issuance = pending.get(req);
  requireThat(issuance, 'Unknown or already decided request');
  requireThat(typeof approved === 'boolean', 'Explicit decision required');
  const decided = clock(now);
  requireThat(now >= issuance.created, 'Decision before request');
  pending.delete(req);
  requireThat(c2(req, now).ok, 'Request expired');
  const grant = freeze({
    simulated: true, request: req, approved, challenge: id(), decided_at: decided,
    expires_at: approved ? clock(now + lifetime) : decided
  });
  grants.set(grant, { key: issuance.key, state: approved ? 'active' : 'rejected', last: now, end: now + lifetime });
  return grant;
}
function status(grant, now) {
  const entry = grants.get(grant);
  requireThat(entry, 'Unknown grant');
  clock(now);
  if (entry.state !== 'active') return entry.state;
  requireThat(now >= entry.last, 'Clock moved backwards');
  entry.last = now;
  if (now >= entry.end) entry.state = 'expired';
  return entry.state;
}
function revoke(grant, now) {
  requireThat(status(grant, now) === 'active', 'Only active grants can be stopped');
  const entry = grants.get(grant);
  entry.state = 'revoked';
  const stopped = freeze({ ...grant, revoked_at: clock(now) });
  grants.set(stopped, entry);
  return stopped;
}

function compare(req, observed) {
  const expected = req.target;
  const checks = [];
  function check(name, ok, detail, failure = 'Expected result missing or different') {
    checks.push(freeze({ name, ok, detail: ok ? detail : failure }));
  }
  if (req.profile === 'inventory') {
    const v = fields(observed, ['account', 'region', 'names', 'matched', 'total', 'complete']);
    requireThat(v.account === expected.account && v.region === expected.region && Array.isArray(v.names)
      && (v.names.length === 0 || (v.names.length === 1 && v.names[0] === expected.name))
      && Number.isSafeInteger(v.total) && v.total >= 0 && Number.isSafeInteger(v.matched) && v.matched >= v.names.length
      && v.complete === (v.total === v.matched), 'Invalid regional projection');
    const counts = v.matched + ' discovered / ' + v.total + ' reported';
    check('Approved name', v.names.length === 1, expected.name, 'No match in this inventory');
    check('Regional counts', v.complete, counts, counts + '. Coverage gap. Reconcile before relying on this result.');
  } else {
    const actual = fields(observed, req.profile === 'metadata' ? targets : targets.concat(metrics));
    requireThat(scope.every(k => actual[k] === expected[k]), 'Outside the approved scope');
    check('Function', true, expected.name);
    check('Version', actual.version === expected.version, expected.version);
    check('Runtime', actual.runtime === expected.runtime, expected.runtime);
    check('Code digest', normalDigest(actual.digest) === expected.digest, 'SHA-256 matches');
    if (req.profile === 'verify') {
      check('Stack', actual.stack === true, 'Ready');
      check('Storage', actual.storage === true, 'Binding present');
      check('Health', actual.health === 'ok', 'GET /api/info/health returned ok');
      check('Append limits', actual.limits === true, 'Limits response validated');
      check('Lambda errors', actual.errors === 0, 'Zero in the sample window');
    }
  }
  return freeze(checks);
}

async function verify(grant, proof, read, now) {
  requireThat(status(grant, now()) === 'active', 'Grant is inactive');
  const entry = grants.get(grant);
  requireThat(typeof read === 'function' && proof instanceof ArrayBuffer && proof.byteLength === 64 &&
    await crypto.subtle.verify(algorithm, entry.key, proof, bytes.canonical('send-lab/read-once/0.2', grant)),
    'Session key proof failed');
  // No await between check and claim. A failed read still spends the grant.
  // This is atomic only in this one JS context. A shared service needs durable CAS.
  requireThat(status(grant, now()) === 'active', 'Grant is inactive');
  entry.state = 'consumed';
  const req = grant.request;
  const checks = compare(req, await read(req.target, req.profile));
  const finished = now();
  requireThat(finished >= entry.last && finished < entry.end, 'Result outside approval window');
  return freeze({
    schema: 'send-lab/evidence/0.2', simulated: true,
    request_id: req.request_id, agent: req.agent, session: req.session, profile: req.profile,
    target: req.target, checked_at: clock(finished), expires_at: grant.expires_at,
    ok: checks.every(c => c.ok), checks
  });
}
globalThis.SendVerifier = freeze({ openSession, request, decide, status, verify, revoke });
