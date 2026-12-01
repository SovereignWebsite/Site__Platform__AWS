// IamGraph (site/api/iamgraph.js), the engine for design 13's five views, over pinned copies of its four input files
// (test/api/fixtures/iamgraph/, see README there) and the twin's IAM reads through the real transport and SigV4:
// iam.aws.a's check_behaviours.py --json reproduced word for word (clean and failing), each view's shape, escalation
// kept apart and never a bare "none", granted against used with its three states, and the inventory of the twin's
// roles. Node 22, no network. Run: node test/api/iamgraph.test.mjs
import { readFileSync } from "node:fs";
import vm from "node:vm";

const store = {};
const ctx = {
  TextEncoder, TextDecoder, Uint8Array, Uint32Array, DataView, ArrayBuffer, Blob, Response, Headers, URL, URLSearchParams,
  CompressionStream, DecompressionStream, Promise, Error, TypeError, JSON, Date, Math, Number, String, RegExp, Object, Array,
  setTimeout, crypto: globalThis.crypto, console, btoa, atob, encodeURIComponent, decodeURIComponent,
  location: { search: "?twin", origin: "https://example.test" },
  localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
  fetch: () => { throw new Error("a request left the page"); }
};
ctx.window = ctx; ctx.globalThis = ctx;
vm.createContext(ctx);
for (const f of ["sigv4.js", "twin.js", "transport.js", "data/extract.js", "api/all.js", "api/iam-api.js", "api/activity.js", "api/iamgraph.js"])
  vm.runInContext(readFileSync(new URL("../../site/" + f, import.meta.url), "utf8"), ctx, { filename: f });
const { IamApi, IamGraph, Activity, AwsTwin } = ctx, A = AwsTwin.account;
const F = (p) => JSON.parse(readFileSync(new URL("./fixtures/iamgraph/" + p, import.meta.url), "utf8"));
const files = { catalogue: F("catalogue.json"), behaviours: F("behaviours.json"), escalation: F("escalation-catalogue.json"), actionEvents: F("action-events.json"), rules: F("rules.json") };
let failures = 0, passed = 0;
const ok = (c, m) => { if (c) passed++; else { failures++; console.error("FAIL", m); } };
const throws = (f, m) => { try { f(); ok(false, m + ": did not throw"); } catch (e) { ok(e instanceof TypeError, m + ": " + e.message); } };
const plain = (v) => JSON.parse(JSON.stringify(v));
const g = IamGraph(files);

// ---- the check: iam.aws.a's check_behaviours.py --json, word for word ----
const c = plain(g.check());
ok(JSON.stringify({ ok: c.ok, steps: c.steps, role_edges: c.role_edges }) === JSON.stringify(F("check-reference.json")), "check() equals check_behaviours.py --json on the five behaviours");
const bad = plain(IamGraph(Object.assign({}, files, { behaviours: F("behaviours-failing.json") })).check());
ok(JSON.stringify({ ok: bad.ok, steps: bad.steps, role_edges: bad.role_edges }) === JSON.stringify(F("check-reference-failing.json")), "check() equals check_behaviours.py --json on the failing cases (hold, outside, unknown role, unmarked escalation, protected name, size)");
ok(!bad.ok && bad.problems.length >= 6, "failing cases: not ok, with problems");

// ---- about, list ----
ok(g.about.kinds === Object.keys(files.escalation.kinds).length && g.about.entries === files.escalation.entries.length && g.about.version === files.escalation.version, "about: kinds, entries and version read from the file");
ok(JSON.stringify(plain(g.behaviours()).map((b) => b.id)) === JSON.stringify(files.behaviours.behaviours.map((b) => b.id)), "behaviours(): the file's list, in order");
ok(plain(g.behaviours()).filter((b) => b.escalation).map((b) => b.id).join() === "change-role", "behaviours(): the escalation one is marked");

