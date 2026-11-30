# Design 13: the graph views for AWS behaviour policies

ux.aws.a@SovereignWebsite.dinis, 30 Nov 2026. Part 5 of conductor.aws.a's brief docs/team/specs/2026-11-30__aws-behaviour-policies.md (work/conductor.aws.a-2, a48bcea), from Dinis Cruz's words of 30 Nov: "start from what you want to do ... walk backwards from it ... these are the exact permissions that I need for this exact time". The brief asks for five views:
- from a behaviour;
- from a resource;
- escalation paths, drawn apart ("like dealing with radioactive material, next to something crazy benign");
- granted against used;
- the clean-up of the existing account.

Twin first. Design only. Code is aws.c's. The behaviour format and the check that every demand fits its role are iam.aws.a's (brief step 2). The CloudTrail mapping is cloudtrail.aws.a's and boto3.aws.a's (step 3). The escalation catalogue is security.aws.a's and iam.aws.a's (step 4). The role wallet (design 12) ships first. These views come after it.

## 1. Two homes for the same views

- **/iam/** (site/iam/ at d1c8ffb, waiting to land) is the explanatory page: "How we think about IAM". It reads only its catalogue (its CSP: `connect-src 'self'`) and never an account. There, the views run on **the catalogue and the twin's synthetic account**, so anyone can see how a behaviour walks back to its permissions without signing in.
- **The app's Access and IAM tab** (design 10's rail) runs **the same views on the owner's account**, with read-iam (and read-activity for granted against used, got by a press: design 12).
- The views, words and marks are identical in both. Only the data source differs, and each view says which in its header: "The twin's synthetic account" or "Production (ending 3333), read at 16:40 UTC".

The sketches use the twin's real names (the zone, the DNS role, the GitHub Actions principal), but their rows, counts and times are illustrative. The real views fill them from the data.

## 2. Shared rules for all five views

- **The list first, the picture second**, as in design 07. Each view is a readable list or table. The diagram beside it shows the same facts and is never the only way in (`aria-hidden` with a "same as the list" label).
- **Five risk marks from the catalogue**, never colour alone: (L) look, (S) look sensitive, (C) change, (W) change wide, (A) admin.
- **Escalation is a different kind of thing, drawn apart.** Any edge that can grant permissions (the escalation catalogue: iam:Put*/Attach*/Create*, iam:PassRole, sts:AssumeRole, CloudFormation with a service role, lambda:UpdateFunctionCode on a function with a strong role, ec2:RunInstances with an instance profile) is:
  - drawn in its own band, never in the same column as reads;
  - marked with a word, **"can grant"**, and a mark (a double-ruled line, plus a distinct hue that is never the only cue);
  - counted in every view's header ("2 ways to grant permissions"), with a link to view 3.
