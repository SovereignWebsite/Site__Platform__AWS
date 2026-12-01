#!/usr/bin/env node
// Leak scan for docs/send/ (security.aws.a's conditions on the send data vault, 1 Dec 2026, via conductor.aws.a).
// docs/send/ holds only public material: schemas, redaction rules, behaviours, placeholder templates, generic findings.
// Fails on anything that looks read from an account. Run before every commit:  node docs/send/leak-scan.mjs
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const RULES = [
  ["12-digit account id", /(?<![0-9A-Za-z])\d{12}(?![0-9A-Za-z])/g],
  ["ARN with an account", /arn:aws[a-z-]*:[a-z0-9-]+:[a-z0-9-]*:\d{12}:/g],
  ["CloudFront domain", /\b[a-z0-9-]+\.cloudfront\.net\b/gi],
  ["Lambda function URL", /\b[a-z0-9-]+\.lambda-url\.[a-z0-9-]+\.on\.aws\b/gi],
  ["CloudFront distribution id", /\bE[A-Z0-9]{12,13}\b/g],
  ["Route 53 zone id", /\bZ[A-Z0-9]{9,31}\b/g],
  ["IPv4 address", /\b(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}\b/g],
];
// Documentation ranges (RFC 5737) are fine in examples.
const ALLOW = [/^192\.0\.2\./, /^198\.51\.100\./, /^203\.0\.113\./];

const root = dirname(fileURLToPath(import.meta.url));
const files = [];
(function walk(d) { for (const n of readdirSync(d)) { const p = join(d, n); statSync(p).isDirectory() ? walk(p) : files.push(p); } })(root);

let bad = 0;
for (const f of files) {
  if (f.endsWith("leak-scan.mjs")) continue;
  const lines = readFileSync(f, "utf8").split("\n");
  lines.forEach((line, i) => {
    for (const [name, re] of RULES) {
      for (const m of line.matchAll(re)) {
        if (ALLOW.some((a) => a.test(m[0]))) continue;
        bad++;
        console.log(`${f.slice(root.length + 1)}:${i + 1}: ${name}: ${m[0]}`);
      }
    }
  });
}
if (bad) { console.log(`\nleak-scan: ${bad} finding(s) in docs/send/. Fix before committing.`); process.exit(1); }
console.log(`leak-scan: OK (${files.length - 1} files in docs/send/)`);
