// node --test test/send-lab/ui.test.cjs with Playwright and Chromium.
// CHROMIUM_PATH optionally points at an existing Chromium executable.
// Serve the actual source from intercepted requests, or test a file:// bundle.
// No outbound requests are permitted in either mode.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const site = resolve(__dirname, '../../site');
const local = 'https://fixture.invalid/';
const url = process.env.LAB_FILE ? pathToFileURL(resolve(process.env.LAB_FILE)).href : local + 'poc/send-lab/index.html';
const ready = async page => page.locator('#grantState').filter({ hasText: 'Pending' }).waitFor();
let browser;
before(async () => {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
});
after(async () => { if (browser) await browser.close(); });

async function openLab(t, width = 1280, controlClock = false) {
  const page = await browser.newPage({ offline: true, viewport: { width, height: 920 }, acceptDownloads: true });
  const unexpected = [];
  page.setDefaultTimeout(7500);
  page.on('pageerror', e => unexpected.push(e.message));
  page.on('console', message => { if (message.type() === 'error') unexpected.push(message.text()); });
  if (!process.env.LAB_FILE) await page.route(local + '**', async route => {
    const path = resolve(site, '.' + new URL(route.request().url()).pathname);
    if (!path.startsWith(site + '/') || !/\.(?:m?js|css|html)$/.test(path)) return route.abort();
    await route.fulfill({ path, ...(/\.m?js$/.test(path) && { contentType: 'text/javascript' }) });
  });
  page.on('request', req => {
    if (!process.env.LAB_FILE && req.url().startsWith(local) && ['document','script','stylesheet'].includes(req.resourceType())) return;
    if (!['file:', 'blob:'].includes(new URL(req.url()).protocol)) unexpected.push(req.method() + ' attempted off-page');
  });
  t.after(async () => {
    await page.close();
    assert.deepEqual(unexpected, []);
  });
  if (controlClock) await page.clock.install();
  await page.goto(url);
  await page.locator('#accessTarget').filter({ hasText: 'twin-dev / us-east-1' }).waitFor();
  return page;
}

async function download(page, selector, label) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.click(selector)]);
  assert.equal(file.suggestedFilename(), 'simulated-' + label + '.json');
  const text = await readFile(await file.path(), 'utf8');
  assert.doesNotMatch(text, /SecretAccessKey|SessionToken|Signature=|Authorization|private_key|append_token/i);
  return JSON.parse(text);
}

async function run(page, outcome) {
  await page.click('#approve');
  await page.locator('#again').waitFor();
  assert.equal(await page.textContent('#runState'), outcome);
  assert.equal(await page.isVisible('#next'), outcome === 'Passed');
  assert.equal(await page.isEnabled('#account'), true);
}

test('fresh browser deployment, explicit grant, filtered verification, consumption and export', async t => {
  const page = await openLab(t);
  await page.click('#deployTab');
  await page.selectOption('#account', 'twin-new');
  await page.locator('#planTitle').filter({ hasText: 'Fresh installation' }).waitFor();
  assert.equal(await page.isDisabled('#onboard'), true);
  assert.equal(await page.isVisible('#approve'), false);
  await page.click('#accessTab');
  await page.selectOption('#profile', 'verify');
  assert.equal(await page.isDisabled('#request'), true);
  await page.click('#return');
  await page.click('#login');
  await page.click('#onboard');
  await page.locator('#approve').waitFor();
  await page.locator('summary').filter({ hasText: 'IAM permissions' }).click();
  assert.match(await page.innerText('#permissions'), /Browser change role/);
  await page.locator('summary').filter({ hasText: 'definition' }).click();
  const plan = await download(page, '#savePlan', 'plan');
  assert.equal(plan.action, 'install');
  assert.equal(plan.route, 'direct');
  assert.equal(plan.definition.simulated, true);
  assert.equal(plan.definition.urlAuth, 'AWS_IAM');
  await run(page, 'Passed');
  assert.match(await page.textContent('#events'), /ExecuteChangeSet/);
  assert.equal(await page.textContent('#alias'), 'Serving v1');
  await page.click('#next');
  await page.click('#request');
  await ready(page);
  assert.equal(await page.textContent('#grantState'), 'Pending');
  assert.equal(await page.isVisible('#verify'), false);
  await page.click('#raw summary');
  const req = await download(page, '#saveRequest', 'request');
  assert.equal(req.target.digest, plan.definition.artifact.sha256);
  assert.equal(req.target.version, '1');
  assert.equal(req.profile, 'verify');
  assert.equal(req.aws.duration_seconds, 900);
  await page.click('#allow');
  assert.equal(await page.textContent('#grantState'), 'active');
  assert.equal(await page.isDisabled('#request'), true);
  await page.click('#verify');
  await page.locator('#report h3').filter({ hasText: 'Checks passed' }).waitFor();
  assert.equal(await page.locator('#report .entry').count(), 9);
  assert.equal(await page.textContent('#grantState'), 'consumed');
  assert.equal(await page.isVisible('#verify'), false);
  await page.click('#report button');
  const evidence = await download(page, '#save', 'evidence');
  assert.equal(evidence.simulated, true);
  assert.deepEqual(evidence.plans, [plan]);
  assert.deepEqual(evidence.requests, [req]);
  assert.equal(evidence.reports.length, 1);
  assert.equal(evidence.reports[0].request_id, req.request_id);
  assert.equal(evidence.reports[0].session, req.session);
  assert.ok(evidence.reports[0].ok);
  assert.match(evidence.events.at(-1).message, /consumed/i);
});

