// A deterministic plan over synthetic regional releases. No account IDs or credentials.
(function (root) {
  'use strict';
  const { Plans, SendBytes } = root;
  const name = 'sg-send-user--dev';
  const runtime = 'python3.13';
  const stack = 'sws-send-dev';
  const regions = ['eu-west-2', 'eu-west-1', 'us-east-1'];
  const planDomain = 'send-lab/plan/0.2';
  const bucketFor = (account, region) => 'sws-send-' + account + '-' + region;
  // Mock release catalogue. Pins are fixed independently of the bytes read at execution.
  const pins = Object.freeze({
    r17: 'abde55ae89c14ff254c2df120b05cbfbb884866d4b44105786902c65b196b19e',
    r18: '95d26cbb5accf30b03a2fd1a84687145e3bf034eeca7bfa1e6e8f95a8aea1792',
    r19: 'ebe2192beccae864a0daeeba013fa5cc84e0a8bd18c5c74da499edfebadf0c51'
  });
  const freeze = value => {
    if (value && typeof value === 'object') {
      Object.values(value).forEach(freeze);
      Object.freeze(value);
    }
    return value;
  };
  function ensure(condition, reason) {
    if (!condition) throw new Error(reason);
  }
  function validate(account, region) {
    ensure(['twin-new', 'twin-dev'].includes(account) && regions.includes(region), 'Unknown deployment scope');
  }
  function release(key, region) {
    ensure(typeof key === 'string' && Object.hasOwn(pins, key) && regions.includes(region), 'Unknown release or region');
    return { release: key, key: 'releases/' + region + '/user/' + key + '.zip',
      objectVersion: 'fixture-' + key, sha256: pins[key] };
  }
  // Nine synthetic bytes per object, including CR, NUL and 0xff. No deployable code.
  function readFixture(objectVersion) {
    const version = { 'fixture-r17': 17, 'fixture-r18': 18, 'fixture-r19': 19 }[objectVersion];
    ensure(Number.isInteger(version), 'Missing fixture version');
    return Uint8Array.of(0x50, 0x4b, 3, 4, 0, 0xff, 13, 10, version);
  }
  const resource = (logicalId, type, action) => ({ logicalId, type: 'AWS::' + type, action });
  function changes(action, version) {
    if (action === 'unchanged') return [];
    const list = [];
    if (action === 'install') {
      list.push(resource('VaultStorage', 'S3::Bucket', 'Add'), resource('FunctionLogs', 'Logs::LogGroup', 'Add'));
    }
    if (action !== 'rollback') {
      list.push(resource('User', 'Lambda::Function', action === 'install' ? 'Add' : 'Modify'),
        resource('Revision' + version, 'Lambda::Version', 'Add'));
    }
    list.push(resource('Serving', 'Lambda::Alias', action === 'install' ? 'Add' : 'Modify'));
    if (action === 'install') list.push(resource('PrivateURL', 'Lambda::Url', 'Add'));
    return list;
  }
  // The same inventory and definition must yield the same plan and digest.
  async function plan(inventory, selection) {
    const { account, region, current, previous, serial, ready, revision } = inventory;
    validate(account, region);
    const { route, release: key, memory, rollback } = selection;
    ensure(['direct', 'pipeline'].includes(route) && [512, 1024, 1536].includes(memory), 'Unknown route or memory');
    ensure(rollback === undefined || typeof rollback === 'boolean', 'Invalid rollback flag');
    ensure(!rollback || previous, 'No previously healthy version');
    const artifact = release(rollback ? previous.artifact.release : key, region);
    const same = current && current.artifact.sha256 === artifact.sha256 && current.memory === memory;
    const action = rollback ? 'rollback' : !current ? 'install' : same ? 'unchanged' : 'update';
    const next = rollback ? previous : same ? current : { artifact, memory, version: String(serial + 1) };
    const bucket = bucketFor(account, region);
    const definition = { schema: 'send-lab/deployment/0.2', simulated: true, account, region, stack, name,
      runtime, architecture: 'x86_64', urlAuth: 'AWS_IAM', alias: 'serving', storage: 'private-retained',
      bucket, dependencies: 'regional-zip-loader', artifact, memory: next.memory, version: next.version };
    const diff = changes(action, next.version);
    const blockers = Plans.refuseChangeSet('', diff);
    if (!ready) blockers.push('Onboard the account first. A separate owner step supplies the roles and regional artefacts.');
    if (current && inventory.bucket !== bucket) blockers.push('Review the existing regional storage binding before changing this stack.');
    const permissions = [
      [route === 'direct' ? 'Browser change role' : 'Pipeline role via OIDC', 'cloudformation:CreateChangeSet, DescribeChangeSet, ExecuteChangeSet, DescribeStacks, DescribeStackEvents on sws-send-dev. Pass only the dedicated stack role.'],
      ['Stack role', action === 'rollback' ? 'Read the retained version and update only the serving alias.' :
        'Manage the listed function, version, alias and IAM-only URL. Pass only its runtime role. Read the pinned build. Scope S3 and log setup to this stack.'],
      ['Runtime role', 'Write function logs, read the pinned dependencies and use only the private vault bucket ' + bucket + '.'],
      ['Smoke runner', 'Invoke this version and its IAM-only URL for synthetic checks. No deployment or IAM rights.']
    ];
    const details = { definition, action, route, inventoryRevision: revision, current, changes: diff, permissions, blockers };
    return freeze({ ...details, id: await SendBytes.digest(planDomain, details) });
  }
  // Browser route signs a real Query API request shape. No transport to AWS exists here.
  async function direct(plan, log) {
    const { region, stack } = plan.definition;
    const body = new URLSearchParams({ Action: 'ExecuteChangeSet', Version: '2010-05-15',
      StackName: stack, ChangeSetName: 'review-' + plan.id, ClientRequestToken: plan.id }).toString();
    const headers = await root.SigV4.sign({ method: 'POST', body,
      url: 'https://cloudformation.' + region + '.amazonaws.com/',
      headers: { 'content-type': 'application/x-www-form-urlencoded' } },
    { accessKeyId: 'SIMULATION', secretAccessKey: 'offline', sessionToken: 'twin' }, region, 'cloudformation');
    ensure(headers.authorization.includes('/' + region + '/cloudformation/aws4_request'), 'Signing failed');
    await log('Browser signed ExecuteChangeSet locally with dummy inputs. Transport intercepted.');
    return { kind: 'direct', changeSet: 'review-' + plan.id };
  }
  // The dispatch carries a reference only. The simulated runner uses separately
  // recorded inputs, fresh inventory and the pinned catalogue, never a sent plan.
  function job(plan) {
    return { workflow: 'send-lab-only', planId: plan.id, environment: plan.definition.account, region: plan.definition.region };
  }
  async function rebuild(record, inspect, fault) {
    const inventory = await inspect(record.account, record.region);
    const rebuilt = await plan(inventory, record.selection);
    ensure(!rebuilt.blockers.length && rebuilt.action !== 'unchanged' && rebuilt.id === record.id, 'Plan changed');
    const { artifact } = rebuilt.definition;
    const payload = readFixture(artifact.objectVersion);
    if (fault === 'digest') payload[6] ^= 1;
    ensure(await SendBytes.sha256(payload) === artifact.sha256, 'Artefact digest mismatch. Execution refused.');
    return rebuilt;
  }
  async function pipeline(dispatch, record, inspect, fault, log) {
    const rebuilt = await rebuild(record, inspect, fault);
    const expected = job(rebuilt);
    ensure(rebuilt.route === 'pipeline' && Object.keys(dispatch).length === Object.keys(expected).length &&
      Object.keys(expected).every(k => dispatch[k] === expected[k]), 'Runner rejected the dispatch');
    await log('Runner rebuilt the approved plan, verified raw bytes and simulated a change-role OIDC exchange.');
    return { rebuilt, route: { kind: 'pipeline', dispatch } };
  }
  // A disposable byte round trip exercises the acceptance contract only. This is
  // intentionally independent of the SG/Send transport, encryption and vault store.
  function smoke(fault) {
    const fixture = new Map();
    const payload = crypto.getRandomValues(new Uint8Array(32));
    const health = fault === 'health' ? 'unavailable' : 'ok';
    const limit = fault === 'dependency' ? 0 : 4096;
    ensure(health === 'ok', 'Candidate failed GET /api/info/health. Alias unchanged.');
    ensure(limit >= payload.length, 'Append dependency unavailable. Alias unchanged.');
    fixture.set('test-only/1', payload.slice());
    ensure(fixture.get('test-only/1').every((byte, i) => byte === payload[i]), 'Read-back mismatch');
  }
  function createTwin() {
    const states = new Map();
    const issued = new WeakMap();
    async function state(account, region) {
      validate(account, region);
      const key = account + '/' + region;
      if (!states.has(key)) {
        const ready = account === 'twin-dev';
        const current = ready ? { version: '17', artifact: release('r17', region), memory: 512 } : null;
        states.set(key, { account, region, ready, current, previous: null, bucket: ready ? bucketFor(account, region) : null,
          serial: ready ? 17 : 0, revision: 0, busy: false });
      }
      return states.get(key);
    }
    async function onboard(account, region) {
      const s = await state(account, region);
      ensure(!s.busy && !s.ready, 'Already onboarded');
      s.ready = true;
      s.revision++;
    }
    async function inspect(account, region) {
      const s = await state(account, region);
      return freeze(structuredClone(s));
    }
    async function prepare(account, region, selection) {
      const ref = freeze({ selection: structuredClone(selection), account, region });
      const inventory = await inspect(account, region);
      const prepared = await plan(inventory, ref.selection);
      issued.set(prepared, ref);
      return prepared;
    }
    async function execute(prepared, approval, fault = 'none', log = async () => {}) {
      const ref = issued.get(prepared);
      ensure(ref && approval === prepared.id, 'A fresh approval for this exact plan is required');
      ensure(!prepared.blockers.length && prepared.action !== 'unchanged', 'Plan cannot run');
      ensure(['none', 'digest', 'health', 'denied', 'dependency'].includes(fault) ||
        (fault === 'dispatch' && prepared.route === 'pipeline'), 'Unknown test scenario');
      issued.delete(prepared);
      const record = Object.freeze({ ...ref, id: approval });
      const s = await state(ref.account, ref.region);
      ensure(!s.busy && s.revision === prepared.inventoryRevision, 'Inventory changed. Review again.');
      s.busy = true;
      try {
        let route, rebuilt;
        if (prepared.route === 'pipeline') {
          const dispatch = job(prepared);
          await log('Queued a simulated job for the approved plan digest.');
          if (fault === 'dispatch') dispatch.region = regions.find(region => region !== dispatch.region);
          ({ route, rebuilt } = await pipeline(dispatch, record, inspect, fault, log));
        } else {
          rebuilt = await rebuild(record, inspect, fault);
          await log('Verified the pinned fixture and inventory revision.');
          route = await direct(rebuilt, log);
        }
        ensure(fault !== 'denied', 'Change role refused execution. No promotion.');
        const d = rebuilt.definition;
        if (rebuilt.action !== 'rollback') s.serial++;
        await log('Staged v' + d.version + '. Existing traffic stays on its current version.');
        smoke(fault);
        await log('Health and append limits passed. Disposable append and read-back matched in memory.');
        s.previous = s.current;
        s.bucket = d.bucket;
        s.current = { artifact: d.artifact, memory: d.memory, version: d.version };
        return { route, version: d.version, status: 'promoted' };
      } finally {
        s.revision++;
        s.busy = false;
      }
    }
    async function observe(account, region, fault = 'none', profile = 'verify', version) {
      ensure(['metadata', 'verify'].includes(profile), 'Unknown read profile');
      ensure(['none', 'errors', 'health', 'version'].includes(fault), 'Unknown observation');
      const s = await state(account, region);
      const current = s.current;
      ensure(current, 'No serving version');
      ensure(version === undefined || version === current.version, 'Serving version changed. Review again.');
      // Exercise the platform parser. A real broker would project these fields before delivery.
      const code = SendBytes.hexToBase64(current.artifact.sha256);
      const qualified = name + ':' + current.version;
      const api = root.LambdaApi(async req => {
        ensure(req.region === region && req.method === 'GET' &&
          req.url.endsWith('/' + encodeURIComponent(qualified) + '/configuration'), 'Unexpected request');
        return Response.json({ FunctionName: name, Version: fault === 'version' ? '0' : current.version, Runtime: runtime, CodeSha256: code });
      });
      const fn = await api.function(region, qualified);
      ensure(current === s.current, 'Serving version changed. Review again.');
      const metadata = { account, region: fn.region, name: fn.name, runtime: fn.runtime, version: fn.version,
        digest: SendBytes.base64ToHex(fn.codeSha256) };
      if (profile === 'metadata') return metadata;
      return { ...metadata, stack: true, storage: s.bucket === bucketFor(account, region),
        health: fault === 'health' ? 'failed' : 'ok', limits: true, errors: fault === 'errors' ? 2 : 0 };
    }
    return { inspect, onboard, prepare, execute, observe };
  }
  root.SendDeployment = { createTwin, plan };
})(globalThis);
