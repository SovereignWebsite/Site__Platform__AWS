// End to end in Chromium, with Google and AWS stubbed: sign in, add an account, download the
// template, read, show the plan, approve, and check the UpdateAssumeRolePolicy body.
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..", "site");
const srv = http.createServer((q, s) => {
  let p = path.join(root, decodeURIComponent(q.url.split("?")[0]));
  if (p.endsWith("/")) p += "index.html";
  if (!fs.existsSync(p)) { s.writeHead(404, { "content-type": "text/html" }); return s.end(fs.readFileSync(path.join(root, "404.html"))); } // as GitHub Pages
  let b = fs.readFileSync(p);
  if (p.endsWith("config.js")) b = Buffer.from(String(b).replace(/googleClientId: "[^"]*"/, 'googleClientId: "123-abc.apps.googleusercontent.com"'));
  s.writeHead(200, { "content-type": { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".yaml": "text/yaml" }[path.extname(p)] || "text/plain" });
  s.end(b);
}).listen(0);
const port = srv.address().port;
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = b64({ alg: "none" }) + "." + b64({ sub: "111222333444555", email: "owner@example.com", exp: Math.floor(Date.now() / 1000) + 3600 }) + ".x";
const K = "token.actions.githubusercontent.com:sub";
let policy = { Version: "2012-10-17", Statement: [{ Effect: "Allow", Principal: { Federated: "arn:aws:iam::000000000000:oidc-provider/token.actions.githubusercontent.com" }, Action: "sts:AssumeRoleWithWebIdentity",
  Condition: { StringEquals: { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" }, "ForAnyValue:StringEquals": { [K]: ["repo:SovereignWebsite@358722364/SovereignWebsite__Factory@1464324035:environment:apply"] } } }] };
const calls = [], sessions = []; let stsDenied = 0, csNext = false; let flips = 0, csDetails = "<Details><member><Target><Attribute>Properties</Attribute><Name>Policies</Name></Target></member></Details>"; let zipServed = 0;
const gz = fs.readFileSync(path.join(__dirname, "fixtures/trail.json.gz")), zipf = fs.readFileSync(path.join(__dirname, "fixtures/plain.zip"));
const flip = (p) => { const q = JSON.parse(JSON.stringify(p)); if (flips++ % 2) { const c = q.Statement[0].Condition; q.Statement[0].Condition = Object.fromEntries(Object.entries(c).reverse()); q.Statement[0] = Object.fromEntries(Object.entries(q.Statement[0]).reverse()); } return q; };
(async () => {
  const br = await chromium.launch(); const pg = await br.newPage({ acceptDownloads: true });
  const errors = []; pg.on("pageerror", (e) => errors.push(e.message)); pg.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  // A reload at a view's path (/accounts/) is answered by 404.html, as on GitHub Pages, which sends it on to the page:
  // the browser logs that 404 as a failed load. Exactly those are expected.
  let pages404 = 0; pg.on("response", (r) => { if (r.status() === 404 && r.request().resourceType() === "document") pages404++; });
  await pg.route("https://accounts.google.com/gsi/client", (r) => r.fulfill({ contentType: "text/javascript", body:
    `window.google={accounts:{id:{initialize:function(o){window.__cb=o.callback},renderButton:function(e){var b=document.createElement('button');b.id='g';b.textContent='Google';b.onclick=function(){__cb({credential:${JSON.stringify(jwt)}})};e.appendChild(b)},disableAutoSelect:function(){window.__noAuto=(window.__noAuto||0)+1},prompt:function(){window.__prompts=(window.__prompts||0)+1}}}};` }));
  await pg.route("https://sts.amazonaws.com/", async (r) => {
    const body = new URLSearchParams(r.request().postData()); calls.push("sts:" + body.get("Action") + ":" + (body.get("RoleArn") || ""));
    // An account still on template v2.2 (before Dinis applies v3.1): v3.1's roles do not exist, so STS refuses them
    // and the page falls back to v2.2's read and change roles. Sessions as the page names them.
    if (body.get("Action") === "AssumeRoleWithWebIdentity") {
      sessions.push(body.get("RoleSessionName") + " " + body.get("DurationSeconds") + " " + (body.get("RoleArn") || "").split("/").pop());
      if (!/:role\/sws-aws-platform-(read|change)$/.test(body.get("RoleArn") || "")) return stsDenied++, r.fulfill({ status: 403, contentType: "text/xml", headers: { "access-control-allow-origin": "*" }, body: "<ErrorResponse><Error><Code>AccessDenied</Code><Message>Not authorized to perform sts:AssumeRoleWithWebIdentity</Message></Error></ErrorResponse>" });
    }
    const xml = body.get("Action") === "AssumeRoleWithWebIdentity"
      ? `<R><Credentials><AccessKeyId>ASIATEST</AccessKeyId><SecretAccessKey>s</SecretAccessKey><SessionToken>t</SessionToken><Expiration>${new Date(Date.now() + 3600e3).toISOString()}</Expiration></Credentials></R>`
      : `<R><Arn>arn:aws:sts::000000000000:assumed-role/sws-aws-platform-read/sws-aws-platform</Arn></R>`;
    if (body.get("Action") !== "AssumeRoleWithWebIdentity" && !r.request().headers()["authorization"]) return r.fulfill({ status: 403, body: "<E><Code>Unsigned</Code></E>" });
    r.fulfill({ contentType: "text/xml", headers: { "access-control-allow-origin": "*" }, body: xml });
  });
  await pg.route("https://ce.us-east-1.amazonaws.com/", (r) => r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ ResultsByTime: [{ Total: { UnblendedCost: { Amount: "12.3456", Unit: "USD" } } }] }) }));
  await pg.route("https://iam.amazonaws.com/", (r) => {
    const body = new URLSearchParams(r.request().postData()); calls.push("iam:" + body.get("Action"));
    // Like IAM: a list of one is stored (and read back) as the bare value.
    const collapse = (v) => Array.isArray(v) ? (v.length === 1 ? collapse(v[0]) : v.map(collapse)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, collapse(x)])) : v;
    if (body.get("Action") === "UpdateAssumeRolePolicy") { policy = JSON.parse(body.get("PolicyDocument")); policy.Statement.forEach((st) => { st.Condition = collapse(st.Condition); }); return r.fulfill({ contentType: "text/xml", headers: { "access-control-allow-origin": "*" }, body: "<R/>" }); }
    r.fulfill({ contentType: "text/xml", headers: { "access-control-allow-origin": "*" }, body: `<R><AssumeRolePolicyDocument>${encodeURIComponent(JSON.stringify(flip(policy)))}</AssumeRolePolicyDocument></R>` });
  });
  // Cloud Control, S3 and CloudFormation stubs (S3 browser and the stack plan).
  let cors = false; const seen = {};
  const ok = (r, body, type) => r.fulfill({ contentType: type || "application/json", headers: { "access-control-allow-origin": "*" }, body });
  await pg.route(/https:\/\/cloudcontrolapi\.[a-z0-9-]+\.amazonaws\.com\//, (r) => {
    const t = r.request().headers()["x-amz-target"]; const q = JSON.parse(r.request().postData()); const host = new URL(r.request().url()).host; calls.push("cc:" + t.split(".")[1] + "@" + host.split(".")[1]);
    // Like the real Cloud Control: a change to an eu-west-2 bucket sent to us-east-1 fails with S3's 301.
    if (t.endsWith("UpdateResource") && !host.includes("eu-west-2")) return ok(r, JSON.stringify({ ProgressEvent: { RequestToken: "bad", OperationStatus: "FAILED", StatusMessage: "301 PermanentRedirect" } }));
    if (t.endsWith("GetResourceRequestStatus") && q.RequestToken === "bad") return ok(r, JSON.stringify({ ProgressEvent: { OperationStatus: "FAILED", StatusMessage: "The bucket you are attempting to access must be addressed using the specified endpoint." } }));
    if (!r.request().headers()["authorization"]) return r.fulfill({ status: 403, body: "{}" });
    if (t.endsWith("ListResources")) return ok(r, JSON.stringify({ ResourceDescriptions: [{ Identifier: "my-bucket" }] }));
    if (t.endsWith("GetResource")) return ok(r, JSON.stringify({ ResourceDescription: { Identifier: q.Identifier, Properties: JSON.stringify(Object.assign({ BucketName: "my-bucket", RegionalDomainName: "my-bucket.s3.eu-west-2.amazonaws.com" }, cors ? { CorsConfiguration: { CorsRules: [{ Id: "sws-aws-platform", AllowedOrigins: [`http://localhost:${port}`], AllowedMethods: ["GET", "HEAD"] }] } } : {})) } }));
    if (t.endsWith("UpdateResource")) { seen.patch = JSON.parse(q.PatchDocument); return ok(r, JSON.stringify({ ProgressEvent: { RequestToken: "tok", OperationStatus: "IN_PROGRESS" } })); }
    if (t.endsWith("GetResourceRequestStatus")) { cors = true; return ok(r, JSON.stringify({ ProgressEvent: { OperationStatus: "SUCCESS" } })); }
  });
  await pg.route(/https:\/\/my-bucket\.s3\.eu-west-2\.amazonaws\.com\/.*/, (r) => {
    const h = r.request().headers(); calls.push("s3:" + new URL(r.request().url()).pathname);
    if (!h["authorization"] || !h["x-amz-content-sha256"] || !h["authorization"].includes("/eu-west-2/s3/")) return r.fulfill({ status: 403, body: "<Error><Code>BadSig</Code></Error>" });
    const u = new URL(r.request().url());
    if (u.pathname === "/") return ok(r, `<ListBucketResult><CommonPrefixes><Prefix>logs/</Prefix></CommonPrefixes><Contents><Key>data.json</Key><Size>27</Size><LastModified>2026-11-23T00:00:00.000Z</LastModified></Contents><Contents><Key>trail.json.gz</Key><Size>${gz.length}</Size></Contents><Contents><Key>stack.yaml</Key><Size>3000</Size></Contents><Contents><Key>pkg.zip</Key><Size>${zipf.length}</Size></Contents></ListBucketResult>`, "application/xml");
    if (u.pathname === "/stack.yaml") return r.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "application/octet-stream" }, body: fs.readFileSync(path.join(__dirname, "../site/cloudformation/bootstrap.yaml")) });
    if (u.pathname === "/trail.json.gz") return r.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "application/x-gzip" }, body: gz });
    if (u.pathname === "/pkg.zip") {
      const m = /bytes=(\d+)-(\d+)/.exec(h["range"] || "");
      if (!m) { zipServed += zipf.length; return r.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "application/zip" }, body: zipf }); }
      if (!h["authorization"].includes("range;")) return r.fulfill({ status: 403, body: "<Error><Code>RangeNotSigned</Code></Error>" });
      const part = zipf.subarray(+m[1], +m[2] + 1); zipServed += part.length;
      return r.fulfill({ status: 206, headers: { "access-control-allow-origin": "*", "content-type": "application/zip" }, body: part });
    }
    if (u.pathname === "/data.json") return ok(r, '{"b":[1,2],"a":{"x":"<img src=x onerror=alert(1)>"}}', "application/json");
    r.fulfill({ status: 404, body: "<Error><Code>NoSuchKey</Code></Error>" });
  });
  await pg.route("https://cloudformation.us-east-1.amazonaws.com/", (r) => {
    const b = new URLSearchParams(r.request().postData()); const A = b.get("Action"); calls.push("cfn:" + A);
    const x = (body) => ok(r, body, "text/xml");
    if (A === "GetTemplate") return x("<R><TemplateBody>AWSTemplateFormatVersion: &quot;2010-09-09&quot;\nold: v1</TemplateBody></R>");
    if (A === "CreateChangeSet") { seen.cs = Object.fromEntries(b); return x("<R><Id>cs</Id></R>"); }
    if (A === "DescribeChangeSet") return x("<R><Status>CREATE_COMPLETE</Status><Changes><member><ResourceChange><Action>Modify</Action><LogicalResourceId>PlatformRead</LogicalResourceId><ResourceType>AWS::IAM::Role</ResourceType><Replacement>False</Replacement>" + csDetails + "</ResourceChange></member></Changes>" + (csNext ? "<NextToken>page-2</NextToken>" : "") + "</R>");
    if (A === "ExecuteChangeSet" || A === "DeleteChangeSet") return x("<R/>");
    if (A === "DescribeStacks") return x("<R><StackStatus>UPDATE_COMPLETE</StackStatus></R>");
  });
  await pg.goto(`http://localhost:${port}/`);
  await pg.waitForFunction(() => window.__prompts === 1); // no session: Google is asked to sign in without a click
  await pg.click("#g");
  await pg.waitForSelector("#step1-done:not([hidden])");
  if (await pg.isVisible("#google-button")) throw new Error("button still shown when signed in");
  // A new user, no account yet: first steps shown on Accounts; every other tab says why it is empty, no empty picker.
  if (await pg.isHidden("#first-steps")) throw new Error("first steps not shown to a user with no account");
  await pg.click("#tab-s3");
  if (await pg.isHidden("#step4 .needs-account") || await pg.isVisible("#s3-list-buckets")) throw new Error("S3 tab with no account");
  await pg.click("#tab-costs");
  if (await pg.isHidden("#console-costs .needs-account") || await pg.isVisible("#console-costs .console-controls")) throw new Error("Costs tab with no account");
  await pg.click("#console-costs .needs-account button:has-text('Add your AWS account')");
  if ((await pg.getAttribute("#tab-accounts", "aria-current")) !== "page") throw new Error("Add your AWS account did not open Accounts");
  await pg.fill("#acct-label", "Main"); await pg.fill("#acct-id", "000000000000"); await pg.click("#add-account button");
  if (await pg.isVisible("#first-steps") || await pg.isVisible("#step4 .needs-account")) throw new Error("first steps still shown with an account");
  const [dl] = await Promise.all([pg.waitForEvent("download"), pg.click("text=1. Download this account's template")]);
  const tpl = fs.readFileSync(await dl.path(), "utf8");
  if (!tpl.includes('Default: "111222333444555"') || !tpl.includes('Default: "123-abc.apps.googleusercontent.com"')) throw new Error("template defaults missing: " + tpl.slice(0, 600));
  await pg.click("text=Read this account");
  await pg.waitForSelector("text=Cost this month so far", { timeout: 5000 }).catch(async () => { const d = new Date(); if (d.getUTCDate() !== 1) throw new Error("read: " + await pg.textContent("#accounts")); });
  // The vault: a refresh keeps the session and the account; nothing readable is stored.
  const beforeReload = sessions.length;
  await pg.reload();
  await pg.waitForSelector("#restored:not([hidden])", { state: "attached", timeout: 5000 }); // in the account menu
  await pg.waitForTimeout(300); if (await pg.evaluate(() => window.__prompts)) throw new Error("prompted although the session was restored");
  if (!(await pg.textContent("#accounts")).includes("Main")) throw new Error("account not restored");
  const stored = await pg.evaluate(() => new Promise((res) => { const r = indexedDB.open("sws-sealed-store"); r.onsuccess = () => { const t = r.result.transaction("kv").objectStore("kv"); const all = {}; const c = t.openCursor(); c.onsuccess = () => { const cur = c.result; if (!cur) { const dk = all["device-key"]; res({ keys: Object.keys(all), extractable: dk.privateKey.extractable, text: JSON.stringify(Object.fromEntries(Object.entries(all).filter(([k]) => k !== "device-key").map(([k, v]) => [k, Array.from(new Uint8Array(v.ct))]))) }); return; } all[cur.key] = cur.value; cur.continue(); }; }; }));
  if (stored.extractable !== false) throw new Error("device private key is extractable");
  const ctBytes = JSON.parse(stored.text); const asText = Object.values(ctBytes).map((a) => Buffer.from(a).toString("latin1")).join("");
  if (asText.includes("ASIATEST") || asText.includes(jwt.split(".")[1]) || asText.includes("000000000000")) throw new Error("plaintext in the sealed store");
  const ls = await pg.evaluate(() => JSON.stringify(localStorage)); if (ls.includes("000000000000")) throw new Error("account in localStorage");
  await pg.click("#tab-plans");
  // A token restored from the sealed store gets look roles only (security.aws.a): the plans cannot even be checked
  // with the change role, and Show the plan refuses, until a fresh sign-in.
  await pg.waitForFunction(() => [...document.querySelectorAll("#plans .badge")].filter((b) => b.textContent === "Not possible yet").length === 3);
  await pg.click('li[data-plan="2026-11-22__iac-dns-trust"] button:has-text("Show the plan")');
  await pg.waitForSelector('li[data-plan="2026-11-22__iac-dns-trust"] .status.bad >> text=needs a fresh Google sign-in');
  if (sessions.slice(beforeReload).some((x) => /sws-aws-platform-change$/.test(x))) throw new Error("a change role was got with a restored token: " + sessions.slice(beforeReload).join(" | "));
  if ((await pg.evaluate(() => window.__prompts)) !== 1) throw new Error("Google was not asked for a fresh sign-in on the press");
  if ((await pg.evaluate(() => window.__noAuto)) !== 1) throw new Error("auto-select was not turned off before asking for the fresh sign-in");
  await pg.evaluate((t) => window.__cb({ credential: t }), jwt);
  // Badges: every plan checks AWS; all three are waiting at first.
  // (the last-step plan cannot run yet: removing the Factory subject would leave none)
  await pg.waitForFunction(() => { const t = [...document.querySelectorAll("#plans .badge")].map((b) => b.textContent); return t.filter((x) => x === "Waiting for you").length === 2 && t.includes("Not possible yet"); });
  // The checks read with v2.2's change role, but never keep it: only a plan step holds a change role (Dinis, 1 Dec).
  await pg.waitForTimeout(300);
  const heldAfterChecks = await pg.evaluate(() => Platform.held().filter((c) => /change/.test(c.role)).map((c) => c.key));
  if (heldAfterChecks.length) throw new Error("change role kept after the plan checks: " + heldAfterChecks.join(", "));
  if (!(await pg.evaluate(() => Platform.assume(Platform.accounts()[0], "dns-edit-records").then(() => "got", (e) => e.message))).includes("held only for a plan step")) throw new Error("a change role was got without a plan");
  await pg.click('li[data-plan="2026-11-22__iac-dns-trust"] button:has-text("Show the plan")');
  await pg.click('li[data-plan="2026-11-22__iac-dns-trust"] button.approve');
  await pg.waitForSelector("text=Applied and checked");
  // Applied: it re-checks, turns Done and moves to the history.
  await pg.waitForSelector('#plans-done li[data-plan="2026-11-22__iac-dns-trust"] .badge.ok', { state: "attached" });
  if (await pg.$eval("#plans-done-count", (e) => e.textContent) !== "1" || await pg.isHidden("#plans-history")) throw new Error("history");
  await pg.waitForSelector('li[data-plan="2026-11-23__iac-dns-trust-remove-factory"] .badge.warn');
  await pg.click('li[data-plan="2026-11-23__iac-dns-trust-remove-factory"] button:has-text("Show the plan")');
  await pg.waitForSelector('li[data-plan="2026-11-23__iac-dns-trust-remove-factory"] pre.diff');
  if (process.argv[3]) await pg.locator('li[data-plan="2026-11-23__iac-dns-trust-remove-factory"]').screenshot({ path: process.argv[3] });
  if ((await pg.locator("pre.diff span.add").count()) === 0) throw new Error("no diff view");
  const subs = policy.Statement[0].Condition["ForAnyValue:StringEquals"][K];
  if (subs.length !== 2 || !subs[0].includes("SovereignWebsite__IaC")) throw new Error("policy " + JSON.stringify(subs));
  // Step 5: remove the Factory subject; checked by reading the role back.
  await pg.click('li[data-plan="2026-11-23__iac-dns-trust-remove-factory"] button.approve');
  await pg.waitForSelector("text=no longer trusts");
  await pg.waitForSelector('#plans-done li[data-plan="2026-11-23__iac-dns-trust-remove-factory"]', { state: "attached" });
  // R-003: change-role credentials are used but never sealed
  await pg.waitForTimeout(300);
  const sealed = await pg.evaluate(() => SealedStore.open("session").then((x) => Object.keys((x && x.creds) || {})));
  // Only look roles are sealed: never a plan's session, a change role or a look-sensitive one.
  if (sealed.some((k) => /plan-|change|dns-|s3-set-cors|read-(s3-objects|lambda|cloudfront|activity|logs|firehose)/.test(k)) || !sealed.some((k) => /\/read-(billing|stacks|dns|iam|s3-list|metrics)$/.test(k))) throw new Error("sealed creds " + JSON.stringify(sealed));
  // The plan ran as v2.2's change role (the fallback), in a session named for the plan, for 900 s.
  if (!sessions.some((x) => /^plan-[0-9a-f]{6}-s1 900 sws-aws-platform-change$/.test(x))) throw new Error("plan session " + sessions.join(" | "));
  if (!sessions.some((x) => /^sws-aws-platform 3600 sws-aws-platform-read$/.test(x)) || sessions.some((x) => / (?!900|3600)\d+ /.test(x))) throw new Error("read sessions " + sessions.join(" | "));
  const left = policy.Statement[0].Condition["ForAnyValue:StringEquals"][K];
  if (typeof left !== "string" || !left.includes("SovereignWebsite__IaC")) throw new Error("after removal " + JSON.stringify(left));
  // The stack plan: diff, change set, execute.
  await pg.click('li[data-plan="2026-11-23__platform-template-v2"] button:has-text("Show the plan")');
  await pg.click("text=1. Approve: ask AWS what this will change");
  await pg.waitForSelector("text=Modify PlatformRead (AWS::IAM::Role)");
  if (seen.cs["Capabilities.member.1"] !== "CAPABILITY_NAMED_IAM" || seen.cs["Parameters.member.2.UsePreviousValue"] !== "true" || !seen.cs.TemplateBody.includes("s3-browse")) throw new Error("change set request " + JSON.stringify(seen.cs).slice(0, 300));
  // The narrower refusal (security.aws.a, 2b.3): a change set that changes a v2.2 role's policies is never offered.
  await pg.waitForSelector("text=PlatformRead (AWS::IAM::Role): changes Policies");
  await pg.waitForSelector("text=Refused: this page does not execute a change set");
  if (await pg.$("text=2. Approve: execute the change set")) throw new Error("a refused change set was offered");
  if (calls.includes("cfn:ExecuteChangeSet") || !calls.includes("cfn:DeleteChangeSet")) throw new Error("refused change set: " + calls.join(" "));
  // A change set longer than one answer is refused, never judged in part (security.aws.a), even if its first page is clean.
  csDetails = "<Details><member><Target><Attribute>Properties</Attribute><Name>Description</Name></Target></member></Details>"; csNext = true;
  await pg.click('li[data-plan="2026-11-23__platform-template-v2"] button:has-text("Show the plan")');
  await pg.click("text=1. Approve: ask AWS what this will change");
  await pg.waitForSelector("text=more changes than one answer holds");
  if (await pg.$("text=2. Approve: execute the change set")) throw new Error("a paged change set was offered");
  csNext = false;
  // One that only changes a role's description is offered and runs, step 2 in its own session.
  await pg.click('li[data-plan="2026-11-23__platform-template-v2"] button:has-text("Show the plan")');
  await pg.click("text=1. Approve: ask AWS what this will change");
  await pg.click("text=2. Approve: execute the change set");
  await pg.waitForSelector("text=Applied and checked: sws-aws-platform is UPDATE_COMPLETE.");
  if (!sessions.some((x) => /^plan-[0-9a-f]{6}-s2 900 sws-aws-platform-change$/.test(x))) throw new Error("step 2 session " + sessions.join(" | "));
  await pg.waitForSelector("text=dropped from this page (valid at AWS until");
  // Live AWS: the consoles for services not yet checked from a browser say so and offer the twin; nothing is asked.
  for (const t of ["lambda", "cloudfront"]) {
    await pg.click("#tab-" + t); await pg.click("#console-" + t + " .console-controls button");
    await pg.waitForSelector("#console-" + t + " .twin-only >> text=not read from live AWS yet");
  }
  if (calls.some((c) => /lambda|cloudfront|firehose|logs:/.test(c))) throw new Error("a twin-only service was called live: " + calls.join(" "));
  // The browser check: Lambda answers, Route 53 answers "access denied" (still an answer), the others are blocked.
  const acao = { "access-control-allow-origin": "*" }, probed = [];
  await pg.route(/https:\/\/lambda\.[a-z0-9-]+\.amazonaws\.com\//, (r) => { probed.push("lambda " + r.request().method()); r.fulfill({ contentType: "application/json", headers: acao, body: JSON.stringify({ Functions: [] }) }); });
  await pg.route("https://route53.amazonaws.com/**", (r) => { probed.push("route53 " + r.request().method()); r.fulfill({ status: 403, contentType: "text/xml", headers: acao, body: "<ErrorResponse><Error><Code>AccessDenied</Code><Message>not authorized</Message></Error></ErrorResponse>" }); });
  for (const h of [/https:\/\/firehose\.[a-z0-9-]+\.amazonaws\.com\//, /https:\/\/logs\.[a-z0-9-]+\.amazonaws\.com\//, "https://cloudfront.amazonaws.com/**", /https:\/\/cloudtrail\.[a-z0-9-]+\.amazonaws\.com\//]) await pg.route(h, (r) => { probed.push(String(h) + " " + r.request().method()); r.abort("failed"); });
  const errsBefore = errors.length;
  await pg.click("#tab-cloudfront");
  await pg.click("#console-cloudfront button:has-text('Check now')");
  await pg.waitForFunction(() => document.querySelectorAll("#console-cloudfront .twin-only tbody tr").length === 6 && !/checking/.test(document.querySelector("#console-cloudfront .twin-only tbody").textContent));
  const res = await pg.$$eval("#console-cloudfront .twin-only tbody tr", (rs) => Object.fromEntries(rs.map((r) => [r.cells[0].textContent, r.cells[1].textContent])));
  if (res.Lambda !== "yes" || res["Route 53"] !== "yes" || res.CloudFront !== "no" || res.Firehose !== "no" || res["CloudWatch Logs"] !== "no" || res.CloudTrail !== "no") throw new Error("browser check " + JSON.stringify(res));
  if (probed.some((p) => !/ GET$| POST$/.test(p))) throw new Error("the check made a write-like call: " + probed.join(", "));
  const kept = await pg.evaluate(() => JSON.parse(localStorage.getItem("sws-aws-cors")));
  if (!kept.lambda.answers || kept.cloudfront.answers) throw new Error("check not kept " + JSON.stringify(kept));
  // Lambda still needs Firehose and Logs, so its tab stays in the twin; nothing else was asked of AWS meanwhile.
  await pg.click("#tab-lambda"); await pg.click("#console-lambda .console-controls button");
  await pg.waitForSelector("#console-lambda .twin-only");
  // The blocked and refused probes log "Failed to load resource" in the console, as a real browser does: expected here.
  const probeErrs = errors.splice(errsBefore).filter((m) => !/^Failed to load resource/.test(m));
  if (probeErrs.length) throw new Error("page errors during the check: " + probeErrs.join(" | "));
  // The S3 browser: list buckets, add the CORS rule on Approve, list, open JSON formatted (and never run it).
  await pg.click("#tab-s3");
  await pg.click("#s3-list-buckets");
  await pg.click("#s3-buckets button:has-text('my-bucket')");
  await pg.click("text=Approve and add the rule to my-bucket");
  await pg.waitForSelector("#s3-list >> text=data.json");
  if (JSON.stringify(seen.patch) !== JSON.stringify([{ op: "add", path: "/CorsConfiguration", value: { CorsRules: [{ Id: "sws-aws-platform", AllowedOrigins: [`http://localhost:${port}`], AllowedMethods: ["GET", "HEAD"], AllowedHeaders: ["*"], ExposedHeaders: ["ETag", "Content-Type", "Content-Length", "Last-Modified"], MaxAge: 3000 }] } }])) throw new Error("patch " + JSON.stringify(seen.patch));
  await pg.click("#s3-list >> text=data.json");
  await pg.waitForSelector("pre.json .j-key");
  const shown = await pg.textContent("pre.json");
  if (!shown.includes('"b": [\n    1,\n    2\n  ]') || await pg.$("#s3-file img")) throw new Error("json view " + shown);
  // YAML: colour coded.
  await pg.click("#s3-list >> text=stack.yaml");
  await pg.waitForSelector("#s3-file pre.code.lang-yaml .t-key");

  // json.gz: unzipped in the browser and shown formatted.
  await pg.click("#s3-list >> text=trail.json.gz");
  await pg.waitForSelector("#s3-file pre.json >> text=GetObject");
  // A zip: listed and one file opened by byte ranges, without downloading the zip.
  await pg.click("#s3-list >> text=pkg.zip");
  await pg.waitForSelector("#s3-file >> text=folder/data.json");
  await pg.click("#s3-file button:has-text('folder/data.json')");
  await pg.waitForSelector('#s3-file .viewer pre.json .j-key');
  if (zipServed > 100000) throw new Error("zip: served " + zipServed + " of " + zipf.length + " bytes");
  await pg.click("#s3-list >> text=logs/");
  await pg.waitForSelector(".crumbs >> text=logs");
  // Screenshot mode: email, Google ID, account IDs and costs hidden everywhere; off restores them.
  // Screenshot mode is on the Settings page (the sidebar's foot); its bar stays at the top of every page.
  await pg.click("#tab-settings");
  await pg.click("#screenshot-toggle");
  await pg.click("#tab-accounts");
  await pg.click("text=Read this account");
  // On the 1st of a month there is no cost yet to read, so wait for the read itself (its template line).
  await pg.waitForSelector("text=v2.2 (read and change)");
  const visible = await pg.textContent("main");
  if (/owner@example\.com|111222333444555|000000000000|12\.35/.test(visible)) throw new Error("screenshot mode left: " + (visible.match(/owner@example\.com|111222333444555|000000000000|12\.35/) || [])[0]);
  if (process.argv[4]) await pg.screenshot({ path: process.argv[4] });
  await pg.click("#tab-settings");
  await pg.click("#screenshot-toggle");
  if (!(await pg.textContent("main")).includes("owner@example.com")) throw new Error("screenshot mode off did not restore");
  // Signed in with another Google account than the one that set the account up: the page says so.
  await pg.click("#tab-accounts");
  await pg.click("text=Read this account");
  // On the 1st of a month there is no cost yet to read, so wait for the read itself (its template line).
  await pg.waitForSelector("text=v2.2 (read and change)");
  const jwt2 = b64({ alg: "none" }) + "." + b64({ sub: "999888777666555", email: "other@example.com", exp: Math.floor(Date.now() / 1000) + 3600 }) + ".x";
  await pg.evaluate((t) => window.__cb({ credential: t }), jwt2);
  await pg.waitForSelector("#identity-warning:not([hidden])");
  if (!(await pg.textContent("#identity-warning")).includes("ending 444555")) throw new Error("warning text " + await pg.textContent("#identity-warning"));
  // Forget this device is in the account menu (the chip at the top right); Sign out is at the foot of the sidebar.
  if (await pg.isHidden("#tabs #sign-out")) throw new Error("no Sign out in the sidebar");
  await pg.click("#account-chip");
  if (!(await pg.textContent(".account-menu")).includes("other@example.com")) throw new Error("the account menu has no email");
  await pg.click("#forget-device");
  await pg.waitForSelector("text=This device's key and everything sealed with it are deleted.");
  await pg.reload(); await pg.waitForTimeout(500);
  if (!(await pg.$eval("#step1-done", (e) => e.hidden))) throw new Error("still signed in after Forget this device");
  // The browser logs each STS refusal of a v3.1 role (the fallback to v2.2) as a failed load: exactly those are expected.
  let allowed = stsDenied; let allowed404 = pages404; const rest = errors.filter((m) => !(/^Failed to load resource: the server responded with a status of 403/.test(m) && allowed-- > 0) && !(/^Failed to load resource: the server responded with a status of 404/.test(m) && allowed404-- > 0));
  if (rest.length) throw new Error("page errors: " + rest.join(" | "));
  await pg.setViewportSize({ width: 375, height: 800 });
  const sw = await pg.evaluate(() => document.documentElement.scrollWidth);
  if (sw > 375) { const wide = await pg.evaluate(() => [...document.querySelectorAll("body *")].filter(e => e.getBoundingClientRect().right > 380).slice(0, 6).map(e => e.tagName + "." + e.className).join(", ")); throw new Error("horizontal scroll at phone width: " + sw + " " + wide); }
  await pg.screenshot({ path: process.argv[2] || "/dev/null", fullPage: true });
  console.log("OK (page e2e) " + calls.join(" "));
  await br.close(); srv.close();
})().catch((e) => { console.error("FAIL", e.message); process.exit(1); });
