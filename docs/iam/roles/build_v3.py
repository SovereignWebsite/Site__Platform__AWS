#!/usr/bin/env python3
"""Build template v3 from docs/iam/roles/catalogue.json and identities.json (P-IAM-003, revised 30 Nov 19:20).

Dinis, 30 Nov: every IAM write that creates, widens or changes trust is done from his AWS console login, never from
the browser. So there is one template, for stack sws-aws-platform, applied by him in the console only:
  - one boundary per browser role (its statements plus the common denies);
  - each browser role, trusted by the identities in identities.json, with its boundary;
  - each role's policy as an AWS::IAM::RolePolicy (the same statements as its boundary);
  - the lockdown packs: deny-only managed policies that roles-narrow may attach, and nothing else may.
No browser role can write a policy, change a trust, pass a role or run a change set.

Usage: python3 -I docs/iam/roles/build_v3.py   (writes template-v3.json beside the catalogue)
Then:  python3 -I docs/iam/check_boundary_v3.py docs/iam/roles/template-v3.json docs/iam/roles/catalogue.json
Written by iam.aws.a, 30 Nov 2026.
"""
import json, os, re

HERE = os.path.dirname(os.path.abspath(__file__))
A = "${AWS::AccountId}"
NARROW = "roles-narrow"

def sub(o):
    """Wrap every string that names a pseudo parameter in Fn::Sub."""
    if isinstance(o, dict): return {k: sub(v) for k, v in o.items()}
    if isinstance(o, list): return [sub(x) for x in o]
    if isinstance(o, str) and "${AWS::" in o: return {"Fn::Sub": o}
    return o

def logical(role_id): return "".join(p.capitalize() for p in re.split(r"[-.]", role_id))

IAM_WRITES = ["iam:Create*", "iam:DeleteRole", "iam:UpdateRole", "iam:UpdateAssumeRolePolicy", "iam:PassRole",
              "iam:PutRolePermissionsBoundary", "iam:DeleteRolePermissionsBoundary", "iam:AttachRolePolicy",
              "iam:DetachRolePolicy", "iam:PutRolePolicy", "iam:DeleteRolePolicy", "iam:DeletePolicy",
              "iam:DeletePolicyVersion", "iam:SetDefaultPolicyVersion", "iam:AddClientIDToOpenIDConnectProvider",
              "iam:UpdateOpenIDConnectProviderThumbprint", "organizations:*", "account:*"]

def denies_for(role_id, pack_arns):
    writes = [a for a in IAM_WRITES if not (role_id == NARROW and a == "iam:AttachRolePolicy")]  # attach-only (security.aws.a)
    out = [
        {"Sid": "NeverWidenOrTrust", "Effect": "Deny", "Action": writes, "Resource": "*"},
        {"Sid": "NeverAssumeRoles", "Effect": "Deny", "Action": "sts:AssumeRole*", "Resource": "*"},
        {"Sid": "NeverChangeSets", "Effect": "Deny", "Resource": "*",
         "Action": ["cloudformation:CreateChangeSet", "cloudformation:ExecuteChangeSet", "cloudformation:CreateStack",
                    "cloudformation:UpdateStack", "cloudformation:DeleteStack"]},
        {"Sid": "NeverTouchRolesNarrow", "Effect": "Deny", "Action": ["iam:AttachRolePolicy", "iam:DetachRolePolicy"],
         "Resource": f"arn:aws:iam::{A}:role/sws-aws-platform-{NARROW}"},
    ]
    if role_id == NARROW:  # its one exception: only the lockdown packs, by exact ARN
        out.append({"Sid": "DenyAnyOtherPolicy", "Effect": "Deny", "Action": ["iam:AttachRolePolicy"],
                    "Resource": "*", "Condition": {"ArnNotEquals": {"iam:PolicyARN": pack_arns}}})
        out.append({"Sid": "NeverWithoutAPolicyArn", "Effect": "Deny", "Action": ["iam:AttachRolePolicy"],
                    "Resource": "*", "Condition": {"Null": {"iam:PolicyARN": "true"}}})
        out.append({"Sid": "OnlyBoundedRoles", "Effect": "Deny", "Action": ["iam:AttachRolePolicy"], "Resource": "*",
                    "Condition": {"StringNotLike": {"iam:PermissionsBoundary": f"arn:aws:iam::{A}:policy/sws-aws-platform-boundary-*"}}})
        out.append({"Sid": "NeverUnboundedRoles", "Effect": "Deny", "Action": ["iam:AttachRolePolicy"], "Resource": "*",
                    "Condition": {"Null": {"iam:PermissionsBoundary": "true"}}})
    return out

