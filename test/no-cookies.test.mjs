// No cookies, ever (CLAUDE.md; security.aws.a, to-aws.c.md 2f): sovereignweb.site is not on the Public Suffix List, so a
// cookie set for the parent domain would be shared with roles.aws.platform.sovereignweb.site. Fails if any published
// file in site/ reads or writes a cookie: document.cookie, cookieStore, or a Set-Cookie header or meta tag.
// The same check is a Factory seed for the pipeline's quality step (SovereignWebsite__Factory d57e0bf); until Org apply
// refreshes .github/ci/ here, this test is the check, run with the others in test/README.md.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, extname } from "node:path";
const root = new URL("../site/", import.meta.url).pathname, TEXT = new Set([".html", ".js", ".mjs", ".css", ".json", ".txt", ".xml", ".svg", ".yaml", ".yml", ".md"]);
const BAD = /document\s*\.\s*cookie|\bcookieStore\b|set-cookie/i, hits = [];
(function walk(d) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (TEXT.has(extname(f))) readFileSync(p, "utf8").split("\n").forEach((l, i) => { if (BAD.test(l)) hits.push(p.slice(root.length) + ":" + (i + 1) + ": " + l.trim().slice(0, 120)); });
  }
})(root);
if (hits.length) { console.error("FAIL a cookie in the published site:\n" + hits.join("\n")); process.exit(1); }
// The check itself catches each form.
for (const s of ["document.cookie = 'a=1'", "await cookieStore.set('a', '1')", "<meta http-equiv=\"Set-Cookie\" content=\"a=1\">"]) if (!BAD.test(s)) { console.error("FAIL the check missed: " + s); process.exit(1); }
console.log("OK (no cookies in site/)");
