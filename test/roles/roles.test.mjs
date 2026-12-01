// site/roles.js: role names per edition, durations, sealing, session names, session policies, the sovereignweb.site rule.
import { readFileSync } from "node:fs";
import vm from "node:vm";
const ctx = { crypto: globalThis.crypto }; ctx.globalThis = ctx;
for (const f of ["roles-data.js", "roles.js"]) vm.runInNewContext(readFileSync(new URL("../../site/" + f, import.meta.url), "utf8"), ctx);
let R = ctx.Roles; const fail = (m) => { console.error("FAIL", m); process.exit(1); };
const eq = (a, b, m) => { if (a !== b) fail(m + ": " + JSON.stringify(a) + " !== " + JSON.stringify(b)); };

// Names in each edition.
eq(R.roleName("read-dns", "v3.1"), "sws-aws-platform-read-dns", "v3.1 look name");
eq(R.roleName("read-dns", "v2.2"), "sws-aws-platform-read", "v2.2 look name");
eq(R.roleName("read-s3-objects", "v2.2"), "sws-aws-platform-read", "v2.2 sensitive name");
eq(R.roleName("dns-edit-records", "v2.2"), "sws-aws-platform-change", "v2.2 change name");
eq(R.roleName("dns-edit-records", "v3.1"), "sws-aws-platform-dns-edit-records", "v3.1 change name");
for (const id of ["roles-admin", "cfn-roles", "stack-update", "cfn-stack", "s3-publish", "lambda-deploy", "nope"]) {
  eq(R.roleName(id, "v3.1"), null, id + " never held by this page (v3.1)"); eq(R.roleName(id, "v2.2"), null, id + " (v2.2)");
}
eq(R.roleName("sws-aws-platform-change", "v2.2"), "sws-aws-platform-change", "legacy name kept in v2.2");
eq(R.roleName("sws-aws-platform-change", "v3.1"), null, "legacy name gone in v3.1");

// Durations: 3600 s for look roles, 900 s for every other level, whatever the catalogue says.
const usable = R.ids().filter(R.usable);
if (usable.length !== 17) fail("17 everyday v3 roles, got " + usable.length);
for (const id of usable) eq(R.duration(id), R.risk(id) === "look" ? 3600 : 900, "duration " + id);
ctx.ROLES_CATALOGUE.roles.find((r) => r.id === "dns-edit-records").duration_seconds = 43200;
vm.runInNewContext(readFileSync(new URL("../../site/roles.js", import.meta.url), "utf8"), ctx);
eq(ctx.Roles.duration("dns-edit-records"), 900, "a wrong catalogue cannot lengthen a change role");
ctx.ROLES_CATALOGUE.roles.find((r) => r.id === "read-logs").stored = "sealed store, for the hour";
vm.runInNewContext(readFileSync(new URL("../../site/roles.js", import.meta.url), "utf8"), ctx);
eq(ctx.Roles.storable("read-logs"), false, "a wrong catalogue cannot seal a sensitive role");
vm.runInNewContext(readFileSync(new URL("../../site/roles-data.js", import.meta.url), "utf8"), ctx);
vm.runInNewContext(readFileSync(new URL("../../site/roles.js", import.meta.url), "utf8"), ctx);
R = ctx.Roles;

// Sealing: look roles only.
for (const id of usable) eq(R.storable(id), R.risk(id) === "look", "storable " + id);
eq(R.storable("sws-aws-platform-change"), false, "legacy change never sealed");

// Session names.
eq(R.sessionName(), "sws-aws-platform", "read session name");
eq(R.sessionName("7f3a9c", 2), "plan-7f3a9c-s2", "plan session name");
const id = R.newPlanId(); if (!/^[0-9a-f]{6}$/.test(id)) fail("plan id " + id);
for (const bad of ["a b", "x/y", "", "a".repeat(60)]) { try { R.sessionName(bad, 1); fail("accepted plan id " + bad); } catch (e) { if (/^FAIL/.test(e.message)) throw e; } }

// Session policies: every placeholder filled; a value cannot widen the policy.
const p = JSON.parse(R.policy("dns-edit-records", { zone: "Z123", name: "app.example.com", type: "TXT", action: "UPSERT" }));
eq(p.Statement[0].Resource, "arn:aws:route53:::hostedzone/Z123", "zone filled");
eq(p.Statement[0].Condition["ForAllValues:StringEquals"]["route53:ChangeResourceRecordSetsNormalizedRecordNames"][0], "app.example.com", "name filled");
if (!/sovereignweb\.site/.test(JSON.stringify(p))) fail("the sovereignweb.site deny is kept");
for (const v of ["*", "a\"b", "a b", "Z1,*"]) { try { R.policy("read-s3-objects", { bucket: v }); fail("accepted bucket " + v); } catch (e) { if (/^FAIL/.test(e.message)) throw e; } }
try { R.policy("dns-edit-records", { zone: "Z1" }); fail("accepted a missing placeholder"); } catch (e) { if (!/needs/.test(e.message)) throw e; }
eq(R.policy("read-dns", {}), null, "no session policy for read-dns");
eq(R.words("read-s3-objects", { bucket: "b1" }), "limited to: files in bucket b1", "words");

// sovereignweb.site and every name under it are refused.
for (const n of ["sovereignweb.site", "SovereignWeb.Site.", "aws.platform.sovereignweb.site", "roles.aws.platform.sovereignweb.site."]) eq(R.protectedName(n), true, n);
for (const n of ["example.com", "notsovereignweb.site", "sovereignweb.site.example.com", "sovereignwebsite.ai"]) eq(R.protectedName(n), false, n);
console.log("OK (roles: names, durations, sealing, session names, session policies, sovereignweb.site)");
