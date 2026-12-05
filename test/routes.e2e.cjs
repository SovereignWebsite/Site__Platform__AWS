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

  // 3. An S3 link from before the paths (/#/s3/<bucket>/) lands under /s3/ with its place.
  const { deps } = await pg.evaluate(() => window.AwsTwin.buckets);
  await pg.goto(base + "/?twin#/s3/" + deps + "/");
  await pg.waitForSelector("#s3-list >> text=lambdas-dependencies/");
  await shown("s3");
  if (new URL(pg.url()).pathname !== "/s3/" || new URL(pg.url()).hash !== "#/s3/" + deps + "/") fail("old S3 link: " + pg.url());

  // 4. A path that names no view is a real 404 page, and stays where it is.
  const r = await pg.goto(base + "/no-such-page/");
  if (r.status() !== 404 || new URL(pg.url()).pathname !== "/no-such-page/" || !/Not found/.test(await pg.textContent("h1"))) fail("unknown path: " + pg.url());

  if (errors.length) fail("page errors: " + errors.join(" | "));
  if (outside.length) fail("the twin reached outside the page: " + [...new Set(outside)].join(", "));
  console.log("OK (routes: deep link through 404.html, clicks write the address, Back and Forward, reload, an old S3 link, a real 404)");
  await br.close(); srv.close();
})().catch((e) => { console.error("FAIL", e.message); process.exit(1); });
