# Developer debrief 01: technical fact sheet

For the film team (storyteller, writer, designer) making the first developer debrief video about aws.platform.sovereignweb.site. Facts only, each checked in the code on dev on 29 Nov 2026. Citations are `path:line (short hash)`, the hash being `git log -1 --format=%h -- <path>`. Where the code does not settle something, this sheet says "not established".

No account ID, key, token, secret or OAuth client ID is copied here: values are referred to by where they are defined.

## 1. What the site is

aws.platform.sovereignweb.site is an unofficial, static site (not made or endorsed by Amazon Web Services) that lets its owner sign in with Google and work on his own AWS accounts straight from the browser, with one-hour credentials and no AWS keys and no server (README.md:2-6 (b8ba75a)). Two IAM roles, written as CloudFormation, are its mandate: a read role and a change role (README.md:9 (b8ba75a)). Every change is a plan with a diff that applies only when the owner presses Approve, including updates to the site's own stack; a "sealed store" keeps a session across a refresh; an S3 browser reads inside zips by byte ranges (docs/2026-11-23__memo-aws-platform-programme.md:7 (87e7fa2)). The programme around it adds a twin (a synthetic AWS that answers the same calls, so "the code should not know the difference"), consoles per AWS area, and security reviews of code, design and permissions only, with no pen testing or live testing (memo:22, :27-29 (87e7fa2)). The team is a set of named agents (PM, designer, architect, developer, security, AppSec, adversarial and others), with aws.c as keeper of the repository (memo:31-33 (87e7fa2)).

## 2. Concept blocks

### a. Google sign-in to one-hour AWS credentials

**What it is.** The owner signs in with Google; the page swaps the Google ID token for one-hour AWS credentials with STS AssumeRoleWithWebIdentity. No IAM user and no access key exist for the site.

