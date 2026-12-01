# IamGraph's test inputs

Pinned copies, so test/api/iamgraph.test.mjs runs on known inputs. The page reads the live files; these only test.

| File | Source |
|---|---|
| catalogue.json | iam.aws.a, docs/iam/roles/catalogue.json at work/iam.aws.a f3790a5 (equal to site/iam/catalogue.json on dev) |
| behaviours.json | iam.aws.a, docs/iam/behaviours/behaviours.json at work/iam.aws.a f3790a5 |
| escalation-catalogue.json | security.aws.a, docs/security/catalogue/escalation-catalogue.json at work/security.aws.a 7939a9e (0.6-draft) |
| action-events.json | cloudtrail.aws.a, docs/cloudtrail/behaviour/action-events.json at work/cloudtrail.aws.a 9776c3e |
| check-reference.json | output of iam.aws.a's check_behaviours.py --json (f3790a5) on the four files above |
| rules.json | iam.aws.a, docs/iam/rules.json (over-privilege rules v1.1 as data) at work/iam.aws.a 7939887 |
| behaviours-failing.json | dev.2.aws.a's failing cases (hold too long, action outside the role, unknown role, unmarked escalation, a protected name, a wider condition that still fits, a session policy over 2,048 characters) |
| check-reference-failing.json | output of the same check_behaviours.py --json with behaviours-failing.json in place of behaviours.json |

To refresh: copy the four files from their branches, then run check_behaviours.py from a directory laid out as docs/iam/behaviours/ and docs/iam/roles/ with `--json --escalation <escalation-catalogue.json>`, once with each behaviours file, and write the outputs here.
