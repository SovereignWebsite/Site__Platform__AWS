#!/usr/bin/env python3
"""Static check of template v3 (P-IAM-003, revised 30 Nov 19:20: IAM writes from the AWS console only). No AWS call:
cfn-lint's IAM action list only.

The rule: no browser role can widen any role. For each role, give it an inline Action "*" and keep what its boundary
allows (minus the boundary's unconditional denies on Resource "*"). Fail if any role then reaches an IAM write,
sts:AssumeRole*, organizations:*, account:*, or a change set or stack write. The one exception is roles-narrow:
iam:AttachRolePolicy only (no detach), only with iam:PolicyARN equal to the lockdown packs and on roles carrying a
platform boundary (exact ARNs, in its
allow and as a deny on any other ARN or none), and never on itself.

Also: every role carries its own boundary; every boundary holds the common denies and is under 6,144 characters;
every trust is accounts.google.com with aud and sub only, on GoogleClientId; every action exists; every lockdown pack
is deny-only; each RolePolicy names a role of the template and stays inside its boundary; with the catalogue, each
session-policy shape stays inside its role's slice.

Usage: python3 -I docs/iam/check_boundary_v3.py TEMPLATE [CATALOGUE]   (template-v1.json or template-v3.json)
In template-v1.json (P-IAM-004), sws-aws-platform-admin is the one exception: exactly ADMIN_WRITES, on the admin
client, with ADMIN_MUST_DENY and denies on its own boundary and role.
Exit 0 when clean. Written by iam.aws.a, 30 Nov 2026.
"""
import fnmatch, json, os, sys
import cfnlint
from cfnlint.decode import decode

ACCOUNT, REGION = "123456789012", "eu-west-2"
IAM_READ = ("iam:get", "iam:list", "iam:generate", "iam:simulate")
NARROW_WRITES = {"iam:attachrolepolicy"}  # attach-only: detaching a deny is a grant (security.aws.a, catalogue 0.5)
PACK_PREFIX = "sws-aws-platform-lockdown-"
# P-IAM-004 (web-only v1): sws-aws-platform-admin may hold exactly these IAM writes, through CloudFormation, on the
# platform's names; nothing else may. Its boundary must carry security.aws.a's denies (ADMIN_MUST_DENY, and the
# NeverItsOwnBoundary and NeverItself statements on its own ARNs).
ADMIN_WRITES = {"iam:createrole", "iam:putrolepermissionsboundary", "iam:deleterole", "iam:putrolepolicy", "iam:deleterolepolicy",
                "iam:detachrolepolicy", "iam:updaterole", "iam:updateroledescription",
                "iam:updateassumerolepolicy", "iam:tagrole", "iam:untagrole", "iam:createpolicy", "iam:createpolicyversion",
                "iam:deletepolicyversion", "iam:deletepolicy"}
ADMIN_MUST_DENY = ["iam:passrole", "iam:deleterolepermissionsboundary", "sts:assumerole*", "organizations:*", "account:*", "lambda:*", "sns:*", "sqs:*",
                   "cloudformation:createstack", "cloudformation:updatestack", "cloudformation:deletestack"]
MUST_DENY = ["iam:create*", "iam:updateassumerolepolicy", "iam:passrole", "iam:putrolepermissionsboundary",
             "iam:deleterolepermissionsboundary", "iam:createpolicyversion", "iam:setdefaultpolicyversion",
             "iam:deletepolicy", "iam:putrolepolicy", "iam:deleterolepolicy", "iam:createservicelinkedrole",
             "iam:detachrolepolicy",
             "sts:assumerole*", "organizations:*", "account:*",
             "cloudformation:createchangeset", "cloudformation:executechangeset", "cloudformation:updatestack"]

def known_actions():
    p = json.load(open(os.path.join(os.path.dirname(cfnlint.__file__), "data", "AdditionalSpecs", "Policies.json")))
    return sorted({f"{svc}:{a}" for svc, v in p.items() for a in v.get("Actions", {})})

def render(o):
    if isinstance(o, dict):
        if "Fn::Sub" in o and isinstance(o["Fn::Sub"], str):
            return o["Fn::Sub"].replace("${AWS::AccountId}", ACCOUNT).replace("${AWS::Region}", REGION)
        if "Ref" in o: return "REF:" + o["Ref"]
        return {k: render(v) for k, v in o.items()}
    if isinstance(o, list): return [render(x) for x in o]
    return o

def lst(x): return x if isinstance(x, list) else [x]
def matches(action, pats): return any(fnmatch.fnmatchcase(action, p) for p in pats)
def load(path):
    t, m = decode(path)
    if t is None: sys.exit(f"cannot read {path}: {m}")
    return t