**How it works, step by step.**
1. Google Identity Services is loaded from accounts.google.com and initialised with the client ID from site/config.js; Google returns an ID token (a JWT) to a callback. `site/app.js:104-117 (0e6b0cb)`, client ID defined at `site/config.js:8 (2026c13)`.
2. The token's claims (sub, name, email, exp) are decoded in the page and held in a memory object `mem`. `site/app.js:9, :50-53, :75-87 (0e6b0cb)`
3. For a role, the page posts an unsigned `AssumeRoleWithWebIdentity` to `https://sts.amazonaws.com/` with the role ARN, session name `sws-aws-platform`, the ID token and `DurationSeconds` 3600. `site/app.js:156-163 (0e6b0cb)`
4. AWS checks the role's trust policy: principal `accounts.google.com`, and `StringEquals` on both `accounts.google.com:aud` (the site's client ID) and `accounts.google.com:sub` (the owner's Google subject); `MaxSessionDuration: 3600`. `site/cloudformation/bootstrap.yaml:24-34, :66-76 (da0a2a9)`
5. The returned AccessKeyId, SecretAccessKey, SessionToken and Expiration go into `mem.creds`; credentials are reused until 5 minutes before expiry, and callers asking at once share one STS call. `site/app.js:146-155, :167-171 (0e6b0cb)`
6. If the user signed out while STS was answering, the answer is dropped (security R-013 b). `site/app.js:169-170 (0e6b0cb)`
7. A minute before the Google token ends, the page asks Google again (auto sign-in). `site/app.js:88-103 (0e6b0cb)`

**Precision on "memory only".** The README says credentials live in memory only (README.md:6 (b8ba75a)), but the code also seals the ID token and the read-role credentials in the sealed store so a refresh keeps the session; change-role credentials are never sealed or restored (security R-003, R-013 a). `site/app.js:54-73 (0e6b0cb)`. See block g.

**Zoom out.** Your Google account is the only key: AWS trusts one person through one site, for one hour at a time.

**Zoom in.** The trust policy's two `StringEquals` lines (aud and sub) at `bootstrap.yaml:31-34`: a Google token for another app or another person cannot assume the roles.

**Visual idea.** A Google token card slides into an STS "exchange window" and comes back as a credential card with a visible one-hour countdown that burns down. Zoom into the trust policy as a lock with two tumblers labelled aud and sub.

**Live or twin.** Live: real Google and real STS. In the twin, the page makes its own unsigned "Twin visitor" token (`site/app.js:46, :94 (0e6b0cb)`) and the twin's STS answers for either platform role without checking the token (`site/twin.js:500-505 (da0a2a9)`).

### b. Calling AWS APIs straight from the browser

**What it is.** Every AWS call is signed in the page with AWS Signature Version 4, written with WebCrypto only: no SDK, no dependency. A call reaches AWS only if that AWS service answers cross-origin requests from a browser (CORS) and the page's Content Security Policy allows the host.

**How it works, step by step.**
1. SigV4 uses `crypto.subtle` for SHA-256 and HMAC. `site/sigv4.js:7, :14-19 (b8ba75a)`
2. It builds the canonical request (method, encoded path, sorted query, sorted lower-case headers, payload hash), adds `x-amz-date` and the session token, and for S3 the `x-amz-content-sha256` header. `site/sigv4.js:39-57 (b8ba75a)`
3. It derives the signing key by chained HMACs (date, region, service, `aws4_request`) and writes the `Authorization` header. `site/sigv4.js:58-70 (b8ba75a)`
4. Query-protocol calls (STS, IAM, CloudFormation) and JSON calls (Cost Explorer, Cloud Control) are signed and sent through `AwsTransport.fetch`. `site/app.js:178-191 (0e6b0cb)`
5. CSP `connect-src` allows only `'self'`, Google's sign-in and `https://*.amazonaws.com`. `site/index.html:6 (da0a2a9)`
6. Which services answer a browser is recorded in a `LIVE` map; the others are read from the twin only. `site/consoles.js:13-14 (da0a2a9)`
7. "Check now: does AWS answer this site?" makes one read call per twin-only service with the read role. Any answer, even an error, means the service allows the site; a `TypeError` with no answer means the browser blocked it (no CORS). A service seen to answer is read live in that browser from then on (kept in localStorage). `site/consoles.js:16-22, :59-109 (da0a2a9)`
8. S3's own ListBuckets does not answer web pages, so buckets are listed through Cloud Control; a bucket's objects answer only once its CORS rules allow this site. `site/s3.js:4-6 (cda0fcb)`

**Zoom out.** The browser is the client: no server sits between the owner and AWS.

**Zoom in.** The four chained HMACs at `site/sigv4.js:60-64`, and the test that proves them against AWS's published vectors "get-vanilla" and the S3 GET Object example. `test/sigv4.test.mjs:1-21 (89d8698)`

**Visual idea.** A request envelope passing through four stamping machines (date, region, service, aws4_request) before a signature seal; then a split screen where Cost Explorer opens its door to the browser and Route 53 stays shut (browser console shows a CORS block).

**Live or twin.** The same signing code runs in both. The twin does not recompute signatures: it checks that a call carries an `Authorization` header with a twin credential (`Credential=ASIATWIN...`) and refuses unsigned calls as AWS would (`site/twin.js:6, :496, :507 (da0a2a9)`). Verification of the signature value in the twin: not done in the code.

**Security note to say out loud.** `connect-src https://*.amazonaws.com` is broader than the hosts used; narrowing it is the open part of R-013 (c) (`docs/security/risks.md:11 (4bf562d)`).

### c. The roles as code

**What it is.** One CloudFormation template (`site/cloudformation/bootstrap.yaml`, now v2.2) makes two roles in each account: `sws-aws-platform-read` and `sws-aws-platform-change`. The change role "grows only by a reviewed change to this template". `bootstrap.yaml:3, :22, :64-65 (da0a2a9)`

**How it works, step by step.**
1. The template takes two parameters, the Google client ID and the owner's Google subject, which the site fills in on download. `bootstrap.yaml:8-16 (da0a2a9)`; `site/app.js:198-224 (0e6b0cb)`
2. Read role: AWS's ViewOnlyAccess and SecurityAudit, plus `costs-read` (Budgets and Cost Explorer reads) and `s3-browse` (`s3:Get*`, `s3:List*`, Cloud Control list and get). `bootstrap.yaml:35-59 (da0a2a9)`
3. Change role, `dns-role-trust-only`: `iam:GetRole` and `iam:UpdateAssumeRolePolicy` on one role, `sovereignwebsite-factory-dns`. `bootstrap.yaml:78-85 (da0a2a9)`
4. Change role, `s3-cors`: `s3:PutBucketCORS` and Cloud Control update, to add the site's CORS rule to a bucket. `bootstrap.yaml:87-94 (da0a2a9)`
5. Change role, `dns-zones` (v2.2): create public hosted zones; change records only of types NS, A, CNAME, TXT and only CREATE, UPSERT, DELETE; no zone deletion, no private zones. `bootstrap.yaml:95-117 (da0a2a9)`
6. Change role, `self-update`: change-set actions on the stack `sws-aws-platform` only. `bootstrap.yaml:118-132 (da0a2a9)`
7. R-001 (Critical): the earlier `iam:*` on `role/sws-aws-platform-*` let the change role make itself account admin. The v2.1 fix: 13 named IAM actions, only when called via CloudFormation (`aws:CalledVia`), no CreateRole, DeleteRole or PassRole, and only the two AWS managed policies may be attached. `bootstrap.yaml:133-154 (da0a2a9)`; `docs/security/risks.md:23 (4bf562d)`
8. Latest version found: `docs/iam/proposals/P-IAM-001-v2.5-draft.yaml:3 (fb86475)`, a v2.5 DRAFT adding permissions boundaries, marked "not for apply until the checks in P-IAM-001 pass"; it addresses R-008. `docs/iam/proposals/P-IAM-001-boundary.md:1-11 (fb86475)`

**Zoom out.** The permissions are the mandate, and the mandate is a file anyone can read and diff.

**Zoom in.** The `ThePlatformRolesThroughCloudFormationOnly` statement with its `aws:CalledVia` condition (`bootstrap.yaml:137-145`): the before and after of R-001.

**Visual idea.** Two keyrings side by side: the read ring with many small "look" keys, the change ring with a few labelled keys. Then animate R-001: an `iam:*` master key shrinking into 13 named keys behind a CloudFormation gate.

**Live or twin.** The template is what AWS runs once the owner creates or updates the stack. Whether v2.1 or v2.2 is applied to any real account today: not established (risks.md still says R-001 is "Fixed, pending Approve", `docs/security/risks.md:23 (4bf562d)`, and the v2.2 plan waits for the owner's Approve per commit da0a2a9). The twin mirrors the two roles and their policy names (`site/twin.js:514-531 (da0a2a9)`).

### d. Plans: every change is a diff the owner approves

**What it is.** A plan is data (`site/plans/*.json`) plus pure functions (`site/plan.js`) that turn what AWS holds now into what it will hold. The page shows the diff; nothing is sent until Approve.

**How it works, step by step.**
1. Plans are listed in `site/plans/index.json` (three today: two trust changes on the DNS deploy role, one stack update) and loaded by the page. `site/plans/index.json:1-7 (731829e)`; `site/app.js:508-510 (0e6b0cb)`
2. Each plan checks AWS when shown and is badged "Waiting for you" or "Done". `site/app.js:335-349 (0e6b0cb)`
3. Trust plans: `Plans.apply` adds or removes OIDC subjects on exactly one matching condition, refuses anything else, and refuses to remove the last subject. `site/plan.js:11-44 (99220ca)`
4. The diff is a longest-common-subsequence line diff shown with context. `site/plan.js:67 (99220ca)`; `site/app.js:385-403 (0e6b0cb)`
5. On Approve, the page re-reads the role and stops if it changed since the plan was shown, then applies, then reads back up to five times to confirm. `site/app.js:416-437 (0e6b0cb)`
6. Stack updates (the change-set path): the template AWS holds beside the site's; Approve 1 asks CloudFormation for a change set and lists what AWS says will change; Approve 2 executes it and polls the stack. Two clicks. `site/app.js:445-506 (0e6b0cb)`
7. DNS changes and the S3 CORS rule use the same idea: before and after, then Approve. `site/consoles.js:193-204 (da0a2a9)`; `site/plan.js:90 (99220ca)`

**Zoom out.** The site never surprises AWS: a person sees the diff and presses the button.

**Zoom in.** The re-read guard: "The role changed since the plan was shown. Show the plan again." `site/app.js:420-421`

**Visual idea.** A split pane "Now" and "After you approve" with red and green lines; a hand reaches for Approve, the screen freezes, the role is read again, then the change lands and a tick appears after the read-back. For stacks, two doors in sequence: "ask AWS" then "execute".

**Live or twin.** Both. In the twin, results say "Applied and checked in the twin (synthetic, not your AWS)". `site/app.js:437 (0e6b0cb)`

### e. The digital twin

**What it is.** A synthetic AWS that runs inside the page and answers the same endpoints in AWS's own wire formats. One transport sends every AWS call either to AWS or to the twin, so the code above it cannot tell which answered.

**How it works, step by step.**
1. One door: `AwsTransport.fetch(url, init)`; in twin mode `AwsTwin.handle` answers, otherwise the browser's `fetch` goes to AWS. `site/transport.js:24-30 (4a972d7)`
2. Fails closed: in twin mode a host the twin does not answer gets an AWS-shaped 501 NotImplemented, never a real request. `site/transport.js:5-6, :18-23 (4a972d7)`
3. `?twin` opens the twin for that page only; only the button saves it (security R-011). `site/transport.js:13-16 (4a972d7)`
4. The twin answers only `*.amazonaws.com` hosts and waits for its pack; if the pack fails to load, every request gets a 503. `site/twin.js:1615-1625 (da0a2a9)`
5. Engine (design 02, step 1): every fact is an entry in one append-only journal, `{ seq, t, actor, op, target, data, why, source }`, and the world services answer from is the entries applied in order; writes become entries with the caller as actor. `site/twin.js:122-129, :240-249 (da0a2a9)`; commit b9a60da
6. A twin clock emits scheduled entries in time order, so the journal depends on the clock alone. `site/twin.js:202-206 (da0a2a9)`
7. Demo packs are JSON: a seed and generators. `baseline` (Normal day), `attack` (one address scanning, then path traversal on the vault API), `surge` (ten times the visitors, 70 % on one vault's files). `site/twin/packs/*.json (b9a60da)`; loader with checks `site/twin.js:277-283 (da0a2a9)`
8. The synthetic account is the example account AWS uses in its own documentation (do not show the number). `site/twin.js:5, :9 (da0a2a9)`
9. The test `test/twin.e2e.cjs` drives the real page in Chromium against the twin, records every request's host, and fails if any leaves the page; it also checks a 501 for an unknown service. `test/twin.e2e.cjs:17-20, :96-98, :105 (8dc815e)`

**Real AWS quirks the twin copies** (each in code): IAM returns policy documents URL-encoded (`site/twin.js:577`; the page decodes, `site/app.js:194`); S3 lists more than 1000 keys over pages with a continuation token (`site/twin.js:449`); S3 answers the three Range forms with 206 and Content-Range, and 416 InvalidRange (`site/twin.js:1352-1359`); a deleted CloudFormation stack is found by stack id but not by name (`site/twin.js:693`); Route 53 writes are refused for the read role (`site/twin.js:1664-1666`). The page's own tests also stub "a list of one read back as the bare value" (`test/README.md:21 (da0a2a9)`).

**Zoom out.** One seam, two worlds: the same code runs on real AWS or on a replica you can break safely.

**Zoom in.** `awsFetch` is six lines (`site/transport.js:24-30`): `if (twin) ... AwsTwin.handle ... || notInTwin(url)`, else `fetch`.

**Visual idea.** A railway switch: one track to an AWS cloud, one to a glass replica inside the browser window; a red guard closes the outside track when the twin is on. Zoom into the journal as a ticker tape folding into a 3D world; switch packs and watch the logs fill with an attacker.

**Live or twin.** Twin only. Design 02 is cited in code and commits, but no design 02 document is in `docs/architecture/` on dev (only design 01, `docs/architecture/2026-11-23__01-one-transport-two-back-ends.md (668cea1)`); where it lives: not established.

### f. The S3 browser

**What it is.** A browser for an account's buckets that opens files in the page: JSON formatted, JSON Lines, .gz unzipped, and zips read from the inside by byte ranges without downloading them.

**How it works, step by step.**
1. Buckets via Cloud Control `ListResources`; folders via ListObjectsV2, 500 keys a page. `site/s3.js:119-120, :208 (cda0fcb)`
2. First visit to a bucket: a plan adds one CORS rule (GET and HEAD from this site only) through Cloud Control, keeping existing rules, on Approve. `site/s3.js:152-180 (cda0fcb)`; `site/plan.js:90-100 (99220ca)`
3. Zips: fetch the tail (at most 65,577 bytes), find the end-of-index record, read the central directory (zip64 too), then fetch one entry's header and compressed bytes and inflate with `DecompressionStream("deflate-raw")`. `site/zip.js:24-43, :78-93 (063967d)`
4. .gz: unzipped in the page with `DecompressionStream("gzip")`, several members back to back, stopping past the size limit (R-016). `site/s3.js:775-790, :818-846 (cda0fcb)`
5. JSON Lines and Firehose's back-to-back records are split and shown formatted. `site/s3.js:606-613 (cda0fcb)`
6. Limits: whole files up to 5 MB; larger ones previewed from 256 KB by one Range request. `site/s3.js:15 (cda0fcb)`
7. "Summarise these logs" appears on a dated log folder: lists every file under it (at most 200 files, 32 MB each, 500 MB in all) and runs the extract (Discover, Read, Normalise, Summarise) in the page. `site/s3.js:396-450 (cda0fcb)`; `site/data/extract.js:1-5 (c73ea8d)`; `site/data/view.js:1-6 (918b1e6)`

**Zoom out.** Look inside S3 like a file explorer, without downloading what you do not need.

**Zoom in.** The zip index is at the end of the file: one Range request for the tail lists everything. `site/zip.js:1-4, :25-26`

**Visual idea.** A long zip ribbon; a torch lights only its last segment (the index), then a thin beam picks out one file's bytes in the middle. Counter on screen: requests and bytes fetched versus the file's size.

**Live or twin.** Live (per bucket, once its CORS rule is in place) and twin. The twin opens on S3 (`site/app.js:43-44 (0e6b0cb)`).

### g. The sealed store

**What it is.** A way to keep a session across a refresh, readable only by this site in this browser. The rule: a token or private identifier is kept in memory only or in the sealed store, never as plain text in storage. `docs/sealed-store.md:9-10 (cd493bc)`

**How it works, step by step.**
1. On first use, an ECDH P-256 device key pair is made with the private key non-extractable, and kept as CryptoKey objects in IndexedDB `sws-sealed-store`. `site/sealed-store.js:45-56 (cd493bc)`
2. To seal: a fresh one-off ECDH pair; its shared secret with the device public key gives an AES-GCM 256 key; the record keeps the one-off public key, a 12-byte IV, the ciphertext and the expiry; origin and record name are bound in as additional data. `site/sealed-store.js:60-74 (cd493bc)`
3. To open: device private key plus one-off public key give the same AES key; an expired or unreadable record is deleted. `site/sealed-store.js:75-87 (cd493bc)`
4. Sign out deletes the session; "Forget this device" deletes the database and the key. `site/sealed-store.js:88-92 (cd493bc)`; `site/app.js:512-523 (0e6b0cb)`
5. What the site seals: the session (ID token and read-role credentials only) and the account IDs (ten years). `site/app.js:54-62, :120-126 (0e6b0cb)`

**Zoom out.** Survive a refresh without leaving anything readable on disk.

**Zoom in.** `generateKey(EC, false, ["deriveKey"])`: the `false` is the non-extractable private key. `site/sealed-store.js:51`

**Visual idea.** A safe built into the browser whose key cannot leave the safe; each record is a small envelope sealed with a one-off stamp. Show the limit: a script inside the page can still ask the safe to open (`docs/sealed-store.md:24`).

**Live or twin.** Both; in the twin the session record is named `twin-session` and accounts are not saved. `site/app.js:42, :124 (0e6b0cb)`

### h. The consoles

**What it is.** Tabs that read an account through an API layer (`site/api/`) over one send: assume the read role, sign with SigV4, deliver through `AwsTransport`. "Reads only: nothing here can change AWS", except the DNS plans. `site/consoles.js:1-7 (da0a2a9)`

**How it works, step by step.**
1. One `sender` per account and role for every API. `site/consoles.js:26-32 (da0a2a9)`
2. Each tab shows a badge: "twin: synthetic data" or "live AWS, read role". `site/consoles.js:121 (da0a2a9)`
3. Costs and Budgets: `site/billing.js` over Cost Explorer and Budgets; amounts in `data-mask` elements; the page notes AWS charges $0.01 per Cost Explorer request and re-asks at most every five minutes. `site/billing.js:1-7, :47 (efe2bd3)`; `site/consoles.js:144-152 (da0a2a9)`
4. Stacks and DNS: stacks per region with resources and events; DNS zones and records, create a zone, add, change, delete NS, A, CNAME, TXT records, each as a plan with the change role, waiting for INSYNC. `site/consoles.js:154-294 (da0a2a9)`; `site/api/route53-changes.js:16-26 (da0a2a9)`
5. IAM: "Who has access" from the two roles' trust (Google subjects shown as "you" or by the last six digits) and their policies; then every role. `site/consoles.js:302-378 (da0a2a9)`
6. Lambda and Firehose: functions, recent runs from CloudWatch Logs, delivery streams. `site/consoles.js:380-416 (da0a2a9)`
7. CloudFront: distributions and origins; custom header values never shown. `site/consoles.js:418-440 (da0a2a9)`
8. Activity: CloudTrail LookupEvents, "This site's sessions" by the session name `sws-aws-platform`, up to 200 events. `site/consoles.js:442-469 (da0a2a9)`
9. First steps: with no account, a "Start here" card and every tab says why it is empty. `site/index.html:115-121 (da0a2a9)`; `site/app.js:287-304 (0e6b0cb)`
10. Feedback lane: the owner writes feedback, optionally attaches parts of the account (IDs masked to the last four by default), sees exactly what will be shared, and on click opens a GitHub issue on the public repository or copies it. `site/feedback.js:1-7, :48, :92-99 (0e6b0cb)`

**Zoom out.** One API layer, many consoles over it, each showing how the owner uses AWS.

**Zoom in.** `needsTwin(["route53"])` at `site/consoles.js:179`: the one line that decides live or twin for DNS.

**Visual idea.** A row of tabs as windows on one building; the windows for live services lit, the twin-only ones frosted with a "Check now" button that can clear the frost in this browser.

**Live or twin.** See section 3.

Recent site commits (since 23 Nov, newest first, from `git log`): da0a2a9 DNS from the site; 0e6b0cb Feedback; be9fa5c Activity; 8f96fce Access and IAM; 4f7ba6f First steps; 4160463 browser check; 08eb16d Consoles tabs; efe2bd3 Costs view; 9844b79 Twin and API layer; d8bc21e and 268cfc7 Summarise these logs; b9a60da Twin engine.

## 3. Live in AWS versus twin only

As the code states it today. Source of the map: `site/consoles.js:14 (da0a2a9)`. "Check now" can turn a twin-only service live in one browser (`site/consoles.js:22, :102-106 (da0a2a9)`).

| Service or feature | On live AWS | Citation |
|---|---|---|
| STS sign-in (AssumeRoleWithWebIdentity, GetCallerIdentity) | Live | `site/app.js:156-163, :234 (0e6b0cb)` |
| Cost Explorer (Costs tab) | Live (`ce: true`) | `site/consoles.js:14 (da0a2a9)` |
| Budgets | Live (`budgets: true`) | `site/consoles.js:14`; `site/billing.js:47 (efe2bd3)` |
| CloudFormation (Stacks tab, stack-update plans) | Live (`cloudformation: true`) | `site/consoles.js:14`; `site/app.js:447-448 (0e6b0cb)` |
| IAM (IAM tab, trust plans) | Live (`iam: true`) | `site/consoles.js:14`; `site/app.js:192-195 (0e6b0cb)` |
| Cloud Control (bucket list, CORS plan) | Live, not gated by the map | `site/s3.js:23-27, :119 (cda0fcb)` |
| S3 objects | Live per bucket once its CORS rule is in place | `site/s3.js:5-6, :168 (cda0fcb)` |
| Route 53 reads and DNS changes | Twin only (`route53: false`), unless "Check now" saw Route 53 answer in this browser | `site/consoles.js:14, :179 (da0a2a9)` |
| Lambda, Firehose, CloudWatch Logs | Twin only | `site/consoles.js:14, :382 (da0a2a9)` |
| CloudFront | Twin only | `site/consoles.js:14, :420 (da0a2a9)` |
| CloudTrail (Activity) | Twin only | `site/consoles.js:14, :450 (da0a2a9)` |
| Feedback attachments | Each part only if its service is live | `site/feedback.js:60 (0e6b0cb)` |

**DNS, checked against da0a2a9.** The commit adds live DNS changes as approved plans with the change role (`site/consoles.js:184-192`). But the code does not confirm "changes live while reads are twin only": the whole DNS manager, reads and changes together, sits behind `needsTwin(["route53"])` (`site/consoles.js:179`). So on live AWS, DNS changes run only in a browser where "Check now" recorded Route 53 answering, and only once the stack runs template v2.2 (`site/consoles.js:192`). Whether Route 53 answers a browser at all is still to be confirmed with one real call (`site/twin.js:1629 (da0a2a9)`): not established.

## 4. Numbers you may show on screen

| Number | What it is | Source |
|---|---|---|
| 1 request, 65,577 bytes | Listing every file in a 100 MB, 201-file zip (measured over a local file, not S3) | `docs/journal/articles/2026-11-23__look-inside-a-zip-without-downloading-it.md:24, :44, :54 (7e61bb2)`; `docs/journal/parity.md:27 (7e61bb2)` |
| 2 requests, 78,233 bytes | The same listing before fix 063967d | `docs/journal/parity.md:27 (7e61bb2)` |
| 2 requests, 93 bytes | Reading one small file from that zip (30-byte header plus 63 compressed bytes) | article:24; parity.md:27 (7e61bb2) |
| 797 bytes, 4 files, 56 bytes from 81 | The twin's demo zip and one file read from it (synthetic) | article:33-36 (7e61bb2) |
| 3600 seconds | Credential lifetime asked of STS and the roles' maximum | `site/app.js:160 (0e6b0cb)`; `bootstrap.yaml:24, :66 (da0a2a9)` |
| 2 roles | read and change | `bootstrap.yaml:19-22, :61-64 (da0a2a9)` |
| 4 record types, 3 actions | DNS changes the change role may make | `bootstrap.yaml:112-113 (da0a2a9)` |
| 13 named IAM actions | R-001's fix in place of `iam:*` | `docs/security/risks.md:23 (4bf562d)` |
| 10 services, 4 live | The LIVE map | `site/consoles.js:14 (da0a2a9)` |
| 2 SigV4 vectors | AWS's published test vectors the signer passes | `test/sigv4.test.mjs:1, :14 (89d8698)` |
| 45 unit test files, 22 end-to-end test files | Counted under `test/` (`*.test.mjs`, `*.e2e.cjs`) on dev at da0a2a9 | `test/` (da0a2a9) |
| 3 demo packs | baseline, attack, surge | `site/twin/packs/ (b9a60da)` |
| 25 and 250 visitors per hour | Baseline and surge traffic (synthetic) | `site/twin/packs/baseline.json`, `surge.json` (b9a60da) |
| 1,203 pages | Twin archive folder, to force S3 paging past 1000 keys (synthetic) | `site/twin/packs/baseline.json` (b9a60da); `site/twin.js:449 (da0a2a9)` |
| 5 MB and 256 KB | Show-whole limit and preview size in the S3 browser | `site/s3.js:15 (cda0fcb)` |
| 200 files, 32 MB, 500 MB | "Summarise these logs" limits | `site/s3.js:404 (cda0fcb)` |
| 13 risks (R-001 to R-013) | In the risk register | `docs/security/risks.md:11-23 (4bf562d)` |

Twin figures are synthetic and must be labelled so on screen. Prices in the code ($0.01 per Cost Explorer request, `site/consoles.js:149`; $0.50 a month per hosted zone, `site/consoles.js:279`) are AWS's prices as the code states them, not measured by the project.

## 5. Open risks and limits worth saying out loud

From `docs/security/risks.md (4bf562d)`, last reviewed at 5d086db (`docs/security/last-reviewed.txt`). Reviews are of code, design and permissions only.

| Id | Severity | Area | Status |
|---|---|---|---|
| R-001 | Critical | IAM, change role (could make itself admin) | Fixed in v2.1, pending Approve |
| R-002 | High | Design: Approve is a button in the page, not a control in AWS | Open |
| R-003 | Medium | Credentials at rest | Closed (d1274c7) |
| R-004 | Medium | Supply chain (every push to dev deploys) | Open |
| R-005 | Medium | IAM, change role (DNS role trust to any principal) | Open |
| R-006 | Medium | IAM, change role (`s3-cors` on `*`) | Open |
| R-007 | Low | IAM, read role (`s3:Get*` reads every object) | Open |
| R-008 | High | Design: change set from the page | Open |
| R-009 | High | Pipeline: signer check | Open |
| R-010 | High | Same origin, path-scoped agents | Open |
| R-011 | Medium | Twin and real AWS (twin by link) | Closed (4a972d7) |
| R-012 | Low | Plan diff (trailing commas) | Closed (4a972d7) |
| R-013 | Low | Credentials, follow-up to R-003 | Open for (c) connect-src only; (a), (b) closed |

Other limits in the code: the sealed store does not protect against a script running in the page (`docs/sealed-store.md:24 (cd493bc)`); the twin does not verify signature values (block b); Route 53 browser support is unconfirmed (section 3); the v2.2 plan notes record changes reach every hosted zone in the account (`site/plans/2026-11-23__platform-template-v2.json:4 (da0a2a9)`).

## 6. What not to show

- **Account IDs**: any real AWS account ID, and the twin's account number too (cite `site/twin.js:9`, do not show it). Real IDs live only in the owner's browser (`site/app.js:4 (0e6b0cb)`).
- **The Google OAuth client ID**: public, but do not show it; refer to `site/config.js:8 (2026c13)`. The same goes for the downloaded template, which has it filled in (`site/app.js:198-201`).
- **The owner's Google subject and email**: shown on the signed-in page (`site/app.js:81-84 (0e6b0cb)`) and in "Who has access" (`site/consoles.js:341 (da0a2a9)`).
- **Credentials**: any AccessKeyId, secret or session token, including in browser dev tools, network panels or IndexedDB views.
- **Real people's data**: CloudTrail source IP addresses (`site/consoles.js:463`), real CloudFront log lines (client addresses), bucket and file names of a real account.
- **Use screenshot mode** for any live capture: it masks account IDs, emails, Google IDs and costs, and can blur bucket and file names (`site/mask.js:1-14 (99220ca)`).
- **Twin figures are always labelled synthetic** on screen, as the page itself does ("twin: synthetic data", "Cost this month so far (synthetic)"). `site/consoles.js:121 (da0a2a9)`; `site/app.js:245 (0e6b0cb)`
- Prefer the twin for every demo shot: it is the only mode the code guarantees never reaches the network (`test/twin.e2e.cjs:105 (8dc815e)`).

## 7. Sized for one 90-second film

Dinis Cruz, 29 Nov 2026 ~02:55 UTC (relayed by conductor.c from c.productions' session): "for now all those concepts should be inside one (or a couple) 90 sec films". At the player's pace (about 2.5 spoken words a second) 90 s holds about 225 words, so most blocks become a single line or a single picture. Proposal, for the film lead to reshape:

| Time | Block | Treatment |
|---|---|---|
| 0 to 8 s | 1 | Hook: a whole AWS console in one web page, no server, no AWS keys. |
| 8 to 23 s | a | **Lead.** Google sign-in becomes one-hour AWS credentials (ID token, STS, role). One picture: a badge swapped at a gate. |
| 23 to 38 s | b | **Lead.** The page signs each AWS call itself (SigV4, no SDK) and calls AWS directly; some services answer a browser, some do not (CORS). Zoom in on one signed request. |
| 38 to 63 s | e | **Lead, the centre of the film.** One transport, two back ends: the same code calls real AWS or the twin, and cannot tell which. Zoom out to the whole synthetic account; zoom in on one request answered in AWS's own format. The demo packs (attack, surge) in one shot. |
| 63 to 75 s | d | **Lead, short.** Every change is a plan: a diff, then the owner's Approve, re-checked against live state. |
| 75 to 84 s | 3 (table) | A badge strip: what is LIVE and what is TWIN ONLY today, straight from section 3. Every beat in the film carries its own badge. |
| 84 to 90 s | close | Where it goes next (one line, from the memo). |

Cut to one line or one passing picture: c (roles as code: "two roles, read and change, written as code"), f (S3 browser: "reads inside a zip without downloading it"), h (consoles: one montage frame, labelled by badge). Left out of this film: g (sealed store), section 4's numbers except one if it fits, section 5's risks (they belong in a second film or the debrief notes).

If it becomes two films: film 1 as above; film 2 "how the twin works" (block e in full: wire formats, the fail-closed test, packs, the engine) with section 5's open risks.
