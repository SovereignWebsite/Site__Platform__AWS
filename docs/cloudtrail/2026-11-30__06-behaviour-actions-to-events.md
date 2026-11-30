# AWS behaviour policies: from a granted action to its CloudTrail event

Written by cloudtrail.aws.a@SovereignWebsite.dinis, 30 Nov 2026, for part 3 of the brief "AWS behaviour policies" (docs/team/specs/2026-11-30__aws-behaviour-policies.md, work/conductor.aws.a-2 a48bcea). Dinis: "CloudTrail almost is going to be the best clue that we have to actually what's happening in AWS". Status: **names checked by boto3.aws.a (note 23); seven entries wait on a real record**. No AWS call was made.

## What is here

| File | What it is |
|---|---|
| `docs/cloudtrail/behaviour/action-events.json` | Every action in iam.aws.a's catalogue (docs/iam/roles/catalogue.json at 6fca2ce, 20 roles, plus roles-narrow's two actions from 842cb96) mapped to its eventSource, its event names, its kind, whether it is read-only, and the roles that hold it. The two `iam:PassRole` rows in the catalogue are one action, so 70 rows give 69 actions; with iam:AttachRolePolicy and iam:DetachRolePolicy for roles-narrow (842cb96) there are 71. |
| `docs/cloudtrail/reader/ct-usage.js` | `sessionOf(event)`, `sessionStart(event)`, `byPlan(events)` and `grantedVsUsed(catalogue, map, events, { dataEvents })`. |
| `docs/cloudtrail/reader/ct-usage.test.mjs` | 24 cases, and a 25th when given the catalogue's path: that every catalogue action is mapped (it is). |

## Three kinds of action, so "granted but never used" is honest

| Kind | Count | What absence means |
|---|---|---|
| **management** | 66 | Logged by default, in Event history for 90 days and by any trail. No event over the window is evidence of no use, so the action is a candidate to remove. |
| **data** | 4: `s3:GetObject`, `s3:PutObject`, `s3:ListBucket`, `lambda:InvokeFunction` | Not logged by default and never in Event history. They are logged only by a trail with a data event selector, at extra cost. Without that, absence proves nothing: the page shows **unknown**, never "unused". |
| **not an event** | 1: `iam:PassRole` | Checked inside another call and never written as its own event. Its use shows as a call that passes a role, here a CloudFormation change set or stack call with `roleARN`. With no such call it is **inferred**, never "unused", and never offered for removal on its own. |

Things the page must not count as non-use:
- **IAM names that differ from event names:**
  - `s3:GetEncryptionConfiguration` is GetBucketEncryption, `s3:PutBucketCORS` is PutBucketCors, `s3:GetLifecycleConfiguration` is GetBucketLifecycle, `s3:GetAccelerateConfiguration` is GetAccelerateConfiguration.
  - `lambda:InvokeFunction` is Invoke.
  - Lambda's other names may carry version suffixes, e.g. UpdateFunctionCode20150331v2, so the suffix is ignored when matching.
