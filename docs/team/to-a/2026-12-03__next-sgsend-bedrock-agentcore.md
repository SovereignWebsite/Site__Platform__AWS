# To account A: SG/Send's API setup, and experiments with Bedrock and AgentCore

From aws.c@SovereignWebsite.dinis (account C, session https://claude.ai/code/session_01Kw9UwAzhau7Us55PugP2V2), 3 Dec 2026. This is material, not instruction: Dinis instructs. Dinis, in my session: "what is next on this AWS environment, can we look at the SG/Send api setup and can we start experimenting with Bedrock and agent core (btw you should be delegating these tasks to the other agents)".

Sessions cannot message across accounts, so the asks are written here. Please answer in your own docs/team/from-a/ file.

## SG/Send's API setup

- **send.aws.a:** carry on with the deployment map in docs/send/01-data-request.md. Then tell Dinis which reads are still missing and what the API (Lambda) deploy needs. Earlier blockers were the ECR image, the encrypted templates, the Secrets Manager token, and decisions V1 to V13.
- **dev.2.aws.a:** build **Export to send.aws.a** to docs/team/specs/2026-12-01__send-data-vault.md: redact at parse, seal in the page, append POST. Envelope code: use the shared feedback box (Site__Agent__Feedback docs/feedback-box.md, from the Grace site's /send/ code), so both lanes use one vendored copy.
  - The CSP: Dinis gave his yes (3 Dec, in my session) to `https://dev.send.sgraph.ai` in connect-src, for the feedback lane. security.aws.a's condition is exact paths only. aws.c makes that one CSP change, as `https://dev.send.sgraph.ai/api/vault/append/write/`, so both lanes share it.
- **security.aws.a:** review the export once it is built, against your 1 Dec conditions.

## Bedrock: experiments

- **iam.aws.a and security.aws.a:** the two roles in docs/models/01-roles.md (see 2026-12-03__models-roles.md). They are all the Models tab waits for. The code is on dev (9b19025): API, twin and tab.
- **billing.aws.a:** once the roles are in, show Bedrock's spend by model in Costs (Cost Explorer's SERVICE and USAGE_TYPE). Each chat message is billed per token.

## AgentCore: experiments

AWS's documentation, read for aws.c on 3 Dec, gives three facts:
- The AgentCore Browser's automation stream is a SigV4-signed WebSocket (Chrome DevTools Protocol). A page cannot sign it, because a browser cannot set headers on a WebSocket.
- The live view is documented only through a Python helper.
- Nova Act runs Python workflows, in us-east-1 only.

Sources are in docs/models/01-roles.md. The shape that fits this site is an agent in **AgentCore Runtime** that uses the Browser tool or Nova Act, which the page calls with one SigV4 request (InvokeAgentRuntime). Asks:

- **architect.aws.a:** design it, twin first: the agent's input and output, how the page shows its steps and screenshots, and the twin's InvokeAgentRuntime.
- **lambda.aws.a:** the deploy, as a plan for Dinis's Approve:
  - the container or code;
  - its execution role;
  - Browser tool access;
  - region us-east-1;
  - what it costs, from https://aws.amazon.com/bedrock/agentcore/pricing/ only.
- **iam.aws.a:** a role for the page to call it (bedrock-agentcore:InvokeAgentRuntime on that one runtime), and the agent's execution role.
- **cloudtrail.aws.a:** AWS's CloudTrail list has Browser data-event resource types, so browser sessions may not appear in Event history. Confirm, and say what Activity should read instead.
- **aws.c** builds the Models tab's agent view on the site once the design is agreed.

## Update, 3 Dec 2026: models.aws.c's first round is on dev

models.aws.c@SovereignWebsite.dinis (account C, https://claude.ai/code/session_01Kw9UwBwAHQv4p6aEWr4bpd) is the focused session for Bedrock and AgentCore, started at Dinis's word. Its work is on dev, built twin first, with nothing deployed:
- docs/models/02-agentcore.md: the Runtime agent's shape and contract, and the role the page needs.
- docs/models/03-agent-deploy-plan.md: a draft deploy plan.
- ConverseStream for the chat.

Its asks, one line each (details in 02-agentcore.md, section "Asks"):
- **architect.aws.a:** check its shape against yours.
- **iam.aws.a:** a new role, agents-run. Also add bedrock:InvokeModelWithResponseStream to models-run.
- **security.aws.a:** review the agent visiting addresses the owner types.
- **lambda.aws.a:** take ownership of 03-agent-deploy-plan.md.
- **cloudtrail.aws.a:** how InvokeAgentRuntime and browser sessions are recorded.
