#!/usr/bin/env python3
"""Build template v3's two drafts from docs/iam/roles/catalogue.json (P-IAM-003). No AWS call.

  foundation.json  stack sws-aws-platform-foundation, console only: one boundary per role (its statements plus the
                   common denies), each role with trust and boundary, roles-admin's own policy.
  platform.json    stack sws-aws-platform, changed by roles-admin from the site: one AWS::IAM::RolePolicy per
                   everyday role, the same statements as its boundary (so the role starts at its full slice).

Usage: python3 -I docs/iam/roles/build_v3.py   (writes both files beside the catalogue)
Then:  python3 -I docs/iam/check_boundary_v3.py docs/iam/roles/foundation.json docs/iam/roles/platform.json
Written by iam.aws.a, 30 Nov 2026.
"""
import json, os, re

HERE = os.path.dirname(os.path.abspath(__file__))
A = "${AWS::AccountId}"

def sub(o):
    """Wrap every string that names a pseudo parameter in Fn::Sub."""
    if isinstance(o, dict): return {k: sub(v) for k, v in o.items()}
    if isinstance(o, list): return [sub(x) for x in o]
    if isinstance(o, str) and ("${AWS::" in o or "${PlatformRegion}" in o): return {"Fn::Sub": o}
    return o

def logical(role_id): return "".join(p.capitalize() for p in re.split(r"[-.]", role_id))

COMMON_DENIES = [
    {"Sid": "NeverIdentityOrTheCap", "Effect": "Deny", "Resource": "*",
     "Action": ["iam:Create*", "iam:DeleteRole", "iam:UpdateRole", "iam:UpdateAssumeRolePolicy", "iam:PassRole",
                "iam:PutRolePermissionsBoundary", "iam:DeleteRolePermissionsBoundary", "iam:AttachRolePolicy",
                "iam:DetachRolePolicy", "iam:DeletePolicy", "iam:DeletePolicyVersion", "iam:SetDefaultPolicyVersion",
                "iam:AddClientIDToOpenIDConnectProvider", "iam:UpdateOpenIDConnectProviderThumbprint",
                "organizations:*", "account:*"]},
    {"Sid": "NeverAssumeRoles", "Effect": "Deny", "Action": "sts:AssumeRole*", "Resource": "*"},
    {"Sid": "NeverRolesAdminItself", "Effect": "Deny", "Action": ["iam:PutRolePolicy", "iam:DeleteRolePolicy"],
     "Resource": [f"arn:aws:iam::{A}:role/sws-aws-platform-roles-admin", f"arn:aws:iam::{A}:role/sws-aws-platform-cfn-roles"]},
    {"Sid": "NeverTheFoundationStack", "Effect": "Deny", "Action": "cloudformation:*",
     "Resource": "arn:aws:cloudformation:${AWS::Region}:" + A + ":stack/sws-aws-platform-foundation/*"},
    {"Sid": "NeverChangeSetsWithAServiceRole", "Effect": "Deny", "Action": "cloudformation:CreateChangeSet",
     "Resource": "*", "Condition": {"Null": {"cloudformation:RoleArn": "false"}}},
    {"Sid": "NeverImports", "Effect": "Deny", "Action": "cloudformation:CreateChangeSet",
     "Resource": "*", "Condition": {"Null": {"cloudformation:ImportResourceTypes": "false"}}},
    {"Sid": "NeverChangeSetsBeyondRolePolicies", "Effect": "Deny", "Action": "cloudformation:CreateChangeSet",
     "Resource": "*", "Condition": {"ForAnyValue:StringNotEquals": {"cloudformation:ResourceTypes": ["AWS::IAM::RolePolicy"]}}},
    {"Sid": "NeverChangeSetsWithoutResourceTypes", "Effect": "Deny", "Action": "cloudformation:CreateChangeSet",
     "Resource": "*", "Condition": {"Null": {"cloudformation:ResourceTypes": "true"}}},
]

CFN_ROLE = f"arn:aws:iam::{A}:role/sws-aws-platform-cfn-roles"
THREE = ["iam:PutRolePolicy", "iam:GetRolePolicy", "iam:DeleteRolePolicy"]
CHANGE_SET_ROLES = {"roles-admin", "stack-update"}  # stack-update: v3.2, not built yet

