#!/usr/bin/env python3
"""Static check of template v3 (P-IAM-003). No AWS call: cfn-lint's IAM action list only.

security.aws.a R-029 condition 5: an inline "*" policy on any platform role must yield nothing beyond its boundary.
For each role, give it Action "*" and keep what its boundary allows for it (minus the boundary's unconditional denies
on Resource "*"). Fail if any role then reaches an IAM write (roles-admin: only PutRolePolicy and DeleteRolePolicy),
sts:AssumeRole*, organizations:* or account:*.

Also: every role carries a boundary of its own (one role per boundary, or a shared one whose Allows each name one
role by aws:PrincipalArn); every boundary holds the common denies and is under 6,144 characters; every trust is
accounts.google.com with aud and sub only; every action exists; with a platform template, each RolePolicy names a
role of the foundation and stays inside that role's boundary; with the catalogue, each session-policy shape stays
inside its role's slice.

Usage: python3 -I docs/iam/check_boundary_v3.py FOUNDATION [PLATFORM] [CATALOGUE]
Exit 0 when clean. Written by iam.aws.a, 30 Nov 2026.
"""
import fnmatch, json, os, sys
import cfnlint
from cfnlint.decode import decode

ACCOUNT, REGION = "123456789012", "eu-west-2"
IAM_READ = ("iam:get", "iam:list", "iam:generate", "iam:simulate")
# v3.1 (security.aws.a, 4d06091): roles-admin holds no IAM write but iam:PassRole on the one service role; the
# service role (cfn-roles) holds only the three role-policy actions.
ALLOWED_WRITES = {"-roles-admin": {"iam:passrole"}, "-cfn-roles": {"iam:putrolepolicy", "iam:deleterolepolicy"}}
CFN_ROLE = f"arn:aws:iam::{ACCOUNT}:role/sws-aws-platform-cfn-roles"
MUST_DENY = ["iam:create*", "iam:updateassumerolepolicy", "iam:passrole", "iam:putrolepermissionsboundary",
             "iam:deleterolepermissionsboundary", "iam:createpolicyversion", "iam:setdefaultpolicyversion",
             "iam:deletepolicy", "iam:createservicelinkedrole", "sts:assumerole*", "organizations:*", "account:*"]

def known_actions():
    p = json.load(open(os.path.join(os.path.dirname(cfnlint.__file__), "data", "AdditionalSpecs", "Policies.json")))
    return sorted({f"{svc}:{a}" for svc, v in p.items() for a in v.get("Actions", {})})

def render(o):
    if isinstance(o, dict):
        if "Fn::Sub" in o and isinstance(o["Fn::Sub"], str):
            return o["Fn::Sub"].replace("${AWS::AccountId}", ACCOUNT).replace("${AWS::Region}", REGION).replace("${PlatformRegion}", REGION)
        if "Ref" in o: return "REF:" + o["Ref"]
        return {k: render(v) for k, v in o.items()}
    if isinstance(o, list): return [render(x) for x in o]
    return o

def lst(x): return x if isinstance(x, list) else [x]
def load(path):
    t, m = decode(path)
    if t is None: sys.exit(f"cannot read {path}: {m}")
    return t

def matches(action, pats): return any(fnmatch.fnmatchcase(action, p) for p in pats)

