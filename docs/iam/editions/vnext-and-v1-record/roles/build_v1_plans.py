#!/usr/bin/env python3
"""Build P1 and P2 of P-IAM-004 (web-only v1) from the live v2.2 template, and check each against the one-sitting
rules (security.aws.a). P3's template is template-v1.json itself. No AWS call.

  P1 "bootstrap": v2.2 with ONLY sws-aws-platform-change's self-update policy grown by two statements: CreateRole
     (only with a sws-aws-platform-boundary-* boundary) and the platform-policy actions, both via CloudFormation, on
     the platform's names. This is R-029's own path, used once, accepted by the owner for v1. No DeleteRole.
  P2 "v1": template-v1.json plus v2.2's two roles exactly as P1 leaves them (CloudFormation runs as
     sws-aws-platform-change, so P2 must not delete it).
  P3 "retire v2.2": template-v1.json, run as sws-aws-platform-admin (gate_admin_plan.py applies).

Checks: P1 differs from v2.2 only in PlatformChange's Policies; P2 minus the two old roles (and their outputs and the
GoogleSub parameter) equals template-v1.json.

Usage: python3 -I docs/iam/roles/build_v1_plans.py V22_BOOTSTRAP.yaml   (writes v1-plans/p1.json and p2.json)
Written by iam.aws.a, 30 Nov 2026.
"""
import copy, json, os, sys
from cfnlint.decode import decode

HERE = os.path.dirname(os.path.abspath(__file__))
A = "${AWS::AccountId}"
CV = {"ForAnyValue:StringEquals": {"aws:CalledVia": "cloudformation.amazonaws.com"}}
P1_STATEMENTS = [
    {"Sid": "V1BootstrapCreateBoundedRoles", "Effect": "Allow", "Action": ["iam:CreateRole"],
     "Resource": {"Fn::Sub": f"arn:aws:iam::{A}:role/sws-aws-platform-*"},
     "Condition": {**CV, "ArnLike": {"iam:PermissionsBoundary": {"Fn::Sub": f"arn:aws:iam::{A}:policy/sws-aws-platform-boundary-*"}}}},
    {"Sid": "V1BootstrapPlatformPolicies", "Effect": "Allow",
     "Action": ["iam:CreatePolicy", "iam:CreatePolicyVersion", "iam:DeletePolicyVersion", "iam:DeletePolicy", "iam:GetPolicy",
                "iam:ListPolicyVersions", "iam:ListEntitiesForPolicy"],
     "Resource": {"Fn::Sub": f"arn:aws:iam::{A}:policy/sws-aws-platform-*"}, "Condition": CV},
]
OLD = ("PlatformRead", "PlatformChange")

def plain(o):  # cfn-lint's decoded nodes to plain JSON values
    return json.loads(json.dumps(o, default=str))

def main(v22_path):
    t, m = decode(v22_path)
    if t is None: sys.exit(f"cannot read {v22_path}: {m}")
    v22 = plain(t); v1 = json.load(open(os.path.join(HERE, "template-v1.json")))
    p1 = copy.deepcopy(v22)
    pols = p1["Resources"]["PlatformChange"]["Properties"]["Policies"]
    su = next(p for p in pols if p["PolicyName"] == "self-update")
    su["PolicyDocument"]["Statement"] += P1_STATEMENTS
    p1["Description"] = "SovereignWebsite AWS platform v2.3, P-IAM-004 plan 1 of 3 (bootstrap): v2.2 with only the change role's self-update policy grown to create bounded platform roles and platform policies, via CloudFormation. R-029's own path, used once; plans 2 and 3 follow in the same sitting."
    # Check P1: only PlatformChange's Policies (and the Description) differ from v2.2.
    a, b = copy.deepcopy(v22), copy.deepcopy(p1)
    for x in (a, b):
        x["Resources"]["PlatformChange"]["Properties"].pop("Policies"); x.pop("Description")
    problems = [] if a == b else ["P1 differs from v2.2 beyond the change role's policy"]
    p2 = copy.deepcopy(v1)
    p2["Description"] = "SovereignWebsite AWS platform v1, P-IAM-004 plan 2 of 3: template-v1 plus v2.2's two roles as plan 1 left them (CloudFormation runs as sws-aws-platform-change, so they stay until plan 3)."
    p2["Parameters"]["GoogleSub"] = v22["Parameters"]["GoogleSub"]
    for n in OLD: p2["Resources"][n] = copy.deepcopy(p1["Resources"][n])
    for k, v in v22.get("Outputs", {}).items(): p2["Outputs"][k] = v
    # Check P2: minus the old roles, their outputs and GoogleSub, it is template-v1.
    c = copy.deepcopy(p2)
    for n in OLD: c["Resources"].pop(n)
    for k in v22.get("Outputs", {}): c["Outputs"].pop(k)
    c["Parameters"].pop("GoogleSub"); c["Description"] = v1["Description"]
    if c != v1: problems.append("P2 is not template-v1 plus the two old roles")
    out = os.path.join(HERE, "v1-plans"); os.makedirs(out, exist_ok=True)
    for name, doc in (("p1.json", p1), ("p2.json", p2)):
        with open(os.path.join(out, name), "w") as fh: json.dump(doc, fh, indent=1); fh.write("\n")
    for p in problems: print("PROBLEM", p)
    print("P1, P2 written to v1-plans/; P3 is template-v1.json" if not problems else f"{len(problems)} problem(s)")
    return 1 if problems else 0

if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
