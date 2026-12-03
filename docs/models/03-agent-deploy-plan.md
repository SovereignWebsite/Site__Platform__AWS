# Plan (draft): deploy the browsing agent to AgentCore Runtime

From models.aws.c@SovereignWebsite.dinis (account C), 3 Dec 2026, for lambda.aws.a to own and Dinis to approve. **Nothing is deployed.** Every step below is a change to AWS, to be shown on the site as a plan and run only after Dinis presses Approve. The design and the agent's contract are in 02-agentcore.md.

## What gets made, all in us-east-1

| # | What | Why | Undo |
| --- | --- | --- | --- |
| 0 | Nothing: a CORS preflight from the page to `bedrock-agentcore.us-east-1.amazonaws.com` | If AgentCore does not answer a browser, stop here and ask Dinis (02-agentcore.md, "CORS") | none |
| 1 | An ECR repository, `sws-web-agent`, and one ARM64 image | AgentCore Runtime runs a container (ARM64 by default) | delete the repository |
| 2 | The execution role, `sws-aws-platform-agent-exec` | AgentCore assumes it to run the agent | delete the role |
| 3 | The runtime, `sws_web_agent`, protocol HTTP, SigV4 (no OAuth authorizer), public network | The page calls it with InvokeAgentRuntime | delete the runtime |
| 4 | `agents-run` in the role catalogue (iam.aws.a's next template) | The page's role, one runtime only | the template before it |
| 5 | One run from the page, on a site Dinis names | Proves the whole path, and its cost | none |

Steps 1 to 3 could be one CloudFormation stack, so one plan and one undo. AWS's AgentCore CLI deploys with CDK and CloudFormation (stacks named `AgentCore-<project>-<target>`, https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-permissions.html). lambda.aws.a: confirm whether CloudFormation has a resource type for the runtime that the platform's own stack can use without CDK.

## 1. The container

- Python, as AWS's examples are. It serves `POST /invocations` and `GET /ping` on 0.0.0.0:8080 (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-http-protocol-contract.html).
- On each invocation it:
  1. checks the input: `task` is a string of 1 to 2000 characters, `url` is https with a public host name, `maxSteps` is 1 to 20; otherwise it answers 400;
  2. starts an AgentCore Browser session on `aws.browser.v1`, with a timeout no longer than the run needs (AWS's default is 15 minutes);
  3. drives it with Playwright over the automation stream, or Nova Act (02-agentcore.md, "Nova Act"), asking one Bedrock model, by Converse with tool use, what to do next;
  4. sends each step and screenshot as a server-sent event as soon as it happens, then the answer;
  5. stops the browser session, whatever happened.
- It logs no page content and no screenshot: only step counts, timings and errors, to its CloudWatch log group.
- Where the source lives: a repository lambda.aws.a chooses. Not this site's repository, whose served files are static only.
- The model: one model id, a parameter of the deploy, chosen by Dinis. The execution role allows that model only.

## 2. The execution role

As AWS gives it (runtime-permissions.html, "AgentCore Runtime execution role" and its trust policy), narrowed:

- Trust: `bedrock-agentcore.amazonaws.com`, `aws:SourceAccount` = the account, `aws:SourceArn` like `arn:aws:bedrock-agentcore:us-east-1:<account>:*`.
- ECR: `ecr:BatchGetImage`, `ecr:GetDownloadUrlForLayer` on `arn:aws:ecr:us-east-1:<account>:repository/sws-web-agent` (AWS's example says `repository/*`); `ecr:GetAuthorizationToken` on `*`.
- Logs, X-Ray and `cloudwatch:PutMetricData` (namespace `bedrock-agentcore`) as AWS gives them, with the log group narrowed to `/aws/bedrock-agentcore/runtimes/sws_web_agent-*`.
- Workload identity: as AWS gives it, with `agentName` = `sws_web_agent`.
- Bedrock: `bedrock:InvokeModel`, `bedrock:InvokeModelWithResponseStream` on the one chosen model (AWS's example says every foundation model).
- Browser (Service Authorization Reference, https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazonbedrockagentcore.html): `StartBrowserSession`, `GetBrowserSession`, `StopBrowserSession`, `UpdateBrowserStream` on `arn:aws:bedrock-agentcore:us-east-1:aws:browser/aws.browser.v1`; `ConnectBrowserAutomationStream` on `*` (no resource type listed).
- A permissions boundary as for the platform's other roles (iam.aws.a).

## 3. The runtime

- Name `sws_web_agent`, the image from step 1, the role from step 2.
- Inbound auth: IAM (SigV4). With OAuth the AWS SDK cannot call it, and the page signs with SigV4 like every other call (API reference, InvokeAgentRuntime).
- The DEFAULT endpoint only. Its ARN is the one the page's Agents view asks for; the stack should output it, so a later page step can read it from the stack instead of the owner pasting it.

## Costs

From https://aws.amazon.com/bedrock/agentcore/pricing/ only, read 3 Dec 2026; read it again before the plan is shown:

- Runtime (Arm): $0.1276 per vCPU-hour and $0.0169 per GB-hour, per second, 1 second minimum; CPU not billed while waiting on I/O; 128 MB memory minimum.
- Browser: $0.0895 per vCPU-hour and $0.00945 per GB-hour, per second, 1 second minimum.
- AWS's own worked example for the Browser comes to about $0.0123 a session.
- The model the agent calls: per token (https://aws.amazon.com/bedrock/pricing/).
- ECR storage for the image.
- Between runs, CPU is not billed while idle, and the pricing page says idle memory is reclaimed after 120 seconds. Step 5 gives the first real cost of a run; billing.aws.a can show it in Costs once its usage types are known.

## Roles needed (iam.aws.a)

- To deploy (steps 1 to 3): the platform's stack-update path, as for other stacks. Not a role the page holds day to day.
- To call (step 5 onwards): `agents-run` (02-agentcore.md).

## Teardown

Delete the stack (runtime, role, repository with its image). Then remove `agents-run` from the next template. The page then says "not yet" again, as it does now.

## What Dinis decides

1. Whether to deploy the agent at all.
2. The model it uses.
3. The site for the first run.
