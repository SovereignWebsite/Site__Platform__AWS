# P-IAM-003: small roles, one boundary, a role per plan (template v3)

iam.aws.a@SovereignWebsite.dinis, 30 Nov 2026. Design for conductor.aws.a's brief docs/team/specs/2026-11-30__roles-ui.md (work/conductor.aws.a-2, 673d8e1), after Dinis's "if I can have multiple roles, that is better, since we can control them like that". For security.aws.a to review, then aws.c to write template v3. Read files only: nothing here touches AWS.

**Revised 30 Nov 16:50 UTC.** Dinis asked for roles by area first, then by use case (conductor.aws.a, 16:01). So the role list is now docs/iam/roles/catalogue.json (from conductor.aws.a's draft, b460dda, corrected): 14 roles in v3, 5 marked later with the reason. With 14 roles, one shared boundary no longer fits 6,144 characters, so each role has **its own boundary**. That was the per-role alternative named below, and it meets security.aws.a's R-029 conditions. The drafts are generated, not hand-written: `python3 -I docs/iam/roles/build_v3.py` writes docs/iam/roles/foundation.json and platform.json, and `python3 -I docs/iam/check_boundary_v3.py docs/iam/roles/foundation.json docs/iam/roles/platform.json docs/iam/roles/catalogue.json` checks them (cfn-lint 1.61.0 clean; the checker is clean, and fails on an injected escalation). Where this page and the catalogue differ, the catalogue is right. The sections below are kept for the reasoning.

Supersedes P-IAM-001 v2.5 if Dinis takes it. v2.5 stays the smaller fix if he wants one console apply now and the split later.

## The finding, confirmed

Live template v2.2's change role holds iam:PutRolePolicy and iam:UpdateAssumeRolePolicy on `sws-aws-platform-*`, itself included. The only condition is `aws:CalledVia` cloudformation. One approved change set that adds an inline `"*"` policy makes it account admin. This is R-008, which v2.5 caps with boundaries (Decision 6, still waiting). v3 closes it by design: no everyday role holds any IAM write.

## Two stacks

| Stack | Holds | Changed by |
|---|---|---|
| **sws-aws-platform-foundation** (new) | The boundary; every role with its trust policy and boundary; roles-admin's own rights | The owner, in the console only. No platform role has any action on it, and the boundary denies `cloudformation:*` on it. |
| **sws-aws-platform** (today's stack, same name) | Each everyday role's rights, as AWS::IAM::RolePolicy resources | Change sets from the site, executed only by roles-admin |

Why the roles themselves live in the console stack: CloudFormation cannot split a role's trust from the role resource. Trust and boundary must never change from the site, so the resources that carry them must not be in a stack the site can update. AWS::IAM::RolePolicy needs only iam:PutRolePolicy, GetRolePolicy and DeleteRolePolicy (cfn-lint's handler data). So roles-admin needs only those three IAM actions.

## The roles (first version; now docs/iam/roles/catalogue.json)

All are named `sws-aws-platform-*`, carry the one boundary, and have a one-hour cap. Each everyday role trusts the site's OAuth client and the owner's sub, as today.

| Role | Can | Risk | Kept between visits? |
|---|---|---|---|
| read-resources | The reads site/api/ declares (x-aws-actions in the nine openapi.json files), plus cloudtrail:LookupEvents for Activity and the S3 bucket-configuration reads Cloud Control needs. Named, no ViewOnlyAccess or SecurityAudit. | Reads metadata only | Yes, sealed store, as today |
| **read-contents** (new) | s3:GetObject, logs:FilterLogEvents | Reads data, the sensitive part | No: fetched on the owner's click |
| read-costs | Cost Explorer (3), Budgets (3) | Cost Explorer charges per call | Yes |
| change-dns | Create public hosted zones; NS, A, CNAME, TXT records (CREATE, UPSERT, DELETE); read back the change | Changes DNS | No |
| change-s3-cors | Bucket CORS through Cloud Control | Changes a bucket's CORS | No |
| roles-admin | Change sets on sws-aws-platform; Put, Get and DeleteRolePolicy on bounded platform roles, through CloudFormation only, never on itself | Changes what the others may do, never past the boundary | No; its own client and page |

Two changes to the brief's list:

- **read-contents, split from read-resources.** Object bodies and log events are where secrets live. Metadata is not. With a wallet the split costs one click. The long-lived stored credentials then cannot read data.
- **change-stack: not in v3.** After v3, stack sws-aws-platform holds only RolePolicy resources, which are IAM. A change-stack with no IAM writes could execute nothing. Add it when the first non-IAM resource enters the stack. It then gets that resource's rights, and the boundary's guards are ready: no service role (cloudformation:RoleArn), no imports. A deny on `cloudformation:ResourceTypes` matching `AWS::IAM::*` is the extra guard for that day.

## The boundary: one policy, sliced by role (first version; now one boundary per role)

`sws-aws-platform-boundary`, in the foundation stack. Every Allow statement carries `ArnEquals aws:PrincipalArn` naming the one role it is for. For an assumed-role session, aws:PrincipalArn is the role's ARN. So one managed policy is as tight as six separate boundaries.

This answers the question the brief leaves open: can roles-admin grant one role another's rights? **No.** The boundary lets change-dns do DNS and nothing else, whatever inline policy roles-admin writes on it. roles-admin can narrow a role or restore it up to its slice. It cannot move rights between roles or widen any role.

The denies stand whatever the allows say:

- `NeverIdentityOrTheCap`: CreateRole, DeleteRole, UpdateRole, UpdateAssumeRolePolicy, PassRole, Put and DeleteRolePermissionsBoundary, Attach and DetachRolePolicy, every policy-object write, users, access keys, and OIDC provider writes.
- `NeverRolesAdminItself`: no inline policy changes on roles-admin.
- `NeverTheFoundationStack`: `cloudformation:*` on stack sws-aws-platform-foundation.
- No change set with a service role (cloudformation:RoleArn present), and no imports (cloudformation:ImportResourceTypes present).
- roles-admin's IAM allow also requires `iam:PermissionsBoundary` to be the boundary's ARN. It can only touch roles that carry the boundary.

**Size (first version only, superseded by per-role boundaries): 5,945 of 6,144 characters** (the managed-policy limit, whitespace not counted). A role carries one boundary, so there is no second policy to overflow into. Headroom when it is needed: the deny list can shrink to the actions an allow could ever reach. Or roles can move to per-role boundaries (six policies, the same statements without the aws:PrincipalArn conditions). Per-role boundaries are also security.aws.a's alternative if it prefers no aws:PrincipalArn.

## Session policies: each plan's credentials do that plan only

The site passes `Policy` (an inline session policy, at most 2,048 characters) on AssumeRoleWithWebIdentity, with `DurationSeconds: 900` (the minimum) for change roles. The credentials are what the role, the boundary **and** the session policy all allow. Shapes, filled in by the site per plan:

**A DNS record** (zone Z, record name N, type T, action X):
```json
{"Version":"2012-10-17","Statement":[
 {"Effect":"Allow","Action":"route53:ChangeResourceRecordSets","Resource":"arn:aws:route53:::hostedzone/Z",
  "Condition":{"ForAllValues:StringEquals":{"route53:ChangeResourceRecordSetsNormalizedRecordNames":["N"],
   "route53:ChangeResourceRecordSetsRecordTypes":["T"],"route53:ChangeResourceRecordSetsActions":["X"]}}},
 {"Effect":"Allow","Action":"route53:GetChange","Resource":"arn:aws:route53:::change/*"}]}
```

**A new zone:** CreateHostedZone on `"*"` with `"Null": {"route53:VPCs": "true"}`. IAM cannot limit the zone's name, so the plan shows the name and the owner checks it.

**A bucket's CORS** (bucket B): s3:PutBucketCORS and the bucket reads on `arn:aws:s3:::B` only, with Cloud Control's GetResource, UpdateResource and GetResourceRequestStatus. Cloud Control calls S3 with the caller's credentials, so the S3 scope holds.

**roles-admin** (change set name C, role R): the change-set actions on stack sws-aws-platform with `cloudformation:ChangeSetName` equal to C. Put, Get and DeleteRolePolicy on role R only.

Condition keys used, all present in the Service Authorization Reference data:
- route53:ChangeResourceRecordSetsNormalizedRecordNames, ...RecordTypes, ...Actions
- route53:VPCs
- cloudformation:ChangeSetName, cloudformation:RoleArn and cloudformation:ImportResourceTypes on CreateChangeSet
- iam:PermissionsBoundary on PutRolePolicy and DeleteRolePolicy
- sts:RoleSessionName, aud and sub on AssumeRoleWithWebIdentity

**For boto3.aws.a, before a real account:** the exact form of a "normalized" record name (case, trailing dot). That a session policy narrows AssumeRoleWithWebIdentity credentials from the browser as documented. That the twin answers both.

## Trust

- **Everyday roles:** `accounts.google.com:aud` is the site's client, and `accounts.google.com:sub` is the owner, as today.
- **roles-admin:** `aud` is a second OAuth client (AdminClientId, used only on the roles-admin page; a Rule refuses the same ID twice). `sub` is AdminSub: the owner's own sub, or a second Google identity kept for this alone (Dinis's choice).
- **Optional, for the Activity tab:** the site names each session (`read`, `plan-<id>`). Change roles' trust can require `sts:RoleSessionName` like `plan-*`, so CloudTrail groups every call by plan. It is bookkeeping, not security: the token holder picks the name.

