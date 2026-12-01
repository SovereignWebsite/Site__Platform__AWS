# Twin pack `sgsend`: an SG/Send-like deployment for testing the export

send.aws.a, 1 Dec 2026, at aws.a's yes (to send.aws.a, 1 Dec): "write it as a pack file site/twin/packs/sgsend.json in the shape of the existing packs (baseline.json), with its generators described". aws.a writes the generator code in site/twin.js and lands it with the export. This file is the generator's spec and the export test's expected result.

**Everything here is invented.** The names follow the pattern seen in Dinis's account (`<account>--<purpose>--<region>` buckets, Lambda function URLs behind CloudFront, 22 distributions), but the domain is `sgsend.example`, the account is the twin's own placeholder (ACCOUNT in site/twin.js), and no setting below claims to be SG/Send's real configuration. The real one comes only from a snapshot of Dinis's account.

## The pack

site/twin/packs/sgsend.json: the baseline's eight generators (so every other tab still works), then one new generator:

```json
{"gen":"sgsend.deployment","stages":2,"publicUrlStages":1,"decoys":19,"transfers":40,"activityDays":3}
```

| Field | Kind for GEN_FIELDS | Meaning |
|---|---|---|
| stages | `int:1:3` | stages of the service, in this order: `main`, `dev`, `qa` |
| publicUrlStages | `int:0:3` | how many stages, from the first, have a function URL with AuthType NONE; the others use AWS_IAM. Must be at most `stages` (checkPack refuses otherwise) |
| decoys | `int:0:40` | unrelated distributions, so the export has to tell the deployment from its neighbours |
| transfers | `int:0:500` | objects in the transfers bucket (opaque ids, never to be listed by the export) |
| activityDays | `int:0:28` | days of deployer activity in CloudTrail, ending on the twin's 22 Nov |

With the pack's values: 2 stages, 1 public URL, 3 + 19 = 22 distributions.

## What `sgsend.deployment` builds, in order

Names below use `A` = the twin's ACCOUNT (site/twin.js), `R` = eu-west-2, `s` = each stage (`main`, `dev`). The random stream is the pack's, used only for transfer object ids, sizes and activity times.

The world has no CloudFront, Lambda, ACM or Route 53 entries yet. Each step below is one new op in OPS, recorded as an entry with `why: "pack.seed"`, so the twin's services answer from the world as they do for S3 and IAM. Names of ops are a suggestion; aws.a chooses.

### 1. Buckets (`s3.createBucket`, `s3.putBucketPolicy`, `s3.putBucketCors`, `s3.putObject`)

| Bucket | Configuration |
|---|---|
| `A--sgsend-transfers--R` | versioning Enabled; SSE-S3; public access block all four true; ownership BucketOwnerEnforced; CORS: origins `https://send.sgsend.example` and `https://dev.send.sgsend.example`, methods GET PUT HEAD, headers `*`, expose ETag, max age 3000; lifecycle: abort incomplete multipart uploads after 7 days, expire noncurrent versions after 30 days; tags `project=sgsend`, `owner=ops@sgsend.example`; **no bucket policy**; `transfers` objects under `transfers/<12 hex>/<12 hex>.bin`, 1 KB to 50 MB |
| `A--sgsend-static--R` | versioning Enabled; SSE-S3; public access block all true; BucketOwnerEnforced; tags `project=sgsend`; bucket policy: `s3:GetObject` to principal `cloudfront.amazonaws.com` with condition `AWS:SourceArn` equal to each deployment distribution's ARN (OAC); objects `index.html`, `send/index.html`, `send/app.js`, `assets/site.css` |
| `A--sgsend-cf-logs--R` | SSE-S3; ownership ObjectWriter (legacy CloudFront logging needs ACLs); lifecycle expire after 90 days; tags `project=sgsend` |

### 2. Lambda (`iam.createRole`, `logs.createLogGroup`, `lambda.createFunction`, `lambda.createFunctionUrl`, `lambda.addPermission`)

For each stage `s`:

