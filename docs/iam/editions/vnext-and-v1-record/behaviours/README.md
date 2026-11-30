# AWS behaviour policies

iam.aws.a, 30 Nov 2026. Items 2 and 4 (with security.aws.a) of conductor.aws.a's brief docs/team/specs/2026-11-30__aws-behaviour-policies.md (a48bcea, work/conductor.aws.a-2), from Dinis's "start with what you want to do ... walk backwards ... the exact permissions that I need for this exact time". For security.aws.a's review. Nothing here is in the account. "Behaviour" is the short form, never "ABP" (that is the site's Agent Behaviour Policy).

## The shape (behaviours.json)

```
behaviour  { id, name, plain, escalation: bool, inputs: [placeholder names], steps: [step] }
step       { n, why, role: <catalogue id>, duration_seconds, acts_as?: <service role>, demands: [demand] }
demand     { actions: [...], resource: ARN with <placeholders>, conditions?: IAM Condition block }
```

- **A step's demands are its session policy.** The page fills the placeholders from the plan, sends exactly those statements as `Policy` on AssumeRoleWithWebIdentity, and gets credentials for that step only. A step holds no union of rights. Each step stands alone, so a behaviour of three steps uses three short sessions.
- **The role is the ceiling and the demand is the ask.** Credentials are what the role's policy, its boundary and the step's demands all allow. Session policies are defence in depth (security.aws.a), so the role's slice stays the true bound. The demand is what the page shows the owner and what CloudTrail is compared with.
- **`duration_seconds`** is at least 900 (the STS minimum) and at most both the role's own cap and its risk level's ceiling (security.aws.a, 363e026). The ceiling is 3,600 s for look and 900 s for every other level (look-sensitive, change, change-wide, admin). All five behaviours use 900.
- **Session names:** every step's role session is named `plan-<id>-s<step>`, for example `plan-7f3a9c-s2` (cloudtrail.aws.a, a472f4e). CloudTrail then groups calls by plan and step. The name fits STS's 2 to 64 characters of `[A-Za-z0-9_+=,.@-]`. The token holder chooses it, so the page also ties events to a step by accessKeyId: the name is bookkeeping, not a control. aws.c names sessions this way.
- **Granted against used** (cloudtrail.aws.a): iam:PassRole is never an event of its own, and is inferred from CloudFormation calls. s3:GetObject, s3:PutObject, s3:ListBucket and lambda:InvokeFunction are data events. Without a data event selector their absence proves nothing, so they show as unknown, never unused.
- **`acts_as`** names a service role that does the work on the step's behalf. That is cfn-roles, for roles-admin's change sets. The graph draws it as an edge.
- **`narrows: true`** marks a behaviour that takes rights away (lock-down-a-role). Since 30 Nov 19:30 no browser behaviour may widen anything: changing what a role may do is a console act (P-IAM-003). The only grant edge a step may demand is attach-managed-policy, in roles-narrow's step of a narrows behaviour, and its demand must name a lockdown pack.

## The five behaviours

| Behaviour | Steps (role, what it demands) |
|---|---|
| read-bill | read-billing: Cost Explorer reads, and budgets:ViewBudget on this account's budgets |
| read-dns | read-dns: ListHostedZones; then read-dns: the records of the one zone opened |
| edit-record | read-dns: that zone's records; dns-edit-records: one record, one type, one action in that zone; read-activity: CloudTrail events |
| set-cors | read-s3-list: that bucket's CORS; s3-set-cors: CORS on that bucket through Cloud Control; read-s3-list: read it back |
| lock-down-a-role (narrows) | read-iam: the packs on that role; roles-narrow: attach one lockdown pack (by exact ARN); read-iam: read them back |

## The escalation catalogue: security.aws.a's file, the one source

