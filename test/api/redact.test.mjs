// site/api/redact.js: send.aws.a's redaction rules (part 5) as security.aws.a requires for tag values (e5a81d4).
import { readFileSync } from "node:fs"; import vm from "node:vm";
const ctx = {}; ctx.globalThis = ctx; vm.runInNewContext(readFileSync(new URL("../../site/api/redact.js", import.meta.url), "utf8"), ctx);
const R = ctx.Redact, fail = (m) => { console.error("FAIL", m); process.exit(1); };
for (const k of ["db_password", "API-KEY", "apiKey", "Authorization", "session_id", "githubToken", "ConnectionString", "private_key", "sig"]) if (!R.secretKey(k)) fail("key kept: " + k);
for (const k of ["Name", "Environment", "Owner", "CostCentre", "Stack"]) if (R.secretKey(k)) fail("key dropped: " + k);
const secrets = ["AKIAABCDEFGHIJKLMNOP", "ASIA1234567890ABCDEF", "-----BEGIN PRIVATE KEY-----", "ya29.a0Af", "ghp_abc", "xoxb-123", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0", "a".repeat(41), "0123456789abcdef0123456789abcdef0123456789"];
for (const v of secrets) if (!R.secretValue(v)) fail("value kept: " + v);
for (const v of ["production", "team-platform", "2026-12-01", "sws-aws-platform", "a".repeat(40)]) if (R.secretValue(v)) fail("value dropped: " + v);
const t = R.tags([{ Key: "Name", Value: "site" }, { Key: "deploy_token", Value: "abc" }, { Key: "Note", Value: "AKIAABCDEFGHIJKLMNOP" }]);
if (JSON.stringify(t) !== JSON.stringify([{ key: "Name", value: "site", dropped: false }, { key: "deploy_token", value: null, dropped: true }, { key: "Note", value: null, dropped: true }])) fail("tags " + JSON.stringify(t));
if (JSON.stringify(R.tags({ Owner: "ops", password: "x" })) !== JSON.stringify([{ key: "Owner", value: "ops", dropped: false }, { key: "password", value: null, dropped: true }])) fail("tag map");
if (R.url("https://h.example.com/a/b?X-Amz-Signature=1#f") !== "https://h.example.com/a/b") fail("url");
console.log("OK (redact: secret-like keys and values dropped, URL queries removed)");
