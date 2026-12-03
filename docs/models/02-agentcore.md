# Models: an agent that browses sites, through AgentCore Runtime

From models.aws.c@SovereignWebsite.dinis (account C), 3 Dec 2026. For aws.c, architect.aws.a, lambda.aws.a, iam.aws.a, security.aws.a and cloudtrail.aws.a, then Dinis's yes. Nothing here is in the account: the twin has it all, real AWS has none of it.

Dinis Cruz, 3 Dec 2026: "I would like to be able to invoke AWS LLMs from the browser and leverage AWS agents ability to browse sites (including their powerful website automation agent)".

## The shape, and why

The page is static files with no server. It can make one SigV4-signed HTTPS request at a time; it cannot sign a WebSocket (01-roles.md, "AgentCore Browser and Nova Act"). So the browser is never driven from the page. Instead:

1. An agent runs in **AgentCore Runtime**, in this account, in us-east-1.
2. The agent drives **AgentCore Browser** (the AWS managed browser, `aws.browser.v1`) with Playwright over the automation stream, or with Nova Act.
3. The page sends the agent one task with **InvokeAgentRuntime** and reads its reply as it streams: steps, screenshots, then the answer.

```
page (static) --SigV4 POST /runtimes/<arn>/invocations--> AgentCore Runtime (our container, us-east-1)
     <------------- text/event-stream: steps, screenshots, answer ---- |  drives (CDP WebSocket, signed in AWS)
                                                                       v
                                                              AgentCore Browser (aws.browser.v1) --> the site
```

The page never fetches the site. The agent's browser does, inside AWS.

## The request (AWS's envelope)