test('owner gate, denial, a fresh Claude session, metadata limits and early stop', async t => {
  const page = await openLab(t, 390);
  await page.click('#deployTab');
  await page.locator('#alias').filter({ hasText: 'Serving v17' }).waitFor();
  assert.equal(await page.isDisabled('#approve'), true);
  await page.click('#accessTab');
  await page.selectOption('#agent', 'claude');
  await page.selectOption('#profile', 'metadata');
  await page.click('#request');
  await ready(page);
  assert.equal(await page.isDisabled('#allow'), true);
  const denied = JSON.parse(await page.textContent('#requestJson'));
  await page.click('#login');
  await page.click('#deny');
  assert.equal(await page.textContent('#grantState'), 'rejected');
  assert.equal(await page.isVisible('#verify'), false);
  await page.click('#request');
  await ready(page);
  const next = JSON.parse(await page.textContent('#requestJson'));
  assert.notEqual(next.session, denied.session);
  assert.notEqual(next.request_id, denied.request_id);
  assert.match(next.agent, /^cl-/);
  assert.equal(next.operations.length, 1);
  await page.click('#allow');
  assert.equal(await page.isDisabled('#drift option[value="errors"]'), true);
  assert.equal(await page.isDisabled('#drift option[value="health"]'), true);
  await page.selectOption('#drift', 'version');
  await page.click('#verify');
  await page.locator('#report h3').filter({ hasText: 'Review required' }).waitFor();
  assert.equal(await page.locator('#report .entry').count(), 4);
  assert.match(await page.textContent('#report'), /Fail · Version/);
  await page.click('#recordTab');
  const evidence = await download(page, '#save', 'evidence');
  await page.click('#accessTab');
  await page.click('#request');
  await ready(page);
  await page.click('#allow');
  await page.click('#stop');
  assert.equal(await page.textContent('#grantState'), 'revoked');
  assert.equal(await page.isVisible('#verify'), false);
  assert.deepEqual(evidence.requests, [denied, next]);
  assert.equal(evidence.reports.length, 1);
  assert.equal(evidence.reports[0].request_id, next.request_id);
  assert.equal(evidence.reports[0].ok, false);
});

test('pipeline update requires another approval for an alias-only rollback', async t => {
  const page = await openLab(t);
  await page.click('#login');
  await page.click('#deployTab');
  await page.selectOption('#region', 'us-east-1');
  await page.locator('label.route').filter({ hasText: 'Protected pipeline' }).click();
  await page.locator('#source').filter({ hasText: 'Pipeline' }).waitFor();
  assert.equal(await page.textContent('#planTitle'), 'Update release');
  await run(page, 'Passed');
  assert.match(await page.textContent('#events'), /OIDC/);
  assert.equal(await page.textContent('#alias'), 'Serving v18');
  await page.click('#again');
  await page.locator('#planTitle').filter({ hasText: 'Already current' }).waitFor();
  assert.equal(await page.isVisible('#approve'), false);
  await page.click('#rollback');
  await page.locator('#planTitle').filter({ hasText: 'Rollback preview' }).waitFor();
  assert.equal(await page.textContent('#alias'), 'Serving v18');
  const rollback = JSON.parse(await page.textContent('#definition'));
  assert.deepEqual(rollback.changes.map(c => c.type), ['AWS::Lambda::Alias']);
  assert.equal(rollback.definition.version, '17');
  assert.equal(rollback.definition.region, 'us-east-1');
  await run(page, 'Passed');
  assert.equal(await page.textContent('#alias'), 'Serving v17');
  await page.click('#recordTab');
  const evidence = await download(page, '#save', 'evidence');
  assert.deepEqual(evidence.plans.map(p => p.action), ['update', 'rollback']);
  assert.ok(evidence.plans.every(p => p.route === 'pipeline'));
});

