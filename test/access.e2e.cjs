// "Show only what I can use" and the Roles page (site/access.js), against the twin. Off by default; with no entry in the
// access map everything shows and Settings says so; with an entry for this account's key, the sections, home cards
// and use cases it has no role for are hidden; off shows everything again. The key is the first 8 hex characters of
// SHA-256 of the Google subject; nothing but the setting is kept in the browser. The Roles page lists the catalogue
// and is public (shown signed out). The map never changes which role a page asks STS for. Nothing leaves the page.
//   node test/access.e2e.cjs
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const root = path.join(__dirname, "..", "site");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".yaml": "text/yaml" };
let map = null; // the access map served, or the file itself when null
const srv = http.createServer((q, s) => {
  if (map && q.url.split("?")[0] === "/data/access-map.json") { s.writeHead(200, { "content-type": "application/json" }); return s.end(JSON.stringify(map)); }
  let p = path.join(root, decodeURIComponent(q.url.split("?")[0])); if (p.endsWith("/")) p += "index.html";
  if (!fs.existsSync(p)) { s.writeHead(404, { "content-type": "text/html" }); return s.end(fs.readFileSync(path.join(root, "404.html"))); } // as GitHub Pages
  s.writeHead(200, { "content-type": types[path.extname(p)] || "application/octet-stream" }); s.end(fs.readFileSync(p));
}).listen(0);
const fail = (m) => { throw new Error(m); };
const TWIN_SUB = "000000000000000000001";
const KEY = crypto.createHash("sha256").update(TWIN_SUB, "utf8").digest("hex").slice(0, 8);
const ALL = ["dns", "stacks", "s3", "lambda", "cloudfront", "iam", "costs", "activity", "models"];
(async () => {
  const shipped = JSON.parse(fs.readFileSync(path.join(root, "data", "access-map.json"), "utf8"));
  if (!Array.isArray(shipped.accounts) || shipped.accounts.length) fail("the shipped access map is not an empty list");
  const br = await chromium.launch(); const pg = await br.newPage({ viewport: { width: 1200, height: 900 } });
  const errors = [], outside = [], sts = [];
  pg.on("pageerror", (e) => errors.push(e.message));
  pg.on("request", (r) => { const h = new URL(r.url()).hostname; if (h !== "localhost") outside.push(h); });
  await pg.exposeFunction("__sts", (b) => sts.push(b));
  await pg.addInitScript(() => { let t; Object.defineProperty(window, "AwsTransport", { configurable: true, get: () => t, set: (x) => { const f = x.fetch; x.fetch = (u, i) => { if (/sts\.amazonaws\.com/.test(u)) window.__sts(String((i && i.body) || "")); return f(u, i); }; t = x; } }); });
  const base = `http://localhost:${srv.address().port}`;
  const visible = () => pg.evaluate((all) => all.filter((v) => { const t = document.querySelector("#tab-" + v); return t && !t.hidden && getComputedStyle(t).display !== "none"; }), ALL);
  const cards = () => pg.evaluate(() => [...document.querySelectorAll("#home .home-card")].filter((a) => !a.parentNode.hidden).map((a) => a.getAttribute("data-route")));

  // 1. No entry for this account: off by default, everything shown; on, everything still shown and Settings says why.
  await pg.goto(base + "/settings/?twin");
  await pg.waitForSelector("#step1-done:not([hidden])");
  await pg.waitForFunction((k) => document.querySelector("#map-key").textContent === k, KEY, { timeout: 10000 });
  if (await pg.isChecked("#only-mine")) fail("Show only what I can use is on by default");
  if (!/menu, not access control/.test(await pg.textContent("#settings"))) fail("Settings does not say it is a menu, not access control");
  await pg.check("#only-mine");
  await pg.waitForSelector("#map-note:not([hidden])");
  if (!/No mapping for this account yet/.test(await pg.textContent("#map-note"))) fail("no-mapping note");
  if ((await visible()).length !== ALL.length) fail("no entry: sections hidden: " + await visible());

  // 2. An entry for this account's key (DNS and Stacks only): the rest is hidden in the sidebar, on Home and in Use cases.
  map = { accounts: [{ key: KEY, roles: ["read-dns", "read-stacks"] }, { key: "ffffffff", roles: ["read-billing"] }] };
  await pg.goto(base + "/?twin");
  await pg.waitForSelector("#step1-done:not([hidden])");
  await pg.waitForFunction(() => document.body.classList.contains("only-mine"), null, { timeout: 10000 });
  const v = await visible();
  if (v.join() !== "dns,stacks") fail("with an entry, sections shown: " + v.join());
  const c = await cards();
  if (c.filter((x) => x !== "accounts" && x !== "plans").join() !== "dns,stacks") fail("home cards shown: " + c.join());
  for (const t of ["home", "accounts", "plans", "roles", "usecases", "feedback", "about", "settings"]) if (await pg.isHidden("#tab-" + t)) fail(t + " hidden by the map");
  await pg.click("#tab-usecases");
  const uses = await pg.evaluate(() => [...document.querySelectorAll("#usecases li[data-uses]")].filter((li) => !li.hidden).map((li) => li.getAttribute("data-uses")));
  if (uses.some((u) => ["s3", "lambda", "cloudfront", "iam", "costs", "activity", "models"].includes(u)) || !uses.includes("dns")) fail("use cases shown: " + uses.join());
  // The map chooses no role: access.js never asks STS or AWS for anything.
  if (/\.assume\(|AwsTransport|amazonaws|sender\(/.test(fs.readFileSync(path.join(root, "access.js"), "utf8").replace(/\/\/.*$/gm, ""))) fail("access.js reaches for a role or AWS");
  // A hidden section still opens by its address: the map is a menu only.
  await pg.goto(base + "/costs/?twin"); await pg.waitForSelector("#console-costs:not([hidden])");

  // 3. Off: everything shows again.
  await pg.goto(base + "/settings/?twin"); await pg.waitForSelector("#step1-done:not([hidden])");
  await pg.waitForFunction(() => document.body.classList.contains("only-mine"), null, { timeout: 10000 });
  await pg.uncheck("#only-mine");
  if ((await visible()).length !== ALL.length) fail("off: sections still hidden: " + await visible());

  // 4. Only the setting is kept in the browser: never the key or the roles matched.
  const ls = await pg.evaluate(() => JSON.stringify(localStorage));
  if (ls.includes(KEY) || /read-dns|read-stacks/.test(ls) || !/sws-aws-only-mine/.test(ls)) fail("localStorage: " + ls);
  if (pg.url().includes(KEY)) fail("the key in the address");

  // 5. The Roles page: every catalogue role, and the access map by key only; public, so shown signed out.
  await pg.click("#tab-roles");
  const n = await pg.evaluate(() => window.ROLES_CATALOGUE.roles.length);
  if ((await pg.$$("#roles-table tr")).length !== n) fail("roles table rows");
  if (!/See DNS zones and records[\s\S]*DNS/.test(await pg.textContent("#roles-table"))) fail("roles table text");
  if (!(await pg.textContent("#map-table")).includes(KEY)) fail("access map table");
  const out = await br.newPage(); map = null;
  await out.goto(base + "/roles/");
  await out.waitForSelector("#roles:not([hidden]) #roles-table tr");
  if (await out.isVisible("#step1-done")) fail("signed in on the public Roles page");
  if (!(await out.isVisible("#map-empty"))) fail("the shipped, empty map not said");
  await out.close();

  if (errors.length) fail("page errors: " + errors.join(" | "));
  if (outside.length) fail("reached outside the page: " + [...new Set(outside)].join(", "));
  console.log("OK (access map: off by default; no entry shows all with a note; an entry hides the rest in the sidebar, Home and Use cases; off shows all; key from SHA-256 of the subject, kept in memory only; access.js makes no AWS or STS call; Roles page lists the catalogue and is public)");
  await br.close(); srv.close();
})().catch((e) => { console.error("FAIL", e.message); process.exit(1); });
