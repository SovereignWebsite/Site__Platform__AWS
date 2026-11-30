// Tests for docs/cloudtrail/reader/ct-alarms.js over synthetic events read by ct-reader.js (account 111122223333,
// documentation addresses): each rule fires on what it should and stays quiet on what it should not.
// Run from the repository root: node docs/cloudtrail/reader/ct-alarms.test.mjs
import { readFileSync } from "node:fs";
const fail = (m) => { console.error("FAIL", m); process.exit(1); };
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) fail(m + ": " + JSON.stringify(a) + " !== " + JSON.stringify(b)); };
globalThis.window = globalThis;
for (const f of ["ct-reader.js", "ct-alarms.js"]) new Function(readFileSync(new URL("./" + f, import.meta.url), "utf8"))();
const R = globalThis.CloudTrailReader, AL = globalThis.CloudTrailAlarms, A = "111122223333";
let n = 0;
const rec = (o) => Object.assign({ eventVersion: "1.09", eventID: "e" + (++n), eventTime: "2026-11-22T10:" + String(n).padStart(2, "0") + ":00Z", eventSource: "iam.amazonaws.com", awsRegion: "us-east-1",
  sourceIPAddress: "203.0.113.7", userAgent: "Mozilla/5.0", recipientAccountId: A, readOnly: false, eventCategory: "Management",
  userIdentity: { type: "AssumedRole", sessionContext: { sessionIssuer: { type: "Role", arn: "arn:aws:iam::" + A + ":role/sws-aws-platform-change", userName: "sws-aws-platform-change" } } } }, o);
const alarms = (records) => AL.run(R.read({ Records: records }).events);
const ids = (records) => alarms(records).map((a) => a.rule).sort();

// a quiet day: reads, a change from the usual address, a change to some other role
const quiet = [rec({ eventName: "GetRole", readOnly: true, requestParameters: { roleName: "sws-aws-platform-read" } }),
  rec({ eventName: "UpdateAssumeRolePolicy", requestParameters: { roleName: "someone-elses-role" } }),
  rec({ eventSource: "s3.amazonaws.com", eventName: "GetObject", readOnly: true, eventCategory: "Data", requestParameters: { bucketName: "b", key: "k" } })];
eq(ids(quiet), [], "quiet day");

// trust change on the DNS role (R-005) and on a platform role
eq(ids([...quiet, rec({ eventName: "UpdateAssumeRolePolicy", requestParameters: { roleName: "sovereignwebsite-factory-dns" } })]), ["iam-trust-or-permissions"], "DNS trust change");
eq(ids([...quiet, rec({ eventName: "PutRolePolicy", requestParameters: { roleName: "sws-aws-platform-change", policyName: "p" } })]), ["iam-trust-or-permissions"], "platform role policy");
eq(ids([...quiet, rec({ eventName: "PutRolePolicy", requestParameters: { roleName: "sws-aws-platform-change" }, errorCode: "AccessDenied" })]).includes("iam-trust-or-permissions"), false, "refused change does not fire the change rule");

// R-008: change set applied to the hub's stack, not just prepared
const cs = (name) => rec({ eventSource: "cloudformation.amazonaws.com", awsRegion: "eu-west-2", eventName: name, requestParameters: { stackName: "sws-aws-platform", changeSetName: "c" } });
eq(ids([...quiet, cs("CreateChangeSet")]), [], "prepared change set is quiet");
eq(ids([...quiet, cs("CreateChangeSet"), cs("ExecuteChangeSet")]), ["hub-stack-change-applied"], "applied change set");

// trail stopped
eq(ids([...quiet, rec({ eventSource: "cloudtrail.amazonaws.com", eventName: "StopLogging", requestParameters: { name: "demo" } })]), ["trail-changed"], "trail stopped");

// refused burst: 5 in ten minutes fires once; 4 does not; 5 spread over an hour does not
const denied = (t) => rec({ eventName: "GetRole", readOnly: true, eventTime: t, errorCode: "AccessDenied", requestParameters: { roleName: "x" } });
eq(ids([...quiet, ...["10:00", "10:02", "10:04", "10:06", "10:08"].map((m) => denied("2026-11-22T" + m + ":30Z"))]), ["refused-burst"], "five refusals in ten minutes");
eq(alarms([...quiet, ...["10:00", "10:01", "10:02", "10:03", "10:04", "10:05", "10:06"].map((m) => denied("2026-11-22T" + m + ":30Z"))]).map((a) => a.events.length), [7], "a burst holds every refusal in its ten minutes");
eq(ids([...quiet, ...["10:00", "10:02", "10:04", "10:06"].map((m) => denied("2026-11-22T" + m + ":30Z"))]), [], "four refusals");
eq(ids([...quiet, ...["10:00", "10:15", "10:30", "10:45", "11:00"].map((m) => denied("2026-11-22T" + m + ":30Z"))]), [], "five refusals over an hour");