// ---- (1) from a behaviour ----
const er = plain(g.fromBehaviour("edit-record"));
ok(er.steps.length === 3 && er.roles === 3 && er.longestHold === 900 && er.ok && er.canGrant.length === 0, "edit-record: 3 steps, 3 roles, longest 15 min, fits, no way to grant");
ok(er.steps.map((s) => s.role.mark).join("") === "LWS" && er.steps[1].role.name === "Edit DNS records", "edit-record: each step's role with its mark and plain name");
ok(er.steps[1].demands[0].actions.join() === "route53:ChangeResourceRecordSets" && er.steps[1].demands[0].conditions && er.steps[1].why.length > 0, "a step's demands are its session policy, with conditions and why");
const cr = plain(g.fromBehaviour("change-role"));
ok(cr.escalation && cr.canGrant.length > 0 && cr.canGrant.every((id) => files.escalation.entries.some((e) => e.id === id)), "change-role: escalation, its can-grant ids from the catalogue");
const badB = plain(IamGraph(Object.assign({}, files, { behaviours: F("behaviours-failing.json") })).fromBehaviour("too-long"));
ok(!badB.ok && badB.steps[0].reasons[0] === "Step 1 asks for 60 minutes, longer than Edit DNS records allows", "a step that does not fit carries its plain reason");
ok(g.fromBehaviour("no-such") === null && g.fromBehaviour("__proto__") === null, "an unknown id is null");

// ---- (3) escalation paths ----
const none = plain(g.escalationPaths("read-dns"));
ok(none.paths.length === 0 && none.sentence === "None found among " + "the " + g.about.kinds + " kinds we check (catalogue " + g.about.version + ")", "no path: the sentence, never a bare none, counts from the file");
ok(none.notChecked.length === 9 && /SCPs/.test(none.notChecked[0]) && ["Deny", "Conditions", "boundaries", "not_an_edge_when"].every((w) => none.notChecked.some((l) => l.includes(w))), "what we don't check: design 13's five lines, plus Denies, conditions, boundaries and not_an_edge_when (security.aws.a)");
ok(plain(g.escalationPaths("roles-admin")).paths.every((p) => p.evidence === "the policy says"), "every path is labelled the policy says, not proven reachable");
const ra = plain(g.escalationPaths("roles-admin"));
ok(ra.paths.length === c.role_edges["roles-admin"].length && ra.paths.every((p) => p.via.length >= 1 && p.via.every((v) => v.action && v.sid)), "roles-admin: one path per catalogue edge, each link with its action and statement");
ok(ra.sentence === ra.paths.length + " ways to grant permissions", "the count sentence");
const star = plain(g.escalationPaths({ name: "outside-admin", statements: [{ Sid: "All", Effect: "Allow", Action: "iam:*", Resource: "*" }] }));
ok(star.principal.site === false && star.paths.some((p) => p.entry.id === "put-inline-policy") && star.paths.every((p) => p.entry.kind), "iam:* covers the catalogue's IAM entries; an outside role is not one of this site's");
const notA = plain(g.escalationPaths({ name: "not-action", statements: [{ Effect: "Allow", NotAction: ["s3:*"], Resource: "*" }] }));
ok(notA.paths.length >= star.paths.length, "a NotAction allow over-reports (covers everything it does not name)");
const deny = plain(g.escalationPaths({ name: "deny-only", statements: [{ Effect: "Deny", Action: "*", Resource: "*" }] }));
ok(deny.paths.length === 0, "a Deny grants nothing");
const req = files.escalation.entries.filter((e) => e.requires);
if (req.length) ok(star.paths.filter((p) => req.some((e) => e.id === p.entry.id)).every((p) => p.proven === false), "an entry that requires more is drawn as possible, not proven");
ok(g.escalationPaths("no-such") === null, "an unknown principal is null");

