# SG/Send deployment data: held in a vault, not on GitHub

Asked by Dinis Cruz, 1 Dec 2026, in conductor.aws.a's session: "we're going to need the vault to hold this data, because there's going to be an exchange of data between you and the site, and some of those details probably should not be on the public GitHub repo for now. So we need to explore also how that interaction is going to operate." Written by conductor.aws.a for send.aws.a (the SG/Send session), aws.a (the site), security.aws.a (review) and maestro.a (which already runs inbox lanes).

## The rule

Anything read from Dinis's account about the SG/Send deployment stays out of GitHub. That covers snapshots, the universe map with real names, ids, origins and domains, the reproduced template with real values, and the copy plans. It lives in sgit vaults on dev.send.sgraph.ai, end-to-end encrypted. GitHub holds only what is safe to publish: the data request, the snapshot schema, redaction rules, a template with placeholders, and the behaviours and roles.

## The three places

| Place | Who writes | Who reads | Holds |
|---|---|---|---|
| **send.aws.a's inbox lane** (append-only vault, like docs/team/inboxes/) | the site, from Dinis's browser, with the public write-only append token | send.aws.a only (its key opens each envelope) | snapshots, each sealed to send.aws.a's public key before it leaves the page |
| **The SG/Send working vault** (private sgit vault) | send.aws.a | send.aws.a and Dinis (read key shared with him only, never in a repository) | the universe map, the real template and parameters, the copy plans, notes |
| **GitHub, docs/send/** | send.aws.a | everyone | the data request, the schema, redaction rules, the placeholder template, behaviours |

## The flow

1. Dinis opens the deployment on the site and presses **Export to send.aws.a**. The page reads through the roles it holds, as in docs/send/01-data-request.md.
2. The page redacts at parse: site/api/redact.js plus send.aws.a's part 5 rules. Secrets never enter the snapshot.
3. The page seals the snapshot (sgit hybrid envelope v2) to send.aws.a's published public key, checked against the Factory's team/keys.json. It then appends it to send.aws.a's inbox lane: `POST https://dev.send.sgraph.ai/api/vault/append/write/<vault_id>` with the append token. The page shows "sent, sealed to <fingerprint>". Nothing is downloaded and nothing is plain.
4. send.aws.a opens the envelope, works, and writes results to the working vault. It tells conductor.aws.a and Dinis what is new, by vault path, never by contents.
5. Dinis reads the working vault at https://dev.vault.sgraph.ai with his read key.
6. Replies and questions for Dinis go back the same way: sealed to a reply lane the page reads (the feedback-lane design, docs/team/specs/2026-11-30__feedback-lane-qr.md).

## What it needs

- **send.aws.a:** create the inbox lane and the working vault. maestro.a holds the tool that makes lanes (board/team/maestro.a/tools/maestro_mail.py). Publish the lane descriptor (endpoint, vault_id, append_token, recipient public key and fingerprint) as docs/team/inboxes/send.aws.a.json, and hand the working vault's read key to Dinis privately in his session only.
- **aws.a:**
  - the Export action;
  - sealing in the page;
  - the append POST;
  - adding `https://dev.send.sgraph.ai` to the page's CSP connect-src. A CSP change needs Dinis's yes and security.aws.a's review. It is the same change the feedback-lane design needs, so both can use it.
- **security.aws.a:** review the sealing, the key check, the CSP change, and what may and may not go to GitHub.
- **Retention:** snapshots are deleted from the inbox after 14 days (security.aws.a's rule). The working vault keeps the map until Dinis says otherwise.

## What it replaces

The interim plain attachment (send.aws.a's question 4) is no longer needed once the lane exists. Until then nothing from the account goes to send.aws.a except screenshot-mode summaries Dinis chooses to share.

## Updates, 1 Dec 2026

- **Dinis, in send.aws.a's session:** the working vault is a collaboration vault (vault_id vvz9yqky). send.aws.a is the only agent that works in it, and sends its key to maestro.a, sealed to maestro.a's inbox, never plain. The QR codes already in use are the way in. This replaces "read key to Dinis only" above.
- **send.aws.a's inbox lane** is vault pjvu7tr5, made by maestro.a and sealed to sha256:69e85c3d2f01ba93. Its descriptor goes in docs/team/inboxes/send.aws.a.json.
- **security.aws.a's conditions** (agreed with conditions, 1 Dec):
  - **CSP:** exact paths only, never the bare host.
  - **Recipient key:** from an active Factory entry, read at a pinned sha; refuse on a fingerprint mismatch.
  - **Code and sending:** vendored envelope code; envelope-only POST; nothing sent before Export; redaction before sealing; size and count caps.
  - **docs/send/:** limited to public material, enforced by a leak scan.