def main(fpath, ppath=None, cpath=None):
    known = known_actions(); problems = []
    res = load(fpath)["Resources"]
    roles = {render(r["Properties"]["RoleName"]): r for r in res.values() if r["Type"] == "AWS::IAM::Role"}
    arn_of = {n: f"arn:aws:iam::{ACCOUNT}:role/{n}" for n in roles}
    users = {}
    slice_of = {}
    for name, r in roles.items():
        p = r["Properties"]; ref = (p.get("PermissionsBoundary") or {}).get("Ref")
        if not ref or res.get(ref, {}).get("Type") != "AWS::IAM::ManagedPolicy":
            problems.append(f"{name}: carries no boundary of this template"); continue
        users.setdefault(ref, []).append(name)
        doc = render(res[ref]["Properties"]["PolicyDocument"])
        size = len("".join(json.dumps(doc, separators=(",", ":")).split()))
        if size > 6144: problems.append(f"{ref}: {size} characters, over 6,144")
        allows, denies, not_actions = [], [], None
        for st in doc["Statement"]:
            acts = [a.lower() for a in lst(st.get("Action", []))]
            for a in acts:
                if not any(fnmatch.fnmatchcase(k, a) for k in known): problems.append(f"{ref}/{st.get('Sid')}: {a} is not a known action")
            if st["Effect"] == "Deny":
                if st.get("Resource") == "*" and not st.get("Condition"):
                    denies += acts
                    if "NotAction" in st: not_actions = [a.lower() for a in lst(st["NotAction"])]
                continue
            if "iam:passrole" in acts and not (name.endswith("-roles-admin") and st.get("Resource") == CFN_ROLE
                    and (st.get("Condition") or {}).get("StringEquals", {}).get("iam:PassedToService") == "cloudformation.amazonaws.com"):
                problems.append(f"{ref}/{st.get('Sid')}: PassRole is allowed only to roles-admin, on {CFN_ROLE}, to CloudFormation")
            who = lst(((st.get("Condition") or {}).get("ArnEquals") or {}).get("aws:PrincipalArn", []))
            shared = len([n for n, rr in roles.items() if (rr["Properties"].get("PermissionsBoundary") or {}).get("Ref") == ref]) > 1
            if who and who != [arn_of[name]]:
                if shared and len(who) == 1 and who[0] in arn_of.values(): continue  # another role's slice
                problems.append(f"{ref}/{st.get('Sid')}: an Allow must name exactly its own role"); continue
            if shared and not who:
                problems.append(f"{ref}/{st.get('Sid')}: a shared boundary's Allow names no role (aws:PrincipalArn): it would widen every role"); continue
            allows += acts
        cs = [st for st in doc["Statement"] if st["Effect"] == "Deny" and "cloudformation:createchangeset" in [a.lower() for a in lst(st.get("Action", []))]]
        if not any((st.get("Condition") or {}).get("ForAnyValue:StringNotEquals", {}).get("cloudformation:ResourceTypes") == ["AWS::IAM::RolePolicy"] for st in cs):
            problems.append(f"{ref}: no Deny on CreateChangeSet for resource types other than AWS::IAM::RolePolicy")
        if not any((st.get("Condition") or {}).get("Null", {}).get("cloudformation:ResourceTypes") == "true" for st in cs):
            problems.append(f"{ref}: no Deny on CreateChangeSet when cloudformation:ResourceTypes is absent")
        if name.endswith("-roles-admin") and not any(st["Effect"] == "Deny" and lst(st.get("Action")) == ["iam:PassRole"]
                and st.get("NotResource") == CFN_ROLE for st in doc["Statement"]):
            problems.append(f"{ref}: does not deny PassRole on every role but {CFN_ROLE}")
        if name.endswith("-cfn-roles") and sorted(not_actions or []) != ["iam:deleterolepolicy", "iam:getrolepolicy", "iam:putrolepolicy"]:
            problems.append(f"{ref}: does not deny everything but Put, Get and DeleteRolePolicy")
        if not name.endswith(("-roles-admin", "-stack-update")):  # security.aws.a (bde6165)
            for need in ("cloudformation:createchangeset", "cloudformation:executechangeset"):
                if need not in denies: problems.append(f"{ref}: does not deny {need} outright")
        for need in MUST_DENY:
            if name.endswith("-roles-admin") and need == "iam:passrole": continue
            if not any(fnmatch.fnmatchcase(need, d) or need == d for d in denies):
                problems.append(f"{ref}: does not deny {need} on Resource '*'")
        for st in render(p["AssumeRolePolicyDocument"])["Statement"]:
            c = st.get("Condition") or {}
            if name.endswith("-cfn-roles"):
                if st.get("Principal") != {"Service": "cloudformation.amazonaws.com"} or lst(st.get("Action")) != ["sts:AssumeRole"] \
                   or c.get("StringEquals", {}).get("aws:SourceAccount") != ACCOUNT \
                   or not str(c.get("ArnLike", {}).get("aws:SourceArn", "")).endswith(":stack/sws-aws-platform/*"):
                    problems.append(f"{name}: trust is not CloudFormation with aws:SourceAccount and aws:SourceArn on the platform stack")
                continue
            if st.get("Principal") != {"Federated": "accounts.google.com"} or lst(st.get("Action")) != ["sts:AssumeRoleWithWebIdentity"] \
               or set(c) != {"StringEquals"} or set(c["StringEquals"]) != {"accounts.google.com:aud", "accounts.google.com:sub"}:
                problems.append(f"{name}: trust is not Google web identity with aud and sub only")
        if name.endswith("-dns-edit-records"):  # security.aws.a: the platform's own names are never editable
            names = [lst(((st.get("Condition") or {}).get("ForAnyValue:StringLike") or {}).get("route53:ChangeResourceRecordSetsNormalizedRecordNames", []))
                     for st in doc["Statement"] if st["Effect"] == "Deny" and "route53:changeresourcerecordsets" in [a.lower() for a in lst(st.get("Action", []))]]
            if not any({"sovereignweb.site", "*.sovereignweb.site"} <= set(n) for n in names):
                problems.append(f"{ref}: does not deny changes to sovereignweb.site and *.sovereignweb.site")
        eff = [k for k in known if matches(k, allows) and not matches(k, denies) and (not_actions is None or matches(k, not_actions))]
        for k in eff:
            svc = k.split(":")[0]
            ok = next((w for suffix, w in ALLOWED_WRITES.items() if name.endswith(suffix)), set())
            if (svc == "iam" and not k.startswith(IAM_READ) and k not in ok) \
               or svc in ("organizations", "account") or k.startswith("sts:assumerole"):
                problems.append(f"{name}: inline '*' would reach {k}")
        slice_of[name] = allows
        print(f"{name}: inline '*' reaches {len(eff)} actions ({ref}, {size} chars)")
    for ref, who in users.items():
        shared = any(((st.get("Condition") or {}).get("ArnEquals") or {}).get("aws:PrincipalArn")
                     for st in render(res[ref]["Properties"]["PolicyDocument"])["Statement"] if st["Effect"] == "Allow")
        if len(who) > 1 and not shared: problems.append(f"{ref}: shared by {who} without per-role slices")

    if ppath:
        for n, r in load(ppath)["Resources"].items():
            if r["Type"] != "AWS::IAM::RolePolicy": problems.append(f"platform {n}: {r['Type']} is not a RolePolicy"); continue
            role = render(r["Properties"]["RoleName"])
            if role not in slice_of: problems.append(f"platform {n}: role {role} is not a foundation role"); continue
            if role.endswith(("-roles-admin", "-cfn-roles")): problems.append(f"platform {n}: {role}'s policy must stay in the foundation")
            for st in render(r["Properties"]["PolicyDocument"])["Statement"]:
                for a in lst(st["Action"]):
                    if not matches(a.lower(), slice_of[role]): problems.append(f"platform {n}: {a} is outside {role}'s boundary")
        print(f"platform: {len(load(ppath)['Resources'])} role policies checked against their boundaries")

    if cpath:
        for c in json.load(open(cpath))["roles"]:
            if c.get("risk") == "admin" and c.get("trust") != "service" and c.get("role_name") in roles:
                for st in render(roles[c["role_name"]]["Properties"]["AssumeRolePolicyDocument"])["Statement"]:
                    if st.get("Condition", {}).get("StringEquals", {}).get("accounts.google.com:aud") != "REF:AdminClientId":
                        problems.append(f"{c['role_name']}: an admin-tier role trusts a client other than AdminClientId")
            sp = c.get("session_policy"); name = c.get("role_name")
            if not sp or name not in slice_of: continue
            for st in sp["Statement"]:
                for a in lst(st["Action"]):
                    if not matches(a.lower(), slice_of[name]): problems.append(f"session policy of {name}: {a} is outside its slice")
            if len(json.dumps(sp, separators=(",", ":"))) > 2048: problems.append(f"session policy of {name}: over 2,048 characters")
        print("catalogue: session-policy shapes checked against their roles' slices")

    for x in problems: print("PROBLEM", x)
    print("clean" if not problems else f"{len(problems)} problem(s)")
    return 1 if problems else 0

if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:4]))