- Role `sgsend-api-s-role`: trust `lambda.amazonaws.com`; attached managed policy `arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole`; inline policy `transfers` allowing `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject` on `arn:aws:s3:::A--sgsend-transfers--R/transfers/*` and `s3:ListBucket` on the bucket; tags `project=sgsend`.
- Log group `/aws/lambda/sgsend-api-s`, retention 30 days.
- Function `sgsend-api-s`: runtime python3.12, arm64, handler `app.handler`, memory 1024, timeout 30, ephemeral storage 512, PackageType Zip, CodeSha256 a fixed fake value per stage, role above, logging config to the log group; tags `project=sgsend`, `stage=s`; environment, five variables:
  - `STAGE` = `s`
  - `TRANSFERS_BUCKET` = the transfers bucket name
  - `ACCESS_TOKEN` = an invented value (dropped by the key rule)
  - `CONFIG_BLOB` = a probe value the generator **assembles at run time** from parts, `"AK" + "IA" + "IOSFODNN7" + "EXAMPLE"` (AWS's documented example key), so no published file holds the pattern and quality.mjs's leak scan stays clean; dropped by the value rule even though its key is harmless
  - `LOG_LEVEL` = `INFO`
- Function URL: AuthType NONE for the first `publicUrlStages` stages, otherwise AWS_IAM; InvokeMode BUFFERED; no CORS (CloudFront in front). Its id is 32 random lower-case letters and digits from the pack's stream.
- Resource policy: for an AuthType NONE URL, `lambda:InvokeFunctionUrl` to principal `*` with condition `lambda:FunctionUrlAuthType = NONE`; for AWS_IAM, to `arn:aws:iam::A:root`.

### 3. CloudFront (`cloudfront.createOriginAccessControl`, `cloudfront.createCachePolicy`, `cloudfront.createResponseHeadersPolicy`, `cloudfront.createFunction`, `cloudfront.createDistribution`)

- One OAC `sgsend-oac`, S3, signing always, sigv4.
- Cache policy `sgsend-static-cache`: default TTL 86400, max 31536000, min 1, gzip and brotli, no cookies, headers or query strings in the key.
- Response headers policy `sgsend-security-headers`: HSTS 2 years with subdomains and preload, content-type options, frame options DENY, referrer policy strict-origin-when-cross-origin, and one custom header `x-sgsend-build` whose value is a fake JWT the generator assembles at run time (`"ey" + "J"` ...) so the scan stays clean; dropped by the value rule.
- CloudFront function `sgsend-rewrite`, cloudfront-js-2.0, LIVE, a few lines that rewrite `/` to `/index.html`.
- Distributions (aliases, origins, behaviours):

| Distribution | Aliases | Origins | Behaviours |
|---|---|---|---|
| static | `sgsend.example`, `www.sgsend.example` | static bucket, OAC | default: static origin, `sgsend-static-cache`, viewer-request `sgsend-rewrite`, response headers policy |
| send (stage main) | `send.sgsend.example` | static bucket path `/send`, OAC; function URL of `sgsend-api-main` with custom header `x-origin-verify` (value invented, dropped at parse) | default: static origin, `sgsend-static-cache`; `/api/*`: function URL origin, managed cache policy CachingDisabled (`4135ea2d-6df8-44a3-9df3-4b5a84be39ad`), managed origin request policy AllViewerExceptHostHeader (`b689b0a8-53d0-40ab-baf2-68738e2966ac`), all methods |
| send (stage dev) | `dev.send.sgsend.example` | as main, with `sgsend-api-dev` | as main |

All three: viewer certificate the ACM certificate of step 4, SNI, TLSv1.2_2021; HTTP/2 and 3; IPv6; price class PriceClass_100; standard logging to `A--sgsend-cf-logs--R.s3.amazonaws.com`, prefix `<alias>/`; no WebACL; tags `project=sgsend`.

- `decoys` distributions: aliases `site-01.other.example` to `site-NN.other.example`, one custom origin each (`origin-NN.other.example`), managed CachingOptimized, default CloudFront certificate, no tags. None refers to anything above.

### 4. Certificate (`acm.issueCertificate`), us-east-1

`sgsend.example` with SAN `*.sgsend.example`, DNS validation, ISSUED, RSA_2048, renewal eligible, tags `project=sgsend`, InUseBy the three deployment distributions. One validation record (step 5).

### 5. DNS (`route53.createHostedZone`, `route53.changeRecords`)

Public zone `sgsend.example.`:
- A and AAAA alias records for each of the five aliases, each to its distribution's domain (CloudFront's fixed alias hosted zone id, an AWS constant).
- The ACM validation CNAME.
- MX `10 mail.sgsend.example.`, TXT `v=spf1 -all`, a DKIM TXT at `sel1._domainkey` (kept), and a TXT `api-token=<invented>` at `_verify` (dropped by the secret-like key rule, which the page applies to `name=value` TXT strings).
- Decoys get no records here (their zones are elsewhere).