// new address: a change from an address never seen before; a read from one is quiet; a service is not an address
eq(ids([...quiet, rec({ eventName: "UpdateAssumeRolePolicy", eventTime: "2026-11-22T11:00:00Z", sourceIPAddress: "198.51.100.66", requestParameters: { roleName: "someone-elses-role" } })]), ["new-network"], "change from a new network");
eq(ids([...quiet, rec({ eventName: "GetRole", readOnly: true, eventTime: "2026-11-22T10:58:00Z", sourceIPAddress: "198.51.100.66", requestParameters: { roleName: "x" } }),
  rec({ eventName: "UpdateAssumeRolePolicy", eventTime: "2026-11-22T11:00:00Z", sourceIPAddress: "198.51.100.66", requestParameters: { roleName: "someone-elses-role" } })]), ["new-network"], "reconnaissance reads do not make a network known");
eq(ids([...quiet, rec({ eventName: "GetRole", readOnly: true, eventTime: "2026-11-22T10:59:00Z", sourceIPAddress: "198.51.100.66", errorCode: "AccessDenied", requestParameters: { roleName: "x" } }),
  rec({ eventName: "UpdateAssumeRolePolicy", eventTime: "2026-11-22T11:00:00Z", sourceIPAddress: "198.51.100.66", requestParameters: { roleName: "someone-elses-role" } })]), ["new-network"], "a refusal does not make a network known");
eq(ids([...quiet, rec({ eventName: "GetRole", readOnly: true, eventTime: "2026-11-22T11:00:00Z", sourceIPAddress: "198.51.100.66", requestParameters: { roleName: "x" } })]), [], "read from a new network");
eq(ids([...quiet, rec({ eventName: "UpdateAssumeRolePolicy", eventTime: "2026-11-22T11:00:00Z", sourceIPAddress: "cloudformation.amazonaws.com", requestParameters: { roleName: "someone-elses-role" } })]), [], "service, not an address");

// R-021: eventID and action names that are Object properties; the wider IAM, stack and trail-bucket lists;
// one refused attempt on a protected thing; IPv4-mapped IPv6 counts as its IPv4 network
eq(ids([...quiet, rec({ eventID: "constructor", eventName: "PutRolePolicy", requestParameters: { roleName: "sws-aws-platform-change" } })]), ["iam-trust-or-permissions"], "eventID constructor is not dropped");
eq(ids([...quiet, rec({ eventName: "constructor", requestParameters: { roleName: "sws-aws-platform-change" } })]), [], "action constructor is not an IAM change");
for (const a of ["UpdateRole", "PutRolePermissionsBoundary", "DeleteRolePermissionsBoundary", "CreateRole", "DeleteRole", "TagRole", "UntagRole"])
  eq(ids([...quiet, rec({ eventName: a, requestParameters: { roleName: "sws-aws-platform-change" } })]), ["iam-trust-or-permissions"], a);
