// Template v3.1's roles on the page, against the twin (design 12; conductor.aws.a's brief, step 2): the wallet shows what
// the page holds; each tab names its role; look roles are picked up, look-sensitive ones got on a press for one tab;
// a DNS change runs as Edit DNS records for one plan (session plan-<id>-s1, 900 s, its session policy) and is dropped
// when the plan ends; sovereignweb.site is refused by the page; only look roles are sealed; nothing leaves the page.
//   node test/wallet.e2e.cjs [screenshot.png]
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..", "site");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".yaml": "text/yaml" };
const srv = http.createServer((q, s) => {
  let p = path.join(root, decodeURIComponent(q.url.split("?")[0])); if (p.endsWith("/")) p += "index.html";
  if (!fs.existsSync(p)) { s.writeHead(404, { "content-type": "text/html" }); return s.end(fs.readFileSync(path.join(root, "404.html"))); } // as GitHub Pages
  s.writeHead(200, { "content-type": types[path.extname(p)] || "application/octet-stream" }); s.end(fs.readFileSync(p));
}).listen(0);
const fail = (m) => { throw new Error(m); };
(async () => {
  const br = await chromium.launch(); const pg = await br.newPage({ viewport: { width: 1200, height: 900 } });
  const errors = [], outside = [];
  pg.on("pageerror", (e) => errors.push(e.message));
  pg.on("request", (r) => { const h = new URL(r.url()).hostname; if (h !== "localhost") outside.push(h); });
  // Every STS call the page makes, as the twin sees it: role, session name, duration, session policy.
  await pg.addInitScript(() => {
    window.__sts = []; let t;
    Object.defineProperty(window, "AwsTransport", { configurable: true, get: () => t, set: (x) => { const f = x.fetch;
      x.fetch = (url, init) => { if (/sts\.amazonaws\.com/.test(url) && init && /AssumeRoleWithWebIdentity/.test(init.body || "")) { const b = new URLSearchParams(init.body); window.__sts.push({ role: b.get("RoleArn").split("/").pop(), session: b.get("RoleSessionName"), secs: +b.get("DurationSeconds"), policy: b.get("Policy") }); } return f(url, init); };
      t = x; } });
  });
  const port = srv.address().port;
  await pg.goto(`http://localhost:${port}/s3/?twin`);
  await pg.waitForSelector("#step1-done:not([hidden])");
  // On S3 the twin lists the buckets: List buckets and files is held, a look role, kept for the hour.
  await pg.waitForSelector("#s3-buckets button:has-text('demo.static.example')");
  await pg.waitForFunction(() => /^Roles [1-9]/.test(document.querySelector("#wallet-summary").textContent));
  // Roles is in the account menu: the chip at the top right opens it.
  await pg.click("#account-chip"); await pg.click("#wallet-summary");
  const w1 = await pg.textContent("#wallet-body");
  if (!/\(L\) Look List buckets and files\s+kept for the hour/.test(w1) || !/template v3\.1/.test(w1) || !/synthetic/.test(w1)) fail("wallet on arrival: " + w1.slice(0, 300));
  if (!/Manage roles/.test(await pg.textContent("#wallet"))) fail("no Manage roles link");
  if (await pg.getAttribute("#wallet a[href^='https://roles.']", "rel") !== "noopener noreferrer") fail("Manage roles link rel");
  await pg.click("#wallet-close");
  // Look reads: 3600 s, session sws-aws-platform, no session policy.
  let sts = await pg.evaluate(() => window.__sts);
  if (!sts.length || sts.some((x) => /read-(s3-list|billing)$/.test(x.role) && (x.secs !== 3600 || x.session !== "sws-aws-platform" || x.policy))) fail("look sessions " + JSON.stringify(sts));

  // Opening a file: Open files in S3, for this tab only, 900 s, limited to that bucket by its session policy.
  await pg.click("#s3-buckets button:has-text('demo-lambda-deps')");
  await pg.click("#s3-list >> text=lambdas-dependencies/");
  await pg.click("#s3-list button:has-text('.zip')");
  await pg.waitForSelector("#s3-file >> text=demo_handler/handler.py");
  sts = await pg.evaluate(() => window.__sts);
  const obj = sts.filter((x) => /read-s3-objects$/.test(x.role));
  if (!obj.length || obj.some((x) => x.secs !== 900 || !/"arn:aws:s3:::111122223333--demo-lambda-deps--eu-west-2\/\*"/.test(x.policy || ""))) fail("object session " + JSON.stringify(obj));
  if (!/Open files in S3\s+for this tab/.test(await pg.textContent("#wallet-body"))) fail("Open files in S3 not shown for this tab");

  // Leaving the tab drops it; the look role stays.
  await pg.click("#tab-costs");
  await pg.waitForFunction(() => !/Open files in S3/.test(document.querySelector("#wallet-body").textContent));
  if (!/List buckets and files/.test(await pg.textContent("#wallet-body"))) fail("look role dropped with the tab");

  // Lambda: look-sensitive, so nothing is read until the press; then held for this tab only.
  await pg.click("#tab-lambda");
  if (!/This tab needs See Lambda functions/.test(await pg.textContent("#console-lambda .role-line"))) fail("lambda role line");
  if (await pg.evaluate(() => window.__sts.some((x) => /read-lambda$/.test(x.role)))) fail("Lambda read on arrival");
  await pg.click("#console-lambda .console-controls button");
  await pg.waitForSelector("#console-lambda .console-body >> text=Functions in eu-west-2");
  if (!/See Lambda functions\s+for this tab/.test(await pg.textContent("#wallet-body"))) fail("See Lambda functions not in the wallet");
  // Firehose: look-sensitive (a destination can hold a credential), got with the same press, for this tab only, 900 s.
  if (!/See Firehose delivery streams\s+for this tab/.test(await pg.textContent("#wallet-body"))) fail("See Firehose delivery streams not held for this tab");
  if ((await pg.evaluate(() => window.__sts)).some((x) => /read-firehose$/.test(x.role) && x.secs !== 900)) fail("read-firehose not 900 s");

  // DNS: a change runs as Edit DNS records for one plan, named plan-<id>-s1, then is dropped.
  await pg.click("#tab-stacks");
  await pg.waitForSelector("#console-stacks .role-line >> text=Reads with See CloudFormation stacks");
  await pg.waitForFunction(() => /\bok\b/.test(document.querySelector("#console-stacks .status").className), null, { timeout: 20000 });
  await pg.click("#tab-dns");
  await pg.waitForSelector("#console-dns .role-line >> text=Reads with See DNS zones and records");
  await pg.waitForFunction(() => /\bok\b/.test(document.querySelector("#console-dns .status").className), null, { timeout: 20000 });
  if (/See Lambda functions/.test(await pg.textContent("#wallet-body"))) fail("Lambda role kept after leaving its tab");
  await pg.click("#console-dns button:has-text('example.com.')");
  await pg.waitForFunction(() => /www\.example\.com/.test(document.querySelector("#console-dns .console-detail").textContent));
  await pg.fill("#console-dns input[aria-label='Record name']", "app");
  await pg.selectOption("#console-dns select[aria-label='Record type']", "TXT");
  await pg.fill("#console-dns textarea[aria-label='Values']", "hello from the plan");
  await pg.click("#console-dns .console-detail button:has-text('Show the plan')");
  const card = await pg.textContent("#console-dns .console-detail .plan-card");
  if (!/\(W\) Change, wide Executes as Edit DNS records, limited to: record app\.example\.com \(TXT\), CREATE, in zone /.test(card)) fail("plan card role line: " + card.slice(0, 400));
  if (!/What can go wrong/.test(card) || !/What exactly \(the session policy sent to STS\)/.test(card)) fail("plan card side effects or session policy");
  const pid = (/session plan-([0-9a-f]{6})-s1/.exec(card) || [])[1]; if (!pid) fail("no plan session in the card");
  await pg.click("#console-dns .console-detail .plan-card button.approve");
  await pg.waitForSelector("#console-dns .status.ok >> text=Edit DNS records dropped from this page (valid at AWS until");
  sts = await pg.evaluate(() => window.__sts);
  const plan = sts.filter((x) => /dns-edit-records$/.test(x.role));
  if (plan.length !== 1 || plan[0].session !== "plan-" + pid + "-s1" || plan[0].secs !== 900 || !/"app\.example\.com"/.test(plan[0].policy)) fail("plan session " + JSON.stringify(plan));
  if (/Edit DNS records/.test(await pg.textContent("#wallet-body"))) fail("change role kept after the plan");
  await pg.waitForSelector("#wallet-change", { state: "hidden" });

  // sovereignweb.site: refused by the page before any role is asked for.
  await pg.click("#console-dns a.back-link");
  const before = (await pg.evaluate(() => window.__sts)).length;
  await pg.fill("#console-dns input[aria-label='Domain for the new zone']", "test.sovereignweb.site");
  await pg.click("#console-dns .row.dns-form button:has-text('Show the plan')");
  await pg.waitForSelector("#console-dns .plan-card >> text=Not allowed from this page");
  await pg.click("#console-dns .plan-card:has-text('Not allowed') button.approve");
  await pg.waitForSelector("#console-dns .plan-card .status.bad >> text=Refused by the page rule for sovereignweb.site");
  if ((await pg.evaluate(() => window.__sts)).length !== before) fail("a role was asked for a sovereignweb.site plan");

  // The after-apply check: Edit DNS records with no session policy is refused a sovereignweb.site record by its boundary.
  await pg.click("#console-dns summary:has-text('After the v3.1 apply')");
  await pg.click("#console-dns .apply-check button:has-text('Run the check')");
  await pg.waitForSelector("#console-dns .apply-check .status.ok >> text=Passed: AWS refused it");
  const chk = (await pg.evaluate(() => window.__sts)).filter((x) => /dns-edit-records$/.test(x.role)).pop();
  if (!/^plan-[0-9a-f]{6}-s1$/.test(chk.session) || chk.policy) throw new Error("the check must run without a session policy: " + JSON.stringify(chk));
  // While a change role is held, the line under the header says so (seen mid-plan by holding one directly).
  await pg.evaluate(() => Platform.assume(Platform.accounts()[0], "dns-create-zone", { plan: "abc123", step: 1, values: { domain: "x.example.org" } }));
  await pg.waitForSelector("#wallet-change:not([hidden]) >> text=Holding Create a DNS zone for one plan (plan-abc123-s1)");
  if (!/Roles \d+ \u00b7 1 change/.test(await pg.textContent("#wallet-summary"))) fail("wallet button does not show the change role");
  if (process.argv[2]) { await pg.click("#account-chip"); await pg.click("#wallet-summary"); await pg.screenshot({ path: process.argv[2] }); await pg.click("#wallet-close"); await pg.keyboard.press("Escape"); }
  await pg.click("#wallet-change button:has-text('Drop')");
  await pg.waitForSelector("#wallet-change", { state: "hidden" });
  if (!/Still valid at AWS until \d\d:\d\d UTC/.test(await pg.textContent("#wallet-status"))) fail("drop does not say it is not revocation: " + await pg.textContent("#wallet-status"));

  // Only look roles survive a reload (sealed); sensitive and change roles never.
  await pg.click("#tab-s3"); await pg.click("#s3-buckets button:has-text('demo-lambda-deps')");
  await pg.waitForTimeout(400);
  const sealed = await pg.evaluate(() => SealedStore.open("twin-session").then((x) => Object.values((x && x.creds) || {}).map((c) => c.id)));
  if (!sealed.length || sealed.some((id) => !/^read-(billing|s3-list|stacks|dns|iam|metrics)$/.test(id))) fail("sealed " + JSON.stringify(sealed));

  // Phone width: the wallet is a full-screen sheet, closed by its button; no sideways scroll.
  await pg.setViewportSize({ width: 375, height: 800 });
  await pg.click("#tab-accounts"); await pg.click("#account-chip"); await pg.click("#wallet-summary");
  const sw = await pg.evaluate(() => document.documentElement.scrollWidth);
  if (sw > 375) fail("horizontal scroll at phone width with the wallet open: " + sw);
  await pg.click("#wallet-close");
  if (await pg.evaluate(() => document.querySelector("#wallet").open)) fail("wallet did not close");
  if (errors.length) fail("page errors: " + errors.join(" | "));
  if (outside.length) fail("the twin reached outside the page: " + [...new Set(outside)].join(", "));
  console.log("OK (wallet: look roles picked up, sensitive on a press for one tab, a DNS plan as Edit DNS records for one plan and dropped, sovereignweb.site refused, look roles only sealed)");
  await br.close(); srv.close();
})().catch((e) => { console.error("FAIL", e.message); process.exit(1); });
