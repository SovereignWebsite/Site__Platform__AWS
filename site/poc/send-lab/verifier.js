// Offline simulation of a filtered, read-only verifier. The session label is public.
// Object identity stands in for the broker's private ledger in this one page.
// A real broker would have to authenticate both parties, prove session key possession,
// validate the licence and current ledger, and use its own clock and AWS observations.
(function (root) {
  'use strict';

  const lifetime = 900_000;
  const pending = new WeakMap();
  const grants = new WeakMap();
  const targets = ['account', 'region', 'name', 'version', 'digest', 'runtime'];
  const metrics = ['stack', 'storage', 'health', 'limits', 'errors'];

  function requireThat(ok, reason) {
    if (!ok) throw new Error(reason);
  }

  function id() {
    const random = root.crypto.getRandomValues(new Uint8Array(16));
    return Array.from(random, b => b.toString(16).padStart(2, '0')).join('');
  }

  function clock(now) {
    requireThat(Number.isSafeInteger(now) && now >= 0 && now <= 8.64e15 - lifetime, 'Invalid clock');
    return new Date(now).toISOString();
  }

  // Accept only the twin's small data records. Never copy a raw Lambda, log or HTTP response.
  function fields(input, names) {
    requireThat(input && typeof input === 'object' && Object.getPrototypeOf(input) === Object.prototype
      && Reflect.ownKeys(input).length === names.length, 'Unexpected record shape');
    const result = {};
    for (const name of names) {
      const field = Object.getOwnPropertyDescriptor(input, name);
      requireThat(field && Object.hasOwn(field, 'value'), 'Expected a data field');
      result[name] = field.value;
    }
    return Object.freeze(result);
  }

  function request(input, agent, profile, now) {
    const target = fields(input, targets);
    const { account, region, name, version, digest, runtime } = target;
    requireThat(['twin-new', 'twin-dev'].includes(account)
      && ['eu-west-2', 'eu-west-1', 'us-east-1'].includes(region)
      && name === 'sg-send-user--dev' && runtime === 'python3.13'
      && typeof version === 'string' && /^[1-9][0-9]{0,9}$/.test(version)
      && typeof digest === 'string' && /^[0-9a-f]{64}$/i.test(digest), 'Unsupported twin target');
    requireThat(['claude', 'chatgpt'].includes(agent), 'Unknown simulated agent');
    requireThat(['metadata', 'verify'].includes(profile), 'Unknown read profile');

    const base = account + '/' + region + '/';
    const fn = base + 'function/' + name + ':' + version;
    const operations = ['Read version, runtime and code digest'];
    const resources = [fn];
    if (profile === 'verify') {
      operations.push('Check stack status', 'Check storage binding', 'GET /api/info/health',
        'GET /api/vault/append/limits', 'Read aggregate error count');
      resources.push(base + 'stack/sws-send-dev', base + 'binding/sws-send-dev/vault',
        fn + '/api/info/health', fn + '/api/vault/append/limits', fn + '/metrics/errors');
    }

    // Deliberately incompatible with licence-to-execute/request/0.1.
    const req = Object.freeze({
      schema: 'send-lab/request/0.1', simulated: true, request_id: id(),
      agent: agent === 'chatgpt' ? 'cg-1.aws.qa@dinis' : 'cl-8.aws.lambda@dinis',
      session: agent + '-' + id(), profile, target,
      task: 'SG/Send User Lambda deployment rehearsal',
      purpose: profile === 'metadata' ? 'Compare published function metadata' : 'Verify the release and its health',
      operations: Object.freeze(operations), resources: Object.freeze(resources),
      duration_seconds: lifetime / 1000, created_at: clock(now), expires_at: clock(now + lifetime)
    });
    pending.set(req, now);
    return req;
  }

  function decide(req, approved, now) {
    requireThat(pending.has(req), 'Unknown or already decided request');
    requireThat(typeof approved === 'boolean', 'Explicit decision required');
    const decided = clock(now);
    const created = pending.get(req);
    requireThat(now >= created, 'Decision before request');
    pending.delete(req);
    requireThat(now < created + lifetime, 'Request expired');
    const grant = Object.freeze({
      simulated: true, request: req, approved, decided_at: decided,
      expires_at: approved ? clock(now + lifetime) : decided
    });
    grants.set(grant, { state: approved ? 'active' : 'rejected', last: now, end: now + lifetime });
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
    const stopped = Object.freeze({ ...grant, revoked_at: clock(now) });
    grants.set(stopped, entry); // Existing handles stop too.
    return stopped;
  }

  function verify(grant, session, observed, now) {
    requireThat(status(grant, now) === 'active', 'Grant is inactive');
    const req = grant.request;
    requireThat(session === req.session, 'Wrong session');
    const expected = req.target;
    const actual = fields(observed, targets.concat(metrics));
    requireThat(['account', 'region', 'name'].every(k => actual[k] === expected[k]), 'Outside the approved scope');

    // Only fixed labels and already approved values may cross this boundary.
    const checks = [];
    function check(name, ok, detail) {
      checks.push(Object.freeze({ name, ok, detail: ok ? detail : 'Expected result missing or different' }));
    }
    check('Function', true, expected.name);
    check('Version', actual.version === expected.version, expected.version);
    check('Runtime', actual.runtime === expected.runtime, expected.runtime);
    check('Code digest', actual.digest === expected.digest, 'SHA-256 matches');
    if (req.profile === 'verify') {
      check('Stack', actual.stack === true, 'Ready');
      check('Storage', actual.storage === true, 'Binding present');
      check('Health', actual.health === 'ok', 'GET /api/info/health returned ok');
      check('Append limits', actual.limits === true, 'Limits response validated');
      check('Lambda errors', actual.errors === 0, 'Zero in the sample window');
    }
    return Object.freeze({
      schema: 'send-lab/evidence/0.1', simulated: true,
      request_id: req.request_id, agent: req.agent, session, profile: req.profile,
      target: expected, checked_at: clock(now), expires_at: grant.expires_at,
      ok: checks.every(c => c.ok), checks: Object.freeze(checks)
    });
  }

  root.SendVerifier = Object.freeze({ request, decide, status, verify, revoke });
})(globalThis);