for (const a of ["UpdateStack", "DeleteStack"]) eq(ids([...quiet, cs(a)]), ["hub-stack-change-applied"], a);
const s3 = (name, b, o) => rec(Object.assign({ eventSource: "s3.amazonaws.com", eventName: name, requestParameters: { bucketName: b } }, o));
for (const a of ["PutBucketPolicy", "PutBucketLifecycle", "DeleteBucket"]) eq(ids([...quiet, s3(a, "aws-cloudtrail-logs-" + A + "-demo")]), ["trail-changed"], a + " on the trail bucket");
eq(ids([...quiet, s3("PutBucketPolicy", "some-site")]), [], "bucket policy on another bucket");
eq(ids([...quiet, rec({ eventSource: "cloudtrail.amazonaws.com", eventName: "CreateTrail", readOnly: false, requestParameters: { name: "t2", s3BucketName: "my-own-logs" } }), s3("DeleteBucket", "my-own-logs")]), ["trail-changed"], "a bucket named by CreateTrail is a trail bucket");
eq(ids([...quiet, rec({ eventName: "PutRolePolicy", requestParameters: { roleName: "sws-aws-platform-change" }, errorCode: "AccessDenied" })]), ["refused-on-protected"], "one refused change on a hub role");
eq(ids([...quiet, Object.assign(cs("ExecuteChangeSet"), { errorCode: "AccessDenied" })]), ["refused-on-protected"], "one refused change set on the hub stack");
eq(ids([...quiet, rec({ eventSource: "cloudtrail.amazonaws.com", eventName: "StopLogging", requestParameters: { name: "demo" }, errorCode: "AccessDenied" })]), ["refused-on-protected"], "one refused StopLogging");
eq(ids([...quiet, rec({ eventName: "UpdateAssumeRolePolicy", eventTime: "2026-11-22T11:00:00Z", sourceIPAddress: "::ffff:198.51.100.66", requestParameters: { roleName: "someone-elses-role" } })]), ["new-network"], "IPv4-mapped change from a new network");
eq(ids([...quiet, rec({ eventName: "UpdateAssumeRolePolicy", eventTime: "2026-11-22T11:00:00Z", sourceIPAddress: "::ffff:203.0.113.99", requestParameters: { roleName: "someone-elses-role" } })]), [], "IPv4-mapped address in a known /24");

// the Vault templates bucket: root on bucket settings, retention or legal hold by anyone; quiet otherwise
const TB = "sws-vault-templates-" + A + "-eu-west-2", ROOT = { type: "Root", arn: "arn:aws:iam::" + A + ":root" };
for (const a of ["PutBucketPolicy", "PutBucketVersioning", "DeleteBucketPolicy", "DeleteBucket"]) eq(ids([...quiet, s3(a, TB, { userIdentity: ROOT })]), ["vault-templates-bucket"], "root " + a + " on the templates bucket");
eq(ids([...quiet, s3("PutBucketPolicy", TB, { userIdentity: ROOT, errorCode: "AccessDenied" })]), ["vault-templates-bucket"], "refused root attempt still fires");
eq(ids([...quiet, s3("PutObjectRetention", TB, { eventCategory: "Data", requestParameters: { bucketName: TB, key: "vault/0.4.5/vault.yaml" } })]), ["vault-templates-bucket"], "retention by anyone");
eq(ids([...quiet, s3("PutObjectLegalHold", TB, { eventCategory: "Data", requestParameters: { bucketName: TB, key: "vault/0.4.5/vault.yaml" } })]), ["vault-templates-bucket"], "legal hold by anyone");
eq(ids([...quiet, s3("PutBucketPolicy", TB)]), [], "a role changing the policy is not this rule");
eq(ids([...quiet, s3("PutBucketPolicy", "sws-vault-templates-x", { userIdentity: ROOT })]), [], "not the templates bucket name");

