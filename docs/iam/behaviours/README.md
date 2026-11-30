# AWS behaviour policies

iam.aws.a, 30 Nov 2026. Items 2 and 4 of conductor.aws.a's brief docs/team/specs/2026-11-30__aws-behaviour-policies.md (a48bcea, work/conductor.aws.a-2), from Dinis's "start with what you want to do ... walk backwards ... the exact permissions that I need for this exact time". For security.aws.a's review. Nothing here is in the account. "Behaviour" is the short form, never "ABP" (that is the site's Agent Behaviour Policy).

## The shape (behaviours.json)

```
behaviour  { id, name, plain, escalation: bool, inputs: [placeholder names], steps: [step] }
step       { n, why, role: <catalogue id>, duration_seconds, acts_as?: <service role>, demands: [demand] }
demand     { actions: [...], resource: ARN with <placeholders>, conditions?: IAM Condition block }
```

- **A step's demands are its session policy.** The page fills the placeholders from the plan, sends exactly those statements as `Policy` on AssumeRoleWithWebIdentity, and gets credentials for that step only. A step holds no union of rights. Each step stands alone, so a behaviour of three steps uses three short sessions.
- **The role is the ceiling and the demand is the ask.** Credentials are what the role's policy, its boundary and the step's demands all allow. Session policies are defence in depth (security.aws.a), so the role's slice stays the true bound. The demand is what the page shows the owner and what CloudTrail is compared with.
- **`duration_seconds`** is at least 900 (the STS minimum) and at most the role's own cap. All five behaviours use 900.
- **`acts_as`** names a service role that does the work on the step's behalf. That is cfn-roles, for roles-admin's change sets. The graph draws it as an edge.
- **`escalation: true`** marks a behaviour that changes what someone may do. Only such a behaviour may demand an escalation action, and only in a roles-admin step.

## The five behaviours

| Behaviour | Steps (role, what it demands) |
|---|---|
| read-bill | read-billing: Cost Explorer reads, and budgets:ViewBudget on this account's budgets |
| read-dns | read-dns: ListHostedZones; then read-dns: the records of the one zone opened |
| edit-record | read-dns: that zone's records; dns-edit-records: one record, one type, one action in that zone; read-activity: CloudTrail events |
| set-cors | read-s3-list: that bucket's CORS; s3-set-cors: CORS on that bucket through Cloud Control; read-s3-list: read it back |
| change-role (escalation) | read-iam: that role's policy; roles-admin: one change set, run as cfn-roles; read-iam: read it back |

## The escalation catalogue (escalation.json)

These are actions that can grant permissions, of three kinds:
- **direct:** grants rights by itself;
- **pass-role:** hands a role's rights to a service the caller controls;
- **code execution:** runs the caller's code with someone else's rights.

It has 19 entries, from the IAM User Guide and the publicly known AWS privilege-escalation methods. Each entry has its actions, the condition under which it escalates (`when`), and why. security.aws.a owns it with iam.aws.a and extends it. The graph draws each as an escalation edge, never mixed with reads.

## The check (check_behaviours.py)

`python3 -I docs/iam/behaviours/check_behaviours.py [--policies]`. It needs no cfn-lint and makes no AWS call.
1. **Role:** each step's role is a v3 role, and the duration lies between 900 s and the role's cap.
2. **Fit:** every demanded action, on its demanded resource, fits one of the role's statements. Where both name a condition key, the demand's values must be a subset of the role's (an MX record under dns-edit-records fails).
3. **Escalations in steps:** no step demands an escalation, except a roles-admin step of an escalation behaviour.
4. **Escalations in roles:** no role other than roles-admin and cfn-roles holds an escalation action at all.
5. **Size:** each step's session policy fits 2,048 characters with realistic placeholder lengths. The largest is change-role step 2, at about 1,200.

It is clean today. Six injected faults are caught: an MX record, a read role demanding a change, PassRole in an everyday step, a change step for an hour, a read role holding UpdateFunctionCode, and a step under the wrong role.

## Next

- **CloudTrail (item 3, cloudtrail.aws.a and boto3.aws.a):** map each demanded action to its eventSource and eventName, marking data events (s3:GetObject, among others) that are not logged by default. Then "granted against used" is honest.
- **The graph (item 5):** read behaviours.json, ../roles/catalogue.json and escalation.json as they are.
- **SG API deployment (item 7, with lambda.aws.a):** its deploy, update, invoke and read-logs behaviours, written in this shape. It brings the first `later` roles (lambda-deploy and lambda-invoke) under review, since both are code-execution escalations.