`docs/security/catalogue/escalation-catalogue.json` (security.aws.a; 0.3 at work/security.aws.a 2b3a07f or later). It has 22 entries in eight kinds (grant, identity, use, pass-role, hijack, resource-policy, secret, cover-tracks), each with match_groups, severity, requires, narrowed_by and confirm, plus the placement rules. My two uncovered entries are folded in: cfn-macro-or-custom-resource and notebook-presigned-url. My first draft (escalation.json, 19 entries) is withdrawn in its favour, at a.conductor.aws's proposal. The graph, ux.aws.a and aws.c read security's file. This checker reads it too (`--escalation PATH` until it is on dev).

**Matching.** A principal or a step holds an entry when it holds one action from each of the entry's groups. Wildcards count either way round: `s3:GetBucket*` in a policy, `organizations:*` in the catalogue. Groups come from the entry's `match_groups` (an AND of ORs, in 0.3). For an older file without them, the checker derives them:
- for kind pass-role, `[iam:PassRole]` and `[the service actions]`;
- for every other kind, one group of all its actions;
- `a | b` items join their group.

**Where each kind may be:**
- **secret:** only in look-sensitive and admin roles (got on a press, never stored).
- **Every other kind:** nowhere in the browser, except attach-managed-policy on roles-narrow (lockdown packs only, proven by check_boundary_v3.py). In a step, only in a `narrows` behaviour.

**Today:**
- **secret:** read-s3-objects, read-lambda and read-logs, as intended. (roles-admin's GetTemplate exception no longer applies: roles-admin is console-only.)
- **attach-managed-policy:** roles-narrow, held to the deny-only lockdown packs.
- roles-admin and cfn-roles are console-only since 30 Nov 19:30, so their edges are gone.

## The check (check_behaviours.py)

`python3 -I docs/iam/behaviours/check_behaviours.py [--escalation PATH] [--policies] [--json]`. It needs no cfn-lint and makes no AWS call.
1. **Role:** each step's role is a v3 role, and the duration lies between 900 s and the role's cap.
2. **Fit:** every demanded action, on its demanded resource, fits one of the role's statements. Where both name a condition key, the demand's values must be a subset of the role's.
3. **Escalations:** every role's and every step's escalation edges sit where the rules above allow.
4. **Size:** each step's session policy fits 2,048 characters with realistic placeholder lengths.
5. **Durations and names:** each step stays within its role's cap and its level's ceiling, and the session name pattern fits STS.

`--json` gives design 13 one result per step: `{behaviour, step, role, ok, reasons[]}`. The reasons are in plain words, for example "Step 2 demands route53:ChangeResourceRecordSets on ..., which Edit DNS records does not allow". It also gives `role_edges` for the graph.

It is clean today against catalogue 0.3. Nine injected faults are caught:
- an MX record;
- a read role demanding a change;
- a change role able to pass a role to CloudFormation;
- a change step for an hour;
- a read role holding UpdateFunctionCode;
- a look role holding s3:GetObject;
- change-role not marked escalation;
- a change step for an hour under a role whose own cap was wrongly an hour (the level ceiling holds);
- a session name with spaces.

## Next

- **CloudTrail (item 3, cloudtrail.aws.a and boto3.aws.a):** map each demanded action to its eventSource and eventName, marking data events (s3:GetObject, among others) that are not logged by default. Then "granted against used" is honest.
- **The graph (item 5):** read behaviours.json, ../roles/catalogue.json and security.aws.a's escalation catalogue as they are, and `--json` for the fit results.
- **SG API deployment (item 7, with lambda.aws.a):** its deploy, update, invoke and read-logs behaviours, written in this shape. It brings the first `later` roles (lambda-deploy and lambda-invoke) under review, since both are code-execution escalations.

## Later: behaviours granted to another principal (security.aws.a, 363e026)

When a behaviour can be granted to another person or an agent, the check adds two rules. The grant is never wider than the owner's own behaviour of that id (same steps, roles and demands, or fewer). It never carries the escalation mark.