def denies_for(role_id):
    """The common denies, with roles-admin's one exception: it may pass the service role, to CloudFormation only,
    and its change sets must name it. cfn-roles also denies everything but its three actions (security.aws.a v3.1)."""
    out = []
    for d in COMMON_DENIES:
        d = json.loads(json.dumps(d))
        if role_id == "roles-admin" and d["Sid"] == "NeverIdentityOrTheCap":
            d["Action"] = [a for a in d["Action"] if a != "iam:PassRole"]
        if role_id == "roles-admin" and d["Sid"] == "NeverChangeSetsWithAServiceRole":
            out.append({"Sid": "NeverPassAnyOtherRole", "Effect": "Deny", "Action": "iam:PassRole", "NotResource": CFN_ROLE})
            out.append({"Sid": "OnlyTheServiceRoleInChangeSets", "Effect": "Deny", "Action": "cloudformation:CreateChangeSet",
                        "Resource": "*", "Condition": {"StringNotEquals": {"cloudformation:RoleArn": CFN_ROLE}}})
            out.append({"Sid": "NeverChangeSetsWithoutTheServiceRole", "Effect": "Deny", "Action": "cloudformation:CreateChangeSet",
                        "Resource": "*", "Condition": {"Null": {"cloudformation:RoleArn": "true"}}})
            continue
        out.append(d)
    if role_id not in CHANGE_SET_ROLES:  # security.aws.a (bde6165): every other boundary denies change sets outright
        out.append({"Sid": "NeverChangeSets", "Effect": "Deny",
                    "Action": ["cloudformation:CreateChangeSet", "cloudformation:ExecuteChangeSet"], "Resource": "*"})
    if role_id == "cfn-roles":
        out.append({"Sid": "NothingButTheThree", "Effect": "Deny", "NotAction": THREE, "Resource": "*"})
    return out

def service_trust():
    return {"Version": "2012-10-17", "Statement": [{
        "Effect": "Allow", "Principal": {"Service": "cloudformation.amazonaws.com"}, "Action": "sts:AssumeRole",
        "Condition": {"StringEquals": {"aws:SourceAccount": A},
                      "ArnLike": {"aws:SourceArn": "arn:aws:cloudformation:${PlatformRegion}:" + A + ":stack/sws-aws-platform/*"}}}]}

