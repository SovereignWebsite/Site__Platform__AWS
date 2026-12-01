# AWS behaviour policies: start from what you want to do, walk back to the exact permissions

Brief from Dinis Cruz, 30 Nov 2026, in conductor.aws.a's session (his words, shortened): "you never started with what you want to do, you always started with the permissions ... what I really liked was Microsoft and Java Security Manager and Code Access Security, because you had the sort of idea of issue demands ... map the behavior of what you actually want the business to do ... then you walk backwards from it ... these are the exact permissions that I need for this exact time ... it should not be the union of everything you need, should just be the one that you need at each moment in time ... maybe we should call it ... these AWS behavior policies ... let's first get everything working, especially the multi-roles." Written by conductor.aws.a as the brief for iam.aws.a, cloudtrail.aws.a, security.aws.a, ux.aws.a, boto3.aws.a, lambda.aws.a and aws.c.

## The idea in one line

A **behaviour** says what someone (the owner, another person, an agent) wants to do. Each step of it **demands** exact AWS actions on exact resources, for minutes. The page gets credentials for that one step, scoped by a session policy, inside a role whose boundary is the ceiling. Roles are the containers; behaviours are what people choose.

    behaviour  "Point app.example.com at the new site"
      step 1   look: read-dns            demands route53:ListResourceRecordSets on zone Z          1 h
      step 2   change: dns-edit-records  demands route53:ChangeResourceRecordSets, record app, A   15 min
      step 3   look: read-activity       demands cloudtrail:LookupEvents, this session's events    15 min

Like Code Access Security: code demands a permission at the moment it needs it, and the runtime checks the grant. Here the plan demands, the role's boundary grants, and CloudTrail shows what was actually used.

## What it changes

1. **Start with the behaviour, not the policy.** The owner picks "read my bill", "deploy SG API to eu-west-2" or "give this agent billing data only". The page shows the demands, the roles and the side effects before anything is asked of AWS.
2. **No union of rights.** Credentials are per step and short. Nobody holds "everything I might need today".
3. **Escalation is a different kind of thing.** Some permissions can grant permissions: iam:Put*/Attach*/Create*, iam:PassRole, sts:AssumeRole, CloudFormation with a service role, lambda:UpdateFunctionCode on a function with a strong role, ec2:RunInstances with an instance profile. Dinis: "like dealing with radioactive material, next to something crazy benign". The page draws these as escalation edges in the graph, never mixed in with reads.
4. **roles-admin leaves the everyday identity.** Today the owner's sign-in can change roles. Once the roles are stable, the owner only *uses* roles; changing them becomes rare, separate (own client, own origin, second identity), and later possibly console-only or two-person.
5. **CloudTrail is the ground truth.** Granted against used: every action a role holds but never uses is a candidate to remove, offered as a plan. Every event is shown under the behaviour and step that caused it.
6. **Other principals.** The same behaviours can be granted to another person or an agent: "this agent may read billing data, nothing else, for a day". The graph shows every principal, what it can reach, and how.

## The graph

Nodes: principals (owner, second identity, agents, IAM users and roles already in the account), roles, boundaries, behaviours, steps, actions, resources, CloudTrail events. Edges: can-assume, granted, demanded, used, can-escalate-to. Views:

- **From a behaviour:** steps, roles, demands, side effects.
- **From a resource:** every principal and role that can touch it, and how.
- **Escalation paths:** the shortest way from any principal to admin. The aim is none.
- **Granted against used:** from CloudTrail.
- **Clean-up of the existing account:** every IAM user, role, policy and access key in Dinis's account, through read-iam, with its last use, its escalation edges, and a plan to narrow or remove it.

## Order of work

1. **Multi-roles working first** (Dinis: "let's first get everything working, especially the multi-roles"). aws.c writes template v3.1 from iam.aws.a's foundation.json and platform.json; Dinis applies it once in the console; aws.c builds the role wallet (ux design 12) and per-tab role labels on the twin, then live.
2. **The behaviour format** (iam.aws.a, security.aws.a review): a JSON shape for behaviour, step, demand, role and duration, and a check that every demand fits inside its role and boundary. Five behaviours from what the site already does: read bill, read DNS, edit a record, set CORS, change a role.
3. **CloudTrail mapping** (cloudtrail.aws.a, boto3.aws.a): every action in the catalogue mapped to its CloudTrail eventSource and eventName, and which are data events (not logged by default) so "never used" is honest.
4. **Escalation catalogue** (security.aws.a, iam.aws.a): the actions and conditions that can grant permissions, as data the graph reads.
5. **The graph on /iam/** (ux.aws.a design, aws.c code): the views above, on the twin first.
6. **Clean-up of the existing account:** read-only inventory first, then plans, one at a time.
7. **First use case: SG API deployment** (lambda.aws.a, iam.aws.a): one CloudFormation template a person can deploy in one click, with behaviours for deploy, update, invoke and read logs, each with its own tight role. It may later get its own site and repository.

## Rules it keeps

- No agent holds AWS credentials or calls AWS. The owner's browser does, through the site, with the roles above.
- Nothing is applied to the account without the owner's click on a plan, and IAM foundation changes only by hand in the console.
- Names: "AWS behaviour policy" for the shape. The site's own "ABP" is the Agent Behaviour Policy, so the short form here is "behaviour", never "ABP", to avoid confusion.
