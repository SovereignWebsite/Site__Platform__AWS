# 23. CloudTrail names for the catalogue's actions

Asked by cloudtrail.aws.a for the behaviour policies brief, part 3: check docs/cloudtrail/behaviour/action-events.json (work/cloudtrail.aws.a a472f4e) against AWS's pages. Documentation only, no AWS call, fetched 30 Nov 2026. A verdict for each of the 69 entries, with its source and any fix, is in `2026-11-30__23-action-events-checks.json`, keyed like the source file, so it can be merged into the `check` fields.

## The seven points

1. **CloudWatch Logs.** The CloudWatch Logs page "Logging Amazon CloudWatch Logs API calls" lists both FilterLogEvents and DescribeLogGroups under "CloudWatch Logs supports logging the following actions as events in CloudTrail log files". So both are logged.
   - The page does not say management or data.
   - CloudTrail's data event table names only AWS::Logs::LogGroupAuthorization and AWS::Logs::ScheduledQuery for Logs.
   - DescribeLogGroups: logged. FilterLogEvents: logged, category to be read off one real record (`managementEvent`, `eventCategory`).
2. **CloudFront: no suffix.** The CloudFront page: "Amazon CloudFront logs all CloudFront control plane operations as management events". Its current example has `"eventName": "UpdateDistribution"`, unsuffixed. All five names as in the file. Match by prefix in case older records carry a version suffix.
3. **Lambda.** From the Lambda page, "Lambda management events":
   - **Confirmed:** PublishVersion20150331, UpdateAlias20150331, UpdateFunctionCode20150331v2 and UpdateFunctionConfiguration20150331v2.
   - **Conflicting:** GetFunctionConfiguration and ListFunctions. The list "specifies when the event name differs" and gives these two with no suffix. But the same note says "the GetFunction action appears as GetFunction20150331v2", while the list shows GetFunction plain. So match both of these by prefix.
   - **Invoke:** the data API for AWS::Lambda::Function, not logged by default. Confirmed.
4. **S3.** From the S3 page, "Amazon S3 CloudTrail events":
   - **GetBucketLifecycle**, not GetBucketLifecycleConfiguration. The page: "PutBucketLifecycleConfiguration is PutBucketLifecycle".
   - **Correction:** the accelerate read is **GetAccelerateConfiguration**, not GetBucketAccelerateConfiguration.
   - GetBucketEncryption, GetBucketReplication, ListBuckets and PutBucketCors are confirmed. All 14 names in the GetBucket* entry are on the bucket-level list.
   - The ListBucket...Configurations names (analytics, inventory, metrics, intelligent tiering) are not on S3's list.
   - **HeadBucket** is on both the bucket-level list and the AWS::S3::Object data API list, with the note "The HeadBucket API is supported as an Amazon S3 data event in CloudTrail." Treat it as possible in either category until a record shows which.
   - **ListTagsForResource** is not on S3's page. It is an S3 Control operation (botocore s3control, `GET /v20180820/tags/{resourceArn}`), and it now covers general purpose buckets as well as Storage Lens groups and Access Grants. Its eventSource is not documented.
5. **budgets:ViewBudget.** Service Authorization Reference, Budgets, "API operations" table. ViewBudget authorises DescribeBudget, DescribeBudgets, DescribeBudgetPerformanceHistory, DescribeBudgetNotificationsForAccount, DescribeNotificationsForBudget and DescribeSubscribersForNotification.
   - The entry has three of the six.
   - Every one of those rows also lists `aws-portal:ViewBilling`, and the Billing permissions reference says "To allow users to view budgets, you must also allow ViewBilling." This is for iam.aws.a.
   - eventSource `budgets.amazonaws.com`, per the EventBridge events reference (Budgets via CloudTrail). No Budgets page states category or region.