def trust(role, idmap):
    """One statement per sign-in client, naming every identity (identities.json) whose tiers include the role's
    risk level or whose roles list names it. An admin-tier role is trusted by the admin client only."""
    by_client = {}
    for i in idmap["identities"]:
        if role["risk"] in i.get("tiers", []) or role["id"] in i.get("roles", []):
            if role["risk"] == "admin" and i["client"] != "admin": continue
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
    pattern = "^[0-9A-Za-z-]+\\.apps\\.googleusercontent\\.com$"
    f = {"AWSTemplateFormatVersion": "2010-09-09",
         "Description": "SovereignWebsite AWS platform v3 DRAFT, foundation (generated by docs/iam/roles/build_v3.py from catalogue.json; P-IAM-003). Stack sws-aws-platform-foundation, applied by the owner in the console only: each role's boundary, trust and boundary attachment. No platform role has any action on this stack.",
         "Parameters": {
             "GoogleClientId": {"Type": "String", "AllowedPattern": pattern, "Description": "The everyday site's OAuth client ID"},
             "AdminClientId": {"Type": "String", "AllowedPattern": pattern, "Description": "A second OAuth client ID, used only on the roles-admin page"},
             **{i["parameter"]: {"Type": "String", "AllowedPattern": "^[0-9]{5,40}$",
                                 "Description": f"Google subject of the '{i['name']}' identity (not a secret): {i['plain']}"} for i in idmap["identities"]}},
         "Rules": {"TwoClients": {"Assertions": [{"Assert": {"Fn::Not": [{"Fn::Equals": [{"Ref": "GoogleClientId"}, {"Ref": "AdminClientId"}]}]},
                                                   "AssertDescription": "roles-admin needs its own OAuth client"}]},
                   "AdminIdentityIsSeparate": {"Assertions": [
                       {"Assert": {"Fn::Not": [{"Fn::Equals": [{"Ref": "AdminSub"}, {"Ref": other}]}]},
                        "AssertDescription": f"the admin identity must not be the {other} identity"}
                       for other in [i["parameter"] for i in idmap["identities"] if i["client"] != "admin"]]}},
         "Resources": {}, "Outputs": {}}
    p = {"AWSTemplateFormatVersion": "2010-09-09",
         "Description": "SovereignWebsite AWS platform v3 DRAFT, platform (generated by docs/iam/roles/build_v3.py from catalogue.json; P-IAM-003). Stack sws-aws-platform: each everyday role's policy. Changed by roles-admin from the site, never past each role's boundary.",
         "Resources": {}}
    for r in roles:
        L = logical(r["id"]); admin = r["id"] == "roles-admin"
        f["Resources"][L + "Boundary"] = {"Type": "AWS::IAM::ManagedPolicy", "Properties": {
            "ManagedPolicyName": r["boundary"],
            "Description": f"The most {r['role_name']} may ever do (P-IAM-003): {r['plain']}",
            "PolicyDocument": sub({"Version": "2012-10-17", "Statement": r["statements"] + denies_for(r["id"]) + r.get("boundary_denies_extra", [])})}}
        role = {"RoleName": r["role_name"], "PermissionsBoundary": {"Ref": L + "Boundary"},
                "Description": r["plain"], "MaxSessionDuration": 3600, "AssumeRolePolicyDocument": sub(service_trust()) if r.get("trust") == "service" else trust(r, idmap)}
        if admin or r.get("trust") == "service":  # neither may be changed from the site: policy in the console stack
            role["Policies"] = [{"PolicyName": r["id"], "PolicyDocument": sub({"Version": "2012-10-17", "Statement": r["statements"]})}]
        else:
            p["Resources"][L + "Policy"] = {"Type": "AWS::IAM::RolePolicy", "Properties": {
                "RoleName": r["role_name"], "PolicyName": "grant",
                "PolicyDocument": sub({"Version": "2012-10-17", "Statement": r["statements"]})}}
        f["Resources"][L] = {"Type": "AWS::IAM::Role", "Properties": role}
        f["Outputs"][L + "Arn"] = {"Value": {"Fn::GetAtt": [L, "Arn"]}}
    # security.aws.a, for Dinis's option A (30 Nov): every use of roles-admin raises an email, from the foundation stack.
    # An EventBridge rule on CloudTrail's AssumeRoleWithWebIdentity into roles-admin, sending to an SNS topic with one
    # email subscription (Dinis confirms it once). No IAM role, no PassRole: EventBridge publishes under the topic policy.
    f["Parameters"]["AlarmEmail"] = {"Type": "String", "AllowedPattern": "^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$",
                                     "Description": "The address that gets an email each time roles-admin is used (not committed anywhere; confirm the subscription email once)"}
    f["Resources"]["AdminUseTopic"] = {"Type": "AWS::SNS::Topic", "Properties": {"TopicName": "sws-aws-platform-admin-use"}}
    f["Resources"]["AdminUseEmail"] = {"Type": "AWS::SNS::Subscription", "Properties": {
        "TopicArn": {"Ref": "AdminUseTopic"}, "Protocol": "email", "Endpoint": {"Ref": "AlarmEmail"}}}
    f["Resources"]["AdminUseRule"] = {"Type": "AWS::Events::Rule", "Properties": {
        "Name": "sws-aws-platform-admin-use", "State": "ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS",
        "Description": "Each AssumeRoleWithWebIdentity into sws-aws-platform-roles-admin (security.aws.a, option A)",
        "EventPattern": {"source": ["aws.sts"], "detail-type": ["AWS API Call via CloudTrail"],
                         "detail": {"eventSource": ["sts.amazonaws.com"], "eventName": ["AssumeRoleWithWebIdentity"],
                                    "requestParameters": {"roleArn": [{"Fn::GetAtt": ["RolesAdmin", "Arn"]}]}}},
        "Targets": [{"Id": "email", "Arn": {"Ref": "AdminUseTopic"}}]}}
    f["Resources"]["AdminUseTopicPolicy"] = {"Type": "AWS::SNS::TopicPolicy", "Properties": {
        "Topics": [{"Ref": "AdminUseTopic"}],
        "PolicyDocument": {"Version": "2012-10-17", "Statement": [{
            "Sid": "OnlyTheAdminUseRule", "Effect": "Allow", "Principal": {"Service": "events.amazonaws.com"},
            "Action": "sns:Publish", "Resource": {"Ref": "AdminUseTopic"},
            "Condition": {"ArnEquals": {"aws:SourceArn": {"Fn::GetAtt": ["AdminUseRule", "Arn"]}}}}]}}}
    f["Outputs"]["AdminUseTopicArn"] = {"Value": {"Ref": "AdminUseTopic"}}
    # boto3.aws.a note 26: the page calls the global STS endpoint, whose CloudTrail events reach EventBridge in
    # us-east-1 only, and AssumeRoleWithWebIdentity is read-only (hence the rule's state). So the foundation stack lives
    # in us-east-1; references to stack sws-aws-platform name its own region (PlatformRegion).
    f["Parameters"]["PlatformRegion"] = {"Type": "String", "AllowedPattern": "^[a-z]{2}(-[a-z]+)+-[0-9]$",
                                         "Description": "The region of the existing stack sws-aws-platform (the one the site updates), for example eu-west-2"}
    f["Rules"]["FoundationInUsEast1"] = {"Assertions": [{"Assert": {"Fn::Equals": [{"Ref": "AWS::Region"}, "us-east-1"]},
        "AssertDescription": "create sws-aws-platform-foundation in us-east-1: the admin-use alarm only sees sign-ins to the global STS endpoint there"}]}
    for name, t in (("foundation.json", f), ("platform.json", p)):
        with open(os.path.join(HERE, name), "w") as fh: json.dump(t, fh, indent=1); fh.write("\n")
    print(f"{len(roles)} roles: foundation.json ({len(f['Resources'])} resources), platform.json ({len(p['Resources'])} resources)")

if __name__ == "__main__":
    main()