def trust(role, idmap):
    by_client = {}
    for i in idmap["identities"]:
        if role["risk"] in i.get("tiers", []) or role["id"] in i.get("roles", []):
            by_client.setdefault(idmap["clients"][i["client"]], []).append({"Ref": i["parameter"]})
    if not by_client: raise SystemExit(f"no identity may sign in as {role['id']}")
    return {"Version": "2012-10-17", "Statement": [{
        "Effect": "Allow", "Principal": {"Federated": "accounts.google.com"}, "Action": "sts:AssumeRoleWithWebIdentity",
        "Condition": {"StringEquals": {"accounts.google.com:aud": {"Ref": client},
                                       "accounts.google.com:sub": subs[0] if len(subs) == 1 else subs}}}
        for client, subs in sorted(by_client.items())]}

def main():
    cat = json.load(open(os.path.join(HERE, "catalogue.json")))
    idmap = json.load(open(os.path.join(HERE, "identities.json")))
    roles = [r for r in cat["roles"] if r["status"] == "v3"]
    packs = cat["lockdown_packs"]
    pack_arns = [f"arn:aws:iam::{A}:policy/{p['policy_name']}" for p in packs]
    pattern = "^[0-9A-Za-z-]+\\.apps\\.googleusercontent\\.com$"
    t = {"AWSTemplateFormatVersion": "2010-09-09",
         "Description": "SovereignWebsite AWS platform v3 DRAFT (generated by docs/iam/roles/build_v3.py from catalogue.json and identities.json; P-IAM-003). Stack sws-aws-platform, applied by the owner in the AWS console only: every browser role with its boundary, trust and policy, and the deny-only lockdown packs. The browser can only use roles and, with roles-narrow, narrow them.",
         "Parameters": {"GoogleClientId": {"Type": "String", "AllowedPattern": pattern, "Description": "The site's OAuth client ID"},
                        **{i["parameter"]: {"Type": "String", "AllowedPattern": "^[0-9]{5,40}$",
                                            "Description": f"Google subject of the '{i['name']}' identity (not a secret): {i['plain']}"}
                           for i in idmap["identities"]}},
         "Resources": {}, "Outputs": {}}
    for p in packs:
        t["Resources"]["Lockdown" + logical(p["id"])] = {"Type": "AWS::IAM::ManagedPolicy", "Properties": {
            "ManagedPolicyName": p["policy_name"], "Description": f"Lockdown pack (deny only): {p['plain']}",
            "PolicyDocument": {"Version": "2012-10-17", "Statement": p["statements"]}}}
    for r in roles:
        L = logical(r["id"])
        t["Resources"][L + "Boundary"] = {"Type": "AWS::IAM::ManagedPolicy", "Properties": {
            "ManagedPolicyName": r["boundary"],
            "Description": f"The most {r['role_name']} may ever do (P-IAM-003): {r['plain']}",
            "PolicyDocument": sub({"Version": "2012-10-17", "Statement": r["statements"] + denies_for(r["id"], pack_arns)})}}
        t["Resources"][L] = {"Type": "AWS::IAM::Role", "Properties": {
            "RoleName": r["role_name"], "PermissionsBoundary": {"Ref": L + "Boundary"}, "Description": r["plain"],
            "MaxSessionDuration": 3600, "AssumeRolePolicyDocument": trust(r, idmap)}}
        t["Resources"][L + "Policy"] = {"Type": "AWS::IAM::RolePolicy", "Properties": {
            "RoleName": {"Ref": L}, "PolicyName": "grant",
            "PolicyDocument": sub({"Version": "2012-10-17", "Statement": r["statements"]})}}
        t["Outputs"][L + "Arn"] = {"Value": {"Fn::GetAtt": [L, "Arn"]}}
    with open(os.path.join(HERE, "template-v3.json"), "w") as fh: json.dump(t, fh, indent=1); fh.write("\n")
    print(f"{len(roles)} roles, {len(packs)} lockdown packs: template-v3.json ({len(t['Resources'])} resources)")

if __name__ == "__main__":
    main()
