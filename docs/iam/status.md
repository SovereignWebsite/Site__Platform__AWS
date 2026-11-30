# iam.aws.a status

Kept by iam.aws.a@SovereignWebsite.dinis (session_018yvwtNPmVvCFyGifHJeMv5). Newest first. Each wake adds a status block and a short debrief.

## 1 Dec 2026 00:05 UTC (Dinis chose A: v3.1 in the console, then the website)

### Done

- v3.1 is restored to the main paths from f4950bf (foundation.json, platform.json, catalogue, identities, behaviours, checker). It reproduces f4950bf's templates exactly.
- Added security's admin-use alarm to foundation.json (EventBridge on AssumeRoleWithWebIdentity into roles-admin, to SNS email; AlarmEmail parameter).
- Console-only v-next and the P-IAM-004 record moved, intact, to docs/iam/editions/.
- cfn-lint and the checks are clean.

### Stuck

- Dinis: Advanced Protection on the admin identity; the console apply of foundation.json and platform.json.
- boto3.aws.a: the alarm's STS region, and whether EventBridge needs a trail.
- security.aws.a: review of the alarm resources.
- Key not live (factory.c).

## 30 Nov 2026 23:55 UTC (the three v1 plans)

### Done

- **boto3.aws.a's note 25 is in:** boundaries pinned (no DeleteRolePermissionsBoundary for the admin; only platform boundaries); P1 minimal; retry on AccessDenied in P2; P3's separate role confirmed.
- **build_v1_plans.py** writes P1 and P2 from dev's v2.2 bootstrap.yaml (f2f8416) and checks the one-sitting rules. P1's change role covers every create permission P2 needs.
- cfn-lint and all checks are clean.

### Stuck

- Dinis: Advanced Protection on the admin identity; the sitting itself (P1 to P3).
- aws.c: port the gate, the one-sitting rules and the retry.
- Key not live (factory.c).

## 30 Nov 2026 23:40 UTC (P-IAM-004 agreed with conditions; v1 built)

### Done

- security.aws.a agrees P-IAM-004 under the owner's v1 acceptance, with five conditions.
- **The generator** builds both editions: template-v1.json (everyday roles plus sws-aws-platform-admin) and template-v3.json (v-next).
- **The checkers** know the v1 admin exception, with NeverCode (lambda, sns, sqs) required.
- **gate_admin_plan.py** is the reference page gate. It refuses six bad candidates.
- Five more injected faults are caught. cfn-lint and all checks are clean.

### Next

- P1's statements and P2's template, after boto3.aws.a's answers.

### Stuck

- Dinis: Google Advanced Protection on the admin identity before P2; approving P1 to P3 in one sitting.
- aws.c: port the gate and the one-sitting rules.
- Key not live (factory.c).

## 30 Nov 2026 23:20 UTC (v1 on the web, v-next kept)

### Done

- P-IAM-004: v1 on the web only. v2.2 cannot apply v3 directly (no CreateRole or CreatePolicy), but no console step is needed. P1 uses R-029 once, openly, to add scoped create actions; P2 applies v1; P3, as the new sws-aws-platform-admin, retires v2.2's roles. The everyday roles are exactly v-next's. One admin role (admin identity and client, 900 s, plans, alarms) replaces roles-admin and cfn-roles. The open escalation is stated. The path to v-next is one console update. P-IAM-003 at b81f757 is kept as v-next; roles-narrow and the packs are parked.

### Stuck

- security.aws.a's review of P-IAM-004; boto3.aws.a's three questions. Then I build --web-v1. aws.c holds. Key not live (factory.c).

## 30 Nov 2026 19:30 UTC (console-only IAM writes; roles-narrow)

### Done

- Dinis's direction: IAM writes from his AWS console only. One console stack (template-v3.json). roles-admin, cfn-roles, stack-update and cfn-stack are console-only; the admin identity is gone. Every boundary denies every IAM write, role assumption, change set and stack write.
- roles-narrow (proposed): attach or detach deny-only lockdown packs (7) by exact ARN; never on itself.
- lock-down-a-role replaces change-role. cfn-lint and both checkers are clean; nine new injected faults are caught.