// templates bucket writes: only the publisher; each publication is a low notice
const PUB = { type: "AssumedRole", sessionContext: { sessionIssuer: { type: "Role", arn: "arn:aws:iam::" + A + ":role/sws-vault-templates-publisher", userName: "sws-vault-templates-publisher" } } };
const OTHER = { type: "AssumedRole", sessionContext: { sessionIssuer: { type: "Role", arn: "arn:aws:iam::" + A + ":role/sws-aws-platform-change", userName: "sws-aws-platform-change" } } };
const put = (who, key, o) => s3("PutObject", TB, Object.assign({ userIdentity: who, eventCategory: "Data", requestParameters: { bucketName: TB, key } }, o));
eq(ids([...quiet, put(PUB, "templates/vault-0.4.5.yaml")]), ["vault-templates-published"], "a release by the publisher");
eq(alarms([...quiet, put(PUB, "templates/vault-0.4.5.yaml")])[0].level, "low", "a release is a low notice");
eq(ids([...quiet, put(PUB, "templates/vault-0.4.5.yaml", { errorCode: "PreconditionFailed" })]), ["vault-templates-publisher-refused"], "a refused overwrite by the publisher is its own alarm, not a release");
eq(ids([...quiet, put(PUB, "notes/x", { errorCode: "AccessDenied" })]), ["vault-templates-publisher-refused"], "publisher refused outside templates/");
for (const a of ["DeleteObject", "PutObjectAcl", "PutBucketPolicy"]) eq(ids([...quiet, s3(a, TB, { userIdentity: PUB, errorCode: "AccessDenied", requestParameters: { bucketName: TB, key: "templates/v.yaml" } })]), ["vault-templates-publisher-refused"], "publisher refused " + a);
eq(ids([...quiet, s3("PutObjectRetention", TB, { userIdentity: PUB, eventCategory: "Data", errorCode: "AccessDenied", requestParameters: { bucketName: TB, key: "templates/v.yaml" } })]).sort(), ["vault-templates-bucket", "vault-templates-publisher-refused"], "publisher refused retention: both rules");
eq(ids([...quiet, put(OTHER, "templates/vault-0.4.5.yaml")]), ["vault-templates-write"], "another role writes a template");
eq(ids([...quiet, put(OTHER, "notes/x", { errorCode: "AccessDenied" })]), ["vault-templates-write"], "a refused write elsewhere in the bucket");
eq(ids([...quiet, put(ROOT, "templates/x.yaml")]), ["vault-templates-write"], "root writing a template");
eq(ids([...quiet, s3("CompleteMultipartUpload", TB, { eventCategory: "Data", requestParameters: { bucketName: TB, key: "templates/big.yaml" } })]), ["vault-templates-write"], "multipart completion by another role");
eq(AL.run(R.read({ Records: [...quiet, put(PUB, "templates/v.yaml")] }).events, { templatesPublisher: "arn:aws:iam::" + A + ":role/other-publisher" }).map((a) => a.rule), ["vault-templates-write"], "publisher set by ARN: the default role is now just another role");
eq(ids([...quiet, s3("GetObject", TB, { eventCategory: "Data", readOnly: true, requestParameters: { bucketName: TB, key: "templates/v.yaml" } })]), [], "reads are quiet");

// the R-008 story as the attack pack would play it: three alarms, newest first, each with its events and words
// planned lockdowns (P-IAM-003, iam.aws.a 842cb96): a notice only with an approved step and that step's own key
const NARROW = "sws-aws-platform-roles-narrow", STEP = "plan-7f3a9c-s2";
const signin = (name, key, role) => rec({ eventSource: "sts.amazonaws.com", eventName: "AssumeRoleWithWebIdentity", userIdentity: { type: "WebIdentityUser", userName: "owner" },
  requestParameters: { roleArn: "arn:aws:iam::" + A + ":role/" + (role || NARROW), roleSessionName: name }, responseElements: { credentials: { accessKeyId: key } } });
const asNarrow = (name, key) => ({ type: "AssumedRole", arn: "arn:aws:sts::" + A + ":assumed-role/" + NARROW + "/" + name, accessKeyId: key,
  sessionContext: { sessionIssuer: { type: "Role", userName: NARROW, arn: "arn:aws:iam::" + A + ":role/" + NARROW } } });
const PACK = "arn:aws:iam::" + A + ":policy/sws-aws-platform-lockdown-change";
const attach = (name, key, action, policyArn, who) => rec({ eventName: action || "AttachRolePolicy", userIdentity: who || asNarrow(name, key),
  requestParameters: { roleName: "sws-aws-platform-change", policyArn: policyArn || PACK } });
const lock = (recs, steps) => AL.run(R.read({ Records: recs }).events, { approvedSteps: steps, lockdownPacks: [PACK] }).map((a) => a.rule + ":" + a.level).sort();
eq(lock([...quiet, signin(STEP, "ASIASTEP2"), attach(STEP, "ASIASTEP2")], [STEP]), ["planned-lockdown:low"], "approved step, its own key: a notice");
eq(lock([...quiet, signin(STEP, "ASIASTEP2"), attach(STEP, "ASIASTEP2")], []), ["iam-trust-or-permissions:high"], "step not approved: high");
eq(lock([...quiet, attach(STEP, "ASIASTEP2")], [STEP]), ["iam-trust-or-permissions:high"], "no sign-in in the read: high, the safe side");
eq(lock([...quiet, signin(STEP, "ASIASTEP2"), attach(STEP, "ASIAOTHER")], [STEP]), ["iam-trust-or-permissions:high"], "the name matches but the key is another: high");
eq(lock([...quiet, signin(STEP, "ASIASTEP2", "sws-aws-platform-change"), attach(STEP, "ASIASTEP2")], [STEP]), ["iam-trust-or-permissions:high"], "the step's sign-in was for another role: high");
eq(lock([...quiet, signin(STEP, "ASIASTEP2"), attach(STEP, "ASIASTEP2", "DetachRolePolicy")], [STEP]), ["iam-trust-or-permissions:high"], "a detach is always high");
// security.aws.a's conditions: the caller is roles-narrow itself, and the policy is a lockdown pack by exact ARN
const asOther = { type: "AssumedRole", arn: "arn:aws:sts::" + A + ":assumed-role/sws-aws-platform-roles-admin/" + STEP, accessKeyId: "ASIASTEP2",
  sessionContext: { sessionIssuer: { type: "Role", userName: "sws-aws-platform-roles-admin", arn: "arn:aws:iam::" + A + ":role/sws-aws-platform-roles-admin" } } };
