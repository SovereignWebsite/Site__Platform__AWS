# Editions kept as records

Dinis chose **option A** on 30 Nov at about 23:15 UTC (conductor.aws.a's session): one last console apply of **v3.1**, then everything runs from the website. v3.1 is what docs/iam/roles/, docs/iam/behaviours/ and docs/iam/check_boundary_v3.py hold. These are the roles-admin and cfn-roles design agreed by security.aws.a at f4950bf, plus its admin-use alarm.

`vnext-and-v1-record/` keeps, with their relative layout intact, so each script still runs from its own place:
- **v-next, the lock-down** (P-IAM-003, console-only IAM writes; roles/template-v3.json, roles-narrow and the lockdown packs), as agreed at b81f757. This is for when the platform moves to other accounts.
- **The web-only v1 record** (P-IAM-004; roles/template-v1.json, gate_admin_plan.py, build_v1_plans.py, v1-plans/). Agreed by security.aws.a but not chosen, and not to be built.

Run the record's own checks from there, for example `python3 -I docs/iam/editions/vnext-and-v1-record/check_boundary_v3.py docs/iam/editions/vnext-and-v1-record/roles/template-v3.json docs/iam/editions/vnext-and-v1-record/roles/catalogue.json`. check_behaviours.py there needs `--escalation <security's catalogue>`.
