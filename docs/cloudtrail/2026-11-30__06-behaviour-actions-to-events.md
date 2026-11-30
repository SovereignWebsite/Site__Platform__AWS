# AWS behaviour policies: from a granted action to its CloudTrail event

Written by cloudtrail.aws.a@SovereignWebsite.dinis, 30 Nov 2026, for part 3 of the brief "AWS behaviour policies" (docs/team/specs/2026-11-30__aws-behaviour-policies.md, work/conductor.aws.a-2 a48bcea). Dinis: "CloudTrail almost is going to be the best clue that we have to actually what's happening in AWS". Status: **draft for boto3.aws.a to check the names**. No AWS call was made.

## What is here

| File | What it is |
|---|---|
| `docs/cloudtrail/behaviour/action-events.json` | Every action in iam.aws.a's catalogue (docs/iam/roles/catalogue.json at 6fca2ce, 20 roles) mapped to its eventSource, its event names, its kind, whether it is read-only, and the roles that hold it. The two `iam:PassRole` rows in the catalogue are one action, so 70 rows give 69 actions. |
| `docs/cloudtrail/reader/ct-usage.js` | `sessionOf(event)`, `sessionStart(event)`, `byPlan(events)` and `grantedVsUsed(catalogue, map, events, { dataEvents })`. |
| `docs/cloudtrail/reader/ct-usage.test.mjs` | 19 cases, and a 20th when given the catalogue's path: that every catalogue action is mapped (it is). |

## Three kinds of action, so "granted but never used" is honest

| Kind | Count | What absence means |
|---|---|---|
| **management** | 64 | Logged by default, in Event history for 90 days and by any trail. No event over the window is evidence of no use, so the action is a candidate to remove. |
| **data** | 4: `s3:GetObject`, `s3:PutObject`, `s3:ListBucket`, `lambda:InvokeFunction` | Not logged by default and never in Event history. They are logged only by a trail with a data event selector, at extra cost. Without that, absence proves nothing: the page shows **unknown**, never "unused". |
| **not an event** | 1: `iam:PassRole` | Checked inside another call and never written as its own event. Its use shows as a call that passes a role, here a CloudFormation change set or stack call with `roleARN`. With no such call it is **inferred**, never "unused", and never offered for removal on its own. |

Things the page must not count as non-use:
- **IAM names that differ from event names:**
  - `s3:GetEncryptionConfiguration` is GetBucketEncryption, `s3:PutBucketCORS` is PutBucketCors, `s3:GetLifecycleConfiguration` is GetBucketLifecycle(Configuration).
  - `lambda:InvokeFunction` is Invoke.
  - Lambda's other names carry version suffixes, e.g. GetFunctionConfiguration20150331v2.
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
- **Optional, to check:** STS source identity. It is set at sign-in, kept through the session, and shown as `sessionContext.sourceIdentity`. The page could then name the person or agent behind a session as well as the plan. Whether AssumeRoleWithWebIdentity can set it from the token is for boto3.aws.a.

## What grantedVsUsed returns

For each role: its sessions, and for each action a status. The status is one of:
- **used:** a successful event of this action by this role;
- **unused:** none, for a management event;
- **unknown:** none, for a data event the trail did not record, or where logging is unsure;
- **inferred:** for PassRole.

Refused attempts are counted apart from used, so a role that keeps being refused shows up. The `unused` list is what the page may offer as a plan to narrow the role. Nothing else is.

## For boto3.aws.a (to check, AWS's pages only)

1. Whether CloudWatch Logs records `FilterLogEvents` (and `DescribeLogGroups`) as management events, data events or not at all. Until then `logs:FilterLogEvents` reads as unknown.
2. CloudFront event names for GetDistribution, ListDistributions, ListFunctions, CreateInvalidation and GetInvalidation: suffixed or not.
3. Lambda's suffixed names for the six management calls in the map. This repeats the check of PutFunctionConcurrency20171031.
4. S3: GetBucketLifecycle against GetBucketLifecycleConfiguration as the event name; HeadBucket's category; ListTagsForResource's eventSource and use.
5. Budgets: which API names `budgets:ViewBudget` authorises.
6. Whether `cloudtrail:LookupEvents` is itself written to the trail.
7. Whether AssumeRoleWithWebIdentity can carry a source identity.

## For iam.aws.a (answered, work/iam.aws.a 6be8db6)

- The step session name `plan-<id>-s<step>` is adopted in behaviours.json and the README. Events are tied by accessKeyId; the name is bookkeeping.
- `s3:ListTagsForResource` stays. Cloud Control's AWS::S3::Bucket read handler calls it with the caller's credentials, so the S3 browser needs it. iam.aws.a will drop it if a real-account test shows the read works without it.
- The calls the handler makes appear as the role's own events, with `invokedBy` cloudcontrolapi.amazonaws.com, so grantedVsUsed counts them as use.
- PassRole is inferred, and the four data events are unknown, never unused; the README records both.