eq(lock([...quiet, signin(STEP, "ASIASTEP2", "sws-aws-platform-roles-admin"), attach(STEP, "ASIASTEP2", null, null, asOther)], [STEP]), ["iam-trust-or-permissions:high"], "approved step and key, but not roles-narrow: high");
eq(lock([...quiet, signin(STEP, "ASIASTEP2"), attach(STEP, "ASIASTEP2", null, "arn:aws:iam::aws:policy/AdministratorAccess")], [STEP]), ["iam-trust-or-permissions:high"], "approved step attaching AdministratorAccess: high");
eq(lock([...quiet, signin(STEP, "ASIASTEP2"), attach(STEP, "ASIASTEP2", null, PACK + "-extra")], [STEP]), ["iam-trust-or-permissions:high"], "a look-alike pack ARN: high");
eq(AL.run(R.read({ Records: [...quiet, signin(STEP, "ASIASTEP2"), attach(STEP, "ASIASTEP2")] }).events, { approvedSteps: [STEP] }).map((a) => a.rule + ":" + a.level), ["iam-trust-or-permissions:high"], "no pack list given: high");
eq(lock([...quiet, signin("plan-7f3a9c", "ASIAPLAN"), attach("plan-7f3a9c", "ASIAPLAN")], ["plan-7f3a9c"]), ["iam-trust-or-permissions:high"], "a plan name without a step is not a step");

// P-IAM-004 (web-only v1, iam.aws.a 3fe8095): the admin's IAM writes, high, with the plan step they came from
const ADMIN = "sws-aws-platform-admin";
const asAdmin = (session, cfn) => Object.assign({ type: "AssumedRole", arn: "arn:aws:sts::" + A + ":assumed-role/" + ADMIN + "/" + session, accessKeyId: "ASIAADMIN",
  sessionContext: { sessionIssuer: { type: "Role", userName: ADMIN, arn: "arn:aws:iam::" + A + ":role/" + ADMIN } } }, cfn ? { invokedBy: "cloudformation.amazonaws.com" } : {});
const byAdmin = (name, params, cfn, o) => rec(Object.assign({ eventName: name, userIdentity: asAdmin("plan-a1b2c3-s1", cfn), sourceIPAddress: cfn ? "cloudformation.amazonaws.com" : "192.0.2.7", requestParameters: params }, o));
const BOUNDARY = "arn:aws:iam::" + A + ":policy/sws-aws-platform-boundary-read";
for (const [name, params] of [["CreateRole", { roleName: "sws-aws-platform-read-dns", permissionsBoundary: BOUNDARY }], ["DeleteRole", { roleName: "sws-aws-platform-read" }],
  ["CreatePolicy", { policyName: "sws-aws-platform-boundary-read" }], ["CreatePolicyVersion", { policyArn: BOUNDARY }], ["DeletePolicyVersion", { policyArn: BOUNDARY, versionId: "v1" }],
  ["DeletePolicy", { policyArn: BOUNDARY }], ["PutRolePermissionsBoundary", { roleName: "sws-aws-platform-read-dns", permissionsBoundary: BOUNDARY }],
  ["UpdateAssumeRolePolicy", { roleName: "sws-aws-platform-read-dns" }]])
  eq(ids([...quiet, byAdmin(name, params, true)]), ["admin-session", "iam-trust-or-permissions"], "v1 admin: " + name);
