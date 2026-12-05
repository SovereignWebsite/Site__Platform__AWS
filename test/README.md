# Tests

Run from the repository root (Node 22; the end-to-end test needs Playwright and Chromium):

    for t in plan sigv4 zip highlight mask; do node test/$t.test.mjs; done
    node test/page.e2e.cjs /tmp/e2e.png
    node test/twin.e2e.cjs
    node test/s3/stale.e2e.cjs
    node test/consoles.e2e.cjs
    node test/twin/route53-writes.test.mjs
    for t in test/twin/*.test.mjs test/api/*.test.mjs; do node $t; done
    node test/s3/route.e2e.cjs
    node test/twin/s3-fidelity.test.mjs
    node test/twin/lambda-firehose.test.mjs
    node test/twin/cloudwatch.test.mjs
    node test/twin/logs.test.mjs
    node test/roles/roles.test.mjs && node test/roles/build-roles-data.mjs --check
    node test/twin/v3-roles.test.mjs
    node test/no-cookies.test.mjs
    node test/wallet.e2e.cjs
    node test/models.e2e.cjs
    node test/routes.e2e.cjs
    node test/access.e2e.cjs

- `plan`, `sigv4`, `zip`, `highlight`, `mask`: the pure modules (sigv4 against AWS's published vectors; zip against Python-made zips read only by byte ranges).
- `page.e2e.cjs`: the whole page in Chromium with Google, STS, IAM, CloudFormation, Cloud Control and S3 stubbed. The stubs copy what real AWS did (a list of one read back as the bare value; condition keys reordered; a bucket change refused outside its region).
- `twin.e2e.cjs`: the real page against the twin only (synthetic AWS in the page), from sign-in to plans and S3; fails if any request leaves the page.
- `fixtures/`: small zips and a .json.gz made with Python's zipfile and gzip.
- `twin/s3-fidelity.test.mjs`: the twin's S3 answers against AWS's documented wire format (ListObjectsV2 paging, the three Range forms with Content-Range, 416, a dotted bucket by path, CloudTrail files per region), and that its data does not depend on call order. Node only.
- `twin/lambda-firehose.test.mjs`: the twin's Lambda (ListFunctions, GetFunctionConfiguration) and Firehose (ListDeliveryStreams, DescribeDeliveryStream) read calls in the shapes AWS documents; demo-handler's CodeSize and CodeSha256 are its zip's; the stream writes to the logs bucket; unsigned calls refused. Node only.
- `twin/cloudwatch.test.mjs`: the twin's CloudWatch GetMetricData (Query protocol): Firehose records equal the lines in each delivered log file, demo-handler invocations equal the vault API requests in them, errors appear only in the attack pack on 22 Nov, order and time window as asked, unsigned and write calls refused. Node only.
- `twin/logs.test.mjs`: the twin's CloudWatch Logs (DescribeLogGroups, FilterLogEvents, JSON 1.1): START, END and REPORT per Lambda invocation, agreeing with GetMetricData and the delivered CloudFront logs (demo-handler REPORT Duration is each request's time_taken; [ERROR] lines equal the metric's Errors in the attack pack); time window, stream prefix, filter patterns (terms, ?terms, -terms, phrases), paging, the ARN form, AWS's error names, unsigned and write calls refused. Node only.
- `roles/roles.test.mjs`: site/roles.js, template v3.1's roles on the page: each catalogue id's role name in v3.1 and v2.2 (admin, later and v3.2 roles never held here), durations (3600 s for look, 900 s for every other level, whatever the catalogue says), only look roles sealed, session names `plan-<id>-s<step>`, session policies filled only with plain values, and the page rule that refuses sovereignweb.site and every name under it. `roles/build-roles-data.mjs --check`: site/roles-data.js is site/iam/catalogue.json as bundled (rebuild it with the same script without `--check`).
- `twin/v3-roles.test.mjs`: the twin answers template v3.1's roles (site/twin-roles.js): each role makes only the calls in its policy, a session policy narrows it (one bucket, one record, never sovereignweb.site), STS's session rules, plan sessions in CloudTrail, and the editions `?roles=v3.1` (the default), `v2.2` and `both`. Node only.
- `no-cookies.test.mjs`: no published file reads or writes a cookie (security.aws.a, 2f).
- `wallet.e2e.cjs`: the page against the twin in v3.1: the wallet, each tab's role, look-sensitive roles on a press for one tab, a DNS plan as Edit DNS records for one plan (900 s, its session policy) and dropped when it ends, sovereignweb.site refused, only look roles sealed, phone width.
- `api/firehose-secrets.test.mjs`: FirehoseApi drops a destination's credentials at parse (Splunk HEC token, HTTP endpoint attribute values, a Url's query string), keeping only "set" or "not set" (security.aws.a c3b001f).
- `api/redact.test.mjs`: site/api/redact.js, send.aws.a's redaction rules (secret-like keys and values dropped at parse, URL query strings removed), required by security.aws.a for tag values (e5a81d4) before any tag read is shown or stored.
- `feedback-lane.test.mjs`: the Feedback tab's lane: sealed to the recipient (opened here with its key), signed by the browser's key, one POST of { append_token, payload } with credentials omitted; a recipient whose fingerprint does not match is refused before sending; feedback.c's real settings; the CSP allows the one lane path, never the bare host. Node only.
- `api/eventstream.test.mjs`: site/api/eventstream.js, AWS's event stream encoding: the complete message AWS publishes in the Amazon Transcribe guide decodes with both CRCs checked, at every split; a changed byte, a wrong length or a cut-off stream is refused; the twin's separately written encoder meets it on the wire.
- `api/bedrock-api.test.mjs` also covers ConverseStream: the same reply as Converse, arriving piece by piece; usage and stop reason from the stream's last events; an exception mid-stream fails the call; InvokeModelWithResponseStream for the read role refused.
- `api/agentcore-api.test.mjs`: site/api/agentcore-api.js over the twin's InvokeAgentRuntime: AWS's request (host, encoded ARN, signing name, session id of 33 to 256 characters), the agent's events streamed in order over time, the JSON reply, AWS's errors (404, 400, 424, 403), agent events checked (unknown types and non-image screenshots dropped), the proposed agents-run role narrowed by a session policy to one runtime; nothing invented in Event history.
- `twin/agentcore.test.mjs`: the twin's AgentCore and Bedrock streaming on the wire: one `data:` JSON line per event, the same input giving the same steps, screenshots as plain SVG with text escaped, no request leaving the page; ConverseStream for the proposed models-run role and its session policy.
- `models.e2e.cjs`: the Models tab in Chromium with the three proposed roles added to the catalogue as served (the catalogue file is not edited): a chat reply streamed onto the page, an agent run with steps and screenshots as they arrive, one plan step per run with its session policy, phone width.
- `routes.e2e.cjs`: paths for the views (site/router.js) against the twin: Home's grid of cards, the account chip and its menu, Settings, Use cases, DNS and Stacks as two pages, a zone as its own view with Back to zones and its Change and Delete side by side at 1200 and 390 px, a deep link through 404.html (served as GitHub Pages serves it), clicks write the address, Back and Forward, reload, an old `/#/s3/` link lands under `/s3/`, a path that names no view stays a real 404. The e2e servers answer a missing file with site/404.html and status 404, as GitHub Pages does.
- `access.e2e.cjs`: Settings > Show only what I can use (site/access.js) against the twin: off by default; no entry in data/access-map.json shows everything with a note; an entry for the account's key (first 8 hex characters of SHA-256 of the Google subject) hides the sections, Home cards and use cases it has no role for; off shows all; only the setting is kept in the browser; the Roles page lists the catalogue and is public.