// ---- (2) from a resource ----
const zone = plain(g.fromResource("arn:aws:route53:::hostedzone/Z123"));
ok(zone.read.some((r) => r.role && r.role.id === "read-dns") && zone.change.some((r) => r.role && r.role.id === "dns-edit-records" && r.actions.includes("route53:ChangeResourceRecordSets")), "a zone: read by See DNS, changed by Edit DNS records");
ok(!zone.read.concat(zone.change).some((r) => r.actions.some((a) => !/^route53:/.test(a))), "only the zone's own service's actions");
ok(zone.read.concat(zone.change).every((r) => r.evidence === "the policy says") && zone.canGrant.every((r) => r.entry && r.entry.id), "evidence in words; the can-grant band apart, each with its entry");
ok(!zone.read.concat(zone.change).some((r) => "entry" in r), "can grant never mixed into read or change");
const withAcct = plain(g.fromResource("arn:aws:route53:::hostedzone/Z123", { account: [{ name: "sovereignwebsite-factory-dns", statements: [{ Effect: "Allow", Action: "route53:ChangeResourceRecordSets", Resource: "arn:aws:route53:::hostedzone/Z123" }] }] }));
ok(withAcct.change.some((r) => r.principal === "sovereignwebsite-factory-dns" && r.site === false && r.role === null), "an account role outside the catalogue appears, marked not one of this site's");
throws(() => g.fromResource("Z123"), "fromResource needs an ARN");

// ---- (4) granted against used ----
const rec = (role, session, source, name, time, err) => ({ eventTime: time, eventSource: source, eventName: name, awsRegion: "us-east-1", errorCode: err,
  userIdentity: { type: "AssumedRole", arn: "arn:aws:sts::" + A + ":assumed-role/" + role + "/" + session, accessKeyId: "ASIAEXAMPLE1234", sessionContext: { sessionIssuer: { userName: role } } } });
const events = [
  rec("sws-aws-platform-read-dns", "plan-7f3a9c-s1", "route53.amazonaws.com", "ListHostedZones", "2026-11-22T10:00:00Z"),
  rec("sws-aws-platform-read-dns", "plan-7f3a9c-s2", "route53.amazonaws.com", "ListResourceRecordSets", "2026-11-22T10:01:00Z"),
  rec("sws-aws-platform-read-dns", "plan-7f3a9c-s2", "route53.amazonaws.com", "ListResourceRecordSets", "2026-11-22T10:02:00Z"),
  rec("sws-aws-platform-read-dns", "plan-7f3a9c-s2", "route53.amazonaws.com", "GetHostedZone", "2026-11-22T10:03:00Z", "AccessDenied"),
  rec("sws-aws-platform-read-s3-list", "plan-1-s1", "route53.amazonaws.com", "GetHostedZone", "2026-11-22T10:04:00Z")
].map((r) => Activity.normalise(r));
const gu = plain(g.grantedVsUsed("read-dns", events));
const lrr = gu.used.find((x) => x.action === "route53:ListResourceRecordSets");
ok(lrr && lrr.times === 2 && lrr.last === Date.parse("2026-11-22T10:02:00Z"), "used: how often and when last");
const ghz = gu.never.find((x) => x.action === "route53:GetHostedZone");
ok(ghz && ghz.refused === 1 && gu.refused === 1, "never used, with its refused attempt counted apart (a refusal is not use)");
ok(!gu.used.some((x) => x.action === "route53:GetHostedZone"), "another role's call is not this role's use");
ok(gu.window.from === Date.parse("2026-11-22T10:00:00Z") && gu.window.to === Date.parse("2026-11-22T10:04:00Z"), "the window is stated");
const s3o = plain(g.grantedVsUsed("read-s3-objects", events));
ok(s3o.cannotTell.some((x) => x.action === "s3:GetObject" && /data event/.test(x.why)) && !s3o.never.some((x) => x.action === "s3:GetObject"), "a data event the trail did not record: cannot tell, never 'never used'");
ok(plain(g.grantedVsUsed("read-s3-objects", events, { dataEvents: true })).never.some((x) => x.action === "s3:GetObject"), "with data events recorded, absence is evidence");
const adm = plain(g.grantedVsUsed("roles-admin", events));
ok(adm.inferred.some((x) => x.action === "iam:PassRole" && /Passes a role inside another call/.test(x.why)), "iam:PassRole: inferred, its own line");
const cf = Activity.normalise(Object.assign(rec("sws-aws-platform-roles-admin", "plan-9-s1", "cloudformation.amazonaws.com", "CreateChangeSet", "2026-11-22T11:00:00Z"), { requestParameters: { roleARN: "arn:aws:iam::" + A + ":role/x" } }));
ok(plain(g.grantedVsUsed("roles-admin", [cf])).used.some((x) => x.action === "iam:PassRole"), "a change set that names a role is PassRole used");
ok(g.grantedVsUsed("no-such", events) === null, "an unknown role is null");
throws(() => IamGraph(Object.assign({}, files, { actionEvents: null })).grantedVsUsed("read-dns", events), "grantedVsUsed needs the mapping");
const ses = g.sessionOf(events[1]);
ok(ses.plan === "7f3a9c" && ses.step === 2 && ses.role === "sws-aws-platform-read-dns", "sessionOf: plan and step from the session name");

