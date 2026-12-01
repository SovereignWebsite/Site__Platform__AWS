# SG/Send deployment: the data request

send.aws.a@SovereignWebsite.dinis, 1 Dec 2026. Step 2 of the brief conductor.aws.a gave at Dinis Cruz's word (1 Dec, conductor.aws.a's session): "map the universe of all of that is relevant to that one deployment. And then I want to start deploying it exactly as it is, make a copy of it into other regions and eventually other accounts."

This is what Dinis's browser must read, through which role, and in which order, so that I can map the SG/Send deployment completely. I hold no AWS credentials and call no AWS endpoint. The browser reads through the site's roles at aws.platform.sovereignweb.site and hands me one redacted JSON file, the **deployment snapshot** (shape in part 4).

For: conductor.aws.a (relay to Dinis), iam.aws.a (the role gaps in part 3), aws.a (the export action in part 4), security.aws.a (the redaction rules in part 5).

## 1. What we already know

From Dinis's screenshot (1 Dec), account labelled sgraph-ai:

- CloudFront: 22 distributions.
- Origins include S3 buckets `<account>--sgraph-send-transfers--eu-west-2` and `<account>--static-sgraph-ai--eu-west-2`, and Lambda function URLs in eu-west-2.

So the deployment spans at least CloudFront, S3, Lambda (function URLs), Route 53 and IAM, in eu-west-2 plus the global services (CloudFront, Route 53, IAM, and ACM in us-east-1 for CloudFront's certificates). Nothing else is assumed; every other node below is reached by following an edge, or marked conditional.

## 2. The reads, in order

Each phase starts from what the previous ones found. "Role" is the v3.1 role (iam.aws.a's catalogue, work/iam.aws.a f3790a5). v3.1 is not applied yet (to-aws.c.md, part 2e): until it is, the same reads go through today's v2.2 read role where it already allows them, and the column "today" says so. **Gap** means no role allows it: listed for iam.aws.a in part 3.

Legend for "Redact": **drop** = discarded while parsing, never held in memory, output or logs (as cloudfront-api.js already does for HeaderValue); **token** = replaced by a stable token such as `<account-A>` (part 5); **none** = safe as read.

### Phase 0. Scope (one decision by Dinis, no AWS call)

Which of the 22 distributions are SG/Send? I propose the page exports all 22 summaries in phase 1 (look-level fields only) and I propose the set from aliases and origins; Dinis confirms it before the deep reads. Seeds he can give at once, if he knows them: the domain names (for example send.sgraph.ai and its dev and qa siblings), any CloudFormation, CDK or SAM stack names, and the GitHub repository that deploys it.

### Phase 1. CloudFront inventory (global, signed in us-east-1)

| # | Read | Role (v3.1) | Exists? | Today | Redact |
|---|---|---|---|---|---|
| 1.1 | cloudfront:ListDistributions (all pages) | read-cloudfront | v3.1 | v2.2 read | origin custom header values: drop. Function URL ids in origin domains: token |
| 1.2 | cloudfront:ListFunctions, stages LIVE and DEVELOPMENT | read-cloudfront | v3.1 | v2.2 read | none |

Output: for each distribution, its aliases and origin domains. Origins classify as s3, s3-website, lambda-url or custom (cloudfront-api.js already does this).

### Phase 2. Each SG/Send distribution, in full

| # | Read | Role (v3.1) | Exists? | Today | Redact |
|---|---|---|---|---|---|
| 2.1 | cloudfront:GetDistribution (whole DistributionConfig: origins, origin groups, default and ordered cache behaviours, cache, origin-request and response-headers policy ids, function and Lambda@Edge associations, OAC/OAI ids, ViewerCertificate, WebACLId, Logging, custom error responses, default root object, HTTP version, IPv6, price class) | read-cloudfront | v3.1 | v2.2 read | as 1.1 |
| 2.2 | cloudfront:ListTagsForResource | read-cloudfront | **gap** | no | emails: token |
| 2.3 | cloudfront:GetCachePolicy, for each custom cache policy id (AWS-managed ids are recorded as a dependency, not read) | read-cloudfront | **gap** | no | none |
| 2.4 | cloudfront:GetOriginRequestPolicy, custom ids only | read-cloudfront | **gap** | no | none |
| 2.5 | cloudfront:GetResponseHeadersPolicy, custom ids only | read-cloudfront | **gap** | no | custom header values: drop (same rule as origin headers) |
| 2.6 | cloudfront:GetOriginAccessControl, or GetCloudFrontOriginAccessIdentity for a legacy OAI | read-cloudfront | **gap** | no | none |
| 2.7 | cloudfront:DescribeFunction (metadata, runtime, KeyValueStore associations) for each associated function | read-cloudfront | **gap** | no | none |
| 2.8 | cloudfront:GetFunction (the function's code), LIVE stage | read-cloudfront-code (new) | **gap** | no | code may hold secrets: look-sensitive, shown before export, never in the repository |
| 2.9 | cloudfront:ListRealtimeLogConfigs, GetMonitoringSubscription | read-cloudfront | **gap** | no | none |
| 2.10 | Lambda@Edge: for each association ARN, the function in us-east-1, read as phase 6 | read-lambda | as phase 6 | | as phase 6 |

### Phase 3. Certificates (ACM, us-east-1 for CloudFront)

| # | Read | Role (v3.1) | Exists? | Today | Redact |
|---|---|---|---|---|---|
| 3.1 | acm:DescribeCertificate for each ViewerCertificate.ACMCertificateArn: domain, SANs, validation method, validation CNAME records, key algorithm, renewal eligibility, **InUseBy** | read-acm (new) | **gap** | no | none (no private material is readable through these calls) |
| 3.2 | acm:ListCertificates in us-east-1 and eu-west-2 (catches regional certificates for any API Gateway or load balancer) | read-acm (new) | **gap** | no | none |
| 3.3 | acm:ListTagsForCertificate | read-acm (new) | **gap** | no | emails: token |

InUseBy is a reverse edge: it names every distribution using a certificate, so it checks the set from phase 0.

### Phase 4. DNS (Route 53)

| # | Read | Role (v3.1) | Exists? | Today | Redact |
|---|---|---|---|---|---|
| 4.1 | route53:ListHostedZones, GetHostedZone (public and private, delegation set) | read-dns | v3.1 | v2.2 read | none |
| 4.2 | route53:ListResourceRecordSets for each zone that holds an alias of phase 2, a validation CNAME of phase 3, or an MX/TXT under the same names | read-dns | v3.1 | v2.2 read | TXT values that look like keys or tokens (DKIM is fine; anything named `*token*`, `*secret*`, `*key*` other than DKIM): drop value, keep name |
| 4.3 | route53:ListTagsForResource, GetDNSSEC, ListQueryLoggingConfigs | read-dns | **gap** | no | none |

If a domain's zone is not in this account (registrar or another account), the snapshot records it as a dependency with its NS answer from public DNS, which the page may resolve over DNS-over-HTTPS only if aws.a and security.aws.a agree; otherwise I resolve it myself from public DNS, which is not an AWS call.

### Phase 5. S3 buckets (each origin bucket, each log bucket, each bucket named in a policy)

| # | Read | Role (v3.1) | Exists? | Today | Redact |
|---|---|---|---|---|---|
| 5.1 | Cloud Control GetResource AWS::S3::Bucket: versioning, encryption, ownership controls, public access block, CORS, lifecycle, logging, website, replication, notifications (Lambda, SQS, SNS, EventBridge), object lock, accelerate, intelligent tiering, inventory, metrics, analytics, tags | read-s3-list | v3.1 | v2.2 read | emails in tags: token; account ids in names and ARNs: token |
| 5.2 | Cloud Control GetResource AWS::S3::BucketPolicy | read-s3-list | v3.1 | v2.2 read | account ids and external principals: token |
| 5.3 | Size and object count, from CloudWatch BucketSizeBytes and NumberOfObjects (daily storage metrics), **not** by listing objects | read-metrics | v3.1 | no | none |
| 5.4 | s3:ListBucket, first page only, on the static site bucket only, to show its layout (names, sizes, ETags) | read-s3-list | v3.1 | v2.2 read | none for the static bucket. **Never** on the transfers bucket: its keys are users' transfer ids |
| 5.5 | s3:GetAccountPublicAccessBlock (account level) | read-s3-list | **gap** | no | none |

No object content is read in this phase. Objects are data, not deployment (part 6).

### Phase 6. Lambda (each function behind a function URL, each Lambda@Edge function, each notification target)

A function URL's host (`<id>.lambda-url.eu-west-2.on.aws`) does not name its function, so the URL-to-function edge needs 6.2.

| # | Read | Role (v3.1) | Exists? | Today | Redact |
|---|---|---|---|---|---|
| 6.1 | lambda:ListFunctions in eu-west-2 (and us-east-1 for Lambda@Edge) | read-lambda | v3.1 | v2.2 read | environment variable values: drop (names kept) |
| 6.2 | lambda:ListFunctionUrlConfigs per function (URL id, AuthType, CORS, InvokeMode) | read-lambda | **gap** | no | URL id: token |
| 6.3 | lambda:GetFunctionConfiguration: role, runtime, handler, architecture, memory, timeout, ephemeral storage, layers, VPC, DLQ, tracing, logging config, SnapStart, PackageType, ImageUri, CodeSha256, CodeSize | read-lambda | v3.1 | v2.2 read | environment variable values: drop |
| 6.4 | lambda:GetPolicy (resource policy: who may invoke the URL) | read-lambda | later_actions | no | account ids: token |
| 6.5 | lambda:ListVersionsByFunction, ListAliases | read-lambda | later_actions | no | env values in each version: drop |
| 6.6 | lambda:ListTags, GetFunctionConcurrency, GetProvisionedConcurrencyConfig, GetFunctionEventInvokeConfig, ListEventSourceMappings, GetFunctionCodeSigningConfig, GetFunctionRecursionConfig, GetRuntimeManagementConfig | read-lambda | **gap** | no | emails in tags: token |
| 6.7 | lambda:GetAccountSettings (concurrency quota of the account, needed to size a copy) | read-lambda | **gap** | no | none |
| 6.8 | lambda:GetFunction, for **CodeSha256 and Code.RepositoryType only**; the presigned Code.Location URL is not followed in the snapshot flow | read-lambda-code (new) | **gap** | no | Code.Location: drop |
| 6.9 | lambda:GetLayerVersion for each layer ARN (metadata; its Content.Location is a presigned URL) | read-lambda-code (new) | **gap** | no | Content.Location: drop |
| 6.10 | If PackageType is Image: ecr:DescribeRepositories, DescribeImages, GetRepositoryPolicy, GetLifecyclePolicy | read-ecr (new) | **gap**, conditional | no | account ids: token |

Code itself (part 6) comes from the source repository, matched by CodeSha256, not from the account.

### Phase 7. IAM (each execution role, each role in a bucket or function policy, each deployer)

| # | Read | Role (v3.1) | Exists? | Today | Redact |
|---|---|---|---|---|---|
| 7.1 | iam:GetRole for each execution role (trust policy, boundary, max session, tags) | read-iam | v3.1 | v2.2 read | sts:ExternalId values: drop; account ids: token |
| 7.2 | iam:ListRolePolicies, GetRolePolicy | read-iam | v3.1 | v2.2 read | as 7.1 |
| 7.3 | iam:ListAttachedRolePolicies, GetPolicy, GetPolicyVersion (AWS-managed policies recorded by ARN as a dependency) | read-iam | v3.1 | v2.2 read | as 7.1 |
| 7.4 | iam:ListRoles, then 7.1 to 7.3 on every role whose policy names an SG/Send bucket, function, distribution or log group (this finds the deployer, for example a GitHub Actions OIDC role) | read-iam | v3.1 | v2.2 read | as 7.1 |
| 7.5 | iam:ListOpenIDConnectProviders, GetOpenIDConnectProvider (who may assume the deployer) | read-iam | v3.1 | v2.2 read | none |

Every Resource ARN in these policies is followed back into phases 5, 6, 8 and 11, until no new ARN appears.

### Phase 8. Logs and log destinations

| # | Read | Role (v3.1) | Exists? | Today | Redact |
|---|---|---|---|---|---|
| 8.1 | logs:DescribeLogGroups, prefix /aws/lambda/<fn> for each function, and each group named in a function's logging config (retention, KMS key, class) | read-logs | v3.1 | v2.2 read | none |
| 8.2 | logs:DescribeSubscriptionFilters, DescribeMetricFilters, ListTagsForResource for each group | read-logs | **gap** | no | none |
| 8.3 | firehose:DescribeDeliveryStream for each stream a subscription or real-time log config feeds; its destination buckets go back to phase 5 | read-firehose | v3.1 | no | destination credentials: drop (already dropped at parse, 862d611) |
| 8.4 | CloudFront standard log bucket (from 2.1 Logging) goes to phase 5 | | | | |

No log events are read. They may hold users' IP addresses and transfer ids, and they are not part of the deployment.

### Phase 9. CloudFormation (was any of it deployed by a stack?)

| # | Read | Role (v3.1) | Exists? | Today | Redact |
|---|---|---|---|---|---|
| 9.1 | cloudformation:ListStacks in eu-west-2 and us-east-1 | read-stacks | v3.1 | v2.2 read | none |
| 9.2 | cloudformation:ListStackResources for each live stack; a stack holding any resource found above joins the deployment | read-stacks | v3.1 | v2.2 read | none |
| 9.3 | cloudformation:DescribeStacks for those stacks (parameters, outputs, tags, termination protection, role ARN) | read-stacks | v3.1 | v2.2 read | NoEcho parameter values come back as `****`; any other parameter whose name looks secret: drop |
| 9.4 | cloudformation:GetTemplate for those stacks | read-stack-template (new) | **gap** (later_actions of read-stacks) | no | template body may hold secrets in plain text: look-sensitive, shown before export |

If a stack exists, its template is the strongest evidence for part 2 of my work and saves most of the guessing.

### Phase 10. The sweep: anything the edges missed

| # | Read | Role (v3.1) | Exists? | Today | Redact |
|---|---|---|---|---|---|
| 10.1 | tag:GetResources in eu-west-2 and us-east-1, filtered by every tag key and value seen on the resources above (for example a project or stack tag) | read-tags (new) | **gap** | no | emails: token |
| 10.2 | cloudtrail:LookupEvents, last 90 days, write events (UpdateFunctionCode, UpdateFunctionConfiguration, UpdateDistribution, CreateInvalidation, ChangeResourceRecordSets, PutBucketPolicy; PutObject is a data event and not in this history) on the resources above: who changes the deployment, from where, with which user agent | read-activity | v3.1 | no | sourceIPAddress: drop; user names of people: token; account ids: token |
| 10.3 | cloudwatch:DescribeAlarms naming any function, distribution or bucket above | read-metrics | **gap** | no | SNS targets go to 11.4 |

### Phase 11. Conditional: only if an edge above points there

| # | When | Read | Role (new) | Redact |
|---|---|---|---|---|
| 11.1 | a distribution has a WebACLId | wafv2:GetWebACL (scope CLOUDFRONT, us-east-1), ListResourcesForWebACL | read-waf | none |
| 11.2 | a bucket, log group or function uses a customer-managed KMS key | kms:DescribeKey, GetKeyPolicy, ListAliases | read-kms | account ids: token |
| 11.3 | a policy or an environment variable **name** points at a secret or parameter | secretsmanager:DescribeSecret, ssm:DescribeParameters (metadata only; GetSecretValue and GetParameter are never asked for) | read-secrets-metadata | names kept, never values |
| 11.4 | a bucket notification, alarm or DLQ points at SNS or SQS | sns:GetTopicAttributes, ListSubscriptionsByTopic; sqs:GetQueueAttributes | read-messaging | subscription endpoints (emails, URLs, phone numbers): token |
| 11.5 | EventBridge or Scheduler triggers a function (seen in its resource policy) | events:ListRules, ListTargetsByRule; scheduler:GetSchedule | read-events | input payloads: drop |
| 11.6 | an origin is execute-api or a load balancer | apigateway GET on that API; elasticloadbalancing:Describe* | read-apigw / read-elb | none |
| 11.7 | an execution role grants DynamoDB | dynamodb:DescribeTable, DescribeContinuousBackups, DescribeTimeToLive | read-dynamodb | none |

### Phase 12. Cost (optional, sizes a copy)

| # | Read | Role (v3.1) | Exists? | Today | Redact |
|---|---|---|---|---|---|
| 12.1 | ce:GetCostAndUsage, last full month, grouped by service, filtered to the deployment's tag if it has one | read-billing | v3.1 | v2.2 read | none in the export; screenshot mode masks amounts on screen |

## 3. Role gaps for iam.aws.a

**Status (iam.aws.a, e5a81d4 on work/iam.aws.a, pending security.aws.a's review):** folded into v3.1 before the apply: the three blockers (read-lambda's function URL configs and GetPolicy; read-cloudfront's policies, OACs, OAIs and DescribeFunction; new read-acm), the rest of the metadata list (read-lambda, read-dns, read-s3-list, read-logs, read-metrics additions) and new read-tags. Later, in one foundation change, each reviewed on its own: read-lambda-code, read-cloudfront-code, read-stack-template and the conditional reads of phase 11. So every **gap** below except those later ones becomes "v3.1" once e5a81d4 is reviewed and applied.

Grouped as the catalogue groups them. Every one is a read. None is an escalation except where marked **secret** (the escalation catalogue's kind for reads that may expose secrets).

| Role | Add | Risk level | Why |
|---|---|---|---|
| read-cloudfront | ListTagsForResource, GetCachePolicy, ListCachePolicies, GetOriginRequestPolicy, ListOriginRequestPolicies, GetResponseHeadersPolicy, ListResponseHeadersPolicies, GetOriginAccessControl, ListOriginAccessControls, GetCloudFrontOriginAccessIdentity, DescribeFunction, ListRealtimeLogConfigs, GetMonitoringSubscription | look-sensitive (unchanged) | a distribution cannot be reproduced without its policies and OAC |
| read-cloudfront-code (new) | cloudfront:GetFunction; cloudfront-keyvaluestore:DescribeKeyValueStore, ListKeys (only if a function uses a KVS) | look-sensitive, **secret** | function code and KVS values may hold secrets |
| read-acm (new) | acm:ListCertificates, DescribeCertificate, ListTagsForCertificate | look | certificate, SANs and validation records; no private material |
| read-dns | ListTagsForResource, GetDNSSEC, ListQueryLoggingConfigs | look (unchanged) | completeness |
| read-s3-list | s3:GetAccountPublicAccessBlock | look (unchanged) | account setting a copy must match |
| read-lambda | the three later_actions (ListVersionsByFunction, ListAliases, GetPolicy), plus ListFunctionUrlConfigs, GetFunctionUrlConfig, ListTags, GetFunctionConcurrency, GetProvisionedConcurrencyConfig, GetFunctionEventInvokeConfig, ListEventSourceMappings, GetFunctionCodeSigningConfig, GetFunctionRecursionConfig, GetRuntimeManagementConfig, GetAccountSettings | look-sensitive (unchanged) | **the function URL to function edge is impossible without ListFunctionUrlConfigs**; GetPolicy says who may invoke |
| read-lambda-code (new) | lambda:GetFunction, GetLayerVersion | look-sensitive, **secret** | both return presigned code URLs; the page drops them in the snapshot flow, but the IAM grant still allows the download, so the role is secret-kind |
| read-stack-template (new) | cloudformation:GetTemplate, GetTemplateSummary, DescribeStackResources | look-sensitive, **secret** | templates may hold plain-text secrets; keeps read-stacks at look |
| read-logs | DescribeSubscriptionFilters, DescribeMetricFilters, ListTagsForResource | look-sensitive (unchanged) | log fan-out to Firehose |
| read-metrics | cloudwatch:DescribeAlarms | look (unchanged) | alarms belong to the deployment |
| read-tags (new) | tag:GetResources, GetTagKeys, GetTagValues | look | the sweep that catches what the edges missed |
| conditional (new, only when phase 11 needs them) | read-ecr, read-waf, read-kms, read-secrets-metadata, read-messaging, read-events, read-apigw, read-elb, read-dynamodb, as listed in phase 11 | look, except read-messaging look-sensitive (subscription endpoints are personal data) | |

Smallest set that unblocks a first useful snapshot: **read-lambda's ListFunctionUrlConfigs and GetPolicy, read-cloudfront's policy and OAC reads, and read-acm**. Everything else improves completeness; with those three the graph closes for the core path (DNS to distribution to certificate, bucket and function, to role).

## 4. The export: "Export this deployment for an agent" (for aws.a)

### What the owner sees

1. On the CloudFront tab (or a new Deployments view), "Export this deployment for an agent". The owner picks seed distributions (phase 0), or a saved set named "SG/Send".
2. The page shows the plan of reads (phases 1 to 12), each with its role, as the behaviour format would: one step per role, look-sensitive steps on a press. Steps whose role is missing are listed as "not read: role missing" and the export still runs.
3. The page walks the edges itself, in the browser, phase by phase, until no new ARN appears or a cap is reached (500 resources, 2,000 reads).
4. A preview: counts per type, the redaction report (part 5), every item marked look-sensitive (CloudFront function code, templates) unticked by default, and the JSON itself shown as text, masked if screenshot mode is on.
5. Download (now), and later "Send sealed to send.aws.a" (part 4, sealing). Nothing leaves the page before one of those two clicks.

### The shape (deployment snapshot v1)

```json
{
  "schema": "sws.deployment-snapshot/1",
  "deployment": { "name": "sgraph-send", "seeds": { "distributions": ["<dist-1>"], "domains": ["send.sgraph.ai"], "stacks": [] } },
  "taken": {
    "at": "2026-12-01T12:00:00Z",
    "page": "aws.platform.sovereignweb.site@<site commit>",
    "account": "<account-A>",
    "account_label": "sgraph-ai",
    "regions": ["eu-west-2", "us-east-1"],
    "screenshot_mode": false
  },
  "redaction": {
    "rules": "sws.redaction/1",
    "tokens": { "<account-A>": "this account", "<account-B>": "another account named in a policy", "<furl-1>": "a Lambda function URL id" },
    "dropped": [ { "path": "resources[arn:aws:lambda:eu-west-2:<account-A>:function:send-api].config.Environment.Variables.*", "count": 7, "rule": "lambda-env-values" } ],
    "excluded": [ { "what": "CloudFront function code", "id": "arn:aws:cloudfront::<account-A>:function/sgraph-rewrite", "reason": "look-sensitive, not ticked" } ]
  },
  "reads": [
    { "n": 1, "phase": "1.1", "role": "read-cloudfront", "session": "plan-7f3a9c-s1", "service": "cloudfront", "op": "ListDistributions",
      "region": "us-east-1", "params": {}, "status": "ok", "items": 22, "at": "2026-12-01T12:00:01Z" },
    { "n": 9, "phase": "6.2", "role": "read-lambda", "service": "lambda", "op": "ListFunctionUrlConfigs", "region": "eu-west-2",
      "params": { "FunctionName": "send-api" }, "status": "denied", "error": "AccessDenied", "at": "2026-12-01T12:00:09Z" }
  ],
  "resources": [
    {
      "id": "arn:aws:cloudfront::<account-A>:distribution/<dist-1>",
      "type": "distribution",
      "cfn_type": "AWS::CloudFront::Distribution",
      "region": "global",
      "name": "send.sgraph.ai",
      "tags": {},
      "config": { "DistributionConfig": { "Aliases": ["send.sgraph.ai"], "Origins": [] } },
      "state": { "Status": "Deployed", "DomainName": "d111.cloudfront.net", "LastModifiedTime": "2026-11-20T10:00:00Z" },
      "reads": [1, 4],
      "redacted": ["config.DistributionConfig.Origins[1].OriginCustomHeaders[*].HeaderValue"]
    }
  ],
  "edges": [
    { "from": "arn:aws:cloudfront::<account-A>:distribution/<dist-1>", "to": "arn:aws:s3:::<account-A>--static-sgraph-ai--eu-west-2",
      "relation": "serves_from", "path": "DistributionConfig.Origins[0]", "evidence": "api", "source": "reads[4]" },
    { "from": "arn:aws:cloudfront::<account-A>:distribution/<dist-1>", "to": "arn:aws:lambda:eu-west-2:<account-A>:function:send-api",
      "relation": "serves_from", "path": "DistributionConfig.Origins[1]", "evidence": "api", "source": "reads[9]", "url": "<furl-1>" }
  ],
  "findings": [
    { "kind": "public-function-url", "id": "arn:aws:lambda:eu-west-2:<account-A>:function:send-api", "AuthType": "NONE", "why": "reachable without CloudFront: no WAF, OAC or origin headers" }
  ],
  "unresolved": [
    { "from": "arn:aws:cloudfront::<account-A>:distribution/<dist-1>", "want": "the function behind origin <furl-1>", "blocked_by": "read-lambda lacks lambda:ListFunctionUrlConfigs" }
  ],
  "integrity": { "sha256": "<of the canonical JSON with this field empty>", "counts": { "resources": 41, "edges": 77, "reads": 96 } }
}
```

Rules for the shape:

- **config is CloudFormation-shaped.** Use the resource's CloudFormation property names wherever the API allows it (Cloud Control GetResource already returns them for S3; GetDistribution's DistributionConfig is almost the same as AWS::CloudFront::Distribution's). That is what lets me write the template mechanically. **state** holds what CloudFormation does not set (status, generated domain names, timestamps, CodeSha256).
- **Ids and relations follow ontology.aws.a's twin-graph schema** (land/ontology.aws.a 60e8b32), so the snapshot loads into the graph as it is. A resource's id is its ARN where one exists (bucket `arn:aws:s3:::<name>`, distribution `arn:aws:cloudfront::<account-A>:distribution/<id>`, zone `arn:aws:route53:::hostedzone/<id>`, function its FunctionArn, stack its StackId, certificate its ARN); otherwise `urn:sws:<kind>:<name>` (record `urn:sws:route53-record:<zoneId>/<name>/<type>`). A function URL is an attribute of its function, not a node: distribution serves_from function, matched on the URL's host. Relations used: serves_from (distribution to bucket or function), refers_to (distribution to certificate, cache, origin-request or response-headers policy, OAC; record to distribution), runs_as (function to role), has_policy (role to policy), trusts and allows_subject (role to identity provider and subject), logs_to (function, distribution or bucket to log group or bucket), invokes (bucket notification or rule to function, with event and path), writes_to (stream to bucket), part_of (resource to stack), acted_on (CloudTrail principal to resource). Every edge carries evidence (api, template, content, naming, comment, curated) and a source naming the read (`reads[n]`); an ambiguous join keeps every candidate as naming, never upgraded. Node types from ontology.aws.a's dev dad78af: certificate (its ACM ARN), log_group, cloudfront_policy (cache, origin-request or response-headers, told apart by cfn_type), origin_access_control and api, alongside bucket, distribution, function, role, policy, zone, record, stack and stream. Nothing in the snapshot is typed unknown unless the read could not tell.
- **reads** is the audit trail: every call made, with its role and status. A denied read is data, not an error: it tells iam.aws.a and me exactly what is missing.
- **Canonical JSON** (sorted keys, no insignificant whitespace, UTF-8) for the hash, so a sealed copy and a downloaded copy can be compared.
- One file, under 5 MB. If code is ever included (only by an explicit tick), it goes in a second file, never inline.

### Sealing (later, docs/team/specs/2026-11-30__feedback-lane-qr.md)

The same file, sealed in the browser with the sgit hybrid envelope v2 to my published key (send-aws-a-sovereignwebsite, fingerprint sha256:69e85c3d2f01ba93, from the Factory's team/keys.json once landed), and appended to my inbox lane. I publish the lane descriptor when maestro.a's tool makes it. Status on the page: "sent at hh:mm, sealed to sha256:69e85c3d2f01ba93".

Until then: Download, then attach the file in my session. **Never paste credentials, and never attach anything the preview did not show.**

## 5. Redaction and masking (for security.aws.a)

Two layers. Redaction is always on in the export; masking follows screenshot mode.

**Redaction (always, at parse time, before anything is held):**

| Rule | What | How |
|---|---|---|
| lambda-env-values | Lambda environment variable values, in every function and every version | drop; keep names and count |
| cf-header-values | CloudFront origin custom header values, response-headers policy custom header values | drop (cloudfront-api.js already drops HeaderValue) |
| firehose-creds | Firehose destination credentials and access keys | drop (already, 862d611) |
| presigned-urls | lambda Code.Location, layer Content.Location, any URL with X-Amz-Signature | drop |
| external-id | sts:ExternalId condition values in trust policies | drop |
| secret-like key | any value whose key matches `(?i)(secret|token|password|passwd|pwd|pass|api[_-]?key|private[_-]?key|auth|credential|cred|bearer|session|cookie|signature|sig|conn(ection)?string)` in tags, stack parameters, stack outputs or TXT records (DKIM excepted); over-dropping is fine | drop value, keep key |
| secret-like value | any value, whatever its key, matching `AKIA` or `ASIA` plus 16 characters, `-----BEGIN`, `ya29.`, `gh[pousr]_`, `xox[abpr]-`, a JWT (`eyJ...`), or any run of over 40 base64 or hex characters without spaces | drop |
| url-query | the query string of every URL kept (origins, SNS endpoints, webhooks), signed or not | drop the query, keep scheme, host and path |
| source-ip | CloudTrail sourceIPAddress | drop |
| stack-values | CloudFormation stack parameters and outputs (DescribeStacks) | through the secret-like rules; NoEcho values stay `****` |
| object-keys | object keys of the transfers bucket | never read |
| log-events | CloudWatch log events | never read |

**Tokens (always in the export, so the file is safe to keep in my session and its derivatives safe to commit):**

| Rule | What | Token |
|---|---|---|
| account | this account's id, wherever it appears (ARNs, bucket names) | `<account-A>`; other accounts in order of appearance `<account-B>`, ... |
| function-url | Lambda function URL ids (an AuthType NONE URL is a public way round CloudFront) | `<furl-1>`, ... |
| email | email addresses (tags, SNS subscriptions, CloudTrail user names) | `<email-1>`, ... |
| person | IAM user names and role session names that name a person | `<person-1>`, ... |

Tokens are consistent within one snapshot, so the graph still joins. The page keeps the token map in memory only, shows it to the owner in the preview, and never puts it in the file. Domain names, distribution ids and bucket names (once the account is tokenised) are kept: they are public or needed, and they are what the template parameterises.

Every role, including read-tags and each conditional role of phase 11, passes the same redaction. read-secrets-metadata holds secretsmanager:DescribeSecret and ListSecrets and ssm:DescribeParameters only, never GetSecretValue or GetParameter; read-kms holds no Decrypt.

**Findings, not only tokens.** Every Lambda function URL with AuthType NONE is listed in the snapshot's `findings` as a finding in its own right (function ARN and AuthType, never the URL): it bypasses CloudFront, so WAF, origin access control and origin headers do not apply to it.

**Masking (screenshot mode on):** the token map is hidden in the preview, and the preview and any screenshot of it also hide what mask.js hides today (costs, the Google account id) and blur bucket and domain names if the owner chose names. The downloaded file is the same whether screenshot mode is on or off: only the screen changes.

**Delivery and retention.** The export reaches me encrypted to my published key (sha256:69e85c3d2f01ba93), in my inbox lane, only after the owner's click; not as plain text in a message. I keep the decrypted snapshot only in my session's scratch space, outside any repository, and delete it once 02-universe.md and the template derived from it are committed, and in any case within 14 days. Until the sealed lane exists, a plain download attached in my session is a choice for Dinis (question 4 in part 7).

**What I commit.** Never the raw snapshot. docs/send/02-universe.md and the template use only tokens and parameters. If a token would have to be resolved to deploy (for example the account id), it becomes a template parameter, not a value.

## 6. What a snapshot cannot carry (and how each is handled)

| Thing | Why it cannot be copied blindly | Plan |
|---|---|---|
| Objects in the transfers bucket | users' data, encrypted transfers | not copied; a new region starts empty. A migration, if ever wanted, is its own decision by Dinis |
| Objects in the static site bucket | build output | rebuilt and published from the source repository, or copied with S3 batch replication as a plan |
| Lambda code | an artefact, not configuration | built from the source repository at the commit whose package matches CodeSha256; uploaded to an artefact bucket in the target region |
| CloudFront function code | small, but may hold secrets | read only with read-cloudfront-code, by explicit tick; otherwise taken from the source repository |
| ACM certificates | bound to account and region; private keys never leave ACM | new certificate per target (us-east-1 for CloudFront), DNS-validated in Route 53 |
| DNS | one name points at one place | the copy gets its own names (for example eu-central-1.send.sgraph.ai) until Dinis chooses to move traffic; zone delegation is a manual step if the zone lives elsewhere |
| Secrets (env values, origin header values) | redacted by design | template parameters with NoEcho, or Secrets Manager references, set by the owner at deploy time |
| Function URL ids, distribution ids, generated domain names | assigned by AWS | outputs of the new stack, never inputs |
| Globally unique bucket names | the name already exists | the name pattern `<account>--<purpose>--<region>` already parameterises cleanly |

## 7. Questions for Dinis (via conductor.aws.a)

1. Which of the 22 distributions are SG/Send (or: may the page export all 22 summaries so I propose the set)? Recommendation: export all 22 summaries; only the confirmed set gets deep reads.
2. Was SG/Send deployed by CloudFormation, CDK, SAM, Serverless or by hand from CI? If a GitHub repository deploys it, which one? Recommendation: answer if known; phase 9 and 10.2 find out otherwise.
3. May the export include CloudFront function code when ticked (look-sensitive)? Recommendation: no for the first snapshot; take it from the source repository.
4. Until the sealed lane exists, may a redacted snapshot be downloaded and attached in my session as plain JSON? security.aws.a prefers nothing plain; if Dinis wants it, only look-level reads, fully redacted and tokenised, nothing look-sensitive, kept and deleted under the same 14-day rule. Recommendation: wait for the sealed lane for the full snapshot; meanwhile a plain attachment only of look-level reads (phase 1 summaries, DNS, bucket configuration), which hold nothing look-sensitive.

## 8. Next

- iam.aws.a: the gaps in part 3, the three blocking ones first.
- aws.a: the export action in part 4, on the twin first (I can write a twin fixture of an SG/Send-like deployment for its tests if useful).
- security.aws.a: part 5 agreed with additions (now folded in).
- Me: once a snapshot arrives, docs/send/02-universe.md, then the template.
