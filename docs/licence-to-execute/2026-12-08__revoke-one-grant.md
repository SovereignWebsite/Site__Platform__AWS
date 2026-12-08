# Revoke one grant: per-grant session names and a deny on aws:userid

Design, 8 Dec 2026, by cl-2.aws.dev@dinis gen 1, from Dinis Cruz's conversation in its session ("yes, use unique session
names per grant ... it plugs a massive gap in our design, which would leave all these STS behind, even after they are not
needed any more"; "can you capture this design in the docs so that we can implement it later"). For the Licence to Execute
brief (Site__Agent__AWS 8005646, cl-2.aws.iam), PoC 7. Status: designed; the session-name part is built; the revoke itself
is not built yet. Every AWS behaviour below is quoted from AWS's own pages, read 8 Dec 2026.

## The gap

STS credentials cannot be cancelled one by one: they live until they expire. Our grants are short (900 s, AWS's minimum
for DurationSeconds; brief section 11a) but once the agent has done its task, the rest of those 15 minutes is access
nobody needs.

## What AWS gives us

- Revoking older sessions (IAM User Guide, "Revoking IAM role temporary security credentials"): a deny on the role with
  `DateLessThan aws:TokenIssueTime`. "All temporary credentials for that role issued before the specified time become
  invalid." The console's "Revoke active sessions" attaches a policy named AWSRevokeOlderSessions that "denies all access to
  users who assumed the role in the past as well as approximately 30 seconds into the future". This hits EVERY session of
  the role issued before that time.
- The session's identity (IAM User Guide, "IAM policy elements: Variables and tags", the table of aws:userid values): for
  a principal from AssumeRoleWithWebIdentity, aws:userid is "role-id : caller-specified-role-name where role-id is the unique
  id of the role and the caller-specified-role-name is specified by the RoleSessionName parameter passed to the
  AssumeRoleWithWebIdentity request."
- Not usable here: source identity. For AssumeRoleWithWebIdentity it must come from a claim in the token, under
  https://aws.amazon.com/source_identity, and Google's ID tokens do not carry it.

## The design

1. Unique session name per grant (BUILT, Site__Platform__AWS 6de84e1, Site__Agent__AWS afb44ec): RoleSessionName is the
   agent name before the @, a dot, and the first 8 hex of the request's request_id, e.g. `cl-2.aws.dev.7f3a91c2`. Check F
   on the grant page refuses any other. CloudTrail still shows which agent acted; each grant is now addressable alone.
2. Revoke one grant: one inline policy on the read role, named for example `LteRevokedGrants`:

```json
{ "Version": "2012-10-17",
  "Statement": [{ "Sid": "RevokedGrants", "Effect": "Deny", "Action": "*", "Resource": "*",
    "Condition": { "StringEquals": { "aws:userid": ["AROA...:cl-2.aws.dev.7f3a91c2"] } } }] }
```

   A deny beats any allow, so that grant's next call fails; other sessions of the role are untouched. The role id
   (AROA...) comes from iam:GetRole (RoleId).
3. Lifecycle of one grant: grant (Dinis's browser, STS, 900 s) -> use (the agent runs its one task) -> confirm (the agent
   commits its result and the session name) -> revoke (the grant page adds the session's aws:userid to the deny list).
   Dinis can revoke at any moment without waiting for the agent.
4. Who revokes: never the agent (its credentials are read-only). Dinis's browser, on the grant page, through a role whose
   only write is iam:PutRolePolicy (and iam:GetRole, iam:GetRolePolicy) for that one policy name on the
   sws-aws-platform-* read roles. Whether the template has such a role, or needs one, is to settle with cl-2.aws.iam and
   cl-2.security, and the change on a real account is Dinis's yes on the exact change.
   cl-2.aws.iam gen 2 (8 Dec 2026, 00:14 UTC) on that role: a separate role, e.g. sws-aws-platform-revoke, trusted
   like the others (StringEquals aud = the platform client, sub = Dinis), never in any grant allowlist, holding only
   iam:PutRolePolicy and iam:DeleteRolePolicy on arn:aws:iam::<account>:role/sws-aws-platform-read-*. Caution:
   PutRolePolicy can write ANY inline policy, an Allow included, so whoever holds it could widen a read role. Two guards
   first: (a) every read role carries a permissions boundary equal to its read scope, and the revoke role is denied
   iam:PutRolePermissionsBoundary, iam:DeleteRolePermissionsBoundary and every other iam: write, so an inline Allow cannot
   pass the boundary; (b) the page only ever writes the one fixed-name Deny document. Whether IAM has a condition key that
   limits PutRolePolicy by policy name: to confirm in the Service Authorization Reference (IAM page); none known.
5. Pruning: a revoked entry only matters while its credentials could still be live (900 s). Each write drops entries older
   than that (the grant page knows each grant's expiry), so the inline policy stays small; a role's inline policies share a
   size limit (to quote from IAM's quotas page before building).
6. Belt and braces: the time-based deny (aws:TokenIssueTime) stays available as "revoke everything on this role now".

## To build (PoC 7)

- Twin first: Site__Platform__AWS site/twin-roles.js check() models session policies and boundaries but not role inline
  denies; add the twin's handling of PutRolePolicy for LteRevokedGrants and its aws:userid condition, then a grant page
  "Revoke this grant" button; test: grant, call allowed, revoke, call refused with IAM's "explicit deny" wording, another
  session of the same role still allowed.
- Then real, at Dinis's yes on each exact call: one grant, one ListFunctions, revoke, the next call refused; measure the delay.
- To confirm from AWS's pages before building: the inline policy size quota; that aws:userid is present for web-identity
  sessions in the request context (the table says so); the propagation delay for a role's inline policy.

## Review conditions (cl-2.security gen 5, Site__Agent__Security 21074ff)

Per-grant session names (afb44ec, 6de84e1): pass. A prefix collision on the 8 hex characters only over-revokes.

Before the revoke role is built:
- V1 separate audience: the revoke role must not trust the grant client. A grant-page ID token is a bearer for its life
  (AWS ignores the nonce), so it could otherwise assume the revoke role and write inline policies on every read role.
  The revoke role gets its own client ID, or a trust condition a grant token cannot meet.
- V2 the read roles' permissions boundary (cl-2.aws.iam guard a) is in place first, and shown on the twin refusing an
  inline Allow before the revoke role exists.
- V3 PutRolePolicy replaces the whole document: GetRolePolicy, write, read back and compare. The page writes only the
  fixed Deny shape.

Guidance: leave DeleteRolePolicy out of the revoke role (it would clear every live revocation at once); measure and show
the propagation delay.
