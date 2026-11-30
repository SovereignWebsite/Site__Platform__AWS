#!/usr/bin/env python3
"""The page gate before every sws-aws-platform-admin CreateChangeSet (P-IAM-004; security.aws.a's must-fix 1).
Reference implementation for aws.c to port to the page and test against. No AWS call.

Refuses the candidate template (the exact one the plan would send) when:
  1. any resource type is not AWS::IAM::Role, AWS::IAM::ManagedPolicy or AWS::IAM::RolePolicy, or there is a Transform;
  2. any role or managed policy name is not one the catalogue names (roles, boundaries, lockdown packs);
  3. sws-aws-platform-admin's own role, boundary or policy differs from the reviewed template-v1.json;
  4. check_boundary_v3.py finds any problem: an everyday boundary that grants an IAM write, a trust other than
     accounts.google.com with the stack's own client and sub parameters, a policy beyond its boundary, and so on.

Usage: python3 -I docs/iam/roles/gate_admin_plan.py CANDIDATE.json   Exit 0: may go to Approve. Written by iam.aws.a.
"""
import json, os, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
TYPES = {"AWS::IAM::Role", "AWS::IAM::ManagedPolicy", "AWS::IAM::RolePolicy"}
ADMIN_PARTS = ("Admin", "AdminBoundary", "AdminPolicy")

def main(path):
    cand = json.load(open(path)); ref = json.load(open(os.path.join(HERE, "template-v1.json")))
    cat = json.load(open(os.path.join(HERE, "catalogue.json")))
    names = {r["role_name"] for r in cat["roles"] if r.get("role_name")} | {r["boundary"] for r in cat["roles"] if r.get("boundary")} \
          | {p["policy_name"] for p in cat.get("lockdown_packs", [])}
    problems = []
    if "Transform" in cand: problems.append("the template has a Transform")
    for n, r in cand.get("Resources", {}).items():
        if r.get("Type") not in TYPES: problems.append(f"{n}: type {r.get('Type')} is not allowed in an admin plan")
        props = r.get("Properties", {})
        name = props.get("RoleName") if r.get("Type") == "AWS::IAM::Role" else props.get("ManagedPolicyName") if r.get("Type") == "AWS::IAM::ManagedPolicy" else None
        if name is not None and name not in names: problems.append(f"{n}: {name} is not a name in the catalogue")
    for part in ADMIN_PARTS:
        if cand.get("Resources", {}).get(part) != ref["Resources"].get(part):
            problems.append(f"{part}: sws-aws-platform-admin's own role, boundary or policy differs from the reviewed template-v1.json")
    if not problems:
        o = subprocess.run([sys.executable, "-I", os.path.join(HERE, "..", "check_boundary_v3.py"), path, os.path.join(HERE, "catalogue.json")],
                           capture_output=True, text=True)
        problems += [l[8:] for l in o.stdout.splitlines() if l.startswith("PROBLEM ")]
        if o.returncode and not problems: problems.append("check_boundary_v3.py failed: " + (o.stderr.strip()[-200:] or "see its output"))
    for p in problems: print("REFUSED", p)
    print("may go to Approve" if not problems else f"refused ({len(problems)})")
    return 1 if problems else 0

if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