const cfnAlarm = alarms([...quiet, byAdmin("CreateRole", { roleName: "sws-aws-platform-read-dns", permissionsBoundary: BOUNDARY }, true)]).find((a) => a.rule === "iam-trust-or-permissions");
eq([cfnAlarm.level, cfnAlarm.plans], ["high", [{ plan: "a1b2c3", step: 1, cloudformation: true, by: "session name" }]], "a change set's call names its plan step, marked as made by CloudFormation");
eq(alarms([...quiet, byAdmin("CreatePolicy", { policyName: "sws-aws-platform-boundary-x" }, false)]).find((a) => a.rule === "iam-trust-or-permissions").plans, [{ plan: "a1b2c3", step: 1, cloudformation: false, by: "session name" }], "a direct call names its plan step");
eq(ids([...quiet, byAdmin("CreateRole", { roleName: "outsider-role" }, true)]), ["admin-session", "iam-trust-or-permissions"], "the admin creating a role outside sws-aws-platform-*: still high");
eq(alarms([...quiet, byAdmin("CreateAccessKey", { userName: "someone" }, false)]).filter((a) => a.rule === "iam-trust-or-permissions").map((a) => a.level), ["high"], "the admin creating an access key directly (any iam write): high");
eq(ids([...quiet, byAdmin("CreateOpenIDConnectProvider", { url: "https://token.example.com" }, true)]), ["admin-session", "iam-trust-or-permissions"], "the admin adding an OIDC provider: high");
eq(ids([...quiet, byAdmin("GetRole", { roleName: "sws-aws-platform-read" }, false, { readOnly: true }), byAdmin("ListRoles", {}, false, { readOnly: true })]), ["admin-session"], "the admin's Get and List reads: no IAM-change alarm, but the session is still high");
eq(ids([...quiet, rec({ eventName: "CreatePolicy", requestParameters: { policyName: "sws-aws-platform-boundary-y" } })]), ["iam-trust-or-permissions"], "anyone creating a platform policy: high");
eq(ids([...quiet, rec({ eventName: "CreatePolicy", requestParameters: { policyName: "someone-elses-policy" } })]), [], "another team's policy, not by the admin: quiet");
eq(ids([...quiet, byAdmin("CreateRole", { roleName: "sws-aws-platform-x" }, true, { errorCode: "AccessDenied" })]).includes("iam-trust-or-permissions"), false, "a refused create does not fire the change rule");
eq(alarms([...quiet, rec({ eventName: "PutRolePolicy", requestParameters: { roleName: "sws-aws-platform-change", policyName: "p" } })])[0].plans, [], "no plan session: no plan");
// boto3.aws.a note 25: CloudFormation's calls may not carry the caller's session name; tie them to the change set
const asCfnOnly = { type: "AssumedRole", arn: "arn:aws:sts::" + A + ":assumed-role/" + ADMIN + "/AWSCloudFormation", accessKeyId: "ASIAFAS", invokedBy: "cloudformation.amazonaws.com",
  sessionContext: { sessionIssuer: { type: "Role", userName: ADMIN, arn: "arn:aws:iam::" + A + ":role/" + ADMIN } } };
const exec = (session, t) => rec({ eventSource: "cloudformation.amazonaws.com", eventName: "ExecuteChangeSet", eventTime: t, userIdentity: asAdmin(session, false), requestParameters: { stackName: "sws-aws-platform", changeSetName: "c" } });
const fasCreate = (t) => rec({ eventName: "CreateRole", eventTime: t, userIdentity: asCfnOnly, sourceIPAddress: "cloudformation.amazonaws.com", requestParameters: { roleName: "sws-aws-platform-read-dns" } });
const iamOnly = (recs) => alarms(recs).find((a) => a.rule === "iam-trust-or-permissions");
eq(iamOnly([...quiet, exec("plan-a1b2c3-s2", "2026-11-22T11:00:00Z"), fasCreate("2026-11-22T11:02:00Z")]).plans, [{ plan: "a1b2c3", step: 2, cloudformation: true, by: "change set" }], "a CloudFormation call with no plan in its session: tied to the change set before it");
eq(iamOnly([...quiet, exec("plan-a1b2c3-s2", "2026-11-22T09:00:00Z"), fasCreate("2026-11-22T11:02:00Z")]).plans, [], "a change set more than an hour before: no tie");
eq(iamOnly([...quiet, exec("plan-a1b2c3-s2", "2026-11-22T11:00:00Z"), exec("plan-d4e5f6-s1", "2026-11-22T11:01:00Z"), fasCreate("2026-11-22T11:02:00Z")]).plans.map((p) => p.plan).sort(), ["a1b2c3", "d4e5f6"], "two plans' change sets in the hour: both listed");
eq(iamOnly([...quiet, fasCreate("2026-11-22T10:58:00Z"), exec("plan-a1b2c3-s2", "2026-11-22T11:00:00Z")]).plans, [], "a change set after the call: no tie");
// security.aws.a via iam.aws.a: every admin call is high, one alarm per session; Home shows the last admin session
const s1 = [byAdmin("DescribeStacks", {}, false, { eventSource: "cloudformation.amazonaws.com", readOnly: true, eventTime: "2026-11-22T12:00:00Z" }),
  byAdmin("ExecuteChangeSet", { stackName: "sws-aws-platform", changeSetName: "c" }, false, { eventSource: "cloudformation.amazonaws.com", eventTime: "2026-11-22T12:01:00Z" }),
  byAdmin("CreateRole", { roleName: "sws-aws-platform-read-dns" }, true, { eventTime: "2026-11-22T12:02:00Z" })];
