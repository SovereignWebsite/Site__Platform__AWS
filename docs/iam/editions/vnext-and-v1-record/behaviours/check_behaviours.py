#!/usr/bin/env python3
"""Check AWS behaviour policies against the role catalogue and the escalation catalogue. No AWS call, no cfn-lint.

For each behaviour, each step's demands are its session policy, so the step gets exactly what it demands, for its
duration, inside its role. The check:
  1. the step's role exists and is in v3; duration is between 900 s (the STS minimum) and the role's own cap;
  2. every demanded action, on its demanded resource, is allowed by one of the role's statements (the catalogue's
     statements are the role's policy and boundary), and where both name a condition key with the same operator,
     the demand's values are a subset of the role's;
  3. escalations (revised 30 Nov 19:20: no browser identity holds a widening edge), from security.aws.a's catalogue (docs/security/catalogue/escalation-catalogue.json, the one
     source): a step's demands, and a role's statements, are matched against each entry's groups (match_groups:
     all groups needed, any one action per group; derived when the entry has none, see groups()). Kind "secret"
     is allowed only in look-sensitive and admin roles (got on a press, never stored); the only other edge allowed anywhere is attach-managed-policy on
     roles-narrow (lockdown packs only), and in a step only in a behaviour marked narrows, whose demand names a pack;
  4. each step's session policy, with placeholders filled at realistic lengths, fits 2,048 characters;
  5. durations: at least 900 s, at most the role's cap and its level's ceiling (look 3,600 s; every other level 900 s);
     the session name pattern is plan-<id>-s<step>, filled with a sample and checked against STS's rules.
--policies prints each step's session policy, as the page would send it. --json prints one result per step:
{behaviour, step, role, ok, reasons[]}, the reasons in plain words for design 13.

Usage: python3 -I docs/iam/behaviours/check_behaviours.py [--escalation PATH] [--policies] [--json]
Exit 0 when clean. Written by iam.aws.a, 30 Nov 2026.
"""
import fnmatch, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
SAMPLE = {"<account>": "123456789012", "<region>": "eu-west-2", "<zone>": "Z0123456789ABCDEFGHIJ",
          "<name>": "app.example-site-name.co.uk", "<type>": "CNAME", "<action>": "UPSERT",
          "<bucket>": "a-bucket-name-of-a-realistic-length-1234", "<role>": "dns-edit-records", "<pack>": "no-s3-object-reads",
          "<changeset>": "plan-2026-11-30T17-40-00Z-0123abcd"}
ROLE_SAMPLE = {"${AWS::AccountId}": "123456789012", "${AWS::Region}": "eu-west-2"}
# Dinis, 30 Nov 19:20: IAM writes that widen are console-only. The one browser holder of a grant edge is roles-narrow,
# and only attach-managed-policy, held to the deny-only lockdown packs by exact ARN (check_boundary_v3 proves that).
NARROW_EDGES = {"roles-narrow": {"attach-managed-policy"}}
# P-IAM-004: in web-only v1, sws-aws-platform-admin holds grant edges by design (R-029, accepted by the owner for v1).
# They are reported as accepted, never silently, and may appear in a step only of a behaviour marked admin_v1.
V1_ACCEPTED = {"admin"}
# security.aws.a (363e026): each risk level's own ceiling, whatever a role's cap says.
LEVEL_CEILING = {"look": 3600, "look-sensitive": 900, "change": 900, "change-wide": 900, "admin": 900}
SESSION_NAME = re.compile(r"^plan-[A-Za-z0-9]{1,40}-s[0-9]{1,2}$")
DEFAULT_ESCALATION = os.path.join(HERE, "..", "..", "security", "catalogue", "escalation-catalogue.json")

def groups(entry):
    """An entry's match groups: all needed, any one action per group. Uses entry['match_groups'] when present (the
    shape proposed to security.aws.a); otherwise derives them: for kind pass-role, [iam:PassRole] and [the service
    actions]; for any other kind, one group of all its actions (holding any one is enough). 'a | b' items join the
    group they are in."""
    if entry.get("match_groups"): return [[a.lower() for a in g] for g in entry["match_groups"]]
    acts = [x.strip().lower() for a in entry["actions"] for x in a.split("|")]
    if entry["kind"] == "pass-role":
        return [["iam:passrole"], [a for a in acts if a != "iam:passrole"]]
    return [acts]

def holds(patterns, action):
    """A policy action pattern (maybe with *) covers a catalogue action (maybe with *), either way round."""
    return any(fnmatch.fnmatchcase(action, p) or fnmatch.fnmatchcase(p, action) for p in patterns)

def edges(patterns, catalogue):
    pats = [p.lower() for p in patterns]
    return [e for e in catalogue if all(any(holds(pats, a) for a in g) for g in groups(e))]

def fill(o, table):
    if isinstance(o, dict): return {k: fill(v, table) for k, v in o.items()}
    if isinstance(o, list): return [fill(x, table) for x in o]
    if isinstance(o, str):
        for k, v in table.items(): o = o.replace(k, v)
    return o

def lst(x): return x if isinstance(x, list) else [x]
def covers(pattern, value): return fnmatch.fnmatchcase(value.lower(), pattern.lower())

def session_policy(step):
    return {"Version": "2012-10-17", "Statement": [
        {"Effect": "Allow", "Action": d["actions"], "Resource": d["resource"], **({"Condition": d["conditions"]} if d.get("conditions") else {})}
        for d in step["demands"]]}

def conditions_fit(role_cond, demand_cond):
    for op, keys in (role_cond or {}).items():
        for key, rv in keys.items():
            dv = (demand_cond or {}).get(op, {}).get(key)
            if dv is None: continue  # the role still enforces its own condition
            if not set(map(str, lst(dv))) <= set(map(str, lst(rv))): return False
    return True

