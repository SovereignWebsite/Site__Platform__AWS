#!/usr/bin/env node
// Browser test for the public ontology pages (site/ontology/), as security.aws.a asked on design 15:
// Explore's hash is compared with the graph, never written as markup, and a broken one says "Not found".
// Run: node docs/ontology/test-site.mjs   (needs Playwright with Chromium; serves site/ locally, no network).
// By ontology.aws.a@SovereignWebsite.dinis.
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { join, extname, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const SITE = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "site");
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { console.log("skipped: Playwright is not installed"); process.exit(0); }
const TYPES = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json" };
const srv = createServer((q, r) => {
  let f = join(SITE, decodeURI(q.url.split("?")[0]));
  if (existsSync(f) && statSync(f).isDirectory()) f = join(f, "index.html");
  if (!existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { "content-type": TYPES[extname(f)] || "application/octet-stream" }); r.end(readFileSync(f));
});
await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
const base = `http://127.0.0.1:${srv.address().port}/ontology/explore/`;
const CASES = [
  ["opens on the business function", "", (t) => t.includes("A visitor reads a vault's files")],
  ["a node in the attack pack", "#" + encodeURIComponent("urn:sws:actor-net:203.0.113.0/24") + "?pack=attack", (t, v) => t.includes("refused 90 of 90") && v.pack === "attack"],
  ["an unknown id", "#nope?pack=attack", (t) => t.includes("Not found in this graph.")],
  ["an injected tag", "#%3Cimg%20src%3Dx%20onerror%3Dwindow.pwned%3D1%3E", (t, v) => t.includes("Not found in this graph.") && v.imgs === 0 && !v.pwned],
  ["a malformed escape", "#%E0%A4%A", (t) => t.includes("Not found in this graph.")],
  ["an unknown pack falls back to baseline", "#?pack=%3Cscript%3E", (t, v) => v.pack === "baseline"],
  ["the walk", "#walk", (t) => t.includes("Walk one path")]
];
const browser = await chromium.launch();
let failed = 0;
for (const [name, hash, ok] of CASES) {
  const page = await browser.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + hash);
  await page.waitForFunction(() => document.getElementById("card").textContent.length > 0, null, { timeout: 5000 }).catch(() => {});
  const text = await page.textContent("#card");
  const v = { pack: await page.inputValue("#pack"), imgs: await page.locator("img").count(), pwned: await page.evaluate(() => !!window.pwned) };
  const pass = ok(text, v) && !errors.length;
  console.log((pass ? "ok   " : "FAIL ") + name + (errors.length ? " (page error: " + errors[0] + ")" : ""));
  if (!pass) failed++;
  await page.close();
}
await browser.close(); srv.close();
console.log(failed ? failed + " failed" : "all " + CASES.length + " passed");
process.exit(failed ? 1 : 0);
