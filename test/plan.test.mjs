import { readFileSync } from "node:fs";
import vm from "node:vm";
const ctx = { crypto: globalThis.crypto, TextEncoder }; ctx.globalThis = ctx;
vm.runInNewContext(readFileSync(new URL("../site/plan.js", import.meta.url), "utf8"), ctx);
const plan = JSON.parse(readFileSync(new URL("../site/plans/2026-11-22__iac-dns-trust.json", import.meta.url), "utf8"));
const K = "token.actions.githubusercontent.com:sub";
const before = { Version: "2012-10-17", Statement: [{ Effect: "Allow",
  Principal: { Federated: "arn:aws:iam::000000000000:oidc-provider/token.actions.githubusercontent.com" },
  Action: "sts:AssumeRoleWithWebIdentity",
  Condition: { StringEquals: { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" },
    "ForAnyValue:StringEquals": { [K]: ["repo:SovereignWebsite@358722364/SovereignWebsite__Factory@1464324035:environment:apply",
      "repo:SovereignWebsite/SovereignWebsite__Factory:environment:apply"] } } }] };
const fail = (m) => { console.error("FAIL", m); process.exit(1); };
const r = ctx.Plans.apply(before, plan);
const subs = r.after.Statement[0].Condition["ForAnyValue:StringEquals"][K];
if (subs.length !== 3 || subs[0] !== plan.add[0] || subs[1] !== before.Statement[0].Condition["ForAnyValue:StringEquals"][K][0]) fail("subjects " + JSON.stringify(subs));
const strip = (p) => { const c = JSON.parse(JSON.stringify(p)); delete c.Statement[0].Condition["ForAnyValue:StringEquals"]; return JSON.stringify(c); };
if (strip(r.after) !== strip(before)) fail("changed something else");
if (before.Statement[0].Condition["ForAnyValue:StringEquals"][K].length !== 2) fail("mutated the input");
if (!ctx.Plans.apply(r.after, plan).unchanged) fail("not idempotent");
const single = JSON.parse(JSON.stringify(before)); delete single.Statement[0].Condition["ForAnyValue:StringEquals"];
single.Statement[0].Condition.StringEquals[K] = "repo:x";
if (ctx.Plans.apply(single, plan).after.Statement[0].Condition.StringEquals[K].length !== 2) fail("single value");
const none = JSON.parse(JSON.stringify(single)); delete none.Statement[0].Condition.StringEquals[K];
try { ctx.Plans.apply(none, plan); fail("accepted a policy without the key"); } catch (e) { if (!/expected one/.test(e.message)) throw e; }
console.log("OK (plan iac-dns-trust)");
// IAM returns the same policy with keys in another order: that is the same policy.
const reordered = JSON.parse(JSON.stringify(before)); const c = reordered.Statement[0].Condition;
reordered.Statement[0].Condition = { "ForAnyValue:StringEquals": c["ForAnyValue:StringEquals"], StringEquals: c.StringEquals };
if (!ctx.Plans.same(before, reordered)) fail("key order treated as a change");
const changed = JSON.parse(JSON.stringify(before)); changed.Statement[0].Condition["ForAnyValue:StringEquals"][K].reverse();
if (ctx.Plans.same(before, changed)) fail("a real change not seen");
console.log("OK (plan same)");
const d = ctx.Plans.lineDiff("a\nb\nc", "a\nx\nc\nd");
if (d.map((x) => x.op + x.line).join(",") !== " a,-b,+x, c,+d") fail("lineDiff " + JSON.stringify(d));
const o = "https://aws.platform.sovereignweb.site";
const p1 = ctx.Plans.corsPlan({}, o); if (p1.patch[0].path !== "/CorsConfiguration") fail("cors new");
const p2 = ctx.Plans.corsPlan({ CorsConfiguration: { CorsRules: [{ Id: "theirs", AllowedOrigins: ["https://x"], AllowedMethods: ["PUT"] }] } }, o);
if (p2.patch[0].path !== "/CorsConfiguration/CorsRules/-" || p2.after.CorsRules.length !== 2 || p2.after.CorsRules[0].Id !== "theirs") fail("cors keep");
if (!ctx.Plans.corsPlan({ CorsConfiguration: p2.after }, o).unchanged) fail("cors idempotent");
console.log("OK (plan diff and cors)");
// Step 5: remove the Factory subject from the live policy shape (plain StringEquals, a list of two).
const rm = JSON.parse(readFileSync(new URL("../site/plans/2026-11-23__iac-dns-trust-remove-factory.json", import.meta.url), "utf8"));
const iac = "repo:SovereignWebsite@358722364/SovereignWebsite__IaC@1464324035:environment:apply";
const live = { Version: "2012-10-17", Statement: [{ Effect: "Allow", Principal: { Federated: "arn:aws:iam::000000000000:oidc-provider/token.actions.githubusercontent.com" }, Action: "sts:AssumeRoleWithWebIdentity",
  Condition: { StringEquals: { [K]: [iac, "repo:SovereignWebsite@358722364/SovereignWebsite__Factory@1464324035:environment:apply"], "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" } } }] };
const r5 = ctx.Plans.apply(live, rm);
if (JSON.stringify(r5.after.Statement[0].Condition.StringEquals[K]) !== JSON.stringify([iac]) || r5.after.Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:aud"] !== "sts.amazonaws.com") fail("remove " + JSON.stringify(r5.after));
if (!ctx.Plans.apply(r5.after, rm).unchanged) fail("remove not idempotent");
try { ctx.Plans.apply({ Statement: [{ Condition: { StringEquals: { [K]: rm.remove[0] } } }] }, rm); fail("removed the last subject"); } catch (e) { if (!/refused/.test(e.message)) throw e; }
console.log("OK (plan remove factory subject)");
if (!ctx.Plans.sameTemplate("A: 1\nParameters:\n  X:\n    Type: String\n    Default: \"v\"\n", "A: 1\nParameters:\n  X:\n    Type: String\n")) fail("sameTemplate defaults");
if (ctx.Plans.sameTemplate("A: 1\n", "A: 2\n")) fail("sameTemplate diff");
console.log("OK (plan same template)");
// IAM reads a list of one back as the bare value: the same policy.
if (!ctx.Plans.same({ a: ["x"] }, { a: "x" }) || ctx.Plans.same({ a: ["x", "y"] }, { a: "x" })) fail("same list-of-one");
console.log("OK (plan same, IAM list of one)");

// The narrower change-set refusal (security.aws.a, 2b.3).
{
  const R = (t, c) => ctx.Plans.refuseChangeSet(t, c);
  const role = (logicalId, details, extra) => Object.assign({ action: "Modify", logicalId, physicalId: logicalId === "PlatformRead" ? "sws-aws-platform-read" : "sws-aws-platform-change", type: "AWS::IAM::Role", replacement: "False", details }, extra || {});
  const prop = (name) => ({ attribute: "Properties", name });
  if (R("Resources: {}", [role("PlatformRead", [prop("Description")]), role("PlatformChange", [{ attribute: "Tags" }])]).length) fail("refused a description or tag change");
  if (R("Resources: {}", [{ action: "Add", logicalId: "Bucket", type: "AWS::S3::Bucket" }]).length) fail("refused a non-IAM change");
  for (const n of ["Policies", "AssumeRolePolicyDocument", "ManagedPolicyArns", "PermissionsBoundary"]) {
    if (R("", [role("PlatformChange", [prop(n)])]).length !== 1) fail("allowed a change to " + n);
    if (R("", [role("x", [prop(n)], { physicalId: "sws-aws-platform-read" })]).length !== 1) fail("missed the role by physical id: " + n);
  }
  if (!R("", [role("PlatformRead", [])]).length) fail("allowed a modification without details");
  if (!R("", [role("PlatformRead", [prop("Description")], { replacement: "Conditional" })]).length) fail("allowed a replacement");
  if (!R("", [role("PlatformRead", [prop(undefined)])]).length) fail("allowed an unnamed property");
  if (!R("", [{ action: "Remove", logicalId: "PlatformChange", physicalId: "sws-aws-platform-change", type: "AWS::IAM::Role" }]).length) fail("allowed removing a role");
  if (!R("", [{ action: "Add", logicalId: "Extra", type: "AWS::IAM::Policy" }]).length) fail("allowed an IAM policy from outside the roles");
  if (!R("", [{ action: "Add", logicalId: "Hook", type: "Custom::Thing" }]).length) fail("allowed a custom resource");
  if (!R("Transform: AWS::Serverless-2016-10-31\nResources: {}", []).length) fail("allowed a YAML Transform");
  if (!R("{\"Transform\": \"X\", \"Resources\": {}}", []).length) fail("allowed a JSON Transform");
  if (!R("Resources:\n  X:\n    Type: AWS::CloudFormation::CustomResource\n", []).length) fail("allowed a custom resource in the template");
  console.log("OK (narrower change-set refusal)");
}

// Reviewed exceptions (Dinis, 8 Dec 2026, cl-2.aws.dev's session): only for the pinned v2.3a and v2.3b templates.
{
  const tA = readFileSync(new URL("../site/cloudformation/bootstrap.yaml", import.meta.url), "utf8");
  const tB = readFileSync(new URL("../site/cloudformation/bootstrap-v2.3b-draft.yaml", import.meta.url), "utf8");
  const hA = await ctx.Plans.templateHash(tA), hB = await ctx.Plans.templateHash(tB);
  if (!ctx.Plans.REVIEWED[hA] || !ctx.Plans.REVIEWED[hB]) fail("the reviewed templates' hashes are not pinned (a template changed after review?)");
  const P = ['GoogleClientId', 'GoogleSub'];
  const R = (t, c, h, keys = P) => ctx.Plans.refuseChangeSet(t, c, h, keys);
  const pol = { action: "Modify", logicalId: "PlatformChange", physicalId: "sws-aws-platform-change", type: "AWS::IAM::Role", replacement: "False", details: [{ attribute: "Properties", name: "Policies" }] };
  const add = { action: "Add", logicalId: "PlatformReadS3List", physicalId: "", type: "AWS::IAM::Role", replacement: "", details: [] };
  if (R(tA, [pol], hA).length) fail("v2.3a: refused its reviewed change");
  if (!R(tA, [pol], null).length) fail("v2.3a change allowed without the pinned hash");
  if (!R(tA, [pol], "0".repeat(64)).length) fail("v2.3a change allowed under another hash");
  if (!R(tA, [add], hA).length) fail("v2.3a allowed adding a role (only v2.3b may)");
  if (R(tB, [pol, add], hB).length) fail("v2.3b: refused its reviewed changes");
  if (R(tB, [add], hB).length) fail("v2.3b after v2.3a: refused adding the reviewed role");
  if (!R(tB, [{ ...pol, details: [{ attribute: "Properties", name: "AssumeRolePolicyDocument" }] }], hB).length) fail("v2.3b allowed a trust change");
  if (!R(tB, [{ ...pol, logicalId: "PlatformRead", physicalId: "sws-aws-platform-read" }], hB).length) fail("v2.3b allowed the read role's policies");
  if (!R(tB, [{ ...pol, replacement: "True" }], hB).length) fail("v2.3b allowed a replacement");
  if (!R(tB, [{ ...pol, details: [] }], hB).length) fail("v2.3b allowed an undetailed change");
  if (!R(tB, [add, { ...add, logicalId: "Other" }], hB).length) fail("v2.3b allowed a second new role");
  if (!R(tB, [add, { action: "Add", logicalId: "P", type: "AWS::IAM::Policy", details: [] }], hB).length) fail("v2.3b allowed another IAM resource");
  // cl-2.aws.iam gen 2: the trust comes from parameters, so the exception needs every parameter kept as it was.
  if (JSON.stringify(ctx.Plans.templateParameters(tB)) !== JSON.stringify(P)) fail("templateParameters did not read GoogleClientId and GoogleSub");
  if (!R(tB, [add], hB, ['GoogleClientId']).length) fail("allowed the new role with GoogleSub not kept at its previous value");
  if (!R(tB, [add], hB, []).length) fail("allowed the new role with no parameter kept");
  const withDefault = tB.replace(/(\n  GoogleSub:\n    Type: String\n)/, "$1    Default: \"999\"\n");
  if (withDefault === tB) fail("test could not add a Default line");
  if (!R(withDefault, [add], await ctx.Plans.templateHash(withDefault)).length) fail("a template with a Default line kept the pinned exception");
  console.log("OK (reviewed exceptions, pinned)");
}
