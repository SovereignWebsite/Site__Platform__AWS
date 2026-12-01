// The twin answers template v3.1's roles (design 12 section 5; conductor.aws.a's brief, step 2): each role may make
// only the calls in its policy (iam.aws.a's platform.json), a session policy narrows it as STS would, sessions follow
// STS's rules, and the edition decides which roles exist (?roles=v3.1, the default; v2.2; both). Node only, no network.
import { readFileSync } from "node:fs"; import vm from "node:vm";
const R = new URL("../../site/", import.meta.url);
let passed = 0; const fail = (m) => { console.error("FAIL", m); process.exit(1); }; const ok = (c, m) => { if (!c) fail(m); passed++; };
function twin(search) {
  const store = {}; const ctx = { TextEncoder, TextDecoder, Uint8Array, Uint32Array, DataView, ArrayBuffer, Blob, Response, Headers, URL, URLSearchParams, CompressionStream, DecompressionStream, Promise, Error, TypeError, JSON, Date, Math, Number, String, RegExp, Object, Array, Map, Set, setTimeout, crypto: globalThis.crypto, console, btoa, atob, location: { search: search, origin: "http://localhost" }, localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } }, fetch: () => { throw new Error("a request left the page"); }, document: { baseURI: "http://localhost/" } };
  ctx.window = ctx; ctx.globalThis = ctx; vm.createContext(ctx);
  for (const f of ["sigv4.js", "roles-data.js", "roles.js", "twin-roles.js", "twin.js", "transport.js", "api/all.js", "api/route53-api.js", "api/route53-changes.js", "api/iam-api.js", "api/cloudtrail-api.js"]) vm.runInContext(readFileSync(new URL(f, R), "utf8"), ctx, { filename: f });
  return ctx;
}
async function assume(ctx, name, extra) {
  const body = new URLSearchParams(Object.assign({ Action: "AssumeRoleWithWebIdentity", Version: "2011-06-15", RoleArn: "arn:aws:iam::" + ctx.AwsTwin.account + ":role/" + name, RoleSessionName: "sws-aws-platform", WebIdentityToken: "twin", DurationSeconds: "900" }, extra || {})).toString();
  const r = await ctx.AwsTransport.fetch("https://sts.amazonaws.com/", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body });
  const t = await r.text(), v = (g) => (new RegExp("<" + g + ">([^<]*)</" + g + ">").exec(t) || [])[1];
  return { status: r.status, text: t, creds: r.ok ? { accessKeyId: v("AccessKeyId"), secretAccessKey: v("SecretAccessKey"), sessionToken: v("SessionToken") } : null };
}
function sender(ctx, c) { return async (req) => { const h = await ctx.SigV4.sign({ method: req.method, url: req.url, headers: req.headers || {}, body: req.body || "" }, c, req.region, req.service); return ctx.AwsTransport.fetch(req.url, { method: req.method, headers: h, body: req.body }); }; }
async function s3get(ctx, c, bucket, key) {
  const url = "https://" + bucket + ".s3.eu-west-2.amazonaws.com/" + (key || "") + (key ? "" : "?list-type=2&max-keys=1");
  return sender(ctx, c)({ method: "GET", url, headers: { "x-amz-content-sha256": "UNSIGNED-PAYLOAD" }, region: "eu-west-2", service: "s3" });
}

// v3.1 (the default): every everyday role can be assumed; v2.2's two cannot; admin roles never.
let T = twin("?twin");
ok(T.AwsTwinRoles.edition() === "v3.1", "default edition v3.1");
for (const id of T.Roles.ids().filter(T.Roles.usable)) { const a = await assume(T, "sws-aws-platform-" + id); ok(a.status === 200 && /^ASIATWINV3/.test(a.creds.accessKeyId), "assumed " + id); }
for (const n of ["sws-aws-platform-read", "sws-aws-platform-change", "sws-aws-platform-roles-admin", "sws-aws-platform-cfn-roles", "sws-aws-platform-stack-update"]) ok((await assume(T, n)).status === 403, n + " refused in v3.1");
// STS's rules for v3.1 sessions.
ok((await assume(T, "sws-aws-platform-read-dns", { RoleSessionName: "a b" })).status === 400, "bad session name refused");
ok((await assume(T, "sws-aws-platform-read-dns", { DurationSeconds: "7200" })).status === 400, "over 3600 s refused");
const named = await assume(T, "sws-aws-platform-dns-edit-records", { RoleSessionName: "plan-abc123-s1" });
ok(/assumed-role\/sws-aws-platform-dns-edit-records\/plan-abc123-s1</.test(named.text), "the session name is in the assumed role ARN");