// ---- (5) inventory over the twin's IAM reads ----
const assume = async (role) => {
  const r = await ctx.AwsTransport.fetch("https://sts.amazonaws.com/", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ Action: "AssumeRoleWithWebIdentity", RoleArn: "arn:aws:iam::" + A + ":role/" + role, RoleSessionName: "t", WebIdentityToken: "twin", Version: "2011-06-15" }).toString() });
  const t = await r.text(), gt = (k) => (new RegExp("<" + k + ">([^<]*)</" + k + ">").exec(t) || [])[1];
  return { accessKeyId: gt("AccessKeyId"), secretAccessKey: gt("SecretAccessKey"), sessionToken: gt("SessionToken") };
};
const creds = await assume("sws-aws-platform-read");
const send = async (req) => ctx.AwsTransport.fetch(req.url, { method: req.method, headers: await ctx.SigV4.sign({ method: req.method, url: req.url, headers: req.headers, body: req.body }, creds, req.region, req.service), body: req.body });
const iam = IamApi(send);
const twinRoles = (await IamApi.all((next) => iam.roles({ next }))).items;
const account = { roles: [] };
for (const r of twinRoles) {
  const statements = [];
  for (const n of (await IamApi.all((next) => iam.inline(r.name, { next }))).items) statements.push(...[].concat((await iam.inlineDocument(r.name, n)).Statement || []));
  for (const p of (await IamApi.all((next) => iam.attached(r.name, { next }))).items) statements.push(...[].concat(((await iam.policyDocument(p.arn)).document || {}).Statement || []));
  const full = await iam.role(r.name), attached = (await IamApi.all((next) => iam.attached(r.name, { next }))).items.map((p) => p.arn);
  account.roles.push({ name: r.name, arn: r.arn, path: r.path, serviceLinked: r.serviceLinked, lastUsed: full.lastUsed, boundary: full.boundary, trust: r.trust, attached, statements });
}
const inv = plain(g.inventory(account, { now: Date.parse("2026-12-01T00:00:00Z") }));
if (process.env.SHOW) console.log(inv.map((x) => [x.name, x.waysToGrant, x.findings.map((f) => f.rule + ":" + f.level + ":" + f.detail)]));
ok(inv.length === twinRoles.length && inv.every((x) => x.kind === "role" && typeof x.waysToGrant === "number"), "inventory: one row per twin role");
ok(inv.every((x, i) => i === 0 || inv[i - 1].waysToGrant >= x.waysToGrant), "sorted: ways to grant first");
const chg = inv.find((x) => x.name === "sws-aws-platform-change"), chgE1 = chg && chg.findings.find((f) => f.rule === "E1");
ok(chgE1 && chgE1.severity === "critical" && /on itself/.test(chgE1.detail), "the twin's change role can write its own policy: E1 critical (R-029)");
ok(inv.some((x) => x.site === false) && inv.every((x) => Array.isArray(x.findings) && x.findings.every((f) => f.rule && f.severity && f.level && f.plain)), "roles outside the catalogue are marked site false; findings are rule objects");
const users = plain(g.inventory({ users: [{ name: "ci", keys: [{ id: "AKIAEXAMPLEKEYABCD", lastUsed: "2026-10-01" }], statements: [{ Effect: "Allow", Action: "iam:PassRole", Resource: "*" }, { Effect: "Allow", Action: "ec2:RunInstances", Resource: "*" }] }, { name: "quiet" }] }));
ok(users[0].name === "ci" && users[0].keys[0].last4 === "ABCD" && !JSON.stringify(users).includes("AKIAEXAMPLE") && users[0].waysToGrant >= 1, "a user's key shows its last 4 characters only; ways to grant counted");
ok(users[1].lastUsed === null, "never used in IAM's window: null, sorted before any date among equals");