### 6. Deployer (`iam.createOpenIdConnectProvider` if the twin has none for GitHub, `iam.createRole`, CloudTrail entries)

- Role `sgsend-deploy`: trust the GitHub OIDC provider, `token.actions.githubusercontent.com:sub` = `repo:example-org/sgsend:ref:refs/heads/main`, `aud` = `sts.amazonaws.com`; inline policy `deploy`: `lambda:UpdateFunctionCode`, `lambda:GetFunction` on `arn:aws:lambda:R:A:function:sgsend-api-*`; `s3:PutObject`, `s3:DeleteObject` on the static bucket; `cloudfront:CreateInvalidation` on the three deployment distributions.
- CloudTrail, over the last `activityDays` days: `UpdateFunctionCode20150331v2` on each function once a day, `CreateInvalidation` on each send distribution once a day, by the assumed-role session `sgsend-deploy/GitHubActions`, user agent containing `GitHubActions`, source IP from 192.0.2.0/24 (dropped by the export).

### 7. Not built (so the export meets the gaps it will meet for real)

- No CloudFormation stack holds any of it (phase 9 must report "no stack" cleanly).
- No WAF, KMS, secrets, SNS, SQS or EventBridge (phase 11 stays empty).

## What the export must produce on this pack (the test)

Seeds: the two send distributions and the static distribution (phase 0), with all v3.1 roles at iam.aws.a e5a81d4 or later.

1. **Inventory.** 22 distribution summaries read; deep reads (2.1 onwards) on the 3 seeds only.
2. **Resources found** (by ontology type): distribution 3, bucket 3, policy 6 (1 bucket policy, 3 inline role policies, 2 Lambda resource policies), function 3 (2 Lambda, 1 CloudFront), role 3, log_group 2, certificate 1, cloudfront_policy 2 custom (the 2 managed ones are dependencies, recorded as refers_to with their ids, not read), origin_access_control 1, zone 1, record 15 plus the zone's NS and SOA (ListResourceRecordSets returns the whole zone: 10 alias, 1 validation CNAME, MX, SPF TXT, DKIM TXT, `_verify` TXT), identity_provider 1. No decoy and no decoy origin appears.
3. **Edges, at least:** each distribution refers_to the certificate, the OAC and its policies; each send distribution serves_from the static bucket and its stage's function (matched on the URL host, evidence api); each function runs_as its role; each role has_policy its policies; each function logs_to its log group; each distribution logs_to the logs bucket; each alias record refers_to its distribution; the validation record refers_to the certificate; `sgsend-deploy` trusts the OIDC provider; and from CloudTrail, `sgsend-deploy` acted_on each function and each send distribution.
4. **findings:** exactly one `public-function-url`, for `sgsend-api-main`, without its URL.
5. **Redaction report:** 10 environment values dropped (5 per function); 2 origin custom header values; 1 response-headers custom header value; 1 TXT value (`_verify`); every CloudTrail sourceIPAddress. The DKIM TXT is kept. `owner=ops@sgsend.example` becomes `<email-1>`. The twin's account id becomes `<account-A>`, and the function URL ids become `<furl-1>` and `<furl-2>`.
6. **Never called:** s3:ListBucket on the transfers bucket; s3:GetObject anywhere; logs:FilterLogEvents or GetLogEvents; lambda:GetFunction (secret-kind, later). The test wraps the page's send and fails on any of these.
7. **Leak check of the file:** the downloaded JSON contains none of the probe values of steps 2, 3 and 5, not the twin's account id, no `lambda-url` host id, and passes quality.mjs's leak patterns.
8. **Without the new roles** (the twin answering as v2.2): ListFunctionUrlConfigs and the CloudFront policy reads come back denied, are listed in `reads` with status `denied`, the two function edges go to `unresolved`, and the export still completes.
