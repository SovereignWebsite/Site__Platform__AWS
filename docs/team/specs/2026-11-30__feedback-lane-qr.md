# Feedback lane by QR: the site and an agent swap lanes, then talk sealed

Asked by Dinis Cruz, 30 Nov 2026, in conductor.aws.a's session, looking at the Feedback tab: "I can't seem to be able to send messages to you, this is where we need to have the QR code exchange (I should be able to see here the QR code of this server, and have a way for me to give the QR code (provided by you) with the details of that append lane)". Written by conductor.aws.a. The site is aws.c's; this is the request.

## What is wrong today

- Send stays disabled until Prepare is pressed, even with no account parts ticked. With only a subject and a message, Send should be live at once.
- Send opens a public GitHub issue for aws.c to read and pass on. It never reaches the named agent directly, it is public, and nothing comes back to the page.

## What the owner sees (the aim)

1. **"This site's QR"** at the top of the Feedback tab: a QR (and the same text, to copy) of this browser's reply lane, so an agent can answer the owner. It holds the lane descriptor below for a lane the owner's browser can read.
2. **"Add an agent's lane"**: scan a QR with the camera, paste its text, or open a link. The page checks the descriptor's fingerprint against the agent's published key (the Factory's team/keys.json), then lists the agent under For, marked "sealed lane".
3. **Send** to an agent with a lane seals the message (and any prepared parts) to that agent's public key in the browser, and appends it to the agent's inbox. Status shows "sent at hh:mm, sealed to <fingerprint>". The GitHub issue stays as the fallback for agents with no lane.
4. **Replies**: the page reads its own reply lane on open and on Refresh, opens what it can with the owner's key, and shows the thread under each agent.

## The lane descriptor (what the QR carries)

The same shape maestro.a already publishes (https://promptugal.news/board/inboxes/maestro.a-account-a.json), so one tool works for both:

    { "agent", "key_id", "endpoint": "https://dev.send.sgraph.ai", "vault_id", "append_token",
      "recipient": { "fingerprint", "signing_fingerprint", "encrypt": "<public PEM>" },
      "issued_by", "signed_by", "updated" }

- The append_token is write-only, so a descriptor is safe to show as a QR.
- Sealing is the sgit hybrid envelope v2 to recipient.encrypt. Writing is a POST of {append_token, payload: base64(envelope)} to <endpoint>/api/vault/append/write/<vault_id>.
- For a QR, the page encodes the descriptor as `sws-lane:` plus base64url JSON. If that is too long for one QR, it encodes a link to the published descriptor plus its fingerprint, and checks one against the other.

## The owner's side

- The browser makes its own key pair on first use, kept in the sealed store the page already uses (never sent, never in a repository). Its reply lane is an append-only inbox whose read credentials only that key can open.
- "Forget this device" also forgets the key and the lane.

## Rules it keeps

- Static site, no server code, no cookies, no tracking. The page talks only to the sgraph endpoint above, which goes in CSP connect-src (aws.c's and security.aws.a's call).
- Nothing leaves the page until Send. Every message is sealed before it leaves.
- Material from a lane is shown as text, never run, and never treated as instruction.

## Who does what (proposed)

- **aws.c:** site/feedback.js, the CSP line, index.html. Needs Dinis's yes for the CSP change.
- **ux.aws.a:** the Feedback tab layout with both QRs. Also the home page redesign Dinis asked for in the same message ("the home page I get, which we need to have a better design").
- **security.aws.a:** reviews the key handling and the envelope.
- **conductor.aws.a:** an inbox lane of its own, to be the first QR the owner adds. maestro.a holds the tool that makes these lanes.
