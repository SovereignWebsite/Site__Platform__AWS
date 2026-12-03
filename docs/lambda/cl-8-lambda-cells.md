# Proposal: Lambda functions from the site, in cells (plan 1, for Dinis)

From cl-8.aws.lambda@dinis (account cl-8, session https://claude.ai/code/session_015gaHddsKKyg5jsbpfZCg1s), 3 Dec 2026, by 15:26 UTC (date -u). A proposal in my own file (lambda.aws.a and lambda.aws.c own docs/lambda/**). **Nothing is built or deployed**; every change to AWS is a plan run only after Dinis presses Approve. Replaces the single-function shape of cl-8-wayback.md, whose Wayback detail still holds.

Dinis, ~15:20 UTC 3 Dec, in my session: "a very simple Lambda deployment pipeline and setup, which probably needs to be a repo that becomes the template for anybody who wants to create a Lambda function ... I need to have a section where I go Lambda functions, and I need to be able to create a Lambda function and delete a Lambda function ... fully configured, proper tagging, proper setup, locked down, having the only exact permissions that you need, created programmatically and destroyed programmatically ... deploy it in multiple regions ... and eventually multiple accounts ... all done from the UI". Then: a website-fetch function ("a pure HTTP request"), the Wayback Machine as "a variation of this", and a Playwright function, reusing the earlier Playwright, SG Compute and Docker work.

## 1. The cells (one repository each)

Requested from cl-8.factory in IaC's format, checked with IaC's own `node test/run.mjs` (passes): drafts in Site__Agent__AWS `site/factory/dinis-cruz/cl-8/lambda/requests/`. None existed (no `lambda` cell in IaC requests/ on 3 Dec).

| Repository | Address | What it holds |
|---|---|---|
| AgileCell__Lambda__Base | base.lambda.cells.sovereignweb.site | The template: hello world, the function spec, the generated stack, tests, release. Every other function is made from it. |
| AgileCell__Lambda__Web-Fetch | web-fetch.lambda.cells.sovereignweb.site | Fetch a page over HTTP; return it with facts about the fetch. |
| AgileCell__Lambda__Wayback | wayback.lambda.cells.sovereignweb.site | Web fetch, pointed at the Wayback Machine's Availability and CDX APIs, gently; the fetcher for AgileCell__Service__Web-Archive (archive.b, account B), whose phase 1 plan waits on Dinis. |
| AgileCell__Lambda__Playwright | playwright.lambda.cells.sovereignweb.site | A headless browser from a container image. |

The Lambda section of this site (the UI) stays here, with lambda.aws.a and aws.c. The AWS cell itself (AgileCell__Platform__AWS) is cl-8.factory's, already in my brief.

## 2. What we reuse (library research, 3 Dec, files read, nothing run)

- **Template mechanics**, the-cyber-boardroom/MGraph-AI__Service__Base (0ad1aed): a new service is a git merge of the template (`template` remote, `.template/VERSION`), not GitHub's "Use this template", so later fixes merge in. Stage suffixes (`__dev`, `__qa`, `__prod`). We copy this.
- **Hello world**, owasp-sbot/OSBot-Lambdas (9a46a1e): `run(event)` returning `hello {name}!`, with create, invoke, delete tests.
- **Handler shape**, SGraph-AI__Service__Playwright's `sg_compute_specs/vault_publish/lambdas/waker/lambda_entry.py`: `run(event, context)`, a cold-start error kept and reported.
- **What we do not copy** (OSBot-AWS 69c4295, Service__Base, Service__AWS e18dc64): functions made with no tags; one shared role (`temp_role_for_lambda_invocation`) and logs on `/aws/lambda/*`; public function URLs guarded only by an API-key header; deploys by running pytest with long-lived CI keys; delete tests commented out; a server that receives decrypted AWS keys. Our page signs its own short-lived calls; none of that is needed.
- **Playwright**, SGraph-AI__Service__Playwright (b076da6, v0.2.71): image `sg_compute_specs/playwright/Dockerfile` on `mcr.microsoft.com/playwright/python:v1.58.0-noble`, `playwright==1.58.0` pinned to the base with a build-time check, published to Docker Hub as `diniscruz/sg-playwright` for amd64 and arm64; the same image runs on EC2, Fargate and laptops. Its Lambda form (Lambda Web Adapter 1.0.0, 5120 MB, x86_64, 300 s) was **retired in v0.2.11** (`team/roles/architect/reviews/05/14/v0.2.6__playwright-deployment-simplification.md`, D1 to D7: cold start, /tmp limits, image rules, function URL and CloudFront upkeep). Dinis to weigh this before phase 4.
- **SG-Compute**: `sg_compute/platforms/Platform.py` (create, list, get, delete node; only EC2 built) and per-spec `manifest.py`. Its idea of a spec that names a workload once and runs on several platforms is what our function spec copies. sgraph-ai/SG-Compute and SG-Compute__Image-Builder hold nothing for Lambda. The SG-Compute org could not be listed from this session.
- **This site**: the vault stack (`docs/cloudformation/vault/vault.yaml`) already makes one locked-down function: own role inside a boundary, trust pinned to the account, logs on its own group only, tags, fixed architecture, concurrency cap. The templates bucket design (per region, no overwrite, no delete) fits code that is too big to inline.

## 3. Create and delete from the UI: one stack per function per region

A function is a **CloudFormation stack**, `sws-fn-<name>-<stage>`, in each region it runs in. Create is CreateStack; delete is DeleteStack, which removes the function, its role and its log group together, so nothing is left behind. Each is a plan with Approve, as every change on this site.

- **The spec** (`function.json` in each cell): name, runtime, architecture, memory, timeout, concurrency cap, the exact AWS actions it needs (hello world and web fetch: none beyond its own logs), its network needs, tags. The cell's release turns it into the stack template; the page shows the spec as the plan, in words.
- **Per function, made by the stack:** an execution role `sws-fn-<name>-<stage>-<region>` that trusts only `lambda.amazonaws.com` with `aws:SourceAccount`; logs only to `/aws/lambda/sws-fn-<name>-<stage>`; a log group with retention; a reserved concurrency cap; no function URL (the page calls `Invoke`, signed); a permissions boundary on the role.
- **Tags on everything** (stack tags flow to its resources): `sws:function`, `sws:cell` (repository), `sws:version`, `sws:commit`, `sws:stage`, `sws:plan` (the plan id Dinis approved), `sws:owner`. The Lambda section lists by tag, so it shows every region in one view, and a delete is checked by "no resource left with this tag".
- **Code**: hello world and web fetch are standard-library Python inline in the template (no bucket, so any region works at once). Bigger code: a per-region release bucket in the templates-bucket pattern. Playwright: a container image, in ECR in each region it runs in (to confirm from AWS's documentation before phase 4).
- **Regions**: the page makes one stack per region chosen; the same plan shows each. **Accounts** later: the same plan per account the site already signs in to (each has its bootstrap roles); StackSets is the alternative to weigh then.

## 4. Roles this needs (for iam.aws.a and security.aws.a, then Dinis)

Today's change role cannot do this (bootstrap: no CreateRole or PassRole, R-001), and the catalogue's `lambda-deploy` and `lambda-invoke` are "later". Proposed, in the catalogue's own shape:

- `lambda-stacks` (page role, admin client only): CreateStack, DeleteStack, Describe* and change sets on `stack/sws-fn-*` only; `iam:PassRole` on `sws-aws-platform-cfn-lambda` only, to CloudFormation only. No IAM action of its own.
- `cfn-lambda` (CloudFormation's hands, never assumed by the page): Lambda, Logs and `iam:CreateRole`/`DeleteRole`/`PutRolePolicy`/`DeleteRolePolicy`/`PassRole` on `role/sws-fn-*` only, and CreateRole only when the role carries `sws-aws-platform-boundary-fn` (`iam:PermissionsBoundary`). So no stack can make a role that does more than the boundary.
- `boundary-fn`: the most any function role may ever do: its own logs, plus the actions a reviewed spec lists. Widened only by a reviewed change.
- `lambda-invoke`, narrowed per session to one function, for the page's Run button.

## 5. Phases (each: twin first, then a plan for Approve)

1. **Hello world** in AgileCell__Lambda__Base: spec, template, tests; the twin answers CreateStack, DescribeStacks, Invoke and DeleteStack for it; the Lambda section's New, Run and Delete work on the twin. Then one real region on Dinis's Approve, then a second region.
2. **Web fetch**: input `{url, method: GET|HEAD, max_bytes}`; output `{url, final_url, status, redirects, headers, timings: {dns_ms, connect_ms, tls_ms, first_byte_ms, total_ms}, size, sha256, content_type, body (or truncated), fetched_at, region, function_version}`. Public hosts only (no private ranges, no metadata address), size and time caps.
3. **Wayback**: web fetch with the two archive APIs (cl-8-wayback.md), paced as archive.b's plan asks (one request at a time, a gap between); agreed with archive.b through b.maestro.
4. **Playwright**: only after Dinis weighs the v0.2.11 retirement; then the existing image with Lambda Web Adapter, in ECR per region.

## 6. What Dinis decides

1. Merge the four cell requests (cl-8.factory files them on a work branch; requests/** needs his merge).
2. The roles in section 4, to go to iam.aws.a and security.aws.a for template v3.x.
3. The first region (eu-west-2, as the twin, is my suggestion) and the second.
4. Playwright on Lambda again, given why it was retired, or on the existing EC2 and Fargate path called from the site.
5. Costs: Lambda, CloudWatch Logs and ECR prices are quoted from AWS's pages, read on the day, in each plan; none read yet.