// ---- clean-up rules v1.1 (iam.aws.a's docs/iam/rules.json): every example in the file, as a test ----
const NOW = Date.parse("2026-12-01T00:00:00Z"), rules = files.rules.rules;
const OIDC = "arn:aws:iam::" + A + ":oidc-provider/token.actions.githubusercontent.com";
function roleFor(rule, ex) {
  const r = { name: "x", arn: ex.principal, statements: ex.statements || (ex.statement ? [ex.statement] : []), attached: ex.attached || [] };
  if (ex.role) { const lu = ex.role.RoleLastUsed || {}; r.lastUsed = lu.LastUsedDate ? { when: lu.LastUsedDate === "<10 days ago>" ? new Date(NOW - 10 * 86400000).toISOString() : lu.LastUsedDate } : null; }
  else r.lastUsed = { when: new Date(NOW).toISOString() };
  if (ex.trust) r.trust = ex.trust;
  if ("sub" in ex) r.trust = { Effect: "Allow", Principal: { Federated: OIDC }, Action: "sts:AssumeRoleWithWebIdentity",
    Condition: Object.assign({ StringEquals: { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" } }, {}) };
  if ("sub" in ex) { const op = ex.sub_operator || "StringLike"; r.trust.Condition[op] = Object.assign(r.trust.Condition[op] || {}, { "token.actions.githubusercontent.com:sub": ex.sub }); }
  return r;
}
let examples = 0;
for (const rule of rules) {
  for (const ex of rule.examples || []) {
    const fs = plain(g.findings(roleFor(rule, ex), { now: NOW, knownAccounts: ex.known, account: A })).filter((f) => f.rule === rule.id);
    const lv = (l) => fs.some((f) => f.level === l);
    if (ex.severity) ok(fs.some((f) => f.level === "finding" && f.severity === ex.severity), rule.id + " example at severity " + ex.severity + ", got " + JSON.stringify(fs.map((f) => f.severity)));
    const want = ex.mistake ? "mistake" : ex.finding ? "finding" : ex.information ? "information" : null;
    ok(want ? lv(want) : !lv("finding"), rule.id + " example " + JSON.stringify(ex).slice(0, 120) + " -> " + (want || "no finding") + ", got " + JSON.stringify(fs.map((f) => f.level)));
    if (ex.finding === false) ok(!lv("finding"), rule.id + ": a non-finding example raises no finding");
    examples++;
  }
}
ok(examples >= 18, "every rule's examples ran (" + examples + ")");
ok(rules.find((r) => r.id === "U2").available === false && plain(g.rules()).find((r) => r.id === "U2").available === false && !plain(g.findings({ name: "x", lastUsed: null }, { now: NOW })).some((f) => f.rule === "U2"), "U2 is not available in v3.1 and raises nothing");
ok(!plain(g.findings({ name: "x", trust: { Principal: { AWS: "arn:aws:iam::999999999999:root" } }, lastUsed: { when: "2026-11-30" } }, { now: NOW })).some((f) => f.rule === "T4"), "T4 shows nothing until the platform's account list exists");
const e1 = plain(g.findings({ name: "x", lastUsed: { when: "2026-11-30" }, boundary: { type: "Policy", arn: "arn:aws:iam::" + A + ":policy/b" }, statements: [{ Effect: "Allow", Action: "iam:*", Resource: "*" }] }, { now: NOW })).find((f) => f.rule === "E1");
ok(e1 && e1.level === "finding" && /a boundary is present, not evaluated/.test(e1.detail) && e1.evidence === "claimed" && /^The policy says/.test(e1.plain), "E1: iam:* matches as AWS does; a boundary never exempts and is named; claimed wording");
ok(!plain(g.findings({ name: "x", lastUsed: { when: "2026-11-30" }, statements: [{ Effect: "Allow", Action: "iam:PutRolePolicy", Resource: "arn:aws:iam::" + A + ":role/one" }] }, { now: NOW })).some((f) => f.rule === "E1"), "E1 is for actions on *: a single named resource raises nothing");
const R2 = "arn:aws:iam::" + A + ":role/";
const reach = plain(g.inventory({ roles: [
  { name: "hopper", arn: R2 + "hopper", lastUsed: { when: "2026-11-30" }, statements: [{ Effect: "Allow", Action: "sts:AssumeRole", Resource: R2 + "target" }, { Effect: "Allow", Action: "iam:AttachRolePolicy", Resource: R2 + "target" }] },
  { name: "target", arn: R2 + "target", lastUsed: { when: "2026-11-30" }, statements: [] },
  { name: "neighbour", arn: R2 + "neighbour", lastUsed: { when: "2026-11-30" }, statements: [{ Effect: "Allow", Action: "iam:AttachRolePolicy", Resource: R2 + "target" }] }] }, { now: NOW }));
const hop = reach.find((x) => x.name === "hopper").findings.find((f) => f.rule === "E1");
ok(hop && hop.severity === "critical" && hop.detail.includes(R2 + "target"), "E1: a grant on a role it can assume is critical (" + (hop && hop.detail) + ")");
ok(!reach.find((x) => x.name === "neighbour").findings.some((f) => f.rule === "E1"), "E1: a grant on a role it can neither be, assume nor pass is no finding");
const sl = plain(g.inventory({ roles: [{ name: "AWSServiceRoleForSupport", path: "/aws-service-role/support.amazonaws.com/", serviceLinked: true, lastUsed: null, statements: [{ Effect: "Allow", Action: "*", Resource: "*" }] }, { name: "wide", lastUsed: null, statements: [{ Effect: "Allow", Action: "*", Resource: "*" }] }] }, { now: NOW }));
ok(sl[0].name === "wide" && sl[1].serviceLinked && sl[1].findings.length === 0 && sl[1].waysToGrant === 0 && sl[1].managedNote === "AWS manages these", "roles AWS manages: never flagged, shown as AWS manages these, last");
ok(sl[0].findings.some((f) => f.rule === "W1") && sl[0].findings.some((f) => f.rule === "U1"), "a wide unused role: W1 and U1");
const noRules = IamGraph(Object.assign({}, files, { rules: undefined }));
ok(plain(noRules.inventory({ roles: [{ name: "wide", statements: [{ Effect: "Allow", Action: "*", Resource: "*" }] }] }))[0].findings.length === 0 && noRules.rules().length === 0, "without the rules file: no findings, still an inventory");

// ---- inputs and purity ----
throws(() => IamGraph({}), "IamGraph needs the catalogue");
throws(() => IamGraph({ catalogue: files.catalogue }), "IamGraph needs the behaviours");
throws(() => IamGraph({ catalogue: files.catalogue, behaviours: files.behaviours }), "IamGraph needs the escalation catalogue");
const hostile = plain(g.escalationPaths({ name: "<img src=x onerror=alert(1)>" + "x".repeat(5000), statements: [{ Sid: "<b>", Effect: "Allow", Action: "iam:Put*", Resource: "*" }] }));
ok(hostile.principal.name.length <= 2001 && hostile.paths.some((p) => p.via[0].sid === "<b>"), "account text comes back as capped plain strings (set as text)");
ok(IamGraph(Object.assign({}, files, { escalation: { entries: [{ id: "x", kind: "grant", match_groups: [["[bad"]], actions: [] }] } })).escalationPaths({ name: "p", statements: [{ Effect: "Allow", Action: "[bad", Resource: "*" }] }).paths.length === 1, "an odd pattern is matched literally, never thrown");
const src = readFileSync(new URL("../../site/api/iamgraph.js", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, "");
ok(!/\beval\(|new Function|innerHTML|document\.|localStorage|fetch\(|XMLHttpRequest|setTimeout|setInterval/.test(src), "no eval, DOM, storage, network or timers in iamgraph.js");

if (failures) { console.error(failures + " failed, " + passed + " passed"); process.exit(1); }
console.log("OK (iamgraph: " + passed + " checks; check_behaviours.py reproduced, five views, escalation apart, three states, the twin's inventory)");