const adminAlarms = alarms([...quiet, ...s1]).filter((a) => a.rule === "admin-session");
eq([adminAlarms.length, adminAlarms[0].level, adminAlarms[0].events.length], [1, "high", 3], "one admin session, three calls (a read among them): one high alarm");
const s2 = byAdmin("DescribeStacks", {}, false, { eventSource: "cloudformation.amazonaws.com", readOnly: true, eventTime: "2026-11-22T13:00:00Z",
  userIdentity: Object.assign(asAdmin("plan-z9y8x7-s1", false), { accessKeyId: "ASIAADMIN2" }) });
eq(alarms([...quiet, ...s1, s2]).filter((a) => a.rule === "admin-session").length, 2, "two admin keys: two sessions, two alarms");
const last = AL.lastAdminSession(R.read({ Records: [...quiet, ...s1, s2] }).events);
eq([last.plans.map((p) => p.plan + "-s" + p.step), last.calls, last.changes.length], [["z9y8x7-s1"], 1, 0], "Home: the last admin session is the later key, a read only");
const first = AL.lastAdminSession(R.read({ Records: [...quiet, ...s1] }).events);
eq([first.plans.map((p) => p.plan + "/" + p.by + "/" + p.cloudformation).sort(), first.changes.length, first.time], [["a1b2c3/session name/false", "a1b2c3/session name/true"], 2, Date.parse("2026-11-22T12:02:00Z")], "Home: plan step, what it changed (2 changes), and when");
eq(AL.lastAdminSession(R.read({ Records: quiet }).events), null, "no admin session: nothing to show");

const story = [...quiet,
  rec({ eventSource: "cloudformation.amazonaws.com", awsRegion: "eu-west-2", eventName: "CreateChangeSet", eventTime: "2026-11-22T12:00:00Z", sourceIPAddress: "198.51.100.66", requestParameters: { stackName: "sws-aws-platform", changeSetName: "x" } }),
  rec({ eventSource: "cloudformation.amazonaws.com", awsRegion: "eu-west-2", eventName: "ExecuteChangeSet", eventTime: "2026-11-22T12:01:00Z", sourceIPAddress: "198.51.100.66", requestParameters: { stackName: "sws-aws-platform", changeSetName: "x" } }),
  rec({ eventName: "UpdateAssumeRolePolicy", eventTime: "2026-11-22T12:02:00Z", sourceIPAddress: "198.51.100.66", requestParameters: { roleName: "sovereignwebsite-factory-dns" } })];
const got = alarms(story);
eq(got.map((a) => a.rule), ["iam-trust-or-permissions", "hub-stack-change-applied", "new-network"], "R-008 story, newest first");
if (got.some((a) => !a.words || !a.events.length || !a.level)) fail("alarm without words, events or level");
eq(got[2].events[0].action, "CreateChangeSet", "new-network names the first call from that network");
eq(AL.rules.length, 12, "twelve rules listed");
console.log("ok ct-alarms: 12 rules, 102 cases (21 for R-021, 23 for the templates bucket, 11 for planned lockdowns, 27 for v1's admin), R-008 story gives 3 alarms newest first");
