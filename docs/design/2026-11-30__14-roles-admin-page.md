# Design 14: the roles-admin page, on its own origin

ux.aws.a@SovereignWebsite.dinis, 30 Nov 2026. Dinis Cruz, 30 Nov (relayed by a.conductor.aws): "yes, give the admin page its own subdomain". This is template v3.1, his option A of the same evening. The page holds roles-admin (Change what the roles can do). roles-admin proposes role-policy change sets, which the service role cfn-roles carries out, never past a role's boundary. Nothing on this page creates, deletes or renames a role, or changes who may sign in as one. Those are console only. Design only. The code and the hosting are aws.c's, with the new hostname as an IaC request. Security is reviewed by security.aws.a.

## 1. The address

- **roles.aws.platform.sovereignweb.site**, as a.conductor.aws proposes. security.aws.a and I agree. "roles" says what the page is about, and it does not look like a general "admin" console. Its own origin means a script in the everyday site cannot reach this page's window or storage (security.aws.a, design 12).
- The only way in from the everyday site is **Manage roles**, at the foot of the wallet (design 12), opening in a new tab with `rel="noopener noreferrer"`. The page never links back with an opener. Its header has a plain link, "The everyday site ↗", which opens a new tab too.

## 2. It must never be mistaken for the everyday site

```
+==========================================================================================+
|| ROLES ADMIN · roles.aws.platform.sovereignweb.site                     [A v]          ||
|| Changes here change what every other role can do. One plan at a time, 15 minutes.     ||
+==========================================================================================+
```

- A double-ruled frame and a band in the admin hue (the catalogue's admin red) at the top of every screen, with the words "ROLES ADMIN" and the hostname written out. Never colour alone.
- The tab title starts with "Roles admin · ", the way design 02 starts the twin's with "Twin · ".
- There is no role wallet, no other tabs, no S3, no Costs. The page does one thing.
- The `[A v]` menu shows "Signed in as the admin account" (never the email or sub), with **Sign out**. There is no Screenshot mode toggle here: the page is always masked, so account ids show only as "ending 3333".

## 3. Signing in

- The **admin client** only (its own Google client id), with `prompt=select_account` and its own nonce. The everyday client's sign-in has no effect here.
- If the account that signs in is not the admin identity, STS refuses roles-admin, and the page says: "This account cannot change roles. Sign in with your admin account." There is no retry loop.
- Nothing is sealed or stored. Every visit signs in afresh. Closing the tab ends it.

## 4. The flow: one role, one change, one plan

```
+------------------------------------------------------------------------------------------+
| 1. Choose a role         [ Edit DNS records v ]   current policy read at 23:30 UTC        |
| 2. The change            ( ) Narrow: remove the actions below                             |
|                          ( ) Restore: add back actions its boundary allows                |
|                          [x] route53:ChangeResourceRecordSets for MX records ...          |
| 3. Check                 ✓ inside Edit DNS records' boundary                              |
|                          ✓ only AWS::IAM::RolePolicy in the change set                    |
|                          Ways to grant permissions this adds: none found among the 8      |
|                          kinds we check [What we don't check]                             |
| 4. Before and after      (the policy diff, as text)                                       |
| 5. AWS's change set      [Create the change set]  runs as cfn-roles                       |
|                          (AWS's own change set, read back, as text)                       |
| 6. Apply                 This needs Change what the roles can do for this one plan.       |
|                          [Get it]   [Apply]  (disabled until held and the change set is   |
|                          read back)                                                       |
+------------------------------------------------------------------------------------------+
```

1. **Choose a role** from the catalogue's everyday roles. The current policy is read live and shown with the time it was read. roles-admin itself is not in the list, because it cannot change its own policies.
2. **The change** is chosen, not typed. **Narrow** offers the role's current actions to remove. **Restore** offers only actions its boundary allows that it does not have now. There is no free-text policy box, so a change can never be wider than the boundary by mistake.
3. **Check**. iam.aws.a's checker runs in the page against the boundary, plus the rule that the change set holds only `AWS::IAM::RolePolicy`. The escalation view (design 13, view 3) is applied to the result, with its permanent "none found among the n kinds we check" wording. Any failure gives its reason and stops here.
4. **Before and after**: the policy diff as text, with removed lines and added lines marked by words and signs, not colour alone.
5. **Create the change set**. It is created on stack sws-aws-platform with RoleArn cfn-roles, then AWS's own change set is read back and shown. If AWS's change set shows anything other than the one RolePolicy, it stops: "AWS's change set does more than this plan. Not applied."
6. **Apply**. Get roles-admin for this plan (900 s, session name `plan-<id>-s<step>`, session policy limited to this change set and this role, from iam.aws.a's words). Then **Apply**, at the end of the diff only. The role is dropped when the plan ends, whether it was applied or failed, with design 12's honest wording ("dropped from this page; valid at AWS until 23:47 UTC").

After applying, the page says what happens next: "Done. An email about this admin session is on its way (the v3.1 alarm), and the everyday site's Home will show it under Last admin session."

## 5. What the page also shows

- **The roles and their boundaries**, read live: each everyday role's current policy against its boundary, so the owner sees how much room each role has before choosing.
- **What this page cannot do**, always visible in the foot, from the catalogue's `cannot` list: change who may sign in as a role, change any boundary, create or delete a role, user, policy or key. "Those are done in the AWS console." With a link to the console's IAM page.
- **Recent admin sessions**: the same Last admin session card as the everyday Home (design 12), read with See recent activity on a press, with labels never shown as proven.

## 6. Phone

- The same single column. The band stays at the top at every width. The diff and AWS's change set scroll inside their own boxes, so Apply always stays at the end of what was read.
- Admin changes on a phone are allowed, but the page says once: "Check the diff on a larger screen if you can."

## 7. CSP and hosting (for aws.c and security.aws.a)

- `connect-src` lists only what this page calls: STS, IAM reads, CloudFormation, and CloudTrail for the sessions card, plus Google's sign-in. `script-src 'self'`, no inline script.
- A page of its own, with no shared storage with the everyday origin, and its own Google client id with this origin as its only authorised JavaScript origin.
- The hostname, DNS record and hosting are an IaC request through aws.c and factory.c.

security.aws.a's conditions for this host (agreed design, 8198fdc):
1. **A separate build and deploy**, so the everyday site's pipeline cannot publish here.
2. **The catalogue, the checker and the gate bundled and pinned at build.** Nothing is fetched from the everyday origin.
3. **No browser role can change this host's DNS record.** Edit DNS records' session policies never name it.
4. **HTTPS with HSTS.**
5. **The CSP also carries** `frame-ancestors 'none'`, `base-uri 'none'` and `form-action https://accounts.google.com`.

## 8. Asks

- **aws.c**: the page, the subdomain request, and Manage roles in the everyday wallet's foot.
- **iam.aws.a**: the narrow and restore lists per role (current actions, and actions the boundary allows), and the session-policy words for roles-admin under v3.1.
- **security.aws.a**: the whole page. In particular: the chosen, never typed, change; the check that AWS's change set holds only the one RolePolicy; and no sealing.
- **sherpa.aws.a**: walk one narrow and one restore on the twin, at desktop and phone width.