def main(tpath, cpath=None):
    known = known_actions(); problems = []
    res = load(tpath)["Resources"]
    policies = {n: r for n, r in res.items() if r["Type"] == "AWS::IAM::ManagedPolicy"}
    packs = {render(r["Properties"]["ManagedPolicyName"]): r for r in policies.values()
             if str(render(r["Properties"]["ManagedPolicyName"])).startswith(PACK_PREFIX)}
    pack_arns = sorted(f"arn:aws:iam::{ACCOUNT}:policy/{n}" for n in packs)
    for name, r in packs.items():
        for st in r["Properties"]["PolicyDocument"]["Statement"]:
            if st["Effect"] != "Deny": problems.append(f"lockdown pack {name}: statement {st.get('Sid')} is not a Deny")
            for a in lst(st.get("Action", [])):
                if a != "*" and not any(fnmatch.fnmatchcase(k, a.lower()) for k in known): problems.append(f"lockdown pack {name}: {a} is not a known action")

    roles = {render(r["Properties"]["RoleName"]): (n, r) for n, r in res.items() if r["Type"] == "AWS::IAM::Role"}
    slice_of, users = {}, {}
    for name, (logical, r) in roles.items():
        p = r["Properties"]; ref = (p.get("PermissionsBoundary") or {}).get("Ref")
        if ref not in policies or str(render(policies[ref]["Properties"]["ManagedPolicyName"])).startswith(PACK_PREFIX):
            problems.append(f"{name}: carries no boundary of this template"); continue
        users.setdefault(ref, []).append(name)
        doc = render(policies[ref]["Properties"]["PolicyDocument"])
        size = len("".join(json.dumps(doc, separators=(",", ":")).split()))
        if size > 6144: problems.append(f"{ref}: {size} characters, over 6,144")
        narrow = name.endswith("-roles-narrow")
        admin = name == "sws-aws-platform-admin"
        allows, denies = [], []
        for st in doc["Statement"]:
            acts = [a.lower() for a in lst(st.get("Action", []))]
            for a in acts:
                if not any(fnmatch.fnmatchcase(k, a) for k in known): problems.append(f"{ref}/{st.get('Sid')}: {a} is not a known action")
            if st["Effect"] == "Deny":
                if st.get("Resource") == "*" and not st.get("Condition"): denies += acts
                continue
            if NARROW_WRITES & set(acts):
                got = sorted(lst((st.get("Condition") or {}).get("ArnEquals", {}).get("iam:PolicyARN", [])))
                pb = (st.get("Condition") or {}).get("ArnLike", {}).get("iam:PermissionsBoundary", "")
                everyday = {f"arn:aws:iam::{ACCOUNT}:role/{n}" for n in roles if not n.endswith("-roles-narrow")}
                targets = set(lst(st.get("Resource", [])))
                if narrow and not targets <= everyday:
                    problems.append(f"{ref}/{st.get('Sid')}: roles-narrow may target only the named everyday roles of this template")
                if not narrow or not got or not set(got) <= set(pack_arns) or not str(pb).endswith(":policy/sws-aws-platform-boundary-*"):
                    problems.append(f"{ref}/{st.get('Sid')}: AttachRolePolicy is allowed only to roles-narrow, only for lockdown pack ARNs on roles with a platform boundary")
            allows += acts
        for need in (ADMIN_MUST_DENY if admin else MUST_DENY):
            if not any(fnmatch.fnmatchcase(need, d) or need == d for d in denies):
                problems.append(f"{ref}: does not deny {need} on Resource '*'")
        if admin:
            own = {st.get("Sid"): st for st in doc["Statement"] if st["Effect"] == "Deny"}
            if not str((own.get("NeverItsOwnBoundary") or {}).get("Resource", "")).endswith(":policy/sws-aws-platform-boundary-admin"):
                problems.append(f"{ref}: does not deny changes to its own boundary")
            if not str((own.get("NeverItself") or {}).get("Resource", "")).endswith(":role/sws-aws-platform-admin") \
               or not {"iam:putrolepolicy", "iam:updateassumerolepolicy", "iam:putrolepermissionsboundary"} <= {a.lower() for a in lst(own["NeverItself"]["Action"])}:
                problems.append(f"{ref}: does not deny changes to its own role, policy, boundary or trust")
            pins = [st for st in doc["Statement"] if st["Effect"] == "Deny" and "iam:createrole" in [a.lower() for a in lst(st.get("Action", []))]]
            if not any("ArnNotLike" in (st.get("Condition") or {}) for st in pins) \
               or not any((st.get("Condition") or {}).get("Null", {}).get("iam:PermissionsBoundary") == "true" for st in pins):
                problems.append(f"{ref}: does not pin new roles to a platform boundary (deny CreateRole with another boundary, or none)")
        elif not any(st["Effect"] == "Deny" and "iam:attachrolepolicy" in [a.lower() for a in lst(st.get("Action", []))]
                   and str(st.get("Resource", "")).endswith(":role/sws-aws-platform-roles-narrow") for st in doc["Statement"]):
            problems.append(f"{ref}: does not deny Attach/DetachRolePolicy on roles-narrow itself")
        if narrow:
            other = [st for st in doc["Statement"] if st["Effect"] == "Deny" and "ArnNotEquals" in (st.get("Condition") or {})]
            if not other or sorted(lst(other[0]["Condition"]["ArnNotEquals"].get("iam:PolicyARN", []))) != pack_arns:
                problems.append(f"{ref}: does not deny Attach/Detach for any policy ARN other than the lockdown packs")
            if not any(st["Effect"] == "Deny" and (st.get("Condition") or {}).get("Null", {}).get("iam:PolicyARN") == "true" for st in doc["Statement"]):
                problems.append(f"{ref}: does not deny Attach/Detach without an iam:PolicyARN")
            if not any(st["Effect"] == "Deny" and (st.get("Condition") or {}).get("Null", {}).get("iam:PermissionsBoundary") == "true" for st in doc["Statement"]) \
               or not any(st["Effect"] == "Deny" and "ArnNotLike" in (st.get("Condition") or {}) for st in doc["Statement"]):
                problems.append(f"{ref}: does not deny attaching to a role without a platform boundary")
        for st in render(p["AssumeRolePolicyDocument"])["Statement"]:
            c = st.get("Condition") or {}
            if st.get("Principal") != {"Federated": "accounts.google.com"} or lst(st.get("Action")) != ["sts:AssumeRoleWithWebIdentity"] \
               or set(c) != {"StringEquals"} or set(c["StringEquals"]) != {"accounts.google.com:aud", "accounts.google.com:sub"} \
               or c["StringEquals"]["accounts.google.com:aud"] != ("REF:AdminClientId" if admin else "REF:GoogleClientId"):
                problems.append(f"{name}: trust is not the site's Google client with aud and sub only")
        eff = [k for k in known if matches(k, allows) and not matches(k, denies)]
        for k in eff:
            svc = k.split(":")[0]
            if (svc == "iam" and not k.startswith(IAM_READ) and not (narrow and k in NARROW_WRITES) and not (admin and k in ADMIN_WRITES)) \
               or svc in ("organizations", "account", "lambda", "sns", "sqs") and (admin or svc in ("organizations", "account")) \
               or k.startswith("sts:assumerole") \
               or (not admin and k in ("cloudformation:createchangeset", "cloudformation:executechangeset")) \
               or k in ("cloudformation:updatestack", "cloudformation:createstack"):
                problems.append(f"{name}: inline '*' would reach {k}")
        slice_of[name] = allows
        print(f"{name}: inline '*' reaches {len(eff)} actions ({ref}, {size} chars)")
    for ref, who in users.items():
        if len(who) > 1: problems.append(f"{ref}: shared by {who}; each role has its own boundary")
    print(f"lockdown packs: {len(packs)}, all deny-only" if not any('lockdown pack' in x for x in problems) else "lockdown packs: see problems")

    for n, r in res.items():
        if r["Type"] != "AWS::IAM::RolePolicy": continue
        rn = render(r["Properties"]["RoleName"])
        role = next((nm for nm, (lg, _) in roles.items() if rn in (nm, "REF:" + lg)), None)
        if role is None: problems.append(f"{n}: role {rn} is not a role of this template"); continue
        for st in render(r["Properties"]["PolicyDocument"])["Statement"]:
            for a in lst(st["Action"]):
                if not matches(a.lower(), slice_of.get(role, [])): problems.append(f"{n}: {a} is outside {role}'s boundary")

    if cpath:
        for c in json.load(open(cpath))["roles"]:
            sp = c.get("session_policy"); name = c.get("role_name")
            if not sp or name not in slice_of: continue
            for st in sp["Statement"]:
                for a in lst(st["Action"]):
                    if not matches(a.lower(), slice_of[name]): problems.append(f"session policy of {name}: {a} is outside its slice")
            if len(json.dumps(sp, separators=(",", ":"))) > 2048: problems.append(f"session policy of {name}: over 2,048 characters")

    for x in problems: print("PROBLEM", x)
    print("clean" if not problems else f"{len(problems)} problem(s)")
    return 1 if problems else 0

if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:3]))
