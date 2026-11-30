# Review: the change role can still make itself account admin, through a change set (R-029)

security.aws.a, 30 November 2026, 15:58 UTC. Asked by cl-1.maestro, relaying a.conductor.aws. This is a static read of site/cloudformation/bootstrap.yaml on dev (4d355ca, template v2.2, da0a2a9). I made no AWS request, and I do not know which template version is live in any account.

## Verdict

**Confirmed. Rated High** (Critical impact, behind one gate that IAM does not enforce). This is R-001 again, by the route v2.1 left open.

## The path

1. sws-aws-platform-change has cloudformation:CreateChangeSet and ExecuteChangeSet on stack sws-aws-platform/* (Sid ThisStackOnly). The stack has no service role, so CloudFormation acts with the caller's own credentials.
2. Sid ThePlatformRolesThroughCloudFormationOnly grants iam:PutRolePolicy, DeleteRolePolicy and UpdateAssumeRolePolicy on role/sws-aws-platform-*, which includes the change role itself, when aws:CalledVia is cloudformation.amazonaws.com. That condition holds for every change set this role runs.
3. So a change set whose template adds an inline policy (Action "*", Resource "*") to PlatformChange is applied by CloudFormation with the role's own rights. The role becomes account admin. R-001 limited only AttachRolePolicy (managed policies), not PutRolePolicy (inline ones).
4. The same route reaches persistence. UpdateAssumeRolePolicy on the change role can add a second principal to its trust, such as another Google sub or another AWS account. That outlives the one-hour session and the owner's sign-out.

"Owner-approved" is the site's UI, not an IAM control. Whoever holds a change-role session can create and run a change set with no further check: a compromised or mistaken site build, an injected script, a leaked session, or an owner who approves a change set whose Policies diff they cannot read. In each case the account is lost in one step.

## Also found

- **Sid TheDnsRoleTrustPolicy** grants iam:UpdateAssumeRolePolicy on role/sovereignwebsite-factory-dns directly, with no CalledVia. The change role can therefore let any principal assume that role. I have not read that role's permissions. Whatever they are, they are open to whoever the change role chooses. This trust edit should be console-only, or gated in the same way.
- **What is already right:** no CreateRole, PassRole, PutRolePermissionsBoundary or DeleteRolePermissionsBoundary, and no iam:CreatePolicyVersion. A boundary set outside the site therefore cannot be removed or edited by this role. If a later template left the boundary out, CloudFormation would try DeleteRolePermissionsBoundary, which is refused, so the update fails closed.
- The Cloud Control grant (cloudformation:UpdateResource on "*") does not reach the roles, because those calls carry CalledVia cloudcontrolapi, not cloudformation. It is wide for S3 and is listed here only to be included in the v3 redesign.

## Until v3 lands (for Dinis)

1. **Hold every change set on sws-aws-platform** whose template differs from the reviewed v2.2 in Policies, AssumeRolePolicyDocument, ManagedPolicyArns or PermissionsBoundary of either role, unless security has reviewed that exact template text. Others (for example DNS records, which are not in this stack) are unaffected.
2. If any change set was run since v2 went live, compare the live roles with the template (console: IAM, both roles, Permissions and Trust relationships). This is a read-only check. Look for an inline policy or a trust principal that the template does not have.
3. Prefer an early, small v2.3 that drops iam:UpdateAssumeRolePolicy from both Sids. Trust changes then become console-only, which they should be, since the client id and sub almost never change.

## On the proposed v3 (iam.aws.a designs it; I will review the text)

I agree with the shape: a permissions boundary set once outside the site, no IAM writes in everyday roles, a separate roles-admin behind its own OAuth client, and small roles. Conditions for my review:

1. **The boundary is a customer-managed policy created at bootstrap in the console.** No sws-aws-platform-* role may hold iam:CreatePolicyVersion, SetDefaultPolicyVersion, DeletePolicy or DeletePolicyVersion on it, nor Put/DeleteRolePermissionsBoundary on any role.
2. **The boundary denies, whatever an inline policy says:** iam:UpdateAssumeRolePolicy, iam:PassRole and iam:Create* (roles, users, access keys, login profiles, policies); sts:AssumeRole into roles outside the platform set; organizations:* and account:*; and any change to the boundary itself. Every sws-aws-platform-* role carries it, roles-admin included.
3. **roles-admin can never exceed the boundary.** It is the role the site would use to change the others, so the boundary is what bounds it. Its own OAuth client limits who reaches it, not what it can do.
4. **Session policies per plan are defence in depth only.** The site writes them, so they do not protect against a compromised site. The boundary and the role policies are the control.
5. **Tests:** cfn-lint and a policy-simulator style check in CI (static, no AWS call) showing that an inline "*" policy on any platform role yields nothing beyond the boundary.
6. The DNS role's trust is moved out of the site, or roles-admin holds it under the boundary.