test('failed candidate leaves the alias intact and a changed scope closes active access', async t => {
  const page = await openLab(t);
  await page.click('#login');
  await page.click('#deployTab');
  await page.selectOption('#fault', 'health');
  await run(page, 'Stopped');
  assert.match(await page.textContent('#events'), /health/i);
  assert.equal(await page.textContent('#alias'), 'Serving v17');
  await page.click('#accessTab');
  await page.selectOption('#profile', 'verify');
  await page.click('#request');
  await ready(page);
  await page.click('#allow');
  await page.selectOption('#drift', 'errors');
  await page.click('#verify');
  await page.locator('#report h3').filter({ hasText: 'Review required' }).waitFor();
  assert.match(await page.textContent('#report'), /Fail · Lambda errors/);
  await page.click('#request');
  await ready(page);
  await page.click('#allow');
  await page.click('#deployTab');
  await page.selectOption('#account', 'twin-new');
  await page.locator('#alias').filter({ hasText: 'No alias' }).waitFor();
  await page.click('#accessTab');
  assert.equal(await page.textContent('#grantState'), 'No grant');
  assert.equal(await page.isDisabled('#request'), true);
  assert.equal(await page.isVisible('#verify'), false);
  assert.equal(await page.textContent('#report'), '');
  await page.click('#recordTab');
  const evidence = await download(page, '#save', 'evidence');
  const stopped = evidence.events.find(e => /stopped/i.test(e.message) && e.message.includes(evidence.requests[1].request_id));
  assert.equal(stopped.scope, 'twin-dev/us-east-1');
});

test('both an unanswered request and an approved grant expire without an owner click', async t => {
  const page = await openLab(t, 1280, true);
  await page.click('#login');
  await page.click('#deployTab');
  await page.locator('#alias').filter({ hasText: 'Serving v17' }).waitFor();
  await page.click('#accessTab');
  await page.click('#request');
  await ready(page);
  const pending = JSON.parse(await page.textContent('#requestJson'));
  await page.clock.fastForward(901_000);
  await page.locator('#grantState').filter({ hasText: /expired/i }).waitFor();
  assert.equal(await page.isVisible('#allow'), false);
  await page.click('#request');
  await ready(page);
  const renewed = JSON.parse(await page.textContent('#requestJson'));
  assert.notEqual(renewed.request_id, pending.request_id);
  await page.click('#allow');
  await page.click('#recordTab');
  await page.clock.fastForward(901_000);
  await page.click('#accessTab');
  assert.equal(await page.textContent('#grantState'), 'expired');
  assert.equal(await page.isVisible('#verify'), false);
  assert.equal(await page.isEnabled('#request'), true);
});

test('ChatGPT discovery precedes deployment, flags coverage gaps and exports a verifiable snapshot', async t => {
  const page = await openLab(t, 390);
  assert.equal(await page.inputValue('#profile'), 'inventory');
  await page.click('#request');
  await ready(page);
  const req = JSON.parse(await page.textContent('#requestJson'));
  assert.equal(req.agent, 'cg-1.aws.conductor@dinis');
  assert.equal(req.schema, 'licence-to-execute/request/0.1');
  assert.deepEqual(Object.keys(req.target).sort(), ['account', 'name', 'region']);
  await page.click('#login');
  await page.click('#allow');
  await page.selectOption('#drift', 'gap');
  await page.click('#verify');
  await page.locator('#report h3').filter({ hasText: 'Review required' }).waitFor();
  assert.match(await page.textContent('#report'), /Coverage gap/);
  assert.equal(await page.textContent('#grantState'), 'consumed');
  await page.click('#request');
  await ready(page);
  await page.click('#allow');
  await page.click('#verify');
  await page.locator('#report h3').filter({ hasText: 'Checks passed' }).waitFor();
  await page.click('#recordTab');
  const pin = await page.textContent('#pin');
  const evidence = await download(page, '#save', 'evidence');
  assert.equal(evidence.plans.length, 0);
  assert.deepEqual(evidence.reports.map(r => r.ok), [false, true]);
  assert.doesNotMatch(JSON.stringify(evidence), /ResourceARN|Tags|arn:aws|Environment|CodeSha256/);
  require('../../site/poc/send-lab/bytes.js');
  require('../../site/poc/send-lab/receipt.js');
  assert.ok(await SendReceipt.verify(evidence, pin));
  evidence.reports[0].ok = true;
  assert.equal(await SendReceipt.verify(evidence, pin), false);
});

test('a redirected dispatch fails before a change role or promotion', async t => {
  const page = await openLab(t);
  await page.click('#deployTab');
  await page.click('#login');
  await page.locator('label.route').filter({ hasText: 'Protected pipeline' }).click();
  await page.selectOption('#fault', 'dispatch');
  await run(page, 'Stopped');
  assert.match(await page.textContent('#events'), /Runner rejected/);
  assert.doesNotMatch(await page.textContent('#events'), /OIDC/);
  assert.equal(await page.textContent('#alias'), 'Serving v17');
});
