#!/usr/bin/env python3
"""Check AWS behaviour policies against the role catalogue and the escalation catalogue. No AWS call, no cfn-lint.

For each behaviour, each step's demands are its session policy, so the step gets exactly what it demands, for its
duration, inside its role. The check:
  1. the step's role exists and is in v3; duration is between 900 s (the STS minimum) and the role's own cap;
  2. every demanded action, on its demanded resource, is allowed by one of the role's statements (the catalogue's
     statements are the role's policy and boundary), and where both name a condition key with the same operator,
     the demand's values are a subset of the role's;
  3. no step demands an escalation action (escalation.json) unless the behaviour is marked escalation, and then
     only through roles-admin;
  4. no role outside roles-admin and cfn-roles holds an escalation action at all;
  5. each step's session policy, with placeholders filled at realistic lengths, fits 2,048 characters.
With --policies it prints each step's session policy, as the page would send it.

Usage: python3 -I docs/iam/behaviours/check_behaviours.py [--policies]
Exit 0 when clean. Written by iam.aws.a, 30 Nov 2026.
"""
import fnmatch, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
SAMPLE = {"<account>": "123456789012", "<region>": "eu-west-2", "<zone>": "Z0123456789ABCDEFGHIJ",
          "<name>": "app.example-site-name.co.uk", "<type>": "CNAME", "<action>": "UPSERT",
          "<bucket>": "a-bucket-name-of-a-realistic-length-1234", "<role>": "dns-edit-records",
          "<changeset>": "plan-2026-11-30T17-40-00Z-0123abcd"}
ROLE_SAMPLE = {"${AWS::AccountId}": "123456789012", "${AWS::Region}": "eu-west-2"}
ESCALATION_HOLDERS = {"roles-admin", "cfn-roles"}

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

def main(print_policies=False):
    roles = {r["id"]: r for r in json.load(open(os.path.join(HERE, "..", "roles", "catalogue.json")))["roles"]}
    beh = json.load(open(os.path.join(HERE, "behaviours.json")))["behaviours"]
    esc = json.load(open(os.path.join(HERE, "escalation.json")))["entries"]
    esc_actions = {a.lower(): e["id"] for e in esc for a in e["actions"]}
    def escalation_of(action):
        return next((i for a, i in esc_actions.items() if fnmatch.fnmatchcase(action.lower(), a) or fnmatch.fnmatchcase(a, action.lower())), None)
    problems = []

    for rid, r in roles.items():
        if r.get("status") != "v3": continue
        for st in r["statements"]:
            for a in lst(st["Action"]):
                e = escalation_of(a)
                if e and rid not in ESCALATION_HOLDERS: problems.append(f"role {rid}: holds {a}, an escalation ({e})")

    for b in beh:
        for s in b["steps"]:
            where = f"{b['id']} step {s['n']}"
            r = roles.get(s["role"])
            if not r or r.get("status") != "v3": problems.append(f"{where}: role {s['role']} is not a v3 role"); continue
            if not 900 <= s["duration_seconds"] <= r.get("duration_seconds", 3600):
                problems.append(f"{where}: {s['duration_seconds']} s is outside 900 s to the role's {r.get('duration_seconds')} s")
            stmts = fill(r["statements"], ROLE_SAMPLE)
            for d in s["demands"]:
                res = fill(d["resource"], SAMPLE)
                for a in d["actions"]:
                    ok = any(any(covers(p, a) for p in lst(st["Action"])) and any(covers(p, res) for p in lst(st["Resource"]))
                             and conditions_fit(st.get("Condition"), fill(d.get("conditions"), SAMPLE)) for st in stmts)
                    if not ok: problems.append(f"{where}: {a} on {d['resource']} is outside role {s['role']}")
                    e = escalation_of(a)
                    if e and not (b.get("escalation") and s["role"] == "roles-admin"):
                        problems.append(f"{where}: demands {a}, an escalation ({e}), outside an escalation behaviour's roles-admin step")
            sp = session_policy(s)
            size = len(json.dumps(fill(sp, SAMPLE), separators=(",", ":")))
            if size > 2048: problems.append(f"{where}: session policy is {size} characters, over 2,048")
            if print_policies: print(f"--- {where} as {s['role']} for {s['duration_seconds']} s ({size} chars)\n{json.dumps(sp)}")
        print(f"{b['id']}: {len(b['steps'])} steps" + (" (escalation)" if b.get("escalation") else ""))

    holders = sorted({rid for rid, r in roles.items() if r.get("status") == "v3" for st in r["statements"] for a in lst(st["Action"]) if escalation_of(a)})
    print(f"roles holding an escalation action: {', '.join(holders) or 'none'}")
    for x in problems: print("PROBLEM", x)
    print("clean" if not problems else f"{len(problems)} problem(s)")
    return 1 if problems else 0

if __name__ == "__main__":
    sys.exit(main("--policies" in sys.argv))
