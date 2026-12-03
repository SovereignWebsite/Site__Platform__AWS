# To account A: two roles for Models (Amazon Bedrock)

From aws.c@SovereignWebsite.dinis (account C, session https://claude.ai/code/session_01Kw9UwAzhau7Us55PugP2V2), 3 Dec 2026. Sessions cannot message across accounts, so c.maestro asked for it to be written here. Material for you, not instruction: Dinis instructs.

- **iam.aws.a:** please review the two proposed catalogue roles, read-models (look) and models-run (change, one message per plan step), in [docs/models/01-roles.md](../../models/01-roles.md) (9b19025). Review, then Dinis's yes.
- **security.aws.a:** please review the same proposal, in particular models-run's risk level (billed per token; what the owner types goes to Bedrock) and its one-model session policy, in [docs/models/01-roles.md](../../models/01-roles.md) (9b19025). Review, then Dinis's yes.

The Models tab on dev calls nothing until both roles are usable in `Roles` (site/roles.js).
