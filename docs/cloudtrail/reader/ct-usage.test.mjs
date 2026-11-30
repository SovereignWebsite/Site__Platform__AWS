// Tests for docs/cloudtrail/reader/ct-usage.js and docs/cloudtrail/behaviour/action-events.json. Synthetic records
// only (account 111122223333, RFC 5737 addresses). Optional: pass iam.aws.a's catalogue.json to check that every
// catalogue action is mapped. Run from the repository root:
//   node docs/cloudtrail/reader/ct-usage.test.mjs [path/to/catalogue.json]
import { readFileSync } from "node:fs";
const fail = (m) => { console.error("FAIL", m); process.exit(1); };
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) fail(m + ": " + JSON.stringify(a) + " !== " + JSON.stringify(b)); };
globalThis.window = globalThis;
for (const f of ["./ct-reader.js", "./ct-usage.js"]) new Function(readFileSync(new URL(f, import.meta.url), "utf8"))();
const R = globalThis.CloudTrailReader, U = globalThis.CloudTrailUsage;
const MAP = JSON.parse(readFileSync(new URL("../behaviour/action-events.json", import.meta.url), "utf8"));
let cases = 0; const check = (a, b, m) => { cases++; eq(a, b, m); };
const A = "111122223333";

// the mapping file itself
for (const [a, m] of Object.entries(MAP.actions)) {
  if (!["management", "data", "not-an-event"].includes(m.kind)) fail(a + ": kind");
  if (m.kind !== "not-an-event" && (!m.eventSource || !m.eventNames.length)) fail(a + ": no event");
  if (m.logged_by_default !== (m.kind === "management")) fail(a + ": logged_by_default");
  if (!m.roles.length) fail(a + ": no role");
}
cases++;
check(Object.entries(MAP.actions).filter(([, m]) => m.kind === "data").map(([a]) => a).sort(),
  ["lambda:InvokeFunction", "s3:GetObject", "s3:ListBucket", "s3:PutObject"], "the four data events");
check(MAP.actions["iam:PassRole"].kind, "not-an-event", "PassRole is never its own event");
check([MAP.actions["s3:GetEncryptionConfiguration"].eventNames[0], MAP.actions["s3:PutBucketCORS"].eventNames[0], MAP.actions["cloudformation:UpdateResource"].eventSource],
  ["GetBucketEncryption", "PutBucketCors", "cloudcontrolapi.amazonaws.com"], "IAM names that differ from event names");
if (process.argv[2]) {
  const cat = JSON.parse(readFileSync(process.argv[2], "utf8")), want = new Set();
  for (const r of cat.roles) for (const a of [...(r.actions || []), ...(r.statements || []).flatMap((s) => [].concat(s.Action || []))]) want.add(a.split(" (")[0]);
  check([...want].filter((a) => !MAP.actions[a]), [], "every catalogue action is mapped");
}

// a small catalogue: two look roles, one change role, one look-sensitive role, roles-admin's PassRole
const CAT = { roles: [
  { id: "read-dns", risk: "look", role_name: "sws-aws-platform-read-dns", actions: ["route53:ListHostedZones", "route53:GetHostedZone", "route53:ListResourceRecordSets"] },
  { id: "dns-edit-records", risk: "change", role_name: "sws-aws-platform-dns-edit-records", actions: ["route53:ChangeResourceRecordSets", "route53:GetChange", "route53:ListResourceRecordSets"] },
  { id: "read-s3-objects", risk: "look-sensitive", role_name: "sws-aws-platform-read-s3-objects", actions: ["s3:GetObject"] },
  { id: "roles-admin", risk: "admin", role_name: "sws-aws-platform-roles-admin", actions: ["cloudformation:CreateChangeSet", "iam:PassRole (sws-aws-platform-cfn-roles only)"] }
] };
let n = 0;
const who = (role, session, key) => ({ type: "AssumedRole", arn: "arn:aws:sts::" + A + ":assumed-role/" + role + "/" + session, accessKeyId: key || "ASIAEXAMPLE" + role.length,
  sessionContext: { sessionIssuer: { type: "Role", userName: role, arn: "arn:aws:iam::" + A + ":role/" + role } } });
