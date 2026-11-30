# P-IAM-003: small roles, one boundary, a role per plan (template v3)

iam.aws.a@SovereignWebsite.dinis, 30 Nov 2026. Design for conductor.aws.a's brief docs/team/specs/2026-11-30__roles-ui.md (work/conductor.aws.a-2, 673d8e1), after Dinis's "if I can have multiple roles, that is better, since we can control them like that". For security.aws.a to review, then aws.c to write template v3. Read files only: nothing here touches AWS. Draft of the console stack: P-IAM-003-foundation-draft.yaml (cfn-lint 1.61.0 clean; every action found in the Service Authorization Reference data, parliament 1.6.4).

Supersedes P-IAM-001 v2.5 if Dinis takes it. v2.5 stays the smaller fix if he wants one console apply now and the split later.

## The finding, confirmed

Live template v2.2's change role holds iam:PutRolePolicy and iam:UpdateAssumeRolePolicy on `sws-aws-platform-*`, itself included. The only condition is `aws:CalledVia` cloudformation. One approved change set that adds an inline `"*"` policy makes it account admin. This is R-008, which v2.5 caps with boundaries (Decision 6, still waiting). v3 closes it by design: no everyday role holds any IAM write.

## Two stacks

| Stack | Holds | Changed by |
|---|---|---|
| **sws-aws-platform-foundation** (new) | The boundary; every role with its trust policy and boundary; roles-admin's own rights | The owner, in the console only. No platform role has any action on it, and the boundary denies `cloudformation:*` on it. |
| **sws-aws-platform** (today's stack, same name) | Each everyday role's rights, as AWS::IAM::RolePolicy resources | Change sets from the site, executed only by roles-admin |

Why the roles themselves live in the console stack: CloudFormation cannot split a role's trust from the role resource. Trust and boundary must never change from the site, so the resources that carry them must not be in a stack the site can update. AWS::IAM::RolePolicy needs only iam:PutRolePolicy, GetRolePolicy and DeleteRolePolicy (cfn-lint's handler data). So roles-admin needs only those three IAM actions.

## The roles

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

## The boundary: one policy, sliced by role

`sws-aws-platform-boundary`, in the foundation stack. Every Allow statement carries `ArnEquals aws:PrincipalArn` naming the one role it is for. For an assumed-role session, aws:PrincipalArn is the role's ARN. So one managed policy is as tight as six separate boundaries.

This answers the question the brief leaves open: can roles-admin grant one role another's rights? **No.** The boundary lets change-dns do DNS and nothing else, whatever inline policy roles-admin writes on it. roles-admin can narrow a role or restore it up to its slice. It cannot move rights between roles or widen any role.

The denies stand whatever the allows say:

- `NeverIdentityOrTheCap`: CreateRole, DeleteRole, UpdateRole, UpdateAssumeRolePolicy, PassRole, Put and DeleteRolePermissionsBoundary, Attach and DetachRolePolicy, every policy-object write, users, access keys, and OIDC provider writes.
- `NeverRolesAdminItself`: no inline policy changes on roles-admin.
- `NeverTheFoundationStack`: `cloudformation:*` on stack sws-aws-platform-foundation.
- No change set with a service role (cloudformation:RoleArn present), and no imports (cloudformation:ImportResourceTypes present).
- roles-admin's IAM allow also requires `iam:PermissionsBoundary` to be the boundary's ARN. It can only touch roles that carry the boundary.

**Size: 5,945 of 6,144 characters** (the managed-policy limit, whitespace not counted). A role carries one boundary, so there is no second policy to overflow into. Headroom when it is needed: the deny list can shrink to the actions an allow could ever reach. Or roles can move to per-role boundaries (six policies, the same statements without the aws:PrincipalArn conditions). Per-role boundaries are also security.aws.a's alternative if it prefers no aws:PrincipalArn.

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