def main(print_policies=False, as_json=False, esc_path=DEFAULT_ESCALATION):
    roles = {r["id"]: r for r in json.load(open(os.path.join(HERE, "..", "roles", "catalogue.json")))["roles"]}
    beh_doc = json.load(open(os.path.join(HERE, "behaviours.json"))); beh = beh_doc["behaviours"]
    if not os.path.exists(esc_path): sys.exit(f"no escalation catalogue at {esc_path} (security.aws.a's; pass --escalation PATH)")
    esc = json.load(open(esc_path))["entries"]
    problems, results, holders = [], [], {}

    def allowed(role_id, role, entry, behaviour=None):
        if entry["kind"] == "secret": return role.get("risk") in ("look-sensitive", "admin")  # got on a press, never stored
        if role_id in V1_ACCEPTED and role.get("editions") == ["v1"]:
            return behaviour is None or bool(behaviour.get("admin_v1"))
        if entry["id"] not in NARROW_EDGES.get(role_id, set()): return False
        return behaviour is None or bool(behaviour.get("narrows"))

    for rid, r in roles.items():
        if r.get("status") != "v3": continue
        for e in edges([a for st in r["statements"] for a in lst(st["Action"])], esc):
            holders.setdefault(rid, []).append(e["id"])
            if not allowed(rid, r, e): problems.append(f"role {rid}: holds {e['id']} ({e['kind']}), not allowed for a {r.get('risk')} role")

    for b in beh:
        for s in b["steps"]:
            where = f"{b['id']} step {s['n']}"; reasons = []
            r = roles.get(s["role"])
            if not r or r.get("status") != "v3":
                problems.append(f"{where}: role {s['role']} is not a v3 role")
                results.append({"behaviour": b["id"], "step": s["n"], "role": s["role"], "ok": False, "reasons": [f"Step {s['n']} asks for {s['role']}, which is not a role in this template"]}); continue
            rname = r.get("name", s["role"])
            cap = min(r.get("duration_seconds", 3600), LEVEL_CEILING.get(r.get("risk"), 900))
            if not 900 <= s["duration_seconds"] <= cap:
                problems.append(f"{where}: {s['duration_seconds']} s is outside 900 s to {cap} s (the role's cap and its {r.get('risk')} level's ceiling)")
                reasons.append(f"Step {s['n']} asks for {s['duration_seconds'] // 60} minutes, longer than {rname} allows")
            stmts = fill(r["statements"], ROLE_SAMPLE)
            for d in s["demands"]:
                res = fill(d["resource"], SAMPLE)
                for a in d["actions"]:
                    ok = any(any(covers(p, a) for p in lst(st["Action"])) and any(covers(p, res) for p in lst(st["Resource"]))
                             and conditions_fit(st.get("Condition"), fill(d.get("conditions"), SAMPLE)) for st in stmts)
                    if not ok:
                        problems.append(f"{where}: {a} on {d['resource']} is outside role {s['role']}")
                        reasons.append(f"Step {s['n']} demands {a} on {d['resource']}, which {rname} does not allow")
            for e in edges([a for d in s["demands"] for a in d["actions"]], esc):
                if not allowed(s["role"], r, e, b):
                    problems.append(f"{where}: demands {e['id']} ({e['kind']}) outside where the catalogue allows it")
                    reasons.append(f"Step {s['n']} demands an escalation ({e['effect'].rstrip('.')}), which no browser role may do")
            if s["role"] in NARROW_EDGES:
                for d in s["demands"]:
                    arns = lst((d.get("conditions") or {}).get("ArnEquals", {}).get("iam:PolicyARN", []))
                    if not arns or not all("policy/sws-aws-platform-lockdown-" in x for x in arns):
                        problems.append(f"{where}: a roles-narrow demand must name a lockdown pack in iam:PolicyARN")
                        reasons.append(f"Step {s['n']} must name the lockdown pack it attaches")
            name = b.get("session_name", beh_doc.get("session_name", "plan-<id>-s<step>")).replace("<id>", "7f3a9c").replace("<step>", str(s["n"]))
            if not SESSION_NAME.match(name) or not re.fullmatch(r"[A-Za-z0-9_+=,.@-]{2,64}", name):
                problems.append(f"{where}: session name {name} does not fit plan-<id>-s<step> and STS's rules")
            sp = session_policy(s)
            size = len(json.dumps(fill(sp, SAMPLE), separators=(",", ":")))
            if size > 2048:
                problems.append(f"{where}: session policy is {size} characters, over 2,048")
                reasons.append(f"Step {s['n']}'s limits are too long for AWS ({size} of 2,048 characters)")
            results.append({"behaviour": b["id"], "step": s["n"], "role": s["role"], "ok": not reasons, "reasons": reasons})
            if print_policies: print(f"--- {where} as {s['role']} for {s['duration_seconds']} s ({size} chars)\n{json.dumps(sp)}")
        if not as_json: print(f"{b['id']}: {len(b['steps'])} steps" + (" (escalation)" if b.get("escalation") else ""))

    if as_json:
        print(json.dumps({"ok": not problems, "steps": results, "role_edges": holders}, indent=1)); return 1 if problems else 0
    for rid, ids in holders.items():
        print(f"role {rid} holds: {', '.join(ids)}" + ("  (accepted for v1 only, R-029; gone at the lock-down)" if rid in V1_ACCEPTED else ""))
    for x in problems: print("PROBLEM", x)
    print("clean" if not problems else f"{len(problems)} problem(s)")
    return 1 if problems else 0

if __name__ == "__main__":
    a = sys.argv[1:]
    path = a[a.index("--escalation") + 1] if "--escalation" in a else DEFAULT_ESCALATION
    sys.exit(main("--policies" in a, "--json" in a, path))