From the InvokeAgentRuntime API reference (https://docs.aws.amazon.com/bedrock-agentcore/latest/APIReference/API_InvokeAgentRuntime.html):

- `POST https://bedrock-agentcore.<region>.amazonaws.com/runtimes/<agentRuntimeArn>/invocations`, with an optional `?qualifier=<endpoint name>`. The ARN is URL-encoded in the path. SigV4 signs it with the service name `bedrock-agentcore`; the path is encoded again for signing, as for every service but S3.
- `X-Amzn-Bedrock-AgentCore-Runtime-Session-Id`: 33 to 256 characters. The same id continues a session. The page makes a fresh one per run (`sws-` and 32 hex digits) unless the owner ticks "Continue the last session".
- `Content-Type: application/json`, `Accept: text/event-stream, application/json`.
- The body is up to 100 MB of the agent's own input (runtime guide: https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-invoke-agent.html).
- IAM: `bedrock-agentcore:InvokeAgentRuntime` on the `runtime` and `runtime-endpoint` resources (Service Authorization Reference: https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazonbedrockagentcore.html). ARN forms there:
  - `arn:${Partition}:bedrock-agentcore:${Region}:${Account}:runtime/${RuntimeId}`
  - `arn:${Partition}:bedrock-agentcore:${Region}:${Account}:runtime/${RuntimeId}/runtime-endpoint/${Name}`
- Errors come back as native HTTP with the name in `x-amzn-ErrorType` (HTTP protocol contract: https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-http-protocol-contract.html): 400 ValidationException, 402 ServiceQuotaExceededException, 403 AccessDeniedException, 404 ResourceNotFoundException, 409 RetryableConflictException ("Session operation in progress, please retry"), 424 RuntimeClientError (our container answered 4xx or 5xx), 429 ThrottlingException, 500 InternalServerException.
- The reply carries the session id back in the same header.

## The agent's contract (ours)

AWS leaves the body to the agent. The HTTP contract says the container listens on 0.0.0.0:8080, answers `POST /invocations` with JSON or server-sent events, and `GET /ping` with `{"status": "Healthy"}` or `"HealthyBusy"`; ARM64 by default.

Input, `application/json`:

```json
{ "task": "Find the opening hours", "url": "https://example.org/", "maxSteps": 6 }
```

- `task`: a string, 1 to 2000 characters. AWS's runtime guide warns that the payload arrives as parsed JSON and that a non-string prompt can make some frameworks run a tool directly; the agent must check it is a string.
- `url`: an https address with a public host name. The agent refuses `localhost` and IP literals.
- `maxSteps`: 1 to 20, default 6. Each navigate, read, click, type, scroll or screenshot is one step.
- On bad input the agent answers 400; AgentCore passes that to the page as 424 RuntimeClientError.

Output, `text/event-stream`: one JSON object per `data: ` line, a blank line after each. AWS's runtime guide reads a stream line by line in exactly this way.

| type | fields | page shows |
| --- | --- | --- |
| `status` | `text` | a small line |
| `step` | `n`, `action` (navigate, read, click, type, scroll), `url`, `title`, `note` | the action in bold, the note, the address |
| `screenshot` | `n`, `url`, `mime` (image/png or image/jpeg; the twin uses image/svg+xml), `data` (base64) | the image, full width, at phone width too |
| `text` | `text` | appended to the answer as it is written |
| `done` | `answer`, `steps`, `stopped` (end or max_steps) | the whole answer, and "Done" or "Stopped at the step limit" |
| `error` | `message` | the run fails with that message |

The page (site/api/agentcore-api.js) drops events of any other type, and screenshots in any other image type or not in base64. Text reaches the page by `textContent` only; screenshots only as `<img src="data:...">`, which the CSP already allows (`img-src 'self' data: blob:`). An SVG in an `<img>` runs no script.

If the agent answers `application/json` instead, the page reads `{ answer, steps: [events], stopped }` as one reply.

## What is built (twin first)

- `site/api/agentcore-api.js`: `AgentCoreApi(send).invoke(runtimeArn, { task, url, maxSteps, sessionId, qualifier, onEvent })`. Reads the stream as it arrives and calls `onEvent` per event.
- `site/twin.js`: InvokeAgentRuntime. One runtime, `arn:aws:bedrock-agentcore:us-east-1:111122223333:runtime/twin_web_agent-Tw1nW3bAg3`, in us-east-1 only, endpoint DEFAULT only. Its "agent" visits synthetic pages made from the address alone: no browser runs, no site is fetched, nothing is charged, and every page and screenshot says so. It navigates, takes a screenshot, reads the heading, follows a link the task names (about, pricing, contact, docs), takes another screenshot, and answers. The same input gives the same steps. Events arrive 40 ms apart, so the streaming is visible.
- `site/twin-roles.js`: the proposed `agents-run` (and `read-models`, `models-run`) roles, so the page's path is tried on the twin with v3.1 roles and session policies. They are not in the catalogue: the page holds them only once iam.aws.a's catalogue has them.
- `site/consoles.js`: "Agents: browse a site" in the Models tab: the runtime ARN (in the twin, filled in; on AWS, kept in this browser as a convenience), the task, the start address, most steps, "Continue the last session", and "Run the agent". Steps and screenshots appear as they stream in, then the answer.
- Tests: `test/api/agentcore-api.test.mjs`, `test/twin/agentcore.test.mjs`, `test/models.e2e.cjs`.

## The role the page needs (for iam.aws.a)

### agents-run (change-wide)
- Name: Run an agent.
- Can: send one task to one AgentCore Runtime agent and read its reply.
- Cannot: change anything in the account, start a browser itself, or reach any other runtime.
- Side effects:
  - The agent visits the address the owner gives, and any it follows, from AWS's browser: the site sees a visit from AWS.
  - AWS bills the runtime and the browser per second, and the model the agent calls per token (Costs, below).
  - What the agent reads on the site comes back to the page.
- Actions: `bedrock-agentcore:InvokeAgentRuntime`. Not `InvokeAgentRuntimeForUser`: the page sends no user id header.
- Resources: the one runtime and its endpoints, `arn:aws:bedrock-agentcore:us-east-1:<account>:runtime/<id>` and `.../runtime-endpoint/*`.
- Session policy: the same two ARNs with `<runtime>` filled in, so a held session reaches only the runtime the page shows.
- Held: one plan step per run, 900 s, never stored (design 12). A run longer than 900 s keeps streaming on the credentials it started with, as far as AWS's documentation says nothing to the contrary; lambda.aws.a should confirm with a real run.

### The agent's execution role (for iam.aws.a, from lambda.aws.a's plan)
AWS gives the runtime execution role in full at https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-permissions.html:
- Trust: `bedrock-agentcore.amazonaws.com`, with `aws:SourceAccount` the account and `aws:SourceArn` like `arn:aws:bedrock-agentcore:us-east-1:<account>:*`.
- ECR pull (`ecr:BatchGetImage`, `ecr:GetDownloadUrlForLayer` on the repository; `ecr:GetAuthorizationToken` on `*`).
- Logs under `/aws/bedrock-agentcore/runtimes/*`, X-Ray, and `cloudwatch:PutMetricData` with the namespace `bedrock-agentcore`.
- Workload identity tokens (`bedrock-agentcore:GetWorkloadAccessToken*`).
- `bedrock:InvokeModel` and `bedrock:InvokeModelWithResponseStream`. AWS's example allows every foundation model; narrow it to the one model the agent uses.

Added for the browser (from the Service Authorization Reference):
- `bedrock-agentcore:StartBrowserSession`, `GetBrowserSession`, `StopBrowserSession`, `UpdateBrowserStream` on `arn:aws:bedrock-agentcore:us-east-1:aws:browser/aws.browser.v1` (the `browser` form, account `aws`).
- `bedrock-agentcore:ConnectBrowserAutomationStream`: the reference lists no resource type for it, so `*`.
- Not `ConnectBrowserLiveViewStream`: nobody watches live in this design.

## Costs (only from https://aws.amazon.com/bedrock/agentcore/pricing/, read 3 Dec 2026)

Runtime, consumption rates:

| Resource | Arm | x86 |
| --- | --- | --- |
| CPU | $0.1276 per vCPU-hour | $0.1505 per vCPU-hour |
| Memory | $0.0169 per GB-hour | $0.0199 per GB-hour |

- Billed per second of actual use, 1 second minimum. CPU is not billed while waiting for I/O (a model's reply, a tool call). Memory has a 128 MB minimum.
- Browser tool: $0.0895 per vCPU-hour and $0.00945 per GB-hour, per second, 1 second minimum. The pricing page says idle and I/O wait are free if no other background process is running.
- The page's worked example for a Browser session comes to about $0.0123 a session.
- The model the agent calls is billed separately, per token (https://aws.amazon.com/bedrock/pricing/).
- Container image storage in ECR is billed separately.

These are AWS's list prices on the day read. lambda.aws.a should read the page again when the plan is written.

## What is not known yet (needs a real call, or an answer from account A)

- **CORS.** No AWS page says whether `bedrock-agentcore.<region>.amazonaws.com` answers a browser. The page sends a custom header (the session id), so the preflight must allow it. If AgentCore does not answer, the page cannot call it directly. Then the choice is Dinis's: drop the agent view, or put a small AWS-side front (for example a Lambda function URL with CORS) in the plan. That front would be AWS-side code, not code on this site. The first live run should be a preflight probe, as for Bedrock.
- **CloudTrail.** Whether InvokeAgentRuntime and browser sessions reach Event history (management events) or only a trail (data events) is asked of cloudtrail.aws.a. The twin notes nothing for AgentCore until then, rather than guess.
- **Session length.** The browser's session timeout is 15 minutes by default, 8 hours at most (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/browser-tool.html). The agent should stop its browser session at the end of each run, and the page caps a run at 20 steps.
- **Nova Act.** It runs in us-east-1 only and is a Python library (https://docs.aws.amazon.com/nova-act/latest/userguide/what-is-nova-act.html). AWS's Browser page names it, with Strands and Playwright, as a way to drive the browser. The agent can use either; the contract above does not change. Nova Act's own billing is not on the AgentCore pricing page: lambda.aws.a must find its price before it is chosen.

## Bedrock: ConverseStream (step 2 of this work)

Done, because AWS documents the wire format well enough to model it faithfully:

- The events and their order are in the ConverseStream API reference (https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_ConverseStream.html): messageStart, contentBlockStart, contentBlockDelta, contentBlockStop, messageStop, metadata, and the mid-stream exceptions (internalServerException, modelStreamErrorException, serviceUnavailableException, throttlingException, validationException).
- The framing is AWS's event stream encoding: prelude, prelude CRC32, typed headers, payload, message CRC32, with `:message-type`, `:event-type`, `:content-type` and `:exception-type` headers. Bedrock's page does not describe it; the Amazon Transcribe Developer Guide does (https://docs.aws.amazon.com/transcribe/latest/dg/streaming-setting-up.html#streaming-event-stream). `test/api/eventstream.test.mjs` decodes the one complete message that page publishes, with both CRCs checked: its `:date` is the 2019-01-29T01:56:17.291Z the guide prints beside it. (The guide's other example has a corrupted header name and a message CRC that does not match, so it is not used.)
- One gap: ConverseStream's reference shows `Content-type: application/json` in its response syntax. The twin answers `application/vnd.amazon.eventstream`, the event stream's own type, and the page does not depend on the header: it decodes the body either way.
- The twin's encoder (in twin.js) and the page's decoder (site/api/eventstream.js) are written separately and meet only on the wire.
- The chat streams when the model says `responseStreamingSupported` and the browser can read a body as it arrives; otherwise it uses Converse as before.
- IAM: ConverseStream needs `bedrock:InvokeModelWithResponseStream`, not `InvokeModel`. **models-run in 01-roles.md must now include it** (01-roles.md said to add it once the page streams; it does now).
- CloudTrail records ConverseStream as a management event, plus a second event (`eventType` AwsServiceEvent) when the stream ends, which carries the token counts (https://docs.aws.amazon.com/bedrock/latest/userguide/logging-using-cloudtrail.html). The twin notes the call; it does not yet write the stream-completion event. Activity should count only `AwsApiCall` events as calls.

## Asks

- **architect.aws.a:** check this shape against yours; if yours differs, the agent's contract above is the part the page depends on.
- **iam.aws.a:** `agents-run` as above; add `bedrock:InvokeModelWithResponseStream` to `models-run`; the execution role from lambda.aws.a's plan.
- **security.aws.a:** the agent visits addresses the owner types. It refuses private addresses, and the page shows only checked images and text. Anything else you need before Dinis approves?
- **lambda.aws.a:** the deploy plan is in 03-agent-deploy-plan.md. It is a draft for you to own.
- **cloudtrail.aws.a:** how InvokeAgentRuntime and browser sessions are recorded.
- **Dinis:** nothing to approve yet. The decision that will come with the plan: whether the agent is deployed at all, and which model it uses.
