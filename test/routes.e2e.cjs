// Paths for the views (router.js), against the twin: each view has its own address, Back and Forward move between
// views, a deep link opens its view through 404.html (as on GitHub Pages), an old /#/s3/ link lands under /s3/, and a
// path that names no view stays a real 404. Nothing leaves the page.
//   node test/routes.e2e.cjs
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..", "site");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".yaml": "text/yaml" };
const served = [];
const srv = http.createServer((q, s) => {
  served.push(q.url);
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
  const base = `http://localhost:${srv.address().port}`;
  const where = () => { const u = new URL(pg.url()); return u.pathname + u.search; };
  const shown = (v) => pg.waitForFunction((v) => { const t = document.querySelector("#tab-" + v); const p = document.querySelector('[data-panel="' + v + '"]'); return t && t.getAttribute("aria-current") === "page" && p && !p.hidden && !p.classList.contains("off") && getComputedStyle(p).display !== "none"; }, v, { timeout: 15000 });

  // 1. A deep link: /plans/ is not a file; 404.html sends it on to the page, which puts the path back.
  await pg.goto(base + "/plans/?twin");
  await pg.waitForSelector("#step1-done:not([hidden])");
  await shown("plans");
  if (where() !== "/plans/?twin") fail("deep link address: " + where());
  if (!served.some((u) => /^\/\?__route=\/plans\/&twin$/.test(u))) fail("404.html did not send the path on: " + served.join(" "));

  // 2. Clicks write the address; Back and Forward move between the views.
  await pg.click("#tab-costs"); await shown("costs");
  if (where() !== "/costs/?twin") fail("costs address: " + where());
  await pg.click("#tab-iam"); await shown("iam");
  if (where() !== "/access/?twin") fail("access address: " + where());
  await pg.goBack(); await shown("costs");
  await pg.goBack(); await shown("plans");
  await pg.goForward(); await shown("costs");
  if (where() !== "/costs/?twin") fail("forward address: " + where());
  // A reload keeps the view.
  await pg.reload(); await pg.waitForSelector("#step1-done:not([hidden])"); await shown("costs");
  // Each view's title names it.
  if (!/^Costs · /.test(await pg.title())) fail("title: " + await pg.title());

  // 3. Home: once signed in, "/" is a grid of the sections; a card opens its page; Back returns to Home.
  await pg.goto(base + "/?twin");
  await pg.waitForSelector("#step1-done:not([hidden])"); await shown("home");
  const cards = await pg.$$eval("#home .home-card", (as) => as.map((a) => a.getAttribute("data-route") + " " + a.getAttribute("href")));
  for (const v of ["dns /dns/?twin", "stacks /stacks/?twin", "s3 /s3/?twin", "iam /access/?twin", "costs /costs/?twin"]) if (!cards.includes(v)) fail("home card " + v + ": " + cards.join(", "));
  await pg.click("#home .home-card[data-route=dns]"); await shown("dns");
  if (where() !== "/dns/?twin") fail("card address: " + where());
  await pg.goBack(); await shown("home");
  if (where() !== "/?twin") fail("back to home: " + where());

  // 3a. The account: a small chip at the top right; its menu holds the name, the Google account ID and Roles. Sign out
  // sits at the foot of the sidebar (hidden in the twin, as before), Screenshot mode on the Settings page.
  const chip = await pg.$eval("#account-chip", (e) => { const r = e.getBoundingClientRect(); return { w: r.width, h: r.height, right: innerWidth - r.right, text: e.textContent }; });
  if (chip.h > 48 || chip.w > 240 || chip.right > 220 || !/Twin/.test(chip.text)) fail("account chip: " + JSON.stringify(chip));
  if (await pg.isVisible(".account-menu")) fail("account menu open on arrival");
  await pg.click("#account-chip");
  if (!/Twin visitor/.test(await pg.textContent(".account-menu")) || !(await pg.isVisible("#wallet-summary"))) fail("account menu");
  await pg.keyboard.press("Escape");
  if (await pg.isVisible(".account-menu")) fail("Escape did not close the account menu");
  if ((await pg.$$("#tabs .side-foot #sign-out")).length !== 1) fail("Sign out not at the sidebar's foot");
  await pg.click("#tab-settings"); await shown("settings");
  if (where() !== "/settings/?twin" || !(await pg.isVisible("#settings #screenshot-toggle"))) fail("settings: " + where());
  await pg.click("#screenshot-toggle");
  if (!(await pg.isVisible("#screenshot-bar")) || /visitor@twin[.]example/.test(await pg.textContent("main"))) fail("screenshot mode from Settings");
  await pg.click("#screenshot-toggle");
  await pg.goto(base + "/?twin"); await pg.waitForSelector("#step1-done:not([hidden])"); await shown("home");

  // 3c. Use cases: in the sidebar; each use links to the page that does it, at that page's address.
  await pg.click("#tab-usecases"); await shown("usecases");
  if (where() !== "/use-cases/?twin") fail("use cases address: " + where());
  const uses = await pg.$$eval("#usecases a[data-route]", (as) => as.map((a) => [a.getAttribute("data-route"), a.getAttribute("href")]));
  const want = { dns: "/dns/", stacks: "/stacks/", s3: "/s3/", lambda: "/lambda/", cloudfront: "/cloudfront/", iam: "/access/", plans: "/plans/", costs: "/costs/", activity: "/activity/", accounts: "/accounts/", settings: "/settings/", feedback: "/feedback/" };
  for (const [v, p] of Object.entries(want)) if (!uses.some(([r, h]) => r === v && h === p + "?twin")) fail("use case for " + v + ": " + JSON.stringify(uses));
  await pg.click("#usecases li:has-text('Create a public hosted zone') a"); await shown("dns");
  await pg.goBack(); await shown("usecases");
  await pg.goto(base + "/?twin"); await pg.waitForSelector("#step1-done:not([hidden])"); await shown("home");

  // 3b. An S3 link from before the paths (/#/s3/<bucket>/) lands under /s3/ with its place.
  const { deps } = await pg.evaluate(() => window.AwsTwin.buckets);
  await pg.goto(base + "/?twin#/s3/" + deps + "/");
  await pg.waitForSelector("#s3-list >> text=lambdas-dependencies/");
  await shown("s3");
  if (new URL(pg.url()).pathname !== "/s3/" || new URL(pg.url()).hash !== "#/s3/" + deps + "/") fail("old S3 link: " + pg.url());

  // 4. DNS and Stacks are two pages. A zone's own address opens the zone as its own view (no zone list, no stacks), with
  // Back to zones; Back and Forward move between the list and the zone.
  await pg.goto(base + "/dns/example.com/?twin");
  await pg.waitForSelector("#console-dns .dns-zone:not([hidden]) >> text=www.example.com");
  await shown("dns");
  if (await pg.isVisible("#console-dns .dns-list") || await pg.isVisible("#console-stacks") || await pg.isVisible("#console-dns .console-controls")) fail("zone view shows more than the zone");
  if (/refused/i.test(await pg.textContent("#console-dns"))) fail("DNS page mentions refused stacks");
  await pg.click("#console-dns a.back-link");
  await pg.waitForSelector("#console-dns .dns-list:not([hidden])");
  if (where() !== "/dns/?twin") fail("Back to zones address: " + where());
  await pg.goBack(); await pg.waitForSelector("#console-dns .dns-zone:not([hidden])");
  if (where() !== "/dns/example.com/?twin") fail("Back to the zone: " + where());
  await pg.goForward(); await pg.waitForSelector("#console-dns .dns-list:not([hidden])");
  await pg.click("#tab-stacks"); await shown("stacks");
  if (where() !== "/stacks/?twin" || await pg.isVisible("#console-dns")) fail("stacks page: " + where());
  await pg.waitForSelector("#console-stacks .console-body >> text=Stacks in eu-west-2");
  if (/Hosted zones/.test(await pg.textContent("#console-stacks"))) fail("zones on the Stacks page");
  // The records' Change and Delete sit side by side as buttons, at desktop width and at 390 px.
  for (const w of [1200, 390]) {
    await pg.setViewportSize({ width: w, height: 900 });
    await pg.goto(base + "/dns/example.com/?twin");
    await pg.waitForSelector("#console-dns .dns-zone:not([hidden]) td.acts button");
    const boxes = await pg.$$eval("#console-dns .dns-zone td.acts", (tds) => tds.filter((td) => td.querySelectorAll("button").length === 2).map((td) => { const [a, b] = [...td.querySelectorAll("button")].map((x) => x.getBoundingClientRect()); return { sameRow: Math.abs(a.top - b.top) < 2, h: Math.max(a.height, b.height) }; }));
    if (!boxes.length || boxes.some((b) => !b.sameRow || b.h > 40)) fail("actions at " + w + " px: " + JSON.stringify(boxes));
    const sw = await pg.evaluate(() => document.documentElement.scrollWidth);
    if (sw > w) fail("sideways scroll at " + w + " px: " + sw);
  }
  await pg.setViewportSize({ width: 1200, height: 900 });

  // 5. A path that names no view is a real 404 page, and stays where it is.
  const r = await pg.goto(base + "/no-such-page/");
  if (r.status() !== 404 || new URL(pg.url()).pathname !== "/no-such-page/" || !/Not found/.test(await pg.textContent("h1"))) fail("unknown path: " + pg.url());

  if (errors.length) fail("page errors: " + errors.join(" | "));
  if (outside.length) fail("the twin reached outside the page: " + [...new Set(outside)].join(", "));
  console.log("OK (routes: home grid, account chip and menu, Settings with Screenshot mode, use cases, deep link through 404.html, clicks write the address, Back and Forward, reload, an old S3 link, DNS and Stacks as two pages, a zone as its own view with Back to zones, Change and Delete side by side at 1200 and 390 px, a real 404)");
  await br.close(); srv.close();
})().catch((e) => { console.error("FAIL", e.message); process.exit(1); });
