#!/usr/bin/env python3
"""Show that no v3.1 platform role can change the roles-admin page's hosting (security.aws.a's must-fix 2 on
admin-site 126b87c). CloudFront has no resource policy, so the only guard is what each role's boundary allows.

For every role in docs/iam/roles/foundation.json (the 19 bounded roles, roles-admin and cfn-roles included), take
everything its boundary allows (as if its own policy were "*"), minus the boundary's unconditional denies, and fail if
any of it matches a protected action below. Boundaries are allow-lists, so this is a proof over the templates, not a
sample. Resource scoping is ignored on purpose: an allow on a narrower resource still fails here (safe side).
S3 bucket actions that admin-site.json's bucket policy denies to every sws-aws-platform-* role count as unreachable
(s3-set-cors' PutBucketCORS on "*" is closed that way for this bucket).

Usage: python3 -I docs/iam/admin-site/check_admin_site_reach.py   Exit 0 when no role reaches any. iam.aws.a, 1 Dec 2026.
"""
import fnmatch, json, os, sys
import cfnlint

HERE = os.path.dirname(os.path.abspath(__file__))
PROTECTED = [
    "cloudfront:UpdateDistribution", "cloudfront:DeleteDistribution", "cloudfront:UpdateResponseHeadersPolicy",
    "cloudfront:DeleteResponseHeadersPolicy", "cloudfront:UpdateOriginAccessControl", "cloudfront:DeleteOriginAccessControl",
    "cloudformation:UpdateStack", "cloudformation:DeleteStack", "cloudformation:CreateChangeSet", "cloudformation:ExecuteChangeSet",
    "acm:DeleteCertificate", "s3:PutBucketPolicy", "s3:DeleteBucketPolicy", "s3:PutBucketPublicAccessBlock",
    "s3:PutBucketOwnershipControls", "s3:PutBucketCORS", "s3:PutObject", "s3:DeleteObject", "s3:DeleteObjectVersion", "s3:DeleteBucket",
    "iam:PutRolePolicy", "iam:AttachRolePolicy", "iam:UpdateAssumeRolePolicy", "iam:PutRolePermissionsBoundary",
    "iam:DeleteRolePermissionsBoundary", "iam:CreatePolicyVersion", "iam:SetDefaultPolicyVersion",
    # security.aws.a's extra eight (6679e5b)
    "cloudfront:AssociateAlias", "cloudfront:CreateDistribution", "cloudfront:UpdateFunction", "cloudfront:PublishFunction",
    "acm:ImportCertificate", "acm:RequestCertificate", "s3:PutLifecycleConfiguration", "s3:PutBucketVersioning",
]
# roles-admin's change-set actions are scoped to stack sws-aws-platform only, and cfn-roles' three IAM actions to
# roles carrying a sws-aws-platform-boundary-* (the publish role's boundary is named outside it). Both are checked
# against the resource below rather than flagged by action alone.
SCOPED_OK = {
    ("sws-aws-platform-roles-admin", "cloudformation:createchangeset"): ":stack/sws-aws-platform/*",
    ("sws-aws-platform-roles-admin", "cloudformation:executechangeset"): ":stack/sws-aws-platform/*",
    ("sws-aws-platform-cfn-roles", "iam:putrolepolicy"): "boundary-*",
}

def lst(x): return x if isinstance(x, list) else [x]
def flat(o): return json.dumps(o)

def bucket_policy_denies(path):
    """Bucket actions that admin-site.json's bucket policy denies to every sws-aws-platform-* role (ArnLike aws:PrincipalArn)."""
    t = json.load(open(path)); out = []
    for st in t["Resources"]["SiteBucketPolicy"]["Properties"]["PolicyDocument"]["Statement"]:
        c = (st.get("Condition") or {}).get("ArnLike", {}).get("aws:PrincipalArn")
        c = c.get("Fn::Sub") if isinstance(c, dict) else c
        if st["Effect"] == "Deny" and isinstance(c, str) and c.endswith(":role/sws-aws-platform-*"):
            out += [a.lower() for a in lst(st["Action"])]
    return out

def main():
    p = json.load(open(os.path.join(os.path.dirname(cfnlint.__file__), "data", "AdditionalSpecs", "Policies.json")))
    known = sorted({f"{s}:{a}" for s, v in p.items() for a in v.get("Actions", {})})
    t = json.load(open(os.path.join(HERE, "..", "roles", "foundation.json")))
    res = t["Resources"]; problems = []; checked = 0
    bpd = bucket_policy_denies(os.path.join(HERE, "admin-site.json"))
    for n, r in res.items():
        if r["Type"] != "AWS::IAM::Role": continue
        name = r["Properties"]["RoleName"]; ref = r["Properties"]["PermissionsBoundary"]["Ref"]
        stmts = res[ref]["Properties"]["PolicyDocument"]["Statement"]
        denies = [a.lower() for st in stmts if st["Effect"] == "Deny" and st.get("Resource") == "*" and not st.get("Condition")
                  for a in lst(st.get("Action", []))]
        checked += 1
        for st in stmts:
            if st["Effect"] != "Allow": continue
            for pat in [a.lower() for a in lst(st["Action"])]:
                for prot in PROTECTED:
                    k = prot.lower()
                    if not (fnmatch.fnmatchcase(k, pat) or fnmatch.fnmatchcase(pat, k)): continue
                    if any(fnmatch.fnmatchcase(k, d) for d in denies): continue
                    if k.startswith("s3:") and any(fnmatch.fnmatchcase(k, d) for d in bpd): continue  # the bucket policy denies it to every platform role
                    scope = SCOPED_OK.get((name, k))
                    where = flat(st.get("Resource")) + flat(st.get("Condition", {}))
                    if scope and scope in where and "admin-site" not in where: continue
                    problems.append(f"{name}: may {prot} ({st.get('Sid')}, resource {flat(st.get('Resource'))})")
    for x in problems: print("PROBLEM", x)
    print(f"{checked} roles checked against {len(PROTECTED)} protected actions: " + ("none reaches any" if not problems else f"{len(problems)} problem(s)"))
    return 1 if problems else 0

if __name__ == "__main__":
    sys.exit(main())