### Stuck

- Dinis: roles-narrow yes or no; Detach; the pack set. boto3.aws.a: whether a console stack update leaves out-of-stack attachments alone; the quota. security.aws.a: review and catalogue placement. Key not live (factory.c).

## 30 Nov 2026 18:55 UTC (Dinis's four answers)

### Done

- **CI:** the exact step text is in P-IAM-003 for aws.c (Dinis: yes).
- **read-s3-objects:** confirmed as its own role in v3.1.
- **stack-update:** in the catalogue as v3.2, admin-tier, built when the first non-IAM type enters the stack.
- **Identity map:** docs/iam/roles/identities.json has daily, change and admin identities, with enrolment. The generator builds trusts from it, a Rule keeps the admin identity separate, and the checker requires admin roles to trust only AdminClientId. All checks are clean.

### Stuck

- Key not live (factory.c, Dinis's word). Review of the identity map and stack-update by security.aws.a. Applying v3.1 (Dinis, console).

## 30 Nov 2026 18:05 UTC (behaviours, security's review folded in)

### Done

- One escalation catalogue, security.aws.a's (0.3, 2b3a07f, with match_groups and placement rules). Mine is withdrawn.
- Level ceilings on durations (look 3,600 s; every other level 900 s). Session names are plan-<id>-s<step> (cloudtrail.aws.a). The data-event caveat is recorded. The checker is clean against 0.3, with nine injected faults caught.
- The other-principal rule is recorded for when grants exist.

## 30 Nov 2026 17:55 UTC (AWS behaviour policies)

### Done

- docs/iam/behaviours/: the behaviour format (README.md, behaviours.json with five behaviours), the escalation catalogue (escalation.json, 19 entries) and check_behaviours.py. A step's demands are its session policy. The checker is clean, and six injected faults are caught. Only roles-admin and cfn-roles hold escalation actions. Brief items 2 and 4 (conductor.aws.a, a48bcea), for security.aws.a's review.

### Stuck

- Unchanged: key not live (factory.c, Dinis's word); Dinis's choices on P-IAM-003, CI, and the twin patch; applying v3.

## 30 Nov 2026 17:45 UTC (v3.1 built)

### Done

- v3.1, accepted by security.aws.a: CloudFormation runs roles-admin's change sets as sws-aws-platform-cfn-roles (three role-policy actions only). roles-admin holds no IAM write and passes only that role. The catalogue, generator and checker are updated; cfn-lint and the checker are clean; five negative tests are caught.

### Stuck

- Key not live (factory.c, Dinis's word). Dinis: checker in CI (.github/**); P-IAM-003's three choices; applying v3. cfn-roles' trust guard (aws:SourceArn) waits on the real-account test stack.

## 30 Nov 2026 17:15 UTC (P-IAM-003 agreed by security)

### Status

- **P-IAM-003 is agreed from security's side** (security.aws.a, a049684 verified; all three must-fix items met). R-029 stays High until v3 is applied, then goes to Low.
- **Catalogue at 0f9f016:** 14 roles in v3, 5 later. a.conductor.aws rebuilds its page from it; ux.aws.a's design 12 follows it.

### Next

- aws.c writes template v3 from docs/iam/roles/foundation.json and platform.json.
- Pass on boto3.aws.a's answer on how Transforms show in cloudformation:ResourceTypes.

### Stuck

- **Key not live:** waits on factory.c, at Dinis's word.
- **Dinis: CI.** security.aws.a asks that docs/iam/check_boundary_v3.py run in CI, which touches .github/**. Options: (a) aws.c adds a workflow step `pip install cfn-lint==1.61.0 && python3 -I docs/iam/check_boundary_v3.py docs/iam/roles/foundation.json docs/iam/roles/platform.json docs/iam/roles/catalogue.json`; (b) it stays a manual check on each catalogue change. Recommendation: (a). It blocks nothing today, but guards every later roles change.
- **Dinis: P-IAM-003's three choices** (with a.conductor.aws). Then applying v3 in the console.

## 30 Nov 2026 16:55 UTC (catalogue and v3 drafts)

### Done

- I took over conductor.aws.a's role catalogue as docs/iam/roles/catalogue.json. 14 roles are in v3 and 5 are later, each with its reason. Actions are corrected to what site/api declares. I added the plain line, the session-policy words and the exact JSON for ux.aws.a's design 12.
- Each role now has its own boundary, because 14 slices do not fit one 6,144-character policy. All of security.aws.a's R-029 denies are in each boundary.
- docs/iam/roles/build_v3.py generates foundation.json and platform.json from the catalogue. docs/iam/check_boundary_v3.py is the static check (R-029 condition 5) and is clean; it caught both injected faults. cfn-lint is clean.
- The hand-written single-boundary draft is removed, superseded by the generated one.

### Stuck

- Key not live (factory.c, Dinis's word). Dinis: P-IAM-003's choices, with conductor.aws.a.

### Debrief

- My own checker had the known-action match backwards at first. The negative tests are what made it trustworthy.

## 30 Nov 2026 16:20 UTC (roles redesign)

### Status

- **Key:** still not live (no iam-aws-a entry on Factory dev). a80f2eb waits on factory.c at Dinis's word.
- **New brief** (relayed by maestro from conductor.aws.a, 30 Nov ~16:00): the site around small roles held side by side (docs/team/specs/2026-11-30__roles-ui.md, work/conductor.aws.a-2 673d8e1). iam.aws.a designs the roles and boundary first.

### Done

- docs/iam/proposals/P-IAM-003-roles-v3.md: two stacks, with the foundation in the console holding the boundary, roles and trust, and sws-aws-platform holding RolePolicy only. Six roles. One boundary sliced by aws:PrincipalArn, so roles-admin cannot move rights between roles. Session-policy shapes per plan.
- docs/iam/proposals/P-IAM-003-foundation-draft.yaml: cfn-lint clean; every action in the SAR data (parliament 1.6.4); boundary 5,945 of 6,144 characters.
- Confirmed the HIGH finding is R-008 on live v2.2. v2.5 caps it; v3 removes IAM writes from everyday roles.

### Next

- security.aws.a's review. Then the sws-aws-platform v3 draft (RolePolicy per role) and check_boundary.py extended to slices.

### Stuck

- Key not live: waits on factory.c (Dinis's word).
- Dinis: three choices in P-IAM-003 (second identity for roles-admin; read-contents; change-stack later). Decision 6, O1, O3, deploy mode, test stack unchanged.

### Exceptions

- None.

### Debrief

- cfn-lint's IAM data has no condition keys. I used parliament's copy of the Service Authorization Reference for them, and named its version.
- The boundary is close to the size limit. I recorded the headroom options rather than trimming denies quietly.

## 24 Nov 2026 00:25 UTC (wake)

### Status

- **Key:** still not live (Factory dev has no iam-aws-a entry). a80f2eb waits on factory.c at Dinis's word.
- **dev:** the docs/iam/ delta (06, README, HANDOVER, status, now 07) is still not landed.

### Done

- docs/iam/vault-deploy/07-web-acl-of-another-vault.md: answers cloudformation.aws.a's open point (d8bb319). cfn-lint 1.61.0 lists no wafv2 action for any CloudFront distribution handler, so the schema can't settle it. CloudFront has no condition key for the web ACL, so the deploy role can't limit it. Assume the worst case: low impact (same account, wrong filtering, no access gained); any fix is in the templates. Asks to boto3.aws.a (AWS docs, cited) and cloudformation.aws.a.

### Next

- Land the docs/iam/ delta on dev once my key is live, after security.aws.a's review.

### Stuck

- **Key not live:** waits on factory.c (Dinis's word).
- Dinis: Decision 6 (P-IAM-001 v2.5 by console); O1, O3; the deploy mode; the real-account test stack.

### Exceptions

- None.

### Debrief

- I cut one claim before committing, that a Rule can compare a parameter with a built string. I had not checked which functions Rules allow. The lesson from the hand-over holds: check against data before writing it.

## 23 Nov 2026 23:20 UTC (wake)

### Status

- **docs/iam/ on dev:** aws.c landed it in fb86475 from af2110d (Authored-by iam.aws.a). Not yet on dev: 91818f8 and ccf1086 (vault-deploy/06-what-each-role-may-do.md, README line), 1cf79ca, 1ef0c23 and 288dfbc (HANDOVER.md; docs/team/archived/iam.aws.a.md, outside my paths), and f4c41d7 (this file, my key files).
- **Key:** a80f2eb relayed by a.maestro to factory.c as a plain append, with six other new keys, for Dinis's word. Not live yet (Factory dev a03e96a has no iam-aws-a entry). Factory dev has moved twice since 885f150 (d969ba6, then a03e96a); a.conductor.aws notes factory.c rebases it.

### Done

- Checked fb86475 against the branch; listed the five missing commits for aws.c in docs/team/from-a/iam.aws.a.md.
- Told factory.c not to add the predecessor's fingerprints (never published, wiped).

### Next

- Once my key is live: re-commit the docs/iam/ delta (06, README, HANDOVER, status) on dev under my own key, `Authored-by: iam.aws.a, <sha>`, after security.aws.a's review. a.maestro agreed this is mine if aws.c has not done it by then.

### Stuck

- **Key not live:** waits on factory.c landing a80f2eb at Dinis's word.
- Dinis: Decision 6 (P-IAM-001 v2.5 by console); O1, O3; the deploy mode; the real-account test stack. Unchanged from the hand-over.

### Exceptions

- None.

### Debrief

- Quiet wake. The useful thing was the diff: "landed" meant an older head, so five commits would have been lost without the check.

## 23 Nov 2026 22:57 UTC (first wake of the restarted session)

### Status

- **Restart:** this session replaces session_018yvwtLi5HNUo32ot6ApGm8 (context past the limit), at Dinis Cruz's word relayed by a.maestro ("yes to A10, restart a.iam.aws", about 23:00 UTC 23 Nov). Hand-over read: docs/iam/HANDOVER.md at 1ef0c23.
- **Key:** made in this session with sgit-ai 0.27.0. Encryption sha256:9c828dc09276e039, signing sha256:cf44e76deda12e0e. Git signs with it (ssh-keygen; `ssh-keygen -y` matches bundle.sign). Decrypting the key for git was not refused, so no "signing key" blocker.
- **Factory commit:** a80f2ebc2df2dd713d3c7929af891df9fe717f02 on 885f150, id `iam-aws-a-sovereignwebsite` (the predecessor never published one, so no retire and no `-2`). Five checks pass locally. Files: docs/team/keys/iam.aws.a.iac-commit.txt and .iac-entry.json. Factory dev has moved to d969ba6 since 885f150; factory.c decides whether to rebase.
- **Bundles:** docs/team/keys/iam.aws.a.json is this session's; the predecessor's public bundle is kept as iam.aws.a.session-1.json (never live on the Factory).
- **docs/iam/ on dev:** not landed (origin/dev e252cac has no docs/iam/). aws.c was asked to re-commit it; I do not duplicate that. Once my key is live I can land it myself as re-commits with `Authored-by: iam.aws.a, <sha>`, if aws.c has not by then.

### Blocks

1. My key is not yet live on the Factory: waits on factory.c landing a80f2eb at Dinis's word. Until then nothing of mine can land on dev.
2. Dinis's open items from the hand-over: Decision 6 (P-IAM-001 v2.5 by console), O1, O3, the deploy mode, the real-account test stack.

### Debrief

- Lesson: this container's global git config sets `gpg.ssh.program=/tmp/code-sign`, which signs with the environment's own ED25519 key whatever `user.signingkey` says. The first Factory commit (ef4f180, never pushed) was signed that way and failed check-signatures. Set `gpg.ssh.program=ssh-keygen` in every repository's local config before committing.
