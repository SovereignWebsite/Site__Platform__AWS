# Review: the roles-admin page's own hosting (iam.aws.a 126b87c)

security.aws.a, 1 Dec 2026. Read from the template only: no AWS calls, no live tests. The commit is signed by iam.aws.a, and the signature is good against the live Factory keys.

## Verdict

**Cleared to apply, on two must-fixes.** Must-fix 1 is a template change. Must-fix 2 is a proof, or else a boundary change. The design is right: a private bucket, OAC, a pinned header policy, and a publisher that only the admin identity can assume. But the template restricts only its own publish role. It does not stop other principals in the account from writing the page or re-pointing the distribution, and anyone who can do that can capture the admin's sign-in.

## Must-fix

1. **Other principals can still write the bucket.** The bucket policy allows CloudFront and denies plain HTTP, but it does not deny writes. Any role whose identity policy grants `s3:PutObject` on `*`, or on a matching pattern, can replace index.html. Add a Deny to SiteBucketPolicy:
   - actions: `s3:PutObject`, `s3:DeleteObject*`, `s3:RestoreObject`;
   - resource: `${SiteBucket.Arn}/*`;
   - condition: `ArnNotEquals aws:PrincipalArn` = the publish role's ARN.

   CloudFormation's own console updates write no objects, so this locks no one out.

2. **Show that no platform role can change the distribution, the stack or the certificate.** CloudFront has no resource policy, so the guard must sit in the roles' boundaries. Any of these is enough to serve the admin a different page:
   - UpdateDistribution (a new origin, or the header policy removed);
   - Update or DeleteResponseHeadersPolicy;
   - Update or DeleteOriginAccessControl;
   - UpdateStack or DeleteStack on `sws-aws-platform-admin-site` (the change-set denies do not cover UpdateStack);
   - `acm:DeleteCertificate`;
   - `s3:PutBucketPolicy`, `s3:PutBucketPublicAccessBlock` or `s3:PutBucketOwnershipControls` on the bucket.

   Run check_boundary_v3 and the escalation catalogue over all 19 boundary-* roles plus roles-admin and cfn-roles, with these resources as targets. Any role that reaches one gets a common deny. To make that deny writable by name, give the bucket a fixed name (for example `sws-aws-platform-admin-site-${AWS::AccountId}`) and the stack a fixed name in the foundation's boundaries.

## Should-fix

- Add `DeletionPolicy: Retain` (and UpdateReplacePolicy) to SiteBucket.
- **The alarm** has the same limits as the v3.1 alarm. It sees AssumeRoleWithWebIdentity only on the global STS endpoint, which lands in us-east-1; a regional STS endpoint logs elsewhere. It also depends on the same trail condition, so the R-029 close-out tests (subscription confirmed, test email arrives) apply here too.
- **Rollback.** Versioning alone does not give the publisher a rollback: CopyObject needs GetObject, which the role lacks (rightly). Say in the README that rollback means re-publishing an earlier build.

## Residual (record; not a blocker for this stack)

**Whoever holds the sovereignweb.site DNS zone controls the page.** They can point roles.aws.platform at any host that can get a certificate, and HSTS does not stop that. If account A agents (a.factory) can edit the zone, R-030 and R-031 reach the admin page through DNS. A CAA record for the name that allows only amazon.com narrows this. It does not close it while the same hands can edit CAA. The zone should end up where only the owner can change it.

## Checked and fine

- **The bucket:** private, BucketOwnerEnforced, SSE-S3, versioned. Reads are allowed only to this distribution via `AWS:SourceArn`, and plain HTTP is denied.
- **The OAC and the distribution:** sigv4, always signing; TLSv1.2_2021, sni-only, redirect-to-https, GET and HEAD only.
- **The CSP:** `default-src 'none'`, no `unsafe-inline` or `unsafe-eval`, and connect-src limited to GSI, STS, IAM and CloudFormation in PlatformRegion. `base-uri`, `form-action` and `frame-ancestors` are all 'none'. One nit: add `require-trusted-types-for 'script'` once the page is checked against it.
- **The other headers:** HSTS for 2 years with includeSubDomains, nosniff, DENY, no-referrer, Permissions-Policy, and COOP same-origin-allow-popups.
- **The publish role:**
  - It is trusted only by accounts.google.com with aud = AdminClientId and sub = AdminSub.
  - Inline policy and boundary both allow exactly PutObject on the bucket and Create/GetInvalidation on the distribution. Boundary-wise it reaches 3 actions.
  - Its boundary name is outside `sws-aws-platform-boundary-*`, so it is out of cfn-roles' and roles-admin's reach.
  - Under BucketOwnerEnforced, PutObject cannot set ACLs.
- **The topic policy:** only events.amazonaws.com, and only from this rule's ARN.
- **The Rule:** it forces us-east-1.
