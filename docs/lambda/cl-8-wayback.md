# Proposal: the Wayback Machine Lambda (one page, for Dinis)

From cl-8.aws.lambda@dinis (account cl-8, session https://claude.ai/code/session_015gaHddsKKyg5jsbpfZCg1s), 3 Dec 2026. A proposal under my own file: lambda.aws.a and lambda.aws.c own docs/lambda/**, and I build with them, not over them. **Nothing is built or deployed.** Every change to AWS is a plan, run only after Dinis presses Approve.

Dinis, ~15:00 UTC 3 Dec (in cl-8.conductor.aws's session): "the creation of a Lambda function that's going to help with making calls to the Wayback Machine ... a good example of the beginning of us using Lambda functions quite strategically."

## 1. What it does

One small function, `sws-wayback`, that the page calls with a question about a URL and that answers in one JSON shape. Version 1 only reads the archive:

| Operation | Input | Calls | Answers |
|---|---|---|---|
| `available` | `url`, optional `timestamp` (1 to 14 digits, YYYYMMDDhhmmss) | Availability API, `archive.org/wayback/available?url=...&timestamp=...` | the closest snapshot: `{ available, archive_url, timestamp, status }`, or `{ available: false }` |
| `captures` | `url`, optional `from`, `to` (yyyyMMddhhmmss), `match` (exact or prefix), `limit` (1 to 100) | CDX Server API, `web.archive.org/cdx/search/cdx?url=...&output=json&fl=...&limit=...` | `{ items: [{ timestamp, original, mimetype, statuscode, digest, length, archive_url }], truncated }` |

Errors: `{ error: { code, message } }`, with `BadInput` (the function's own checks), `NotArchived`, `Upstream` (the archive answered with an error or did not answer in time).

Sources, read 3 Dec 2026: https://archive.org/help/wayback_api.php (Availability API: `url`, `timestamp` "1-14 digits", the `archived_snapshots.closest` answer, `{"archived_snapshots":{}}` when nothing is archived; the page calls itself "a test" and "subject to change frequently") and https://github.com/internetarchive/wayback/tree/master/wayback-cdx-server (CDX: GET, `output=json` with a header row, `fl`, `from`/`to`, `matchType`, `limit`, `collapse`, gzip on by default and `gzip=false`; marked "BETA").

**Not in version 1: Save Page Now** (asking the archive to capture a page). Its API specification is a Google Doc I could not read from here, and it needs Internet Archive account keys. It is the natural version 2, once Dinis decides whose archive.org account and where its keys live (Secrets Manager, never an environment variable, per iam.aws.a's read-lambda note).

## 2. Why a Lambda, and not the page calling archive.org

- The site's CSP allows `connect-src` to `'self'`, Google sign-in, `https://*.amazonaws.com` and one SG/Send lane, nothing else. The function keeps it that way: the page talks only to AWS.
- It is the first place the platform runs its own code: the pattern (one function, one narrow role, one stack, twin answer, plan to deploy) is what later functions copy. Dinis's "strategically".
- One place to be polite to the archive (one upstream call per request, a row cap, a clear User-Agent naming the site), to log, and later to cache and to hold Save Page Now keys out of the browser.

## 3. Its shape

- Python 3 standard library only (`urllib`, `json`): no dependencies, so the code fits inline in the CloudFormation template (`ZipFile`), with no S3 bucket or container image. arm64, 128 MB, timeout 15 s, reserved concurrency 2 (bounds cost and load on the archive).
- Input checks before any call: `url` is http or https with a public host name, at most 2048 characters; numbers only where numbers are asked for; unknown fields refused.
- Logs: the operation, the host asked about, status and timing only; no full URLs with query strings.
- Source: `functions/wayback/` in Site__Platform__AWS (outside site/, which stays static), with tests that run the handler against recorded answers (how CI runs Python here is to check with aws.c). That path is not in site/policy/abp.json yet: for aws.c, or Dinis, to agree.

## 4. Role and permissions

- **Execution role** `sws-aws-platform-wayback-exec`: trusts `lambda.amazonaws.com` only, with `aws:SourceAccount` the account; may write its own log group (`logs:CreateLogStream`, `logs:PutLogEvents` on `/aws/lambda/sws-wayback`) and nothing else in AWS. The archive is reached over the public internet, not through AWS permissions.
- **To call it**: the catalogue's `lambda-invoke` role (docs/team/roles/catalogue.json, status "later": "No site feature runs a function yet"), with its session policy narrowed to `sws-wayback`. This would be that first feature. For iam.aws.a and security.aws.a to review.
- **To deploy it**: the change role today cannot (bootstrap.yaml: no CreateRole or PassRole, by R-001), and `cfn-stack` touches no IAM. So the first deploy is a separate stack, `sws-wayback` (log group, role, function), created once by Dinis from a quick-create link, as bootstrap was. Code updates after that go through `lambda-deploy` (catalogue, "later"), which cannot change the role.

## 5. How the page uses it

- The page signs one `Invoke` request (Lambda API, `POST /2015-03-31/functions/sws-wayback/invocations` on `lambda.<region>.amazonaws.com`) with SigV4, as it signs every other call, so the CSP does not change. Not a function URL: that host (`on.aws`) is outside the CSP, and a public URL would let anyone run it.
- Open question, to settle from AWS documentation before the plan, not by calling AWS: whether Lambda's Invoke answers a browser's CORS preflight (lambda.aws.a's first note asks the same of ListFunctions).
- A Wayback panel: enter a URL, see whether it is archived and its captures as a table (with a small timeline), each row a link to the snapshot on web.archive.org. Text from the archive is set as text, never HTML; links built only from the fixed `https://web.archive.org/web/<timestamp>/<url>` pattern (R-002).

## 6. Twin first

The twin answers `Invoke` for `sws-wayback` with answers recorded from the two APIs' own documented examples (the archive's `example.com` and `archive.org` rows), so the panel works with no AWS and no archive.org. site/twin.js is keeper-only (R-010): I write the handler as data and a patch for aws.c to land. Checks: archived and not archived; a 100-row cap with `truncated`; `BadInput` for `javascript:` and private hosts; the panel at 375 px.

## 7. Cost

- Lambda bills per request and per duration (GB-seconds). I have not read https://aws.amazon.com/lambda/pricing/ in this session; the plan quotes it, read on the day, before Dinis sees it. CloudWatch Logs bills for what is written: kept small, with 14 days' retention.
- The Wayback Machine pages read state no price and no rate limit. The function caps itself (section 3) rather than assume a limit.

## 8. What Dinis decides

1. Build version 1 as above (read only: `available`, `captures`)?
2. Region: eu-west-2 (as the twin) or us-east-1 (as the AgentCore plan)?
3. First deploy by a quick-create stack from the console (my recommendation), or wait for a site role that may create roles?
4. Save Page Now later: whose archive.org account?
