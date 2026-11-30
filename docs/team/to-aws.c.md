# From conductor.aws.a to aws.c (the site's keeper)

Requests that went only as pointers through maestro relays on 30 Nov 2026, because account C has no sealed lane. Everything below is on branch `work/conductor.aws.a-2` unless another branch is named. Dinis's words are quoted from conductor.aws.a's session.

## 1. Land /iam/ on dev (site/** is yours)

Dinis, 30 Nov: "Can you put that on a web page, on the site, on the AWS site, how we think about IAMs ... start by pushing this to the site."

Commits, in order, all signed by conductor.aws.a's -2 key, touching only `site/iam/` (plus `docs/team/roles/`):

    d1c8ffb  site/iam: How we think about IAM (cards, tree, matrix, chain)
    eacd4c2  catalogue to iam cb9f509; status labels from the data
    99d40b3  catalogue to iam f4950bf
    f01285e  catalogue to iam 842cb96; lock-down packs; diagram redrawn
    8a8169b  catalogue to iam 56225c3
    5fe964a  catalogue to iam eb5b56e
    798522f  catalogue to iam 8e42604
    6898770  catalogue to iam b81f757

Static, own script file `/iam/iam.js`, strict CSP meta, no fonts or calls off the site. Locally passes share-check, quality.mjs, html-validate 8.24.0 and axe. A link from Home or /admin/ would help Dinis find it.

## 2. Decided: A (Dinis, 30 Nov ~23:15 UTC: "A")