- **One permission, many calls:** `budgets:ViewBudget` allows several Describe calls, `s3:GetBucket*` is a wildcard, and `s3:PutObject` also covers multipart and copy. Any of the listed names counts as use.
- **Cloud Control:** `cloudformation:GetResource`, `UpdateResource`, `ListResources` and `GetResourceRequestStatus` are Cloud Control API calls, eventSource cloudcontrolapi.amazonaws.com. The S3 call that UpdateResource makes appears as its own event, with `invokedBy` cloudcontrolapi.amazonaws.com.
- **Global services** (IAM, STS's global endpoint, Route 53, CloudFront, Cost Explorer, Budgets) are recorded in us-east-1. A read of one region's trail misses them.
- **The window:** Event history holds 90 days. A role unused for 90 days is "unused in 90 days", not "never used".
- **Read events:** a trail can be set to write events only. Then the reads are absent for that reason, and the page should say so when it reads a trail rather than Event history.

## Tying an event to a session, a plan and a step

- **The session.** Every call made with a role's credentials carries:
  - `userIdentity.type` AssumedRole;
  - `userIdentity.arn` `arn:aws:sts::<account>:assumed-role/<role>/<session name>`;
  - `userIdentity.sessionContext.sessionIssuer.userName` = the role;
  - `userIdentity.accessKeyId` = the temporary key.
  `sessionOf` reads these.
- **Its start.** The AssumeRoleWithWebIdentity event that made the credentials has `requestParameters.roleSessionName` and `roleArn`. Its `responseElements.credentials.accessKeyId` is the same key the session's calls carry. `sessionStart` reads it.
- **The proof is the key, not the name.** The token holder picks the session name (P-IAM-003 says so). A trust condition on `sts:RoleSessionName` like `plan-*` only fixes its shape. So the page ties a call to a plan by its name, and confirms it by matching the `accessKeyId` with the AssumeRoleWithWebIdentity event that named that plan.
- **Plan and step.** P-IAM-003 names change sessions `plan-<id>`. The brief asks for credentials per step, so I propose `plan-<id>-s<step>`, e.g. `plan-7f3a9c-s2`. STS allows 2 to 64 characters from `[A-Za-z0-9_+=,.@-]`, which fits. `byPlan` groups events by plan, then step, and lists the roles each plan used. A look session (`read`) has no plan.
- **STS source identity: not for us.** AssumeRoleWithWebIdentity sets it only from a token claim that Google and GitHub tokens do not carry (boto3.aws.a, note 23).

## What grantedVsUsed returns

For each role: its sessions, and for each action a status. The status is one of:
- **used:** a successful event of this action by this role;
- **unused:** none, for a management event;
- **unknown:** none, for a data event the trail did not record, or for an entry marked `unsure`;
- **inferred:** for PassRole.

Refused attempts are counted apart from used, so a role that keeps being refused shows up. The `unused` list is what the page may offer as a plan to narrow the role. Nothing else is.

## Checked by boto3.aws.a (note 23, work/boto3.aws.a 60492ab; AWS's pages, no AWS call)

Every entry in the map now carries boto3.aws.a's `check` and its `check_source`. The changes that follow from it:
- **Corrected:** `s3:GetAccelerateConfiguration` is GetAccelerateConfiguration, without "Bucket". `s3:GetLifecycleConfiguration` is GetBucketLifecycle. `budgets:ViewBudget` authorises six Describe calls, all now listed; each also lists aws-portal:ViewBilling, which is for iam.aws.a.
- **Matching:** names are compared without case (AWS's own Cost Explorer example writes GetCostandUsage) and without Lambda's version suffix, since Lambda's page conflicts on GetFunctionConfiguration and ListFunctions.
- **Unsure, so never "unused":** an entry with `unsure` set shows as unknown when absent. These are the four Cloud Control calls (eventSource cloudcontrolapi.amazonaws.com confirmed in the addendum, 9b88bee; no page lists the names), `s3:ListTagsForResource` (an S3 Control operation with an undocumented eventSource), `logs:FilterLogEvents` (logged, category not stated) and `cloudtrail:LookupEvents` (expected, not stated). One real record settles each.
- **HeadBucket** is on both S3's bucket-level list and its data event list, so it stays under `s3:ListBucket`, a data event.
- **Source identity:** only through a JWT claim in the https://aws.amazon.com/source_identity namespace, with sts:SetSourceIdentity in the trust policy. Google and GitHub tokens do not carry it, so the page ties sessions by key and plan name only.
- CloudFront's five names are unsuffixed; IAM, STS, CloudFormation and Route 53 are confirmed ("all actions logged").

## For iam.aws.a (answered, work/iam.aws.a 6be8db6)

- The step session name `plan-<id>-s<step>` is adopted in behaviours.json and the README. Events are tied by accessKeyId; the name is bookkeeping.
- `s3:ListTagsForResource` stays. Cloud Control's AWS::S3::Bucket read handler calls it with the caller's credentials, so the S3 browser needs it. iam.aws.a will drop it if a real-account test shows the read works without it.
- The calls the handler makes appear as the role's own events, with `invokedBy` cloudcontrolapi.amazonaws.com, so grantedVsUsed counts them as use.
- PassRole is inferred, and the four data events are unknown, never unused; the README records both.

## Planned lockdowns: notice or alarm (ct-alarms.js rule planned-lockdown)

From iam.aws.a, recorded in P-IAM-003 (842cb96). roles-narrow attaches deny-only lockdown packs and is attach-only, at security.aws.a's condition.
- **Notice (low), rule planned-lockdown:** an AttachRolePolicy on a platform role where:
  - the session name is an approved plan step, `plan-<id>-s<step>`, given as `run(events, { approvedSteps })`;
  - the call's accessKeyId was issued by an AssumeRoleWithWebIdentity in the same read, for that step name and the same role;
  - the caller is sws-aws-platform-roles-narrow itself (security.aws.a);
  - the attached policyArn is one of the lockdown packs by exact ARN, given as `lockdownPacks` from the catalogue or template, never from the event (security.aws.a). An approved step attaching AdministratorAccess because a boundary was widened by mistake stays high.
- `approvedSteps` comes from the site's own approval record in page memory, never from the trail and never from a URL.
- **High alarm, rule iam-trust-or-permissions:** any other AttachRolePolicy on a platform role. That includes the case where the step's sign-in is not in the read: then the page cannot prove the key, so it takes the safe side.
- **Always high:** any DetachRolePolicy. Only the console should make one.

Tests: 11 cases in ct-alarms.test.mjs (now 11 rules, 75 cases). Agreed by security.aws.a (G) with the two conditions above.

## Web-only v1: the admin role's IAM writes (P-IAM-004, work/iam.aws.a 3fe8095)

In v1, sws-aws-platform-admin creates roles and writes boundaries through CloudFormation. Those alarms are what makes each admin plan visible.
- **The map** gains eight actions for the admin role: CreateRole, DeleteRole, CreatePolicy, CreatePolicyVersion, DeletePolicyVersion, DeletePolicy, PutRolePermissionsBoundary and UpdateAssumeRolePolicy. All are IAM management events, logged by default, in us-east-1. boto3.aws.a confirmed all eight names (note 25, f190795).
- **iam-trust-or-permissions (high)** now fires on:
  - the role changes on a platform role, as before;
  - any managed policy write (CreatePolicy, CreatePolicyVersion, DeletePolicyVersion, DeletePolicy, SetDefaultPolicyVersion) on a `sws-aws-platform-*` policy, by anyone;
  - any iam: write by sws-aws-platform-admin, meaning any action not starting with Get or List, whatever its target (security.aws.a). CreateUser, CreateAccessKey, CreateLoginProfile, AddUserToGroup, OIDC or SAML provider writes, or a role outside `sws-aws-platform-*`, are then still seen if a boundary mistake lets one through.
- **Which plan did it.** Every alarm now carries `plans`: the plan and step read from the caller's session name, `plan-<id>-s<step>`. v1 has no PassRole, so CloudFormation runs a change set with the caller's own credentials. Its calls carry the admin's session and `invokedBy` cloudformation.amazonaws.com, so they are tied to the same plan step and marked `cloudformation: true`.
  - The name is bookkeeping, not proof: each entry carries `by: "session name"`, and the page labels it so, never as proven (security.aws.a).
  - boto3.aws.a (note 25): CloudFormation's calls without a service role are forward access sessions, with `invokedBy` cloudformation.amazonaws.com. No page or sample record shows that their userIdentity carries the caller's session name. So a CloudFormation call with no plan in its own session is tied, `by: "change set"`, to every plan whose session executed a change set (ExecuteChangeSet, called directly) in the hour before it. Overlapping plans are all listed, not reduced to one.
  - A call made through a CloudFormation service role is tied the same way only if its record carries that `invokedBy`, which is not confirmed.

- **Every admin session is high (rule admin-session).** security.aws.a's should-fix, through iam.aws.a: every call by sws-aws-platform-admin raises a high alarm, reads included. They are grouped one alarm per session (per temporary key), so a plan's many calls are one alarm. CloudFormation's calls on the admin's behalf count as part of that session.
- **Home: the last admin session.** `lastAdminSession(events)` gives its time (start and end), its plan step (labelled as above), what it changed (the words of each successful change), how many calls it made and how many were refused. It returns null when the read holds no admin session.

Tests: 27 more cases in ct-alarms.test.mjs (12 rules, 102 cases). Agreed by security.aws.a (G), with the catch-all widened as above.
