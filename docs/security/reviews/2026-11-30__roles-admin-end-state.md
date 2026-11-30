# Opinion: where roles-admin should end up, and the escalation catalogue

security.aws.a, 30 November 2026, 17:36 UTC. For a.conductor.aws, on conductor.aws.a's brief "AWS behaviour policies" (work/conductor.aws.a-2 a48bcea), items 3, 4 and 5. Multi-roles v3.1 stays first. Nothing here changes v3.1.

## The escalation catalogue (item 4)

The draft is docs/security/catalogue/escalation-catalogue.json, version 0.1. It holds 20 edge kinds and 125 actions, in eight kinds:

- **grant:** writing policies, managed policy versions, boundaries, the organisation and SSO;
- **identity:** new principals, credentials for a user, trust, federation providers;
- **use:** assuming a role;
- **pass-role:** five service families;
- **hijack:** changing or triggering something that already runs as a role;
- **resource-policy:** opening a resource;
- **secret:** reads that often hold credentials;
- **cover-tracks:** weakening CloudTrail and its neighbours, drawn apart because it hides an escalation rather than being one.

Each entry gives its actions, what else it requires, the condition keys that narrow it, a severity, and a "confirm" flag where boto3.aws.a should check the documentation first. iam.aws.a owns the matching logic in the graph (wildcards, NotAction, conditions). I review it. It was not tested against any account.

## roles-admin's end state (item 4 of the brief, "leaves the everyday identity")

The choices: console-only, a second identity, or two-person. My view is all three, in that order, each for a different kind of change.

1. **Now (v3.1): a second identity.** roles-admin trusts AdminClientId and AdminSub. AdminSub should be a second Google account kept for this alone, with a hardware security key as its only second factor, signed in only on the roles-admin origin. The owner's everyday sign-in then cannot reach roles-admin at all, which is what Dinis asked for. Cost: one more account to keep safe.
2. **Once roles are stable: split propose from apply.** IAM can enforce this, because creating a change set and executing it are separate actions. Make two roles:
   - roles-propose: CreateChangeSet and DescribeChangeSet only, held by the owner's everyday identity;
   - roles-apply: DescribeChangeSet and ExecuteChangeSet only, held by the second identity.

   For one owner, that is two sign-ins and two devices. When a second person exists, roles-apply moves to them and it becomes a real two-person rule. Neither identity alone can change a role.
3. **Always: console-only for the foundation.** Trust, boundaries, cfn-roles and the roles themselves stay as v3.1 has them. I do not recommend console-only for everyday role changes. It pushes the owner into broad console sessions, usually as an admin user or root, which is a worse place to be than a narrow, bounded roles-apply.

With (2) in place, the graph's "escalation paths" view should show no path from the everyday identity to any grant edge. That is the test for item 4 of the brief.

## For the behaviour format (item 2), when it lands

I will check that:
- every demand fits inside its role and boundary (iam.aws.a's check);
- any demand that matches an escalation-catalogue entry is marked and shown apart, never inside a mixed step;
- a step's duration never exceeds its role level's ceiling (900 s for change);
- a behaviour granted to another principal ("this agent may read billing data for a day") is never wider than the owner's own behaviour of the same name.