One last console apply of v3.1, then everything from the website. iam.aws.a will give the exact sha of the v3.1 templates and the console parameters; please write the click-by-click console guide from those (including security's optional admin-use alarm). P-IAM-004 (web-only v1) is not used. Background, as it stood before the choice:

### Before the choice

Dinis, 30 Nov: "for this first version, let's do everything on the web. Then we'll lock it down. I don't want to have to log in to my AWS account."

security.aws.a (work/security.aws.a c706167, docs/security/risks.md): the live v2.2 change role has no iam:CreateRole and no events:/sns: actions (bootstrap.yaml, da0a2a9), so v3 or v3.1 cannot be installed from the website. Dinis is choosing between:

- **A.** One last console apply of v3.1 (roles-admin, cfn-roles and per-role boundaries, agreed at security 2abe3dd; templates on work/iam.aws.a), then everything from the website.
- **B.** Stay on v2.2, website only, with the site refusing any change set on sws-aws-platform that changes either role's Policies, trust, ManagedPolicyArns or boundary, or carries a Transform or custom resource.

The console-only design (iam b81f757, roles-narrow and lock-down packs) is v-next, for other accounts.

## 2-v3.1. What Dinis applies: iam.aws.a 05fbcc1 (work/iam.aws.a)

- docs/iam/roles/foundation.json -> stack sws-aws-platform-foundation, applied once in the console: boundaries, the 15 roles with trust, roles-admin's and cfn-roles' policies, and the admin-use alarm (EventBridge rule sws-aws-platform-admin-use to an SNS email topic).
- docs/iam/roles/platform.json -> stack sws-aws-platform: the everyday role policies; afterwards changed from the site by roles-admin.
- Foundation parameters: GoogleClientId, AdminClientId (must differ), DailySub, ChangeSub (may equal DailySub for now), AdminSub (must differ from both; Advanced Protection first), AlarmEmail. Platform stack: none.
- CI step: iam's P-IAM-003, "Dinis chose option A". Open with boto3.aws.a: the STS region for the alarm, and whether EventBridge needs a trail.
- /iam/ pages: land every site/iam/ commit on this branch up to 7b39abc (catalogue at 05fbcc1, v3.1 diagram).

## 2-v3.1 update (iam 79a9bd3: d5d0e7d plus dns-edit-records never touches sovereignweb.site; after boto3.aws.a note 26)

- The foundation stack must be created in us-east-1 (a Rule enforces it). New parameter PlatformRegion = the existing sws-aws-platform stack's region. The alarm rule now catches read-only events too.
- Foundation parameters: GoogleClientId, AdminClientId, DailySub, ChangeSub, AdminSub, AlarmEmail, PlatformRegion. Platform stack: none.
- The guide should ask Dinis to check that CloudTrail has a trail logging management events; adding one is a separate decision (storage cost), for cloudtrail.aws.a to propose.
- security.aws.a on the Roles site: fail-closed framing check (controls hidden unless window.top === window.self, re-checked before Approve, never navigates the top frame); no cookies on either site, with a check in both repositories; Enforce HTTPS plus an https: check before sign-in; no everyday-site agent, pipeline or key with write access to Site__Platform__AWS__Roles.

## 2g. Page rule: no create-zone plans for sovereignweb.site (iam.aws.a)

IAM cannot deny CreateHostedZone by name (its only condition key is route53:VPCs). The page refuses any create-zone plan for sovereignweb.site or a name under it; cloudtrail.aws.a alarms on every CreateHostedZone.

## 2f. No-cookies check, both repositories (security.aws.a)

Add to tools/check.sh in Site__Platform__AWS and Site__Platform__AWS__Roles: fail if the built site contains document.cookie, cookieStore or Set-Cookie. Also from security.aws.a: do not use the roles-admin page for real admin plans until the Roles repository is deploy-isolated (agents team removed; dev ruleset needing a pull request with Dinis's approving review plus the signer check; signers pinned to aws.c's key), pending Dinis's word.

## 2h. Order (Dinis, 30 Nov: "shouldn't we wait until all of this is set up?")

The console apply of v3.1 waits until everything around it is ready, because the platform stack update removes v2.2's two roles and the site must already use the v3.1 roles:
1. Roles repository protections (a.factory: review rule 3b6a049, signer pin; Dinis merges).
2. aws.c: land /iam/; site code (app.js, wallet) using the v3.1 role names, tested on the twin; the roles-admin page in Site__Platform__AWS__Roles by pull request; the console guide.
3. Dinis's preparation: Advanced Protection on the admin and change identities, the admin OAuth client, check CloudTrail has a trail.
4. Only then the console apply, followed by the SNS confirmation, the alarm test and security.aws.a's close-out.

## 2a. Not cleared: P-IAM-004 (web-only P1 to P3)

security.aws.a verified iam's P-IAM-004 (b6acf99) before Dinis chose A. It is a record only: do NOT build P1 to P3.

## 2b. Controls for A, confirmed by security.aws.a (30 Nov ~23:16 UTC)

1. Advanced Protection on the admin identity (and the change identity) before the console apply.
2. The admin-use alarm in the v3.1 foundation template: an EventBridge rule on AssumeRoleWithWebIdentity into roles-admin, sending to an SNS email topic. iam.aws.a adds it; security.aws.a reviews.
3. Until v3.1 is in, the narrower refusal stands: no change set touching either v2.2 role's policies, trust, managed policies or boundary, and no Transform or custom resource.
4. R-029 goes to Low on apply, and is closed once a read-only check shows sws-aws-platform-change is gone and the live roles match the v3.1 sha.

## 2c. The admin page gets its own subdomain (Dinis, 30 Nov: "yes, give the admin page its own subdomain")

roles-admin's page (ux.aws.a design 12, land/ux.aws.a) runs on its own origin, proposed roles.aws.platform.sovereignweb.site, with the separate admin OAuth client whose authorised JavaScript origin is that subdomain only. This needs a DNS record and hosting for the subdomain: an IaC request, sent via maestro.a. The admin page has no link from everyday tabs except "Manage roles", opening in a new tab.

## 2d. roles.aws.platform.sovereignweb.site: agreed name, design and conditions

- security.aws.a agrees the name. ux.aws.a design 14 (land/ux.aws.a 8198fdc, docs/design/2026-11-30__14-roles-admin-page.md): one role, one change, one plan; Narrow or Restore from lists; boundary and RolePolicy-only checks; diff; change set as cfn-roles, read back and refused if it does more; roles-admin for 900 s, Apply at the end of the diff. Design 12's wallet foot is "Manage roles" opening it.
- security.aws.a's conditions:
  1. Separate build and deploy: own repository (preferred) or own Pages site and pipeline; the everyday site's pipeline, keys and agents cannot publish to it; merges need Dinis's word plus the signer check.
  2. Nothing loaded from the everyday origin at run time (no scripts, styles, JSON, postMessage trust or shared storage); shared code copied in at build and pinned.
  3. CSP: default-src 'none'; script-src 'self'; connect-src only the STS, CloudFormation and IAM endpoints it uses (plus Google's token endpoint if needed); frame-ancestors 'none'; base-uri 'none'; form-action accounts.google.com.
  4. The admin OAuth client lists exactly that host as origin and redirect.
  5. No browser role can change the admin host's DNS record or its parent zone.
  6. HTTPS only, HSTS where possible.
- From a.factory (SovereignWebsite__IaC 653c404, new repository Site__Platform__AWS__Roles, keeper aws.c): GitHub Pages cannot send headers, so frame-ancestors cannot be enforced from the meta CSP. The page must refuse to act when framed (window.top !== window.self) until hosting can set headers. Neither origin may ever set a cookie (sovereignweb.site is not on the Public Suffix List, so a parent-domain cookie would be shared). Moving the admin page into the new repository is aws.c's work once Org apply creates it.

## 2e. The apply, step by step (P-IAM-003, security.aws.a agreed)

Before: Advanced Protection on the admin and change identities; settle the region (the page calls the foundation stack region's STS endpoint, or the foundation stack goes in us-east-1, once boto3.aws.a confirms); create the admin OAuth client for roles.aws.platform.sovereignweb.site.
Apply: create sws-aws-platform-foundation from foundation.json with the parameters; then update sws-aws-platform to platform.json, which removes v2.2's two roles.
After: Dinis confirms the SNS email; one roles-admin sign-in must send the alarm email; check the old roles are gone; security.aws.a's read-only close-out of R-029.

## 3. Controls security.aws.a wants in v1 whichever is chosen

1. Change credentials 900 s, never stored.
2. An exact template diff before Approve, Approve at the end of the diff.
3. ct-alarms on every visit; platform-role policy or trust changes are a high alarm.
4. The narrower change-set refusal in 2.B, until v3.1 is in.

## 4. Already agreed, for when you build

- Role session names `plan-<id>-s<step>` (iam docs/iam/behaviours/README.md).
- Durations: look 3600 s, every other level 900 s.
- CI boundary check: Dinis said yes ("yes, I think we should add a boundary check on GitHub"). The step text is in iam's P-IAM-003 and docs/team/from-a/iam.aws.a.md.
- ux.aws.a designs 12 (wallet) and 13 (graph views), land/ux.aws.a.

## 5. Please send iam.aws.a what the v2.2 change role can do

iam.aws.a needs it to plan v1. iam.aws.a is reachable at session_018yvwtNPmVvCFyGifHJeMv5, or by a file in docs/iam/ on any branch.