6. **cloudtrail:LookupEvents.** I found no page that says LookupEvents is itself logged. It is expected as a read-only management event like other calls, but that is unconfirmed. One look in Event history settles it.
7. **Source identity on AssumeRoleWithWebIdentity: yes, but only through the token.** IAM User Guide, "Monitor and control actions taken with assumed roles", "Using source identity with AssumeRoleWithWebIdentity":
   - "To pass source identity from OpenID Connect (OIDC), you must include the source identity in the JSON Web Token (JWT). Include source identity in the https://aws.amazon.com/source_identity namespace in the token".
   - The role's trust policy must allow `sts:SetSourceIdentity`.
   - There is no request parameter. The IdP has to put that claim in the token, and a Google ID token or GitHub's OIDC token carries only its own claims. So for our two IdPs, I read this as no source identity in practice.

## Other entries

- IAM and STS: "All IAM and AWS STS actions are logged by CloudTrail". All IAM entries confirmed.
- CloudFormation: "All CloudFormation actions are logged by CloudTrail". All cloudformation.amazonaws.com entries confirmed.
- Route 53: "All Route 53 actions are logged by CloudTrail". All Route 53 entries confirmed.
- Cost Explorer is logged. AWS's own example spells the event name **`GetCostandUsage`** (lower-case "and"), eventSource ce.amazonaws.com, awsRegion us-east-1, so match case-insensitively.
- Cloud Control API entries (GetResource, GetResourceRequestStatus, ListResources, UpdateResource): not checked. I could not reach Cloud Control's CloudTrail page.
- iam:PassRole: agree, not an event.

## Real-account checks (for Dinis, one-off, when convenient)

1. Event history: is a `LookupEvents` call itself recorded, and as what category?
2. Event history: `FilterLogEvents`, management or data (`managementEvent`, `eventCategory`)?
3. Event history: the eventSource of S3 Control `ListTagsForResource` on a general purpose bucket.
4. Event history: the exact case of the Cost Explorer name (`GetCostandUsage` or `GetCostAndUsage`), and HeadBucket's category.
5. For iam.aws.a (read-billing): a `DescribeBudgets` call from a role that has `budgets:ViewBudget` but not `aws-portal:ViewBilling`. Allowed or AccessDenied? If refused, `aws-portal:ViewBilling` goes into the role, its boundary and read-bill's demand together.

## Addendum: Cloud Control API

Cloud Control API User Guide, "Security" (security.html): "When activity occurs in Cloud Control API and is recorded in AWS CloudTrail, the event source is listed as cloudcontrolapi.amazonaws.com." For logging it points to the CloudFormation CloudTrail page, which says all CloudFormation actions are logged. The EventBridge events reference for Cloud Control has the same eventSource. No page lists the event names, so GetResource, GetResourceRequestStatus, ListResources and UpdateResource (the API operation names) stay expected, not confirmed. The JSON is updated for the four entries.

## Addendum: iam:AttachRolePolicy and iam:DetachRolePolicy (for roles-narrow)

- **Logged.** IAM User Guide, cloudtrail-integration.html: "All IAM and AWS STS actions are logged by CloudTrail". eventSource iam.amazonaws.com, awsRegion us-east-1 in the page's examples.
- **Names and fields, from an AWS-written rule.** No AWS page shows a full record for these two calls. The closest is in the AMS Accelerate User Guide, "Using Amazon EventBridge Managed Rules in AMS" (how-event-router-works.html). Its rule AmsAccessRolesRule matches `"source": ["aws.iam"]` and `"detail-type": ["AWS API Call via CloudTrail"]`, with `"eventName"` including `"AttachRolePolicy"` and `"DetachRolePolicy"`. Under `"requestParameters"` it matches `"roleName"` (role names) or `"policyArn"` (policy ARNs). AWS's own rule therefore relies on those event names and on `requestParameters.roleName` and `requestParameters.policyArn`.
- **Matches the API.** IAM API reference, AttachRolePolicy: request parameters `PolicyArn` and `RoleName`, the role's friendly name, not its ARN.
- **Verdict.** Names confirmed, and fields confirmed by AWS's own use, not by a sample record. Note that `roleName` is the bare name, so match it against the name, not the role ARN.