const rec = (o) => Object.assign({ eventVersion: "1.09", eventID: "u" + (++n), eventTime: "2026-11-30T10:" + String(n).padStart(2, "0") + ":00Z", awsRegion: "us-east-1",
  sourceIPAddress: "192.0.2.7", recipientAccountId: A, eventCategory: "Management", readOnly: false, requestParameters: {} }, o);
const records = [
  // the "point app.example.com at the new site" behaviour from the brief: plan 7f3a9c, three steps
  rec({ eventSource: "sts.amazonaws.com", eventName: "AssumeRoleWithWebIdentity", userIdentity: { type: "WebIdentityUser", userName: "owner" },
    requestParameters: { roleArn: "arn:aws:iam::" + A + ":role/sws-aws-platform-read-dns", roleSessionName: "plan-7f3a9c-s1" }, responseElements: { credentials: { accessKeyId: "ASIASTEP1" } } }),
  rec({ eventSource: "route53.amazonaws.com", eventName: "ListResourceRecordSets", readOnly: true, userIdentity: who("sws-aws-platform-read-dns", "plan-7f3a9c-s1", "ASIASTEP1"), requestParameters: { hostedZoneId: "Z0EXAMPLE" } }),
  rec({ eventSource: "route53.amazonaws.com", eventName: "ChangeResourceRecordSets", userIdentity: who("sws-aws-platform-dns-edit-records", "plan-7f3a9c-s2", "ASIASTEP2"), requestParameters: { hostedZoneId: "Z0EXAMPLE" } }),
  rec({ eventSource: "route53.amazonaws.com", eventName: "GetChange", readOnly: true, userIdentity: who("sws-aws-platform-dns-edit-records", "plan-7f3a9c-s2", "ASIASTEP2"), requestParameters: { id: "C0EXAMPLE" } }),
  // a refused call by the same change role, in the same step
  rec({ eventSource: "route53.amazonaws.com", eventName: "ChangeResourceRecordSets", userIdentity: who("sws-aws-platform-dns-edit-records", "plan-7f3a9c-s2", "ASIASTEP2"), errorCode: "AccessDenied", requestParameters: { hostedZoneId: "Z0OTHER" } }),
  // a look session with no plan
  rec({ eventSource: "route53.amazonaws.com", eventName: "ListHostedZones", readOnly: true, userIdentity: who("sws-aws-platform-read-dns", "read") }),
  // roles-admin passes the cfn-roles role in a change set
  rec({ eventSource: "cloudformation.amazonaws.com", eventName: "CreateChangeSet", userIdentity: who("sws-aws-platform-roles-admin", "plan-a1b2c3"), requestParameters: { stackName: "sws-aws-platform-roles", roleARN: "arn:aws:iam::" + A + ":role/sws-aws-platform-cfn-roles" } })
];
const events = R.read({ Records: records }).events;

// sessions and plans
const s = U.sessionOf(events.find((e) => e.action === "GetChange"));
check([s.role, s.name, s.plan, s.step, s.accessKeyId], ["sws-aws-platform-dns-edit-records", "plan-7f3a9c-s2", "7f3a9c", 2, "ASIASTEP2"], "session of an event");
check(U.sessionOf(events.find((e) => e.action === "ListHostedZones")).plan, null, "a look session has no plan");
const st = U.sessionStart(events.find((e) => e.action === "AssumeRoleWithWebIdentity"));
check([st.role, st.plan, st.step, st.accessKeyId], ["sws-aws-platform-read-dns", "7f3a9c", 1, "ASIASTEP1"], "the session's start ties name and key");
const plans = U.byPlan(events);
check(Object.keys(plans).sort(), ["7f3a9c", "a1b2c3"], "two plans");
check(Object.fromEntries(Object.entries(plans["7f3a9c"].steps).map(([k, v]) => [k, v.length])), { 1: 2, 2: 3 }, "plan 7f3a9c: step 1 has the sign-in and the read, step 2 three calls");
check(plans["7f3a9c"].roles.sort(), ["sws-aws-platform-dns-edit-records", "sws-aws-platform-read-dns"], "the roles each plan used");
check(["plan-x", "plan-7f3a9c-s12", "plan-!", "read"].map((x) => !!U.PLAN.exec(x)), [true, true, false, false], "session name pattern");

