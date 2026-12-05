// The consoles (site/consoles.js) against the twin: each tab reads itself on opening, a row opens its detail, and
// nothing leaves the page. Costs, Stacks and DNS, IAM roles, Lambda (with recent runs and Firehose), CloudFront.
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
  await pg.goto(`http://localhost:${srv.address().port}/?twin`);
  await pg.waitForSelector("#step1-done:not([hidden])");
  const done = (t) => pg.waitForFunction((t) => { const s = document.querySelector("#console-" + t + " .status"); return s && /\bok\b/.test(s.className); }, t, { timeout: 20000 });
  const steps = [
    ["costs", null, /This month so far/, null],
    ["stacks", "demo-site", /Stacks in eu-west-2 \(3\)/, /What it made \(3\)/],
    ["dns", "example.com.", /Hosted zones \(\d+\)/, /www\.example\.com/],
    // The twin runs template v3.1: who has access lists its small roles by their plain names (iam.aws.a's catalogue).
    ["iam", "demo-handler-role", /Who has access to this account through this site[\s\S]*you \(visitor@twin\.example\)[\s\S]*See costs[\s\S]*Edit DNS records[\s\S]*Open the files of one bucket[\s\S]*Roles \(\d+\)/, /Who may assume it/],
    ["lambda", "demo-handler", /Functions in eu-west-2 \(3\)/, /Recent runs[\s\S]*Duration ms/],
    ["cloudfront", "EDEMOTWIN00001", /Distributions \(1\)/, /Origins/],
  ];
  // Look-sensitive tabs (Lambda, CloudFront, Activity) never read on arrival: each says which role it needs, and its
  // button is the press that gets it, for that tab only (design 12).
  const press = async (tab) => {
    const line = await pg.textContent("#console-" + tab + " .role-line");
    if (!/Look, sensitive/.test(line) || !/for this tab only/.test(line)) fail(tab + ": role line " + line);
    if (await pg.evaluate((t) => /\bok\b/.test(document.querySelector("#console-" + t + " .status").className), tab)) fail(tab + " read on arrival");
    await pg.click("#console-" + tab + " .console-controls button");
  };
  for (const [tab, pick, list, det] of steps) {
    await pg.click("#tab-" + tab);
    if (tab === "lambda" || tab === "cloudfront") await press(tab);
    else if (!/Reads with /.test(await pg.textContent("#console-" + tab + " .role-line"))) fail(tab + ": no role line");
    await done(tab);
    const body = await pg.textContent("#console-" + tab + " .console-body");
    if (!list.test(body)) fail(tab + ": list not shown: " + body.slice(0, 200));
    if (pick) {
      await pg.click(`#console-${tab} .console-body button:has-text('${pick}')`);
      await pg.waitForFunction(([t, re]) => new RegExp(re).test((document.querySelector("#console-" + t + " .console-detail") || {}).textContent || ""), [tab, det.source], { timeout: 15000 });
    }
  }
  // Activity: CloudTrail's history, with the calls this page just made as this site's sessions, newest first
  await pg.click("#tab-activity"); await press("activity"); await done("activity");
  const act = await pg.textContent("#console-activity .console-body");
  if (!/Done through this site in us-east-1/.test(act) || !/ListRoles/.test(act) || !/role sws-aws-platform-read/.test(act)) fail("activity: " + act.slice(0, 200));
  await pg.click("#console-activity .console-body tbody button >> nth=0");
  await pg.waitForSelector("#console-activity .console-detail >> text=The CloudTrail record");
  await pg.selectOption("#console-activity select[aria-label=Show]", "changes"); await done("activity");
  if (!/UpdateAssumeRolePolicy/.test(await pg.textContent("#console-activity .console-body"))) fail("activity: changes only");
  // DNS: a zone is its own view; Back to zones returns to the list
  await pg.click("#tab-dns"); await pg.click("#console-dns .dns-list button:has-text('example.com.')");
  await pg.waitForSelector("#console-dns .dns-zone:not([hidden]) >> text=www.example.com");
  if (await pg.isVisible("#console-dns .dns-list") || await pg.isVisible("#console-stacks") || !/^\/dns\/example\.com\//.test(new URL(pg.url()).pathname)) fail("the zone view shows the zone list or the stacks, or has no address: " + pg.url());
  await pg.click("#console-dns a.back-link");
  await pg.waitForSelector("#console-dns .dns-list:not([hidden])");
  // DNS changes: create a zone, add an A record, change it, delete it; each a plan first, then Approve
  await pg.fill("#console-dns input[aria-label='Domain for the new zone']", "new.example.org");
  await pg.click("#console-dns .dns-form button:has-text('Show the plan')");
  await pg.waitForSelector("#console-dns .plan-card >> text=Create the public hosted zone new.example.org");
  if (!/\$0\.50 a month/.test(await pg.textContent("#console-dns .plan-card"))) fail("zone plan has no cost");
  await pg.click("#console-dns .plan-card button.approve");
  await pg.waitForFunction(() => { const d = document.querySelector("#console-dns .console-detail"); return d && /^new\.example\.org\./.test((d.querySelector("h3") || {}).textContent || "") && /Name servers \(give these/.test(d.textContent); }, null, { timeout: 15000 });
  await pg.fill("#console-dns input[aria-label='Record name']", "app");
  await pg.selectOption("#console-dns select[aria-label='Record type']", "A");
  await pg.fill("#console-dns textarea[aria-label='Values']", "192.0.2.10");
  await pg.click("#console-dns .console-detail button:has-text('Show the plan')");
  await pg.waitForSelector("#console-dns .console-detail .plan-card >> text=Add A app.new.example.org.");
  await pg.click("#console-dns .console-detail .plan-card button.approve");
  await pg.waitForFunction(() => /app\.new\.example\.org\.\s*A\s*300\s*192\.0\.2\.10/.test(((document.querySelector("#console-dns .console-detail table") || {}).textContent || "").replace(/\s+/g, " ")), null, { timeout: 15000 });
  await pg.fill("#console-dns textarea[aria-label='Values']", "192.0.2.11");
  await pg.fill("#console-dns input[aria-label='Record name']", "app");
  await pg.click("#console-dns .console-detail button:has-text('Show the plan')");
  await pg.waitForSelector("#console-dns .console-detail .plan-card >> text=Change A app.new.example.org.");
  await pg.click("#console-dns .console-detail .plan-card button.approve");
  await pg.waitForFunction(() => /192\.0\.2\.11/.test(((document.querySelector("#console-dns .console-detail table") || {}).textContent || "")), null, { timeout: 15000 });
  await pg.click("#console-dns .console-detail tr:has-text('app.new.example.org.') button:has-text('Delete')");
  await pg.click("#console-dns .console-detail .plan-card button.approve");
  await pg.waitForFunction(() => !/app\.new\.example\.org/.test(((document.querySelector("#console-dns .console-detail table") || {}).textContent || "")), null, { timeout: 15000 });
  // a region with no stacks says so
  await pg.click("#tab-stacks");
  await pg.selectOption("#console-stacks .console-controls select[aria-label=Region]", "us-east-1"); await done("stacks");
  if (!/sws-aws-platform/.test(await pg.textContent("#console-stacks .console-body"))) fail("the platform stack in us-east-1");
  // Firehose in v3.1: See Firehose delivery streams; the stream opens its files in the S3 browser.
  await pg.click("#tab-lambda"); await pg.click("#console-lambda .console-controls button");
  await pg.click("#console-lambda button:has-text('demo-cloudfront-logs')");
  await pg.click("#console-lambda button:has-text('Open its files in the S3 browser')");
  await pg.waitForSelector("#s3-list >> text=2026/");
  // Feedback: the message and chosen parts, read here and shown before anything is sent; the account ID masked
  await pg.click("#tab-feedback"); await pg.fill("#fb-msg", "Please chart the costs.");
  for (const p of ["lambda", "cloudfront", "stacks"]) await pg.check("#fb-part-" + p);
  await pg.click("text=Prepare: read the parts");
  await pg.waitForFunction(() => /exactly what will be shared/.test(document.querySelector("#feedback .status").textContent), null, { timeout: 15000 });
  const pv = await pg.textContent("#feedback .fb-preview");
  if (!/Please chart the costs/.test(pv) || !/demo-handler/.test(pv) || !/EDEMOTWIN00001/.test(pv) || !/demo-site/.test(pv)) fail("feedback preview: " + pv.slice(0, 300));
  if (/111122223333/.test(pv) || !/\*{8}3333/.test(pv)) fail("feedback did not mask the account ID");
  // Sent to the feedback agent: sealed in the page (Chromium's WebCrypto and IndexedDB, under the page's CSP), one POST
  // to the lane path only; the lane is answered here, so nothing reaches dev.send.sgraph.ai.
  const lanePosts = [];
  await pg.route("https://dev.send.sgraph.ai/**", (r) => { lanePosts.push({ url: r.request().url(), body: r.request().postData(), headers: r.request().headers() }); r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "{}" }); });
  await pg.click("#feedback button:has-text('Send to the feedback agent')");
  await pg.waitForFunction(() => /Sent, sealed to feedback\.c/.test(document.querySelector("#feedback .status").textContent), null, { timeout: 15000 });
  if (lanePosts.length !== 1 || !/\/api\/vault\/append\/write\/f9jclgn6$/.test(lanePosts[0].url)) fail("lane: " + JSON.stringify(lanePosts.map((x) => x.url)));
  const lb = JSON.parse(lanePosts[0].body);
  if (Object.keys(lb).join() !== "append_token,payload" || /chart the costs/.test(lanePosts[0].body) || lanePosts[0].headers.cookie) fail("lane body not sealed or not bare");
  outside.splice(0, outside.length, ...outside.filter((h) => h !== "dev.send.sgraph.ai"));
  // Before the apply (template v2.2): the Firehose stream opens its files in the S3 browser.
  await pg.goto(`http://localhost:${srv.address().port}/?twin&roles=v2.2`);
  await pg.waitForSelector("#step1-done:not([hidden])");
  await pg.click("#tab-lambda"); await pg.click("#console-lambda .console-controls button");
  await pg.click("#console-lambda button:has-text('demo-cloudfront-logs')");
  await pg.click("#console-lambda button:has-text('Open its files in the S3 browser')");
  await pg.waitForSelector("#s3-list >> text=2026/");
  // Models: waits for its two roles (proposed to iam.aws.a), says so, and calls nothing
  await pg.click("#tab-models"); await pg.click("#console-models .console-controls button");
  await pg.waitForSelector("#console-models .console-body >> text=Not yet: Models needs two roles");
  // A Google account that holds read-dns but not read-stacks (Dinis, 5 Dec 2026): STS refuses sws-aws-platform-read-stacks,
  // the Stacks page says so, and the DNS page reads the zones with its own role and never asks for the stacks role.
  const ctx2 = await br.newContext({ viewport: { width: 1200, height: 900 } }), pg2 = await ctx2.newPage();
  pg2.on("pageerror", (e) => errors.push(e.message));
  pg2.on("request", (r) => { const h = new URL(r.url()).hostname; if (h !== "localhost") outside.push(h); });
  await pg2.goto(`http://localhost:${srv.address().port}/?twin`);
  await pg2.waitForSelector("#step1-done:not([hidden])");
  await pg2.evaluate(() => {
    const real = window.AwsTwin.handle;
    window.AwsTwin.handle = function (url, init) {
      const body = String((init && init.body) || "");
      if (/sts\.amazonaws\.com/.test(url) && /AssumeRoleWithWebIdentity/.test(body) && /role%2Fsws-aws-platform-read-stacks(&|$)/.test(body)) {
        window.__stacksRefused = (window.__stacksRefused || 0) + 1;
        return Promise.resolve(new Response("<ErrorResponse><Error><Code>AccessDenied</Code><Message>Not authorized to perform sts:AssumeRoleWithWebIdentity</Message></Error></ErrorResponse>", { status: 403, headers: { "content-type": "text/xml" } }));
      }
      return real.apply(this, arguments);
    };
  });
  await pg2.click("#tab-stacks");
  await pg2.waitForFunction(() => /\bok\b/.test(document.querySelector("#console-stacks .status").className), null, { timeout: 20000 });
  if (!(await pg2.evaluate(() => window.__stacksRefused))) fail("refused stacks: read-stacks was never asked for");
  const refused = await pg2.textContent("#console-stacks .console-body p.small.refused");
  if (!/^Stacks: refused for this Google account \(.*(AccessDenied|Not authorized)/.test(refused)) fail("refused note: " + refused);
  const st2 = await pg2.textContent("#console-stacks .status");
  if (!/^Stacks refused\.$/.test(st2)) fail("refused stacks status: " + st2);
  if (await pg2.$("#console-stacks .console-body > .s3-wrap")) fail("a stacks table shown although refused");
  await pg2.evaluate(() => { window.__stacksRefused = 0; });
  await pg2.click("#tab-dns");
  await pg2.waitForFunction(() => /\bok\b/.test(document.querySelector("#console-dns .status").className), null, { timeout: 20000 });
  if (/refused/i.test(await pg2.textContent("#console-dns"))) fail("the DNS page says something about stacks being refused");
  await pg2.click("#console-dns .dns-list button:has-text('example.com.')");
  await pg2.waitForFunction(() => /www\.example\.com/.test((document.querySelector("#console-dns .console-detail") || {}).textContent || ""));
  if (await pg2.evaluate(() => window.__stacksRefused)) fail("the DNS page asked for the stacks role");
  await ctx2.close();
  if (errors.length) fail("page errors: " + errors.join(" | "));
  if (outside.length) fail("the twin reached outside the page: " + [...new Set(outside)].join(", "));
  console.log("OK (consoles: costs, stacks, DNS (a zone as its own view, Back to zones), IAM roles, Lambda with runs and Firehose, CloudFront, Activity, Models waiting for its roles, DNS zones when stacks are refused (the DNS page never asks for the stacks role), Feedback sealed to its lane; details open; nothing left the page)");
  await br.close(); srv.close();
})().catch((e) => { console.error("FAIL", e.message); process.exit(1); });
