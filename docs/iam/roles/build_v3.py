#!/usr/bin/env python3
"""Build template v3 from docs/iam/roles/catalogue.json and identities.json (P-IAM-003, revised 30 Nov 19:20).

Dinis, 30 Nov: every IAM write that creates, widens or changes trust is done from his AWS console login, never from
the browser. So there is one template, for stack sws-aws-platform, applied by him in the console only:
  - one boundary per browser role (its statements plus the common denies);
  - each browser role, trusted by the identities in identities.json, with its boundary;
  - each role's policy as an AWS::IAM::RolePolicy (the same statements as its boundary);
  - the lockdown packs: deny-only managed policies that roles-narrow may attach, and nothing else may.
No browser role can write a policy, change a trust, pass a role or run a change set.

Usage: python3 -I docs/iam/roles/build_v3.py [--web-v1 | --v-next]
  With no switch, writes both: template-v1.json (P-IAM-004, web-only v1: everyday roles plus sws-aws-platform-admin)
  and template-v3.json (P-IAM-003, v-next: everyday roles plus roles-narrow and the lockdown packs).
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
                    "Condition": {"ArnNotLike": {"iam:PermissionsBoundary": f"arn:aws:iam::{A}:policy/sws-aws-platform-boundary-*"}}})
        out.append({"Sid": "NeverUnboundedRoles", "Effect": "Deny", "Action": ["iam:AttachRolePolicy"], "Resource": "*",
                    "Condition": {"Null": {"iam:PermissionsBoundary": "true"}}})
    return out

ADMIN = "admin"
ADMIN_DENIES = [  # P-IAM-004 and security.aws.a's conditions: v1's admin cannot widen itself or reach code
    {"Sid": "NeverItsOwnBoundary", "Effect": "Deny", "Resource": f"arn:aws:iam::{A}:policy/sws-aws-platform-boundary-admin",
     "Action": ["iam:CreatePolicyVersion", "iam:DeletePolicyVersion", "iam:DeletePolicy", "iam:SetDefaultPolicyVersion"]},
    {"Sid": "NeverItself", "Effect": "Deny", "Resource": f"arn:aws:iam::{A}:role/sws-aws-platform-admin",
     "Action": ["iam:PutRolePolicy", "iam:DeleteRolePolicy", "iam:PutRolePermissionsBoundary", "iam:DeleteRolePermissionsBoundary",
                "iam:UpdateAssumeRolePolicy", "iam:DeleteRole", "iam:AttachRolePolicy", "iam:DetachRolePolicy"]},
    {"Sid": "NeverPeopleKeysProvidersOrPassing", "Effect": "Deny", "Resource": "*",
     "Action": ["iam:PassRole", "iam:AttachRolePolicy", "iam:DeleteRolePermissionsBoundary", "iam:SetDefaultPolicyVersion", "iam:CreateServiceLinkedRole",
                "iam:*User*", "iam:*AccessKey*", "iam:*LoginProfile*", "iam:*OpenIDConnectProvider*", "iam:*SAMLProvider*",
                "iam:*Group*", "iam:*InstanceProfile*", "organizations:*", "account:*"]},
    {"Sid": "NeverAssumeRoles", "Effect": "Deny", "Action": "sts:AssumeRole*", "Resource": "*"},
    {"Sid": "OnlyPlatformBoundaries", "Effect": "Deny", "Action": ["iam:CreateRole", "iam:PutRolePermissionsBoundary"], "Resource": "*",
     "Condition": {"ArnNotLike": {"iam:PermissionsBoundary": f"arn:aws:iam::{A}:policy/sws-aws-platform-boundary-*"}}},
    {"Sid": "NeverWithoutABoundary", "Effect": "Deny", "Action": ["iam:CreateRole", "iam:PutRolePermissionsBoundary"], "Resource": "*",
     "Condition": {"Null": {"iam:PermissionsBoundary": "true"}}},
    {"Sid": "NeverCode", "Effect": "Deny", "Action": ["lambda:*", "sns:*", "sqs:*"], "Resource": "*"},
    {"Sid": "OnlyThePlatformStack", "Effect": "Deny", "Action": ["cloudformation:CreateChangeSet", "cloudformation:ExecuteChangeSet"],
     "NotResource": "arn:aws:cloudformation:${AWS::Region}:" + A + ":stack/sws-aws-platform/*"},
    {"Sid": "NeverStackCalls", "Effect": "Deny", "Resource": "*",
     "Action": ["cloudformation:CreateStack", "cloudformation:UpdateStack", "cloudformation:DeleteStack"]},
]

def trust(role, idmap):
    by_client = {}
    for i in idmap["identities"]:
        if EDITION not in i.get("editions", [EDITION]): continue
        if role["risk"] in i.get("tiers", []) or role["id"] in i.get("roles", []):
            by_client.setdefault(idmap["clients"][i["client"]], []).append({"Ref": i["parameter"]})
    if not by_client: raise SystemExit(f"no identity may sign in as {role['id']}")
    return {"Version": "2012-10-17", "Statement": [{
        "Effect": "Allow", "Principal": {"Federated": "accounts.google.com"}, "Action": "sts:AssumeRoleWithWebIdentity",
        "Condition": {"StringEquals": {"accounts.google.com:aud": {"Ref": client},
                                       "accounts.google.com:sub": subs[0] if len(subs) == 1 else subs}}}
        for client, subs in sorted(by_client.items())]}

EDITION = "v-next"
DESCRIPTION = {
    "v-next": "SovereignWebsite AWS platform v-next, the lock-down (generated by docs/iam/roles/build_v3.py from catalogue.json and identities.json; P-IAM-003). Stack sws-aws-platform, applied by the owner in the AWS console only: every browser role with its boundary, trust and policy, and the deny-only lockdown packs. The browser can only use roles and, with roles-narrow, narrow them.",
    "v1": "SovereignWebsite AWS platform v1, web only (generated by docs/iam/roles/build_v3.py --web-v1; P-IAM-004). Stack sws-aws-platform, applied from the site: the everyday roles of v-next, plus sws-aws-platform-admin, the one admin role (admin identity and client, 900 s, one plan), accepted by the owner for v1 (R-029). Removed at the lock-down."}
OUT = {"v-next": "template-v3.json", "v1": "template-v1.json"}

def main():
    cat = json.load(open(os.path.join(HERE, "catalogue.json")))
    idmap = json.load(open(os.path.join(HERE, "identities.json")))
    roles = [r for r in cat["roles"] if r["status"] == "v3" and EDITION in r.get("editions", ["v1", "v-next"])]
    packs = cat["lockdown_packs"] if EDITION in cat.get("lockdown_packs_editions", ["v1", "v-next"]) else []
    pack_arns = [f"arn:aws:iam::{A}:policy/{p['policy_name']}" for p in packs]
    pattern = "^[0-9A-Za-z-]+\\.apps\\.googleusercontent\\.com$"
    t = {"AWSTemplateFormatVersion": "2010-09-09",
         "Description": DESCRIPTION[EDITION],
         "Parameters": {"GoogleClientId": {"Type": "String", "AllowedPattern": pattern, "Description": "The site's OAuth client ID"},
                        **({"AdminClientId": {"Type": "String", "AllowedPattern": pattern, "Description": "v1 only: the admin page's own OAuth client ID"}} if EDITION == "v1" else {}),
                        **{i["parameter"]: {"Type": "String", "AllowedPattern": "^[0-9]{5,40}$",
                                            "Description": f"Google subject of the '{i['name']}' identity (not a secret): {i['plain']}"}
                           for i in idmap["identities"] if EDITION in i.get("editions", [EDITION])}},
         "Resources": {}, "Outputs": {}}
    if EDITION == "v1":
        others = [i["parameter"] for i in idmap["identities"] if i["client"] != "admin" and EDITION in i.get("editions", [EDITION])]
        t["Rules"] = {"TwoClients": {"Assertions": [{"Assert": {"Fn::Not": [{"Fn::Equals": [{"Ref": "GoogleClientId"}, {"Ref": "AdminClientId"}]}]},
                                                     "AssertDescription": "the admin page needs its own OAuth client"}]},
                      "AdminIdentityIsSeparate": {"Assertions": [{"Assert": {"Fn::Not": [{"Fn::Equals": [{"Ref": "AdminSub"}, {"Ref": o}]}]},
                                                                  "AssertDescription": f"the admin identity must not be the {o} identity"} for o in others]}}
    for p in packs:
        t["Resources"]["Lockdown" + logical(p["id"])] = {"Type": "AWS::IAM::ManagedPolicy", "Properties": {
            "ManagedPolicyName": p["policy_name"], "Description": f"Lockdown pack (deny only): {p['plain']}",
            "PolicyDocument": {"Version": "2012-10-17", "Statement": p["statements"]}}}
    for r in roles:
        L = logical(r["id"])
        t["Resources"][L + "Boundary"] = {"Type": "AWS::IAM::ManagedPolicy", "Properties": {
            "ManagedPolicyName": r["boundary"],
            "Description": f"The most {r['role_name']} may ever do (P-IAM-003): {r['plain']}",
            "PolicyDocument": sub({"Version": "2012-10-17", "Statement": r["statements"] + (ADMIN_DENIES if r["id"] == ADMIN else denies_for(r["id"], pack_arns))})}}
        t["Resources"][L] = {"Type": "AWS::IAM::Role", "Properties": {
            "RoleName": r["role_name"], "PermissionsBoundary": {"Ref": L + "Boundary"}, "Description": r["plain"],
            "MaxSessionDuration": 3600, "AssumeRolePolicyDocument": trust(r, idmap)}}
        t["Resources"][L + "Policy"] = {"Type": "AWS::IAM::RolePolicy", "Properties": {
            "RoleName": {"Ref": L}, "PolicyName": "grant",
            "PolicyDocument": sub({"Version": "2012-10-17", "Statement": r["statements"]})}}
        t["Outputs"][L + "Arn"] = {"Value": {"Fn::GetAtt": [L, "Arn"]}}
    with open(os.path.join(HERE, OUT[EDITION]), "w") as fh: json.dump(t, fh, indent=1); fh.write("\n")
    print(f"{EDITION}: {len(roles)} roles, {len(packs)} lockdown packs: {OUT[EDITION]} ({len(t['Resources'])} resources)")

if __name__ == "__main__":
    import sys
    for edition in (["v1"] if "--web-v1" in sys.argv else ["v-next"] if "--v-next" in sys.argv else ["v1", "v-next"]):
        EDITION = edition
        main()
