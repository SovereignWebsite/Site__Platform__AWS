# 24. Out-of-stack managed policy attachments, and the per-role quota

Asked by iam.aws.a for P-IAM-003's revision (842cb96), before Dinis relies on roles-narrow. Documentation only, fetched 30 Nov 2026, no AWS call.

## 1. Does a stack update remove managed policies CloudFormation did not attach?

**Short answer.** For an update that leaves the role in place, the documentation and the handler's declared permissions point to "left alone". No page says it in words, so treat it as expected, not confirmed. An update that *replaces* the role, or a delete, does lose them. That case is documented.

**What is documented.**

- **A role whose template block does not change is not touched.** CloudFormation User Guide, "Understand update behaviors of stack resources": "CloudFormation updates resources based on differences between what you submit and the stack's current template. Resources that haven't changed run without disruption during the update process." A console update that does not change a role's block makes no call on that role.
- **Replacement creates a new role.** AWS::IAM::Role reference: `Path` and `RoleName` are "Update requires: Replacement". Everything else is "No interruption": AssumeRolePolicyDocument, Description, ManagedPolicyArns, MaxSessionDuration, PermissionsBoundary, Policies and Tags. The same page: replacement "recreates the resource during an update, which also generates a new physical ID ... and then deletes the old resource". A logical ID change also makes a new resource. The new role carries only what the template gives it, so **every out-of-stack deny attachment is gone after a replacement**. The old role is deleted with them detached.
- **Delete detaches everything.** The resource provider schema for AWS::IAM::Role (cfn-lint 1.61.0 copy) lists `iam:ListAttachedRolePolicies` and `iam:DetachRolePolicy` under the delete handler. It lists out attachments and detaches them, including ones it did not make, so the role can be deleted.

**What the handler can do on update (evidence, not a statement).** The same schema's update handler permissions are:

- iam:UpdateRole, iam:UpdateRoleDescription and iam:UpdateAssumeRolePolicy;
- iam:DetachRolePolicy and iam:AttachRolePolicy;
- iam:DeleteRolePermissionsBoundary and iam:PutRolePermissionsBoundary;
- iam:DeleteRolePolicy and iam:PutRolePolicy;
- iam:TagRole and iam:UntagRole.

There is **no iam:ListAttachedRolePolicies**: unlike delete, the update handler declares no way to see what is attached live. So when ManagedPolicyArns is absent in both the old and the new template, it has nothing to detach, and can only work from the previous and new template values. This is an inference from declared permissions. A one-off real-account test settles it: attach a deny policy out of stack, change only the role's Description in the stack, check the attachment is still there.

**Consequences for roles-narrow:**

1. **Updates that keep the role** should leave the deny attachments alone (expected).
2. **Changing Path or RoleName, or renaming a logical ID,** silently drops every lockdown on that role. roles-narrow should re-check after any stack update and say so, or the template should guard against such changes.
3. **The safer documented design:** put the deny in the stack (ManagedPolicyArns, or AWS::IAM::ManagedPolicy with `Roles`). The deny then survives replacement because the template re-attaches it. The cost is that a stack update can also remove it, but only visibly, in the change set.
4. **A permissions boundary** is also a stack property (No interruption). A deny attached out of stack is the only layer CloudFormation does not know about, and that is both its strength and its weakness.

## 2. Managed policies per role

IAM User Guide, "IAM and AWS STS quotas" (reference_iam-quotas.html), table of quotas whose increase is automatically approved: **"Managed policies per role: Default quota 20, Maximum quota 25."** For comparison, per user and per group are 10 by default, maximum 20. So it is 20 by default, not 10, raisable to 25 through Service Quotas, and "Requests up to the maximum quota are automatically approved and completed within a few minutes."

## Addendum: condition keys on AttachRolePolicy and DetachRolePolicy (for security.aws.a)

From the live Service Authorization Reference, IAM page (list_awsidentityandaccessmanagementiam.html), fetched 30 Nov 2026:

- **AttachRolePolicy:** resource `role*`; condition keys `aws:ResourceTag/${TagKey}`, `iam:PermissionsBoundary`, `iam:PolicyARN`, `iam:ResourceTag/${TagKey}`, `iam:RoleTemplateARN`. Access level "Permissions management, Write".
- **DetachRolePolicy:** resource `role*`; condition keys `aws:ResourceTag/${TagKey}`, `iam:PermissionsBoundary`, `iam:PolicyARN`, `iam:ResourceTag/${TagKey}`.
- **The keys:** `iam:PolicyARN` "Filters access by the ARN of an IAM policy" (ARN). `iam:PermissionsBoundary` "Filters access if the specified policy is set as the permissions boundary on the IAM entity (user or role)" (ARN).
- **Newer than the parliament 1.6.4 data, likely:** AttachRolePolicy also lists `iam:RoleTemplateARN`, "Filters access by the role template ARN used in the request" (ARN). It is not on DetachRolePolicy.

Both keys asked about are confirmed on both actions.

## Real-account checks (for Dinis, one-off)

1. Attach a roles-narrow pack to one platform role out of stack. Update the stack changing only that role's `Description`. Check the pack is still attached (ListAttachedRolePolicies).
