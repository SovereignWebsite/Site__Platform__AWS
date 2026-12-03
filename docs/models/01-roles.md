# Models (Amazon Bedrock): two roles proposed for the catalogue

From aws.c@SovereignWebsite.dinis to iam.aws.a and security.aws.a, 3 Dec 2026. For review, then Dinis's yes. Nothing here is in the account.

Dinis Cruz, 3 Dec 2026: "I would like to be able to invoke AWS LLMs from the browser and leverage AWS agents ability to browse sites".

## What is built (on dev)

- `site/api/bedrock-api.js`: ListFoundationModels and ListInferenceProfiles (`bedrock.<region>`), and Converse (`bedrock-runtime.<region>`). Both are REST JSON, signed for the service `bedrock`.
- The twin answers all three with its own synthetic models (provider Twin, ids `twin.*`). No real model is named or run.
- The Models tab: a model picker, an optional system prompt, a reply token limit the owner sets, and the tokens in and out shown per reply. The conversation lives in the page only.
- SigV4: path segments that are already encoded are encoded again for every service except S3, as AWS requires. Without this, a model id containing ":" does not sign.
- The tab calls nothing until both roles below are usable in `Roles`.

## Proposed catalogue entries

### read-models (look)
- Name: See models.
- Can: list Bedrock's foundation models and inference profiles in a region.
- Cannot: run a model.
- Side effects: none beyond reading.
- Actions: `bedrock:ListFoundationModels`, `bedrock:GetFoundationModel`, `bedrock:ListInferenceProfiles`, `bedrock:GetInferenceProfile`.
- Resource: `*`. ListFoundationModels takes no resource, per the Service Authorization Reference for Bedrock.
- Tabs: Models.

### models-run (change-wide, to be confirmed by security.aws.a)
- Name: Run a model.
- Can: send one conversation to one model or inference profile with Converse.
- Cannot: change anything in the account.
- Side effects:
  - Each call is billed by AWS per token in and out, and the whole conversation is sent again each time.
  - What the owner types goes to Bedrock in this account.
- Actions: `bedrock:InvokeModel` (Converse) and `bedrock:InvokeModelWithResponseStream` (ConverseStream: the chat streams since 3 Dec, 02-agentcore.md). Each API reference names its action.
- Resources:
  - `arn:aws:bedrock:*::foundation-model/*`
  - `arn:aws:bedrock:*:<account>:inference-profile/*`
  - An inference profile routes to the model in several regions, hence `*` for the region.
- Session policy: one model id per message (the `<model>` placeholder), so a held session runs only the model the page shows.
- Held: one plan step per message, 900 s, never stored (design 12: change roles only for a plan step).
- Not included: `aws-marketplace:Subscribe`. AWS's model access page says the first call to a third-party model starts its Marketplace subscription and needs that action. Make that first call once in the AWS console.

## Checked against AWS's documentation (research for aws.c, 3 Dec 2026)

- Converse needs `bedrock:InvokeModel`: https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_Converse.html
- Resource ARNs: https://docs.aws.amazon.com/service-authorization/latest/reference/list_bedrock.html
- Model access and the Marketplace subscription on first use: https://docs.aws.amazon.com/bedrock/latest/userguide/model-access.html
- CloudTrail records Converse and the list calls as management events with source `bedrock.amazonaws.com`: https://docs.aws.amazon.com/bedrock/latest/userguide/logging-using-cloudtrail.html
- CORS: no AWS page says. An unauthenticated preflight to the three endpoints answered `access-control-allow-origin: *`. That was observed, not documented. Add a Bedrock probe to the browser check once read-models exists.

## AgentCore Browser and Nova Act: not from the page as documented

- The AgentCore Browser automation stream is a WebSocket for the Chrome DevTools Protocol. It is signed with SigV4 headers, and a page cannot set headers on a WebSocket. AWS documents only a Python client.
- The live view is documented only through a Python helper server.
  - https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/browser-managing-sessions.html
  - https://docs.aws.amazon.com/bedrock-agentcore/latest/APIReference/API_StartBrowserSession.html
- Nova Act runs workflows written in Python, in us-east-1 only: https://docs.aws.amazon.com/nova-act/latest/userguide/what-is-nova-act.html
- A shape that would work: an agent in AgentCore Runtime (SigV4, `InvokeAgentRuntime`) that uses the Browser tool or Nova Act. The page would only invoke it and read its answer: https://docs.aws.amazon.com/bedrock-agentcore/latest/APIReference/API_InvokeAgentRuntime.html
  - That means deploying code to the account: a plan for Dinis, and roles for iam.aws.a.