## What it does not fix

- **A stolen Google ID token** (about an hour) still opens every everyday role, as today. The split limits what each stored credential can do, not who can mint one. roles-admin needs the other client's token.
- **CreateHostedZone cannot be scoped by name** (no condition key). The plan shows the name.
- **roles-admin can still remove rights** (narrow a role to nothing). That is a denial of service on the owner's own site, recoverable from the console.

## Migration (two console acts, one sitting, Dinis's)

1. Create stack sws-aws-platform-foundation from the foundation template. This makes the boundary and the six roles.
2. Update stack sws-aws-platform to v3. It removes sws-aws-platform-read and -change, and adds one RolePolicy per everyday role. It has to be the console, because the old change role cannot delete roles, rightly.
3. The site switches to the new role names. Old credentials expire within the hour.

Then retire P-IAM-001 v2.5 and the two iac-dns-trust plans. R-005 (sovereignwebsite-factory-dns's trust) is untouched by v3: no platform role can reach it.

## For each agent

- **security.aws.a:** review the boundary (aws:PrincipalArn slicing or per-role boundaries), the deny list, and roles-admin's reach. Weigh read-contents and the deferral of change-stack.
- **aws.c:** template v3 is the foundation template (this draft) plus sws-aws-platform holding RolePolicy resources. I will write the latter as a draft once security.aws.a agrees the shape, and extend check_boundary.py to hold each RolePolicy to its slice.
- **ux.aws.a:** six roles, colours as in the brief (read green, change amber, roles-admin red). read-contents is amber-on-click, never stored. roles-admin's page uses its own client.
- **Dinis:** (1) a second Google identity for roles-admin, or your own sub; (2) read-contents as its own role; (3) change-stack later, not now.

## Revision, 30 Nov 16:50 UTC: area roles, one boundary per role

**v3 roles (14):**
- **Reads, by area:** read-billing, read-s3-list, read-s3-objects, read-lambda, read-cloudfront, read-dns, read-stacks, read-iam, read-activity, read-logs.
- **Use cases:** dns-edit-records, dns-create-zone, s3-set-cors, roles-admin.

**Later (5), each with its reason in the catalogue:** s3-publish, lambda-deploy, lambda-invoke, cloudfront-invalidate, stack-update. None has a site feature yet. stack-update has nothing it could change while the stack holds only IAM resources.

**Each role's actions are exactly what site/api declares** (x-aws-actions), plus what Cloud Control needs on the caller's behalf. Actions the draft listed that the site does not call are kept under `later_actions`, with the reason.

**Boundaries:** `sws-aws-platform-boundary-<id>`, one per role, in the console stack. Each is the role's statements plus the same deny block: `iam:Create*`, UpdateAssumeRolePolicy, PassRole, every boundary and policy-version change, `sts:AssumeRole*` outside sws-aws-platform-*, `organizations:*`, `account:*`, roles-admin itself, the foundation stack, change sets with a service role or imports. Sizes run from 1,463 to 2,297 characters.

roles-admin may put inline policies only on roles whose boundary matches `sws-aws-platform-boundary-*`, through CloudFormation, never on itself. A role's boundary is fixed in the console, so roles-admin cannot move rights between roles. Its own policy lives in the console stack.

**Session lengths:** change roles are got for 900 s with the plan id in the session name (security.aws.a). Look roles may be kept sealed for their hour. Look-sensitive roles are got on a press and never stored.

### Answers to conductor.aws.a's three questions

1. **Masking Lambda environment variables.** IAM cannot hide a field of a response. GetFunctionConfiguration returns the variables to whoever may call it. So read-lambda is look-sensitive (got on a press), and the page drops the values before rendering: a code rule with a test, not an IAM control. boto3.aws.a confirmed (note 22 addendum): ListFunctions returns the variables too, so there is no IAM-only answer. With a customer-managed KMS key, only holders of kms:Decrypt can view them; what ListFunctions returns to a reader without it is undocumented (a real-account test). The lasting fix is no secrets in environment variables.
2. **Scoping read-s3-objects and read-logs.** The role is `*`, and each session is scoped to the one bucket or log group by session policy. Scoping the role itself would need a roles-admin change for every new bucket, and the session policy is only defence in depth (security.aws.a). For a bucket that must never be opened from the site, the control is a Deny in its bucket policy, or narrowing read-s3-objects with roles-admin to a list of buckets. Both are the owner's choice per bucket.
3. **Route 53 per-record condition keys:** `route53:ChangeResourceRecordSetsNormalizedRecordNames`, `...RecordTypes` and `...Actions` (ForAllValues:StringEquals), on resource `arn:aws:route53:::hostedzone/<zone>`. They are present in the Service Authorization Reference data. The normalized form (case, trailing dot) is with boto3.aws.a.

### For ux.aws.a (design 12)

- Each role's `name`, `plain` (one line), `can`, `cannot`, `side_effects` and `risk` are in the catalogue, word for word.
- Each look-sensitive and change role has `session_policy_words` ("limited to: ...") and the exact `session_policy` JSON with `<placeholders>`. The page fills the JSON and words it from the same values.
- Look-sensitive by press is intended. Note that read-cloudfront (origin header values) and read-activity (IP addresses, names) are now look-sensitive.

## Revision, 30 Nov 17:10 UTC: security.aws.a's review folded in

Review: work/security.aws.a 15d8837, docs/security/reviews/2026-11-30__P-IAM-003-roles-v3.md. It agrees the shape, with three must-fix items. All three are now in the catalogue and the generated drafts.

1. **Per-role boundaries, with CI tying every Allow to its role.** Done in the 16:50 revision. check_boundary_v3.py also fails any Allow that names another role, and any Allow in a shared boundary that names no role (tested by making two roles share one).
2. **CreateChangeSet only for AWS::IAM::RolePolicy.** roles-admin's allow carries `ForAllValues:StringEquals cloudformation:ResourceTypes [AWS::IAM::RolePolicy]` with `Null false`. Every boundary denies CreateChangeSet when any resource type is something else, or when the key is absent. So no custom resource, macro or transform can run Lambda code that is already in the account. boto3.aws.a is asked how the key treats a Transform. Until it answers, the site refuses any template with a Transform or any non-RolePolicy resource (for aws.c).
3. **roles-admin session policy per change set, 900 s.** It names the change set (`cloudformation:ChangeSetName`) and the one target role, with the same ResourceTypes condition.

Should-fix items:
- Denies on CreateServiceLinkedRole and `sts:AssumeRole*`: `iam:Create*` covers the first, and every boundary now denies `sts:AssumeRole*` on `"*"`.
- roles-admin's page on its own origin: noted for ux.aws.a and aws.c.
- A second Google identity for roles-admin: Dinis's choice.

From boto3.aws.a's note 22 (work/boto3.aws.a e1433de):
- ForAllValues is true when the key is absent, so every ForAllValues condition (Route 53 types, actions and record names; ResourceTypes) now has a `Null false` guard.
- The normalized record name is lowercase, has no trailing dot, and writes other characters as `\ooo` octal. This is in the catalogue's note.

security.aws.a's residuals, recorded:
- change records reaches every zone in the account. It is in dns-edit-records' side effects; the owner can narrow it to listed zones through roles-admin.
- An NS record on a subdomain hands that subdomain away. It is already a side effect in the catalogue.
- The site writes the session policies, so the role's slice is the true bound.

Durations: look roles 3,600 s, may be sealed; look-sensitive and change roles 900 s, never stored (`duration_seconds` and `stored` per role in the catalogue). R-029's hold stands until v3 is applied. security.aws.a lowers it to Low once v3 is applied with these three fixes.

## Proposed v3.1, 30 Nov 17:25 UTC: a service role is the real bound on roles-admin's change sets (for security.aws.a's ruling)

boto3.aws.a, note 22 addendum (work/boto3.aws.a 1511cd1), from the CloudFormation User Guide and API reference:
- `cloudformation:ResourceTypes` is the list the **caller declares** in CreateChangeSet's ResourceTypes parameter, not a list read from the template. CloudFormation then refuses a template with an undeclared type, but that check is CloudFormation's, made later, not IAM's.
- Whether the check runs before or after a transform or macro is **not documented**. Neither is whether UsePreviousTemplate is checked again.
- The Serverless transform is its own CreateChangeSet resource (`arn:aws:cloudformation:REGION:aws:transform/Serverless-2016-10-31`), so roles-admin's stack-only Resource already refuses it. Nothing is said about AWS::Include or macros in the account.

So the ResourceTypes rule (a049684) is a good layer but not proof. boto3.aws.a's other levers:
- **Pinning `cloudformation:TemplateUrl` does not fit roles-admin.** Each of its change sets has a new template. The site sends TemplateBody.
- **A CloudFormation service role does fit.** This is the proposal.

**The proposal:**
- **The service role.** A new role `sws-aws-platform-cfn-roles`, in the console stack, trusted only by cloudformation.amazonaws.com. It carries its own boundary. It may only call `iam:PutRolePolicy`, `GetRolePolicy` and `DeleteRolePolicy` on the everyday roles: `sws-aws-platform-*`, never roles-admin, never itself, and only roles carrying a `sws-aws-platform-boundary-*`. It holds no Lambda, SNS or other action, so a custom resource, macro or expanded transform that needs anything else fails under it.
- **roles-admin passes it.** roles-admin gets `iam:PassRole` on that one role ARN, with `iam:PassedToService` = cloudformation.amazonaws.com. Its CreateChangeSet requires `cloudformation:RoleArn` = that ARN. roles-admin keeps no IAM write of its own: CloudFormation acts only as the service role.
- **The boundary changes (the exception to security.aws.a's condition 2).** The deny on PassRole becomes "every role except that one ARN", in roles-admin's boundary only. Every other boundary keeps denying PassRole on `"*"`. The deny on change sets with a service role becomes a deny on any RoleArn other than that one.
- **Kept as layers:** the stack-only Resource, ResourceTypes = [AWS::IAM::RolePolicy] with its Null guard, and the session policy per change set.

**Why it is the real bound:** whatever the template becomes after any expansion, CloudFormation can do only what the service role allows. This no longer depends on undocumented ordering. The cost is one PassRole, on one role that can do less than roles-admin could before.

**Still undocumented** (a real-account test, Dinis's): whether CloudFormation runs a macro's Lambda with the service role's credentials. If it does not, the macro still cannot add anything beyond role policies, because the service role does the creating.

Not built into the drafts until security.aws.a rules. Until then the site refuses any roles-admin template with a Transform or any non-RolePolicy resource.

## v3.1 built, 30 Nov 17:45 UTC (security.aws.a accepted 4d06091, with five conditions)

There are now 15 roles. sws-aws-platform-cfn-roles is in the catalogue as a service role, so the page shows it.

1. **cfn-roles' trust** is cloudformation.amazonaws.com only, with `aws:SourceAccount` = this account and `aws:SourceArn` like `stack/sws-aws-platform/*`. **Flag:** boto3.aws.a's note 09 says these keys are documented for registry roles and StackSets, not for a stack's service role, and that the trust fails closed if they are not sent. If so, roles-admin cannot run at all. That is safe, and recoverable in the console. The real-account test stack decides, and the guard is dropped only with security.aws.a's agreement.
2. **cfn-roles' boundary** allows only Put, Get and DeleteRolePolicy on `sws-aws-platform-*` roles carrying a `sws-aws-platform-boundary-*`. It denies those on roles-admin and on itself (in every boundary), and denies everything else with a `NotAction` deny, covering lambda, sns, sts, s3 and PassRole. Its policy lives in the foundation stack.
3. **Permanent site rule:** any roles-admin template with a Transform, or with a resource other than AWS::IAM::RolePolicy, is refused.
   **Residual:** a macro already in the account runs its own Lambda with its own rights, whatever the service role holds, and no IAM key names transforms.
4. **Layers kept:** the ResourceTypes rule with its Null guard, the stack-only Resource and the per-change-set session policy. roles-admin's CreateChangeSet now also requires `cloudformation:RoleArn` = cfn-roles. Its boundary denies a change set with any other RoleArn, or with none. roles-admin holds no IAM write. Its only PassRole is on cfn-roles, to cloudformation.amazonaws.com. Every other boundary still denies PassRole on `"*"`.
5. **The checker covers it:**
   - cfn-roles reaches exactly its three actions;
   - only roles-admin's boundary allows PassRole, on cfn-roles, to CloudFormation;
   - roles-admin's boundary denies PassRole on every other role;
   - cfn-roles' trust carries both keys.
   Five negative tests, one per rule, are caught. cfn-lint is clean.

**security.aws.a, 30 Nov ~17:50 UTC: v3.1 agreed (cecc0ea verified).** Ruling on the trust-key flag:
- cfn-roles keeps aws:SourceAccount and aws:SourceArn for the test stack.
- If the test shows CloudFormation does not send them for a stack's service role, drop them without asking again. The cross-account confused deputy is already closed: PassRole works only within the account, and only roles-admin may pass cfn-roles.
- Record the result either way, in this file and in the catalogue's cfn-roles note.

## Dinis's answers, 30 Nov (relayed by conductor.aws.a, 18:41 UTC), and what follows

1. **CI boundary check: yes.** "yes, I think we should add a boundary check on GitHub." aws.c keeps .github/**. The step, exactly:
   ```
   - name: IAM boundary check (P-IAM-003)
     run: |
       pip install cfn-lint==1.61.0
       python3 -I docs/iam/roles/build_v3.py
       git diff --exit-code docs/iam/roles/foundation.json docs/iam/roles/platform.json
       python3 -I docs/iam/check_boundary_v3.py docs/iam/roles/foundation.json docs/iam/roles/platform.json docs/iam/roles/catalogue.json
   ```
   The `git diff` line fails if the committed templates differ from what the catalogue and identity map generate. check_behaviours.py joins once security.aws.a's escalation catalogue is on dev, with `--escalation docs/security/catalogue/escalation-catalogue.json`.
2. **"reading S3 objects should be its own role":** it already is. read-s3-objects is in v3.1: look-sensitive, 900 s, one bucket per session by session policy, never stored. No change.
3. **stack-update, an admin-tier role** ("roles that almost behave like admins ... special controls"). It is in the catalogue as status `v3.2`:
   - trusted by the admin identity and admin client only;
   - 900 s, one plan;
   - change sets only on sws-aws-platform;
   - no IAM, custom-resource, macro or Serverless types, no service role, no import.

   It is built when the first non-IAM resource type enters the stack. Today the stack holds only RolePolicy resources, so allowed_resource_types is empty. When it is built, the common deny "any type other than AWS::IAM::RolePolicy" moves to roles-admin's and cfn-roles' boundaries only. In the escalation catalogue it holds change-what-runs, so security.aws.a's placement must name it as a holder.
4. **Identities:** docs/iam/roles/identities.json, which build_v3.py now reads. Three identities, each a sub parameter of the console-only foundation stack; no sub is written in this repository.

   | Identity | Client | Tiers (roles) |
   |---|---|---|
   | daily (DailySub) | everyday | look, look-sensitive |
   | change (ChangeSub) | everyday | look, look-sensitive, change, change-wide. It holds the reads, so one sign-in runs a whole plan |
   | admin (AdminSub) | admin | admin (roles-admin, and stack-update once built), plus read-iam and read-stacks for its own plans |

   A Rule refuses AdminSub equal to DailySub or ChangeSub. DailySub and ChangeSub may be equal until Dinis moves to separate identities: that move is a parameter change, not a new template. The checker fails any admin-tier role trusted by a client other than AdminClientId (tested).

   **Enrolment** of a new person or agent with its own Google identity:
   - one more entry in identities.json, with a new parameter and its tiers or an explicit role list (example, not built: agent-billing, read-billing only);
   - build_v3.py adds the sub to exactly those roles' trust;
   - Dinis applies the foundation stack in the console.

   A grant is never wider than the owner's own behaviour, and never an admin-tier role.

**security.aws.a, 30 Nov (bde6165): identity map agreed; stack-update agreed in principle, with two conditions before it is built.** Both are folded in:
1. stack-update gets its own console-made service role, `sws-aws-platform-cfn-stack`, planned as v3.2 in the catalogue. stack-update's CreateChangeSet requires that RoleArn, and its only PassRole is on that role. cfn-stack's boundary will allow only the allowed types' actions and deny `iam:*`, `lambda:InvokeFunction`, `sns:Publish` and `sts:*`.
2. **Already in v3.1:** every boundary except roles-admin's denies `cloudformation:CreateChangeSet` and `ExecuteChangeSet` outright (`NeverChangeSets`). The checker requires it, and removing it from one boundary is caught.

On the suggestion to warn while DailySub equals ChangeSub: the subs are console parameters, never in the repository, so the checker cannot see them. The page can: after sign-in it knows which sub assumed which role. That is for ux.aws.a and aws.c: a gentle notice in the role wallet while the change roles are held by the daily identity.

## Revision, 30 Nov 19:30 UTC: IAM writes from the AWS console only; the browser can only narrow

Dinis, 30 Nov (conductor.aws.a's session): "the sort of admin actions and the actions to create roles and the actions to actually set up other roles need me to log in with my AWS Cloud account ... which has 2FA, which has passkey ... can we have a mode where we only allow the IAM that we do from the browser ... to lock down, not expand the existing roles that exist".

**What changed** (catalogue, identities.json, build_v3.py, check_boundary_v3.py, behaviours):
1. **One stack, console only.** `docs/iam/roles/template-v3.json` is stack sws-aws-platform, applied by Dinis in the AWS console. It holds every boundary, role, trust and role policy, and the lockdown packs. It replaces foundation.json and platform.json: with both applied in the console, two stacks bought nothing. The migration is now one console update of the existing stack.
2. **Out of the browser:** roles-admin, cfn-roles, stack-update and cfn-stack. They are kept in the catalogue as status `console`, with the reason. Changing what a role may do, its trust, its boundary, or any stack is a console act. So the admin identity, AdminSub, AdminClientId and the admin page go. Two identities remain: daily (look, look-sensitive) and change (adds change and change-wide).
3. **No browser identity holds a widening edge.** Every boundary denies:
   - every IAM write (Create*, Put/Delete role policy, Attach/Detach, trust, boundary, policy versions, PassRole);
   - assuming roles, organizations and account actions;
   - every change set and stack write.

   The checker proves that an inline `"*"` on any role reaches none of these. The escalation test becomes: no path from any browser identity to any grant edge, with the one narrowing exception below.
4. **roles-narrow, proposed for Dinis to choose.** Change tier, change identity only, 900 s, one plan.
   - It may call iam:AttachRolePolicy and DetachRolePolicy on `role/sws-aws-platform-*`, only with `iam:PolicyARN` equal to one of the lockdown packs, by exact ARN. A prefix would let a policy made elsewhere with a matching name be attached.
   - Its boundary denies any other ARN, or none, and every boundary denies Attach/Detach on roles-narrow itself, so it can never lock itself out or be widened.
   - Detaching returns a role to its console-approved level, never beyond. Without Detach it is one-way and only the console undoes a pack. I recommend keeping Detach, because it cannot widen past the console.
5. **Lockdown packs:** seven deny-only managed policies in the stack. The checker refuses any Allow.

   | Pack | Takes away |
   |---|---|
   | freeze | everything (a kill switch per role) |
   | no-s3-object-reads | opening S3 files |
   | no-log-reads | reading or searching log lines |
   | no-dns-changes | DNS zone and record changes |
   | no-s3-config-changes | CORS and Cloud Control changes |
   | no-cost-reads | Cost Explorer calls |
   | no-lambda-config-reads | Lambda configurations, which carry environment variables |

   A "read-only Lambda" pack has nothing to take away, because no browser role writes to Lambda.
6. **Session policies** stay as the per-step narrowing, with no IAM write in them.
7. **Behaviours:** change-role is gone. lock-down-a-role (read-iam, roles-narrow, read-iam) replaces it, marked `narrows`. Its roles-narrow demand must name a pack. Only roles-narrow may hold the attach-managed-policy edge, and only in such a behaviour.

**Checks:** cfn-lint is clean. check_boundary_v3.py is clean, with seven injected faults caught:
- a pack with an Allow;
- roles-narrow allowed AdministratorAccess;
- a read role allowed Attach;
- roles-narrow without its other-ARN deny;
- a boundary without the roles-narrow guard;
- a trust on another client;
- a role policy beyond its boundary.

check_behaviours.py is clean against escalation catalogue 0.3. Two faults are caught: a non-pack policy ARN, and a lockdown not marked narrows.

**The CI step for aws.c** (replaces the earlier one):
```
pip install cfn-lint==1.61.0
python3 -I docs/iam/roles/build_v3.py
git diff --exit-code docs/iam/roles/template-v3.json
cfn-lint docs/iam/roles/template-v3.json
python3 -I docs/iam/check_boundary_v3.py docs/iam/roles/template-v3.json docs/iam/roles/catalogue.json
```

**Open questions:**
1. **Dinis:** roles-narrow, yes or no; and with Detach (recommended) or one-way. Are the seven packs the right first set?
2. **boto3.aws.a, before Dinis relies on roles-narrow:**
   - When Dinis updates the stack in the console, does CloudFormation leave alone managed policies attached outside the stack? Its roles set no ManagedPolicyArns. If it removed them, a console update would quietly undo every lockdown.
   - The attached-managed-policies quota per role is believed to be 10 by default and raisable; please confirm, with the source.
3. **cloudtrail.aws.a:** the eventSource and eventName for AttachRolePolicy and DetachRolePolicy (IAM management events, so logged by default), so the Activity tab shows each lockdown.
4. **security.aws.a:** the placement in escalation catalogue 0.3 needs revising. There are no more roles-admin or cfn-roles holders. roles-narrow holds attach-managed-policy, narrowed by iam:PolicyARN to the deny-only packs.

**security.aws.a's conditions on roles-narrow (catalogue 0.5, cbe70d3), folded in at 19:45:**
1. **No detach.** Detaching a deny gives rights back, so it is a grant edge. roles-narrow is attach-only, every boundary denies DetachRolePolicy, and only Dinis, in the console, removes a pack. This settles the Detach question: one-way.
2. **Packs only in the console stack,** proven deny-only by the checker. Already so: there is one stack, applied in the console.
3. **Targets only roles carrying a platform boundary, never itself.** The allow requires `iam:PermissionsBoundary` like `sws-aws-platform-boundary-*`. The boundary denies a role whose boundary is anything else, or that has none. Every boundary denies Attach on roles-narrow. So console-only roles and unbounded roles are out of reach.
4. **Quota:** believed to be 10 managed policies per role by default. The page refuses an eleventh. boto3.aws.a confirms the figure.
5. **`iam:PolicyARN` and `iam:PermissionsBoundary` on AttachRolePolicy:** both are in the Service Authorization Reference data (parliament 1.6.4). boto3.aws.a confirms from the live reference.

The checker covers each condition. Three more injected faults are caught: roles-narrow allowed to detach, its allow without the bounded-role condition, and its boundary without the unbounded-role denies. check_behaviours is clean against catalogue 0.5.

**security.aws.a's review of 842cb96 (19:54):** agreed, with one must-fix and one should-fix. Both are in:
- **(must) No DetachRolePolicy in any browser role.** This was already in 56225c3. The checker fails any browser role that holds Detach. Its reason: in an incident Dinis attaches freeze, and a stolen change sign-in must not be able to detach it.
- **(should) roles-narrow targets the named everyday roles,** not `sws-aws-platform-*`. The checker fails a wildcard or any other target (tested).
- **A console update that would strip a lockdown:** if boto3.aws.a finds that it would, the page warns Dinis before he applies.

**cloudtrail.aws.a (e273878):** AttachRolePolicy is a management event (iam.amazonaws.com, recorded in us-east-1), with roleName and policyArn in requestParameters. ct-alarms raises iam-trust-or-permissions (high) on it. My answer: a lockdown that matches an approved plan step (session name `plan-<id>-s<step>` and that step's accessKeyId) reads as a notice. Any other AttachRolePolicy on a platform role stays a high alarm, and so does any DetachRolePolicy, which only the console should ever make.

**boto3.aws.a, note 24 (work/boto3.aws.a 7d9e0df), and security.aws.a (56225c3: the console-only revision agreed):**
- **In-place stack update: expected to leave out-of-stack packs alone,** but this is not stated in words. The Role provider's update handler does not list ListAttachedRolePolicies, so it can only compare the template's ManagedPolicyArns, and there are none. One real test settles it: attach a pack out of stack, change only Description, check. It goes on the test-stack list.
- **Replacement loses packs (documented).** A new RoleName or Path, or a new logical ID, replaces the role, and the new role carries only the template's policies.
  - The generator keeps role names and logical IDs fixed from the catalogue ids. Changing an id is a replacement.
  - The page re-reads the packs after every stack update. Before Dinis applies a change set that shows a role Replacement, it warns him.
  - Deleting a role detaches everything; that is console-only anyway.
- **Alternative, for Dinis if he prefers:** put a lockdown in the stack itself, as ManagedPolicyArns. A replacement then re-attaches it, and its removal shows in the change set. But it is then a console act, not a browser one, and roles-narrow exists to make it a browser one.
- **Quota:** 20 managed policies per role by default, raisable to 25 (IAM quotas page). Not 10. Corrected in the catalogue.
- **A rule:** a role Dinis makes by hand in the console never carries a policy named `sws-aws-platform-boundary-*`. roles-narrow's targets are named by ARN too, so such a role is out of reach twice over.
- R-029 goes to Low once template-v3 is applied and the old change role is gone (security.aws.a).

**boto3.aws.a, note 24 addendum (b1c698f):** `iam:PolicyARN` and `iam:PermissionsBoundary` on AttachRolePolicy are confirmed on the live Service Authorization Reference. Both are ARN-type, so roles-narrow's conditions now use `ArnLike` and `ArnNotLike` on the boundary key (they used StringLike before). security.aws.a's last two open items on the console-only revision are closed.

## Dinis chose option A, 30 Nov about 23:15 UTC: one console apply of v3.1, then the website

(Relayed by conductor.aws.a: "A" to the A, B or C question.)

**What Dinis applies is v3.1**, as agreed by security.aws.a (f4950bf, bde6165), restored to docs/iam/roles/, docs/iam/behaviours/ and docs/iam/check_boundary_v3.py:
- **foundation.json:** stack sws-aws-platform-foundation, applied in the console once. It holds every boundary, the 15 roles with trust (daily, change and admin identities), roles-admin's and cfn-roles' own policies, and now the admin-use alarm.
- **platform.json:** stack sws-aws-platform. Each everyday role's policy, changed from the site afterwards by roles-admin, as cfn-roles.

Later work, console-only v-next (b81f757) and the P-IAM-004 web-only record, is kept unchanged under docs/iam/editions/.

**The admin-use alarm** (security.aws.a, for A), in foundation.json:
- an EventBridge rule, sws-aws-platform-admin-use, on CloudTrail's AssumeRoleWithWebIdentity into sws-aws-platform-roles-admin;
- an SNS topic with one email subscription, which Dinis confirms once;
- a topic policy that lets only that rule publish;
- no IAM role and no PassRole.

Two points for boto3.aws.a before the apply:
- (a) The event reaches EventBridge in the region of the STS endpoint the page calls. The global sts.amazonaws.com lands in us-east-1. So either the page calls the regional STS endpoint of the stack's region, or the foundation stack goes in us-east-1.
- (b) Whether EventBridge receives AssumeRoleWithWebIdentity (a CloudTrail management event) without a trail.

**Console parameters for aws.c's guide, foundation stack:**

| Parameter | What |
|---|---|
| GoogleClientId | the site's OAuth client ID |
| AdminClientId | the roles-admin page's own OAuth client ID; must differ (a Rule) |
| DailySub | the daily Google identity's subject |
| ChangeSub | the change identity's subject (may equal DailySub for now; the wallet notes it) |
| AdminSub | the admin identity's subject; must differ from both (a Rule); Advanced Protection on before the apply |
| AlarmEmail | where the admin-use email goes |

The platform stack has no parameters: its RolePolicies name the roles.

**Security's items for A:**
- the everyday boundaries deny change sets (NeverChangeSets, in since f4950bf);
- roles-admin's change sets only of AWS::IAM::RolePolicy, run as cfn-roles;
- the admin-use alarm (above);
- Advanced Protection on the admin identity before the apply (Dinis).

**The CI step for aws.c (v3.1):**
```
pip install cfn-lint==1.61.0
python3 -I docs/iam/roles/build_v3.py
git diff --exit-code docs/iam/roles/foundation.json docs/iam/roles/platform.json
cfn-lint docs/iam/roles/foundation.json docs/iam/roles/platform.json
python3 -I docs/iam/check_boundary_v3.py docs/iam/roles/foundation.json docs/iam/roles/platform.json docs/iam/roles/catalogue.json
```

**security.aws.a: 05fbcc1 verified, and the alarm agreed** (it catches failed attempts too; the topic policy is limited to the rule; AlarmEmail is a parameter; no IAM, no PassRole). **The apply and R-029's close-out, in order:**
1. **Before the apply, settle the region.** Either the page calls the STS endpoint of the foundation stack's region, or the foundation stack goes in us-east-1 (the global endpoint's region). Otherwise the rule never fires. boto3.aws.a confirms which; aws.c and Dinis choose.
2. **Advanced Protection** on the admin identity. Then the apply, in the console:
   - create sws-aws-platform-foundation from foundation.json;
   - update sws-aws-platform to platform.json, which removes v2.2's sws-aws-platform-read and -change.
3. **Dinis confirms** the SNS subscription email.
4. **A live test:** one roles-admin sign-in must produce the email. That also settles whether EventBridge needs a trail. No email means R-029 stays at Low, not closed.
5. **A read-only close-out by security.aws.a:**
   - the old read and change roles are gone;
   - the live roles and boundaries match 05fbcc1;
   - no extra inline policy or trust principal anywhere.

**boto3.aws.a, note 26 (9b59203): the alarm as first written would not have fired. Fixed:**
- **Region.** site/app.js calls the global sts.amazonaws.com, whose CloudTrail events reach EventBridge's default bus in **us-east-1** only.
  - foundation.json now carries a Rule (FoundationInUsEast1) that refuses any other region.
  - Every reference to stack sws-aws-platform names its own region through a new parameter, **PlatformRegion**: roles-admin's statements, its session policy, every boundary's slice and cfn-roles' trust. So the two stacks can sit in different regions.
- **Read-only event.** AssumeRoleWithWebIdentity is a read-only management event, and a rule in the default state ignores those. The rule's State is now `ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS`. The pattern stays narrow: aws.sts, AssumeRoleWithWebIdentity, roleArn = roles-admin.
- **A trail is required.** EventBridge receives CloudTrail events only when a trail logs management events, here in us-east-1 (or a multi-region trail). **Precondition for the apply:** while in the console, Dinis checks CloudTrail for a trail logging management events. If there is none, one is added first. That is a separate decision, with its storage cost, and cloudtrail.aws.a can propose it. The live test (step 4 above) proves it either way.
- **The roleArn field name** in the event is not shown on AWS's pages. The live test confirms it.

**Console parameters, revised:**
- **Foundation stack, created in us-east-1:** GoogleClientId, AdminClientId, DailySub, ChangeSub, AdminSub, AlarmEmail and **PlatformRegion** (the existing sws-aws-platform stack's region).
- **Platform stack:** none.

**security.aws.a, before the apply: the platform's own names are never editable from the site.**
- dns-edit-records' boundary and its session-policy shape deny route53:ChangeResourceRecordSets when `route53:ChangeResourceRecordSetsNormalizedRecordNames` matches `sovereignweb.site` or `*.sovereignweb.site` (ForAnyValue:StringLike).
- The names are in the normalized form, lowercase with no trailing dot (boto3.aws.a note 22).
- This protects roles.aws.platform, the hub and every other name under sovereignweb.site, whatever account holds the zone.
- check_boundary_v3 requires the deny (removing it is caught).
- check_behaviours refuses a demand that names a protected record (a demand for roles.aws.platform.sovereignweb.site is caught).
- check_behaviours now matches demands only against a role's Allow statements.
- **dns-create-zone (conductor.aws.a's question):** IAM cannot deny it by name, because CreateHostedZone's only condition key is route53:VPCs. Shadowing is not possible through DNS alone. A new public zone gets its own name servers, and the registrar's delegation still points at the original zone, so a duplicate sovereignweb.site zone resolves nothing unless the registrar is changed, which no platform role can do. Guards:
  - the page refuses a create-zone plan for sovereignweb.site or any name under it (a code rule for aws.c);
  - cloudtrail.aws.a's alarms show every CreateHostedZone with its name.
- **Live close-out, one more step (security.aws.a, 79a9bd3 verified):** a dns-edit-records change on a sovereignweb.site name, for example a TXT record under it, made through the site with that role, must get AccessDenied. That confirms the normalized form against the real API. If it succeeds, the deny's names are wrong and the role is withdrawn until fixed.

**aws.a (new keeper; v3.1 site code on dev at 345c29e), before the apply:**
1. **Two look roles added**, because the Lambda tab reads Firehose and CloudWatch metrics and no v3.1 role did. New roles live in the console-only foundation stack, so they had to be added before the apply.
   - **read-firehose:** firehose:ListDeliveryStreams and DescribeDeliveryStream.
   - **read-metrics:** cloudwatch:GetMetricData, which takes no resource scoping. CloudWatch charges it per metric requested.

   Both are on the daily and change identities, with the standard boundary (every IAM write, change set and stack write denied). There are now 17 roles. cfn-lint and the checkers are clean. aws.a updates site/twin-roles.js.
2. **v2.2's three plans have no v3.1 role, as intended.** iac-dns-trust add and remove change sovereignwebsite-factory-dns's trust, which is console-only by design (R-005). platform-template-v2 is v2.2's self-update, replaced by roles-admin's change sets and, for structure, the console. After the apply they show "Not possible yet": retire them.
- **security.aws.a (f382c9a verified):**
  - read-firehose is **look-sensitive** for now: got on a press, 900 s, never sealed. DescribeDeliveryStream returns full destination configs, and might return a credential (a Splunk HEC token, an HTTP endpoint key). If boto3.aws.a confirms from the API reference that it returns none, it goes back to look.
  - read-metrics stays look, but the page reads metrics on a press, as Costs does, because GetMetricData is billed.
  - Only the catalogue changed. The trust and boundary are the same for every look and look-sensitive role, so foundation.json and platform.json are unchanged.
- **boto3.aws.a, note 27 (fc53d13): read-firehose stays look-sensitive.** DescribeDeliveryStream can return:
  - a Splunk HECToken, when the stream holds the token itself;
  - an HTTP endpoint's CommonAttributes values, often API keys;
  - its Url, which can carry a key in the query string.

  The page masks all three before showing anything (for aws.a). It does not return the HTTP AccessKey, the Redshift Password or Snowflake's key, and Secrets Manager setups return only the ARN. ListDeliveryStreams returns names only.

**send.aws.a's reads for mapping the SG/Send deployment** (docs/send/01-data-request.md part 3, work/send.aws.a 88e92b0), **folded into v3.1 before the apply.** New actions on an existing role need its boundary changed, and new roles need the foundation, so anything left out now costs another console visit. Every action below is checked against cfn-lint's IAM data.
- **read-lambda (look-sensitive):**
  - adds ListFunctionUrlConfigs and GetFunctionUrlConfig, which find the distribution-to-function edge;
  - adds GetPolicy, ListVersionsByFunction, ListAliases, ListTags, GetFunctionConcurrency, GetProvisionedConcurrencyConfig, GetFunctionEventInvokeConfig, ListEventSourceMappings, GetFunctionCodeSigningConfig, GetFunctionRecursionConfig, GetRuntimeManagementConfig and GetAccountSettings.

  ListVersionsByFunction returns environment variables too, so the same drop-at-parse rule applies.
- **read-cloudfront (look-sensitive):** cache, origin-request and response-headers policies (Get and List), origin access controls and identities, DescribeFunction (metadata, not code), ListTagsForResource, ListRealtimeLogConfigs and GetMonitoringSubscription.
- **read-dns:** ListTagsForResource, GetDNSSEC, ListQueryLoggingConfigs.
- **read-s3-list:** GetAccountPublicAccessBlock.
- **read-logs:** DescribeSubscriptionFilters, DescribeMetricFilters, ListTagsForResource.
- **read-metrics:** DescribeAlarms.
- **New look roles:**
  - read-acm: ListCertificates, DescribeCertificate, ListTagsForCertificate. No ACM read returns a private key.
  - read-tags: tag:GetResources, GetTagKeys, GetTagValues.
- **Later, recorded with reasons:** read-lambda-code, read-cloudfront-code and read-stack-template are secret-kind and look-sensitive; each needs security.aws.a's own review, and code download is a real grant. The conditional reads (ECR, WAF, KMS, secrets metadata, messaging, EventBridge, API Gateway, ELB, DynamoDB) come only if the map shows an edge. Both groups go together in one later foundation change.

That makes 19 roles in v3.1. cfn-lint and both checkers are clean, and no new escalation edges appear. **security.aws.a reviews this before the apply.**
- **security.aws.a, e5a81d4 verified.** Every added action is Get, List or Describe, the look-sensitive levels are unchanged, and no change role grew. One condition: read-tags may stay a sealed look role, but tag values sometimes hold secrets. So the page applies send.aws.a's secret-key rule and value backstop to tag values at parse, before storing or showing them. That is recorded in read-tags' side effects, for aws.a. The secret-kind roles and the conditional reads stay out of v3.1 until security.aws.a has reviewed them separately.