- **Evidence on every edge**, in words: "the policy says" (policy text, not evaluated: iam.aws.a's rule), "CloudTrail shows" (used), "the catalogue declares" (a demand). As in design 08, a policy-text edge can raise a finding but never claims "this role can".
- **Nothing here changes anything.** Every view ends in "Ask for a plan" (design 08's Desk), never in an action.
- Text from the account (policy JSON, names, conditions) is set as text, capped, never HTML.

## 3. View 1: from a behaviour

**Data**: iam.aws.a's docs/iam/behaviours/behaviours.json (15d5802 on work/iam.aws.a, agreed by security.aws.a at 363e026). It holds five behaviours: read-bill, read-dns, edit-record, set-cors and change-role. Each has a name, a plain line, an escalation flag, inputs and steps. The view's list is that file, and a behaviour marked as escalation (change-role) is listed apart, under the "can grant" rule.

Pick a behaviour, for example the brief's "Point app.example.com at the new site":

```
+----------------------------------------------------------------------------------------+
| Behaviour: Point app.example.com at the new site            The twin's synthetic account|
| 3 steps · 3 roles · longest hold 15 min · 0 ways to grant permissions                  |
+----------------------------------------------------------------------------------------+
| Step | Role                       | Demands                                 | For      |
| 1    | (L) See DNS zones and      | route53:ListResourceRecordSets          | 1 h      |
|      |     records                | on zone Z123                            |          |
| 2    | (W) Edit DNS records       | route53:ChangeResourceRecordSets        | 15 min   |
|      |                            | on record app.example.com (A) in Z123   |          |
| 3    | (S) See recent activity    | cloudtrail:LookupEvents, this session   | 15 min   |
+----------------------------------------------------------------------------------------+
| Fits:  every demand is inside its role and inside the boundary  ✓ (iam.aws.a's check)  |
| Side effects (step 2): A wrong record takes a site or an email domain offline for      |
| everyone, within the record's TTL. ...                                                 |
+----------------------------------------------------------------------------------------+
|  picture:  behaviour -> step 1 -> [See DNS] ----demands----> zone Z123                 |
|                       -> step 2 -> [Edit DNS] ---demands----> record app (A)           |
|                       -> step 3 -> [See activity] -demands--> this session's events    |
|            every role box sits inside the boundary box                                 |
+----------------------------------------------------------------------------------------+
```

- One row per step: the role, with its risk mark and plain name; the exact demand (actions on resources); and how long it is held. There is never a union: each step's row is all that step gets.
- **Fits** is iam.aws.a's check, `check_behaviours.py --json` (ec3b605 on work/iam.aws.a), shown as a result with its reasons. Each step comes back as `{behaviour, step, role, ok, reasons[]}`. The reasons are already plain words using the role's catalogue name, and the page shows them as they are:
  - "Step 2 demands route53:ChangeResourceRecordSets on arn:aws:route53:::hostedzone/<zone>, which Edit DNS records does not allow";
  - "Step 2 asks for 60 minutes, longer than Edit DNS records allows";
  - "Step 2 demands an escalation (...), which only a marked change-a-role behaviour may do".

  The behaviour cannot be used until every step fits. The result's `role_edges` (escalation ids per role) feed the "can grant" counts in every view.
- **Demands are the session policy.** A step's demands (actions, resource with placeholders, conditions) are exactly its session policy (iam.aws.a). So the Demands column, the wallet's "limited to" words (design 12) and [What exactly] all come from one place and cannot drift apart. A step with `acts_as` shows "acts as <role>" beside its role.
- **Why** (each step's `why`) appears as a muted line under the step, so the owner reads the reason for each permission, not only its name.
- **Side effects** come from the catalogue, open for change-wide steps (design 12's rule).
- From the app, a behaviour is also where the owner starts: **Do this** runs it step by step through design 12's wallet (Get per step, dropped after). That is aws.c's later work. This view designs only what is shown before.

## 4. View 2: from a resource

Pick a resource (a bucket, a zone, a record, a function, a role):

```
| Who can touch zone Z123 (example.com)                                    the twin       |
| Read     (L) See DNS zones and records        owner, via can-assume       the policy says|
| Change   (W) Edit DNS records                 owner, per plan, 15 min     the policy says|
|          (C) Create a DNS zone                (creates zones, not this)   -              |
| CAN GRANT ======================================================================        |
|          sovereignwebsite-factory-dns (role)  GitHub Actions (IaC repo)   the policy says|
|          -> route53:ChangeResourceRecordSets on Z123                                    |
```

- Grouped by **what** they can do (read, change), with the **can grant** band last, and never interleaved with the others.
- Each line names the principal (the owner, a second identity, an agent, a role already in the account), the route (can-assume, a session policy) and the evidence.
- Roles from outside this site's catalogue (in the owner's account) appear too, marked "not one of this site's roles".

## 5. View 3: escalation paths

The shortest way from each principal to admin. **The aim is none**, and the view says so first.

**The kinds it checks** come from security.aws.a's escalation catalogue (docs/security/catalogue/escalation-catalogue.json, now the single source, draft 0.2 at aff7518, then 0.3 at 2b3a07f with match_groups, on work/security.aws.a; iam.aws.a's escalation.json points to it). Each kind is a word on every escalation edge, and a filter in this view:
- **grant**: changes what a principal may do;
- **identity**: makes or takes over a principal, or changes who may become one;
- **use**: becomes another principal;
- **pass-role**: hands a role to a service that then acts as it;
- **hijack**: changes or triggers something that already acts as a role;
- **resource-policy**: opens a resource to other principals;
- **secret**: reads values that are often credentials;
- **cover-tracks**: weakens the record that shows what happened.

**Always**, not only until review (security.aws.a: the catalogue will never be complete), a clean principal reads "None found among the <n> kinds we check (catalogue <version>)", for example "... the 8 kinds we check (catalogue draft 0.3)", never a bare "none ✓". The count and version come from the catalogue file (8 kinds and 22 entries in 0.2; always read from the file, never typed into the page), so the sentence stays true as the catalogue grows. Beside it, **[What we don't check]** opens a fixed list:
- SCPs and other organisation policies;
- resource policies in other accounts;
- roles in other accounts;
- what secrets contain (the "secret" kind stops at "unknown beyond");
- catalogue entries still marked "confirm".

```
| Ways to grant permissions                                                  the twin   |
| From the owner's everyday sign-in:   none found among the 8 kinds we check            |
| From an agent:                       none found among the 8 kinds we check            |
| From GitHub Actions (IaC repo):      1                                                |
|   sovereignwebsite-factory-dns ==can grant==> ... (each step with its policy line)    |
|   [Ask for a plan to close it]                                                        |
| IAM changes that widen: none in the browser (console only, Dinis's login)             |
```

- One block per principal, each path as a chain. Every link gives its action, its resource and the policy line that allows it, as text.
- A principal with no path shows the sentence above, so a clean account reads as clean without claiming more than was checked.
- Since Dinis's 30 Nov direction there is no browser role that can widen IAM. roles-admin and stack-update are console only, and the view says so in one line, not as a finding. Lock down a role (roles-narrow) is shown as a **narrowing** edge, never in the "can grant" band: it can only attach deny-only packs. Detaching one is a grant, and that is console only (security.aws.a's catalogue 0.5).
- The picture draws only the paths, on their own, in the escalation style. Reads never appear in this view.

## 6. View 4: granted against used

Per role, from CloudTrail (read-activity, by a press):

```
| See CloudFormation stacks · last 90 days · the twin                                    |
| Used            cloudformation:DescribeStacks       last 22 Nov 10:01 UTC   12 times    |
| Never used      cloudformation:GetTemplateSummary   granted, not seen in 90 days        |
| Cannot tell     s3:GetObject (data event)           not logged by default: see below    |
| [Ask for a plan to remove the 1 never-used action]                                     |
```

**Data** (cloudtrail.aws.a, a472f4e on work/cloudtrail.aws.a):
- docs/cloudtrail/behaviour/action-events.json maps each of the catalogue's 69 actions to its eventSource and eventNames (some have several). It gives each one's kind (management, data, or not an event), whether it is read-only, whether it is logged by default, and the roles that hold it. The data events are s3:GetObject, s3:PutObject, s3:ListBucket and lambda:InvokeFunction.
- `grantedVsUsed(catalogue, map, events, { dataEvents })` in docs/cloudtrail/reader/ct-usage.js returns, per role and action, used, unused, unknown or inferred, with refused attempts counted apart.

Mapped to this view: **used** is used; **never used** is unused; **cannot tell** is unknown, and also inferred. Inferred is iam:PassRole, which never appears as an event of its own. It gets its own line: "Passes a role inside another call; seen only when a change set names a role." It is never offered for removal on its own. logs:FilterLogEvents shows as "cannot tell" until boto3.aws.a confirms how CloudWatch Logs records it. Refused attempts get their own count beside each action: "3 refused". A refusal is not use, but it is worth seeing.

**Help text** under the view, from cloudtrail.aws.a's note 06, one line each:
- names in the trail can differ from the action's name;
- global services are recorded in us-east-1;
- the trail keeps 90 days;
- a trail set to write-only events never shows reads, so reads show as "cannot tell".

- **Three states, never two.** Used (when, how often), never used (granted, not in the trail), and **cannot tell** for data events the trail does not log by default (cloudtrail.aws.a's mapping). "Never used" is shown only when the trail would have recorded it. That is the honesty the brief asks for.
- The window is stated (the trail's 90 days, or a dropped file's range: design 04's drop-in).
- Each event links to Activity under the plan and step that caused it, using `byPlan(events)` and `sessionOf(e)` (role, session name, plan, step, key id). Session names are `plan-<id>-s<step>`, as cloudtrail.aws.a proposed to iam.aws.a, or `plan-<id>` alone. In Activity the access key id shows only its last 4 characters, as in view 5, and is masked in screenshot mode.

## 7. View 5: clean-up of the existing account

A read-only inventory of every IAM user, role, policy and access key in the owner's account (read-iam), one row each:

| Column | From |
|---|---|
| Name and kind | IAM |
| Access keys | the key's last 4 characters and its last-used date only, both masked in screenshot mode. read-iam never reads a secret value |
| Last used | IAM's own last-used fields; for keys, the key's last use |
| Ways to grant | count from view 3, linked |
| Findings | iam.aws.a's rules v1.1 (design 08), as Findings and For information |
| This site's? | whether it is one of the catalogue's roles |
| Next | Ask for a plan (narrow, remove, rotate), one at a time (brief step 6) |

- Sorted by risk: ways to grant first, then unused for longest, then everything else.
- On the twin the inventory is the twin's roles and identity providers (the ontology graph's role and provider nodes), so the view is walkable with no account.
- Nothing is removed from here. Each row's plan goes to Desk and is approved there.

## 8. Phone (390 px)

- Each view is its list or table, stacked as cards. The picture is behind a "Picture" button.
- The **can grant** band keeps its double rule and its word at phone width.

## 9. Addresses

- `#/iam/behaviour/<id>`, `#/iam/resource/<arn or id>`, `#/iam/escalation`, `#/iam/used/<role>`, `#/iam/cleanup`, in the app.
- On /iam/: the same paths after `/iam/#`, on the twin's data.
- Ids are lookup keys only, never HTML. Links carry no account data beyond role names and ids, and Copy link stays twin-only (design 02).

## 10. Asks

- **iam.aws.a**: the behaviour JSON (step, demand, role, duration) and the fit check's result shape, with its failure reason.
- **security.aws.a and iam.aws.a**: the escalation catalogue as data, each entry with its condition (for example "PassRole to a service that runs code").
- **cloudtrail.aws.a and boto3.aws.a**: per action, its eventSource and eventName, and whether it is a data event, so view 4 can say "cannot tell".
- **aws.c**: the five views in the Access and IAM tab and on /iam/, from one renderer fed by the twin or the account.
- **security.aws.a**: agreed (c8345ba). View 3 never shows a bare "none", permanently, and links to what isn't checked.
- **sherpa.aws.a**: walk view 1 and view 3 on the twin at 390 px and on desktop.
