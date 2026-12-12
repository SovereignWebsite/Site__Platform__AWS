// Presentation and local clock. Deployment and verifier have no DOM dependency.
(function () {
  'use strict';
  const twin = SendDeployment.createTwin();
  const $ = id => document.getElementById(id);
  const value = id => $(id).value;
  const show = (id, visible) => { $(id).hidden = !visible; };
  const put = (id, text) => { $(id).textContent = text; };
  const json = data => JSON.stringify(data, null, 2);
  const el = (tag, text, cls = '') => {
    const element = document.createElement(tag);
    element.className = cls;
    element.textContent = text;
    return element;
  };
  const journal = [];
  const exports = { simulated: true, events: journal, plans: [], requests: [], reports: [] };
  let owner = false, running = false, offset = 0, sequence = 0;
  let plan, inventory, request, grant, target, busy = false;
  const now = () => Date.now() + offset;
  const scope = () => [value('account'), value('region')];
  const status = () => grant && SendVerifier.status(grant, now());
  function note(message) {
    show('notice', !!message);
    put('notice', message);
  }
  function event(message, area = scope().join("/")) {
    const time = new Date(now()).toISOString();
    journal.push({ time, scope: area, message });
    $('journal').prepend(el('li', time.slice(11, 19) + ' UTC   ' + area + '   ' + message));
  }
  function save(name, data) {
    const url = URL.createObjectURL(new Blob([json(data)], { type: 'application/json' }));
    const a = el('a', name);
    a.href = url;
    a.download = 'simulated-' + name + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  function on(id, fn, type = 'click') {
    $(id).addEventListener(type, async () => {
      try { note(''); await fn(); }
      catch (error) { note(error.message); }
    });
  }
  function row(container, label, detail, tone = '') {
    const box = el('div', '', 'entry');
    box.append(el('b', label, tone), el('span', detail));
    $(container).append(box);
  }
  function panel(active) {
    for (const [id, tab] of [['deployment', 'deployTab'], ['access', 'accessTab'], ['record', 'recordTab']]) {
      show(id, id === active);
      if (active === id) $(tab).setAttribute('aria-current', 'page');
      else $(tab).removeAttribute('aria-current');
    }
    if (active === 'access') renderAccess();
    document.querySelector('.tabs').scrollIntoView({ block: 'nearest' });
  }
  function lock(yes) {
    running = yes;
    document.querySelectorAll('.settings select, .settings input, .settings button, #onboard, #accessTab, #approve, #rollback, #reset')
      .forEach(control => { control.disabled = yes; });
  }
  function clearAccess() {
    if (status() === 'active') {
      SendVerifier.revoke(grant, now());
      event('Stopped ' + grant.request.request_id + ' before replanning.', target.account + '/' + target.region);
    }
    grant = request = undefined;
    $('report').replaceChildren();
  }
  function displayInventory() {
    const { current, ready, account, region } = inventory;
    put('status', region + '  /  ' + account);
    put('alias', current ? 'Serving v' + current.version : 'No alias');
    target = current && { account, region, name: 'sg-send-user--dev', version: current.version,
      digest: current.artifact.sha256, runtime: 'python3.13' };
    put('inventory', !ready ? 'Missing roles, regional artefacts and a private Admin dependency.' :
      (current ? current.artifact.release + ' · ' + current.memory + ' MB · Healthy fixture' : 'No stack yet') +
      '   /   Roles, regional builds and private Admin fixture ready.');
  }
  async function refresh(rollback = false) {
    if (running) return;
    const tick = ++sequence;
    plan = undefined;
    clearAccess();
    $('approve').disabled = true;
    $('accessTab').disabled = true;
    const [account, region] = scope();
    const route = document.querySelector('input[name="route"]:checked').value;
    const selected = { release: value('release'), memory: +value('memory'), route, rollback };
    const snapshot = await twin.inspect(account, region);
    const result = await twin.prepare(account, region, selected);
    if (tick !== sequence) return;
    inventory = snapshot;
    plan = result;
    const d = plan.definition;
    displayInventory();
    put('source', route === 'direct' ? 'Browser' : 'Pipeline');
    put('method', route === 'direct' ? 'Local SigV4' : 'OIDC fixture');
    put('checksum', 'SHA-256  ' + plan.id.slice(0, 12));
    put('planTitle', ({ install: 'Fresh installation', update: 'Update release', unchanged: 'Already current', rollback: 'Rollback preview' })[plan.action]);
    put('scope', [d.name, d.artifact.release, d.memory + ' MB', d.runtime, d.architecture, 'IAM-only URL'].join(' · '));
    $('changes').replaceChildren();
    if (inventory.current) row('changes', 'Serving alias', 'v' + inventory.current.version + ' → v' + d.version);
    for (const item of plan.changes) row('changes', item.action, item.logicalId + '  ·  ' + item.type, 'good');
    $('permissions').replaceChildren();
    for (const [role, rights] of plan.permissions) row('permissions', role, rights);
    put('definition', json(plan));
    show('review', true);
    show('progress', false);
    show('onboard', !inventory.ready);
    $('onboard').disabled = !owner;
    show('approve', inventory.ready && plan.action !== 'unchanged');
    $('approve').disabled = !owner || !!plan.blockers.length;
    $('accessTab').disabled = false;
    put('approve', rollback ? 'Approve simulated rollback' : 'Approve simulated deployment');
    show('rollback', !!inventory.previous);
    put('rollback', rollback ? 'Cancel rollback' : 'Review rollback');
    const hint = !owner ? 'Simulate sign-in above to continue. ' : '';
    put('gate', hint + (plan.blockers.join(' ') || (plan.action === 'unchanged' ?
      'No changes. Select a different build or review agent access.' :
      (rollback ? 'Restore the last healthy version. Stored data stays in place.' :
        'Approval covers only this plan. The private Admin service is a prerequisite.'))));
    event('Inspected ' + plan.action + ' plan ' + plan.id.slice(0, 12) + ' via ' + route + '.');
  }
  async function run() {
    if (!owner || running || !plan || plan.blockers.length) return;
    const approved = plan;
    clearAccess();
    lock(true);
    exports.plans.push(approved);
    show('review', false);
    show('progress', true);
    $('progress').scrollIntoView({ block: 'center' });
    show('next', false);
    show('again', false);
    $('events').replaceChildren();
    put('runTitle', 'Deployment events');
    put('runState', 'Running');
    const log = async text => {
      event(text);
      $('events').append(el('li', text));
      await new Promise(resolve => setTimeout(resolve, 180));
    };
    try {
      await log('Owner approved ' + approved.id.slice(0, 12) + ' · scenario ' + value('fault') + '.');
      const result = await twin.execute(approved, approved.id, value('fault'), log);
      await log('Serving alias now points to v' + result.version + '.');
      put('runState', 'Passed');
      show('next', true);
    } catch (error) {
      await log(error.message);
      put('runState', 'Stopped');
      put('runTitle', 'Release did not complete');
    } finally {
      inventory = await twin.inspect(...scope());
      displayInventory();
      lock(false);
      show('again', true);
      plan = undefined;
    }
  }
  function renderAccess() {
    const state = status();
    const pending = request && !grant && now() < Date.parse(request.expires_at);
    const active = state === 'active';
    put('grantState', state || (request ? (pending ? 'Pending' : 'Expired') : 'No grant'));
    put('accessTarget', target ? [target.account, target.region, target.name + ':v' + target.version].join(' / ') : 'No serving version here.');
    $('request').disabled = !target || active || !!pending;
    $('agent').disabled = $('profile').disabled = active || !!pending;
    show('decision', !!pending);
    show('active', active);
    show('raw', !!request);
    $('allow').disabled = $('deny').disabled = !owner;
    $('rights').replaceChildren();
    if (!request) {
      put('instruction', target ? 'Create a request to inspect the exact permissions before deciding.' :
        'Deploy a release first or select the existing development account.');
      return;
    }
    put('instruction', request.purpose + '. ' + (!owner ? 'Simulate Google sign-in to review. ' : '') +
      'No access to raw logs, environment variables, customer data or vault contents.');
    row('rights', 'Agent', request.agent);
    row('rights', 'Session', request.session);
    row('rights', 'Duration', '900 seconds from approval');
    request.operations.forEach((op, i) => row('rights', op, request.resources[i]));
    put('requestJson', json(request));
    $('drift').querySelectorAll('option').forEach(option => {
      option.disabled = request.profile === 'metadata' && ['health', 'errors'].includes(option.value);
    });
    if (active) updateClock();
  }
  function updateClock() {
    if (status() === 'active') {
      const seconds = Math.ceil((Date.parse(grant.expires_at) - now()) / 1000);
      put('clock', Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'));
    } else if (!$('active').hidden || (!$('decision').hidden && request && now() >= Date.parse(request.expires_at))) {
      event('Access window closed.');
      renderAccess();
    }
  }
  function decide(approved) {
    if (!owner) return;
    grant = SendVerifier.decide(request, approved, now());
    event(request.request_id + (approved ? ' approved until ' + grant.expires_at : ' rejected.'));
    renderAccess();
  }
  async function verify() {
    const issued = grant;
    const observed = await twin.observe(...scope(), value('drift'));
    const report = SendVerifier.verify(issued, issued.request.session, observed, now());
    exports.reports.push(report);
    const heading = report.ok ? 'Checks passed' : 'Review required';
    event(heading + ' for ' + report.request_id + '.');
    $('report').replaceChildren(el('h3', heading));
    for (const check of report.checks) row('report', (check.ok ? 'Pass · ' : 'Fail · ') + check.name, check.detail, check.ok ? 'good' : 'bad');
    const button = el('button', 'View evidence', 'outline');
    button.type = 'button';
    button.onclick = () => panel('record');
    $('report').append(button);
    $('report').scrollIntoView({ block: 'nearest' });
  }
  on('login', async () => {
    owner = true;
    put('login', 'Owner signed in · simulated');
    $('login').disabled = true;
    event('Simulated Google owner authenticated.');
    if (plan) {
      $('onboard').disabled = false;
      $('approve').disabled = !!plan.blockers.length;
      put('gate', $('gate').textContent.replace('Simulate sign-in above to continue. ', ''));
    }
    if (!$('access').hidden) renderAccess();
    if (!$('deployment').hidden && plan) $('review').scrollIntoView({ block: 'nearest' });
  });
  on('reset', () => location.reload());
  on('deployTab', () => panel('deployment'));
  on('accessTab', () => panel('access'));
  on('recordTab', () => panel('record'));
  on('return', () => panel('deployment'));
  on('next', () => panel('access'));
  on('again', () => refresh());
  on('inspect', () => refresh());
  on('onboard', async () => {
    if (!owner || busy) return;
    busy = true;
    try {
      await twin.onboard(...scope());
      event('Loaded onboarding fixtures. No IAM changes.');
      await refresh();
    } finally { busy = false; }
  });
  on('rollback', () => refresh(plan?.action !== 'rollback'));
  on('approve', run);
  for (const id of ['account', 'region', 'release', 'memory', 'fault']) on(id, () => refresh(), 'change');
  for (const input of document.querySelectorAll('[name=route]')) input.addEventListener('change', () => refresh().catch(e => note(e.message)));
  on('request', () => {
    $('report').replaceChildren();
    $('drift').value = 'none';
    grant = undefined;
    request = SendVerifier.request(target, value('agent'), value('profile'), now());
    exports.requests.push(request);
    event('Requested ' + request.profile + ' by ' + request.session + ' · ' + request.request_id);
    renderAccess();
  });
  on('allow', () => decide(true));
  on('deny', () => decide(false));
  on('verify', verify);
  on('stop', () => {
    grant = SendVerifier.revoke(grant, now());
    event('Stopped ' + grant.request.request_id + '.');
    renderAccess();
  });
  on('expire', () => { offset += 900000; updateClock(); });
  on('save', () => save('evidence', exports));
  on('savePlan', () => save('plan', plan));
  on('saveRequest', () => save('request', request));
  setInterval(updateClock, 500);
  refresh().catch(e => note(e.message));
})();
