// A deterministic plan over synthetic regional releases. No account IDs or credentials.
(function (root) {
  'use strict';
  const { Plans } = root;
  const name = 'sg-send-user--dev';
  const runtime = 'python3.13';
  const stack = 'sws-send-dev';
  const regions = ['eu-west-2', 'eu-west-1', 'us-east-1'];
  const releases = ['r17', 'r18', 'r19'];
  const files = Object.fromEntries(releases.map(key => [key, 'OFFLINE fixture ' + key + ' / User Lambda']));
  const hash = text => Plans.templateHash(text);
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
  async function release(key, region) {
    ensure(releases.includes(key) && regions.includes(region), 'Unknown release or region');
    return { release: key, key: 'releases/' + region + '/user/' + key + '.zip',
      objectVersion: 'fixture-' + key, sha256: await hash(files[key]) };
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
    const artifact = await release(rollback ? previous.artifact.release : key, region);
    const same = current && current.artifact.sha256 === artifact.sha256 && current.memory === memory;
    const action = rollback ? 'rollback' : !current ? 'install' : same ? 'unchanged' : 'update';
    const next = rollback ? previous : same ? current : { artifact, memory, version: String(serial + 1) };
    const definition = { schema: 'send-lab/deployment/0.1', simulated: true, account, region, stack, name,
      runtime, architecture: 'x86_64', urlAuth: 'AWS_IAM', alias: 'serving', storage: 'private-retained',
      dependencies: 'regional-zip-loader', admin: 'separate-private-fixture', ...next };
    const diff = changes(action, next.version);
    const blockers = Plans.refuseChangeSet('', diff);
    if (!ready) blockers.push('Onboard the account first. A separate owner step supplies the roles, private Admin dependency and regional artefacts.');
    const permissions = [
      [route === 'direct' ? 'Browser change role' : 'Pipeline role via OIDC', 'cloudformation:CreateChangeSet, DescribeChangeSet, ExecuteChangeSet, DescribeStacks, DescribeStackEvents on sws-send-dev. Pass only the dedicated stack role.'],
      ['Stack role', action === 'rollback' ? 'Read the retained version and update only the serving alias.' :
        'Manage the listed function, version, alias and IAM-only URL. Pass only its runtime role. Read the pinned build. Scope S3 and log setup to this stack.'],
      ['Runtime role', 'Write function logs, read the pinned dependencies and use the dedicated app storage. Keep Admin data separate.'],
      ['Smoke runner', 'Invoke this version and its IAM-only URL for synthetic checks. No deployment or IAM rights.']
    ];
    const details = { definition, action, route, inventoryRevision: revision, current, changes: diff, permissions, blockers };
    return freeze({ ...details, id: await hash(JSON.stringify(details)) });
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
  // Trusted-runner seam. Only a reviewed immutable plan reference crosses it.
  function job(plan) {
    return { workflow: 'send-lab-only', planId: plan.id, environment: plan.definition.account, region: plan.definition.region };
  }
  async function pipeline(plan, log) {
    const dispatch = job(plan);
    await log('Queued a simulated job for the approved plan digest.');
    const expected = await hash(JSON.stringify(Object.fromEntries(Object.entries(plan).filter(([k]) => k !== 'id'))));
    ensure(dispatch.planId === expected, 'Runner rejected the plan digest');
    await log('Runner matched the digest and simulated an OIDC exchange for the change role.');
    return { kind: 'pipeline', dispatch };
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
        const current = ready ? { version: '17', artifact: await release('r17', region), memory: 512 } : null;
        if (!states.has(key)) states.set(key, { account, region, ready, current, previous: null,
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
      const inventory = await inspect(account, region);
      const prepared = await plan(inventory, selection);
      issued.set(prepared, { selection: structuredClone(selection), account, region });
      return prepared;
    }
    async function execute(prepared, approval, fault = 'none', log = async () => {}) {
      const ref = issued.get(prepared);
      ensure(ref && approval === prepared.id, 'A fresh approval for this exact plan is required');
      ensure(!prepared.blockers.length && prepared.action !== 'unchanged', 'Plan cannot run');
      ensure(['none', 'digest', 'health', 'denied', 'dependency'].includes(fault), 'Unknown test scenario');
      issued.delete(prepared);
      const s = await state(ref.account, ref.region);
      ensure(!s.busy && s.revision === prepared.inventoryRevision, 'Inventory changed. Review again.');
      s.busy = true;
      try {
        ensure((await plan(s, ref.selection)).id === prepared.id, 'Plan changed');
        const d = prepared.definition;
        const payload = files[d.artifact.release] + (fault === 'digest' ? 'changed' : '');
        ensure(await hash(payload) === d.artifact.sha256, 'Artefact digest mismatch. Execution refused.');
        await log('Verified the pinned fixture and inventory revision.');
        const route = await (prepared.route === 'direct' ? direct : pipeline)(prepared, log);
        ensure(fault !== 'denied', 'Change role refused execution. No promotion.');
        if (prepared.action !== 'rollback') s.serial++;
        await log('Staged v' + d.version + '. Existing traffic stays on its current version.');
        smoke(fault);
        await log('Health and append limits passed. Disposable append and read-back matched in memory.');
        s.previous = s.current;
        s.current = { artifact: d.artifact, memory: d.memory, version: d.version };
        return { route, version: d.version, status: 'promoted' };
      } finally {
        s.revision++;
        s.busy = false;
      }
    }
    async function observe(account, region, fault = 'none') {
      ensure(['none', 'errors', 'health', 'version'].includes(fault), 'Unknown observation');
      const s = await inspect(account, region);
      ensure(s.current, 'No serving version');
      // Exercise the platform parser. A real broker would project these fields before delivery.
      const digest = s.current.artifact.sha256;
      const code = btoa(String.fromCharCode(...digest.match(/../g).map(x => parseInt(x, 16))));
      const api = root.LambdaApi(async req => {
        ensure(req.region === region && req.method === 'GET' && req.url.endsWith('/' + name + '%3Aserving/configuration'), 'Unexpected request');
        return Response.json({ FunctionName: name, Version: fault === 'version' ? '0' : s.current.version, Runtime: runtime, CodeSha256: code });
      });
      const fn = await api.function(region, name + ':serving');
      return { account, region: fn.region, name: fn.name, runtime: fn.runtime, version: fn.version,
        digest: [...atob(fn.codeSha256)].map(c => c.charCodeAt(0).toString(16).padStart(2, '0')).join(''),
        stack: true, storage: true, health: fault === 'health' ? 'failed' : 'ok', limits: true, errors: fault === 'errors' ? 2 : 0 };
    }
    return { inspect, onboard, prepare, execute, observe };
  }
  root.SendDeployment = { createTwin, plan };
})(globalThis);