// Each role makes only its own calls.
const dnsRead = (await assume(T, "sws-aws-platform-read-dns")).creds, r53 = T.Route53Api(sender(T, dnsRead));
const zones = await r53.zones({}); ok(zones.items.length >= 1, "read-dns lists zones");
try { await T.Route53Changes(sender(T, dnsRead)).createZone("x.example.org"); fail("read-dns created a zone"); } catch (e) { ok(e.code === "AccessDenied", "read-dns cannot create a zone: " + e.message); }
try { await T.IamApi(sender(T, dnsRead)).roles({}); fail("read-dns read IAM"); } catch (e) { ok(/AccessDenied/.test(e.code), "read-dns cannot read IAM"); }
const iamRead = (await assume(T, "sws-aws-platform-read-iam")).creds;
ok((await T.IamApi(sender(T, iamRead)).roles({})).items.length > 0, "read-iam lists roles");
try { await T.CloudTrailApi(sender(T, iamRead)).events("us-east-1", { max: 1 }); fail("read-iam read CloudTrail"); } catch (e) { ok(/AccessDenied/.test(e.code), "read-iam cannot read CloudTrail"); }

// S3: listing is read-s3-list; opening a file is read-s3-objects, and its session policy holds it to one bucket.
const B = T.AwsTwin.buckets, list = (await assume(T, "sws-aws-platform-read-s3-list")).creds, KEY = "lambdas-dependencies/demo-handler%3D%3Dv1.0.0.zip";
ok((await s3get(T, list, B.deps)).status === 200, "read-s3-list lists a bucket");
ok((await s3get(T, list, B.deps, KEY)).status === 403, "read-s3-list cannot open a file");
const one = (await assume(T, "sws-aws-platform-read-s3-objects", { Policy: T.Roles.policy("read-s3-objects", { bucket: B.deps }) })).creds;
ok((await s3get(T, one, B.deps, KEY)).status === 200, "read-s3-objects opens a file in its bucket");
ok((await s3get(T, one, B.logs, "x")).status === 403, "the session policy refuses another bucket");
ok((await s3get(T, one, B.deps)).status === 403, "read-s3-objects cannot list");

// DNS changes: dns-edit-records, held to one record by its session policy; dns-create-zone, zones only.
const zone = (await T.Route53Changes(sender(T, (await assume(T, "sws-aws-platform-dns-create-zone")).creds)).createZone("plan.example.org")).zone;
const zid = String(zone.id).replace(/^\/?hostedzone\//, "");
const pol = (name, type, action) => T.Roles.policy("dns-edit-records", { zone: zid, name, type, action });
const edit = T.Route53Changes(sender(T, (await assume(T, "sws-aws-platform-dns-edit-records", { RoleSessionName: "plan-abc123-s1", Policy: pol("app.plan.example.org", "TXT", "CREATE") })).creds));
const rec = (name, type, action) => ({ action, record: { name: name + ".", type, ttl: 300, values: type === "TXT" ? ["\"hello\""] : ["192.0.2.1"] } });
const done = await edit.changeRecords(zone.id, [rec("app.plan.example.org", "TXT", "CREATE")]);
ok(/^C0TWIN/.test(done.id), "the planned record was created");
ok((await edit.change(done.id)).status === "INSYNC", "GetChange allowed by the session policy");
for (const [n, t, a, why] of [["other.plan.example.org", "TXT", "CREATE", "another name"], ["app.plan.example.org", "A", "CREATE", "another type"], ["app.plan.example.org", "TXT", "DELETE", "another action"]]) {
  try { await edit.changeRecords(zone.id, [rec(n, t, a)]); fail("the session policy allowed " + why); } catch (e) { ok(e.code === "AccessDenied", "session policy refuses " + why); }
}
const sws = T.Route53Changes(sender(T, (await assume(T, "sws-aws-platform-dns-edit-records", { Policy: pol("x.sovereignweb.site", "TXT", "CREATE") })).creds));
try { await sws.changeRecords(zone.id, [rec("x.sovereignweb.site", "TXT", "CREATE")]); fail("changed a sovereignweb.site name"); } catch (e) { ok(e.code === "AccessDenied", "the session policy's deny keeps sovereignweb.site out of reach"); }

// The CloudTrail notes carry the role and the plan's session name.
const trail = await T.CloudTrailApi(sender(T, (await assume(T, "sws-aws-platform-read-activity")).creds)).events("us-east-1", { attribute: { key: "Username", value: "plan-abc123-s1" }, max: 50 });
ok(trail.items.some((e) => e.name === "ChangeResourceRecordSets" || e.name === "Change rrset"), "Activity shows the plan's step by its session name: " + trail.items.map((e) => e.name).join(","));

// v2.2: only the two roles exist. both: all of them.
T = twin("?twin&roles=v2.2");
ok((await assume(T, "sws-aws-platform-read-dns")).status === 403 && (await assume(T, "sws-aws-platform-read")).status === 200, "v2.2: read exists, read-dns does not");
T = twin("?twin&roles=both");
ok((await assume(T, "sws-aws-platform-read-dns")).status === 200 && (await assume(T, "sws-aws-platform-change")).status === 200, "both: v2.2 and v3.1 roles exist");
console.log("OK (twin v3.1 roles: " + passed + " checks)");