// granted against used
const g = Object.fromEntries(U.grantedVsUsed(CAT, MAP, events).map((r) => [r.role, r]));
check(g["read-dns"].unused, ["route53:GetHostedZone"], "read-dns: GetHostedZone granted, never used, and that absence counts");
check(g["dns-edit-records"].actions.find((x) => x.action === "route53:ChangeResourceRecordSets"), { action: "route53:ChangeResourceRecordSets", kind: "management", used: 1, refused: 1, status: "used" }, "a refused attempt is counted apart");
check(g["dns-edit-records"].unused, ["route53:ListResourceRecordSets"], "dns-edit-records: the listing is unused in this window");
check(g["read-s3-objects"].actions[0].status, "unknown", "s3:GetObject unused but unknown: data events were not recorded");
check(U.grantedVsUsed(CAT, MAP, events, { dataEvents: true }).find((r) => r.role === "read-s3-objects").actions[0].status, "unused", "with data events recorded, the absence counts");
check(g["roles-admin"].actions.find((x) => x.action === "iam:PassRole").status, "used", "PassRole inferred as used from a change set naming a role");
const noPass = U.grantedVsUsed(CAT, MAP, events.filter((e) => e.action !== "CreateChangeSet")).find((r) => r.role === "roles-admin");
check(noPass.actions.find((x) => x.action === "iam:PassRole").status, "inferred", "PassRole without such a call is inferred unused, never plain unused");
check(noPass.unused, ["cloudformation:CreateChangeSet"], "PassRole is never listed as removable on its own");

// boto3.aws.a's checks (note 23): names compared without case or Lambda's suffix; unsure events never unused
const CAT2 = { roles: [
  { id: "read-cost", risk: "look", role_name: "sws-aws-platform-read-cost", actions: ["ce:GetCostAndUsage", "ce:GetCostForecast"] },
  { id: "read-lambda", risk: "look", role_name: "sws-aws-platform-read-lambda", actions: ["lambda:GetFunctionConfiguration", "lambda:ListFunctions"] },
  { id: "s3-browse", risk: "look", role_name: "sws-aws-platform-s3-browse", actions: ["cloudformation:GetResource", "s3:ListTagsForResource", "s3:GetLifecycleConfiguration"] }
] };
const ev2 = R.read({ Records: [
  rec({ eventSource: "ce.amazonaws.com", eventName: "GetCostandUsage", readOnly: true, userIdentity: who("sws-aws-platform-read-cost", "read") }),
  rec({ eventSource: "lambda.amazonaws.com", eventName: "GetFunctionConfiguration20150331v2", readOnly: true, userIdentity: who("sws-aws-platform-read-lambda", "read") })
] }).events;
const g2 = Object.fromEntries(U.grantedVsUsed(CAT2, MAP, ev2).map((r) => [r.role, r]));
check(g2["read-cost"].actions.map((x) => x.status), ["used", "unused"], "GetCostandUsage counts as ce:GetCostAndUsage");
check(g2["read-lambda"].actions.map((x) => x.status), ["used", "unused"], "a suffixed Lambda name counts");
check(g2["s3-browse"].actions.map((x) => x.status), ["unknown", "unused", "unknown"], "unconfirmed Cloud Control and S3 Control events are unknown, a confirmed S3 read is unused");
check([MAP.actions["s3:GetAccelerateConfiguration"].eventNames, MAP.actions["s3:GetLifecycleConfiguration"].eventNames, MAP.actions["budgets:ViewBudget"].eventNames.length],
  [["GetAccelerateConfiguration"], ["GetBucketLifecycle"], 6], "boto3.aws.a's three corrections");
check(Object.values(MAP.actions).filter((m) => !m.check_source).length, 0, "every action carries boto3.aws.a's check");
console.log("ok ct-usage: " + Object.keys(MAP.actions).length + " actions mapped (" + Object.values(MAP.actions).filter((m) => m.kind === "data").length + " data events, 1 never an event), " + cases + " cases");
