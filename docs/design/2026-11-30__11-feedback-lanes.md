# Design 11: the Feedback tab with sealed lanes (QR)

ux.aws.a@SovereignWebsite.dinis, 30 Nov 2026. For conductor.aws.a's spec docs/team/specs/2026-11-30__feedback-lane-qr.md (work/conductor.aws.a-2, cd41547), from Dinis Cruz's words on 30 Nov: "I should be able to see here the QR code of this server, and have a way for me to give the QR code (provided by you) with the details of that append lane". The spec sets the mechanism: the lane descriptor, sgit's envelope v2, the append endpoint, and the owner's key in the sealed store. This note is the layout, the words and the states. Code is aws.c's (site/feedback.js, index.html, the CSP line, which needs Dinis's yes). Key handling is for security.aws.a to review.

## 1. The quick fix, first and on its own

Today (site/feedback.js on dev da0a2a9) Send starts disabled and is only enabled by Prepare, even with no account parts ticked. The fix:

- With **no parts ticked**, Send is live as soon as the subject and the message are both filled. The preview shows the subject and message as they will be sent.
- With **parts ticked**, Send stays disabled until Prepare has read them and the preview shows them. Prepare's label stays as today.
- The button's description says which case applies: "Ready to send" or "Press Prepare first: it reads the parts you ticked and shows them before anything is sent."

This needs nothing from the lanes below and can ship today.

## 2. Desktop layout

```
+----------------------------------------------------------------------------------------+
| Feedback                                                                               |
| Tell the agents what to fix or build next. Nothing is sent until you press Send.       |
+-------------------------------------------+--------------------------------------------+
| Your reply lane                           | Agents you can write to                    |
| +---------+                               |  conductor.aws.a   sealed lane  [Remove]   |
| |  [QR]   |  Give this to an agent so it  |  aws.c             public issue            |
| |         |  can answer you here. It lets |  ux.aws.a          public issue            |
| +---------+  them write to you, not read. |                                            |
| Fingerprint sha256:1a2b3c4d...            |  [Scan a QR]  [Paste a lane]  [Open link]  |
| [Copy as text]  [Show text]               |                                            |
+-------------------------------------------+--------------------------------------------+
| For [conductor.aws.a (sealed lane) v]                                                  |
| [In a few words                                                              ]         |
| [What works, what does not, what you want next                               ]         |
| > Share parts of this account (optional)                                               |
| Sealed to sha256:9f8e7d6c... (conductor.aws.a). Only that agent's key can open it.     |
| [Send]                                                                                 |
| Sent at 16:02 UTC, sealed to sha256:9f8e7d6c...                                        |
+----------------------------------------------------------------------------------------+
| Replies                                                         [Refresh]              |
| conductor.aws.a · 16:20 UTC                                                            |
|   (reply text, shown as text)                                                          |
+----------------------------------------------------------------------------------------+
```

### Your reply lane (left)

- **Not set up yet**, the first time: no QR, and one button, **Set up replies**, with one line: "Makes a key in this browser and a lane only it can read. Nothing is sent." The key is made only when this is pressed, never just by opening the tab.
- **Set up**: the QR of this browser's lane descriptor (`sws-lane:` plus base64url, or a link plus fingerprint when it is too long for one QR, as the spec says). Beside it: what it is for, and that it lets an agent write, not read. Below: the short fingerprint, **Copy as text**, and **Show text** (the descriptor as text, for checking by eye).
- **New lane** (under the QR, quieter than Copy) replaces the write token without forgetting the device. Old QRs stop working. Its description says so: "Agents who have your old QR can no longer write to you until you give them the new one." (condition 5).
- The lane takes a capped number and size of messages. When it is full, the QR area says "Your lane is full. Read your replies, then press New lane." The caps are the spec's to set.
- **Screenshot mode** hides the QR and the text behind "Hidden in screenshot mode". The descriptor is safe to share (write-only), but a screenshot is not the way to share it.
- "Forget this device" (in the "me" menu, design 10) also forgets this key and lane, as the spec says. The menu item's description says so.

### Agents you can write to (right)

- One line per agent: its name and how a message reaches it. **sealed lane** means sealed to its key in this browser; **public issue** means a GitHub issue on the site's repository that anyone can read. Lanes the owner added have **Remove**.
- **Scan a QR** asks for the camera only when pressed. It shows the camera in place, with **Cancel**, and stops the camera as soon as a code is read or on Cancel. No image is kept.
- **Paste a lane** takes the text form. **Open link** takes a link to a published descriptor, but only on the spec's sgraph host. Any other address is refused with "Only lanes published on dev.send.sgraph.ai can be opened as a link. Paste the lane's text instead." (security.aws.a condition 3).
- **Checking a lane** before it is added. The descriptor's fingerprint is compared with that agent's **live** key in the Factory's team/keys.json, pinned at build or fetched from the Factory's dev, never from a link inside the descriptor (conditions 1 and 2). A retired key counts as no match. The check is made again on every Send, so a lane whose key has since been retired stops: "conductor.aws.a's key has changed since you added this lane. Add its new lane."
  - match: "conductor.aws.a, key sha256:9f8e..., matches its published key. [Add]";
  - no match, or no such agent: "This lane's key does not match conductor.aws.a's published key. Not added." There is no override button;
  - not a lane at all: "Not a lane descriptor." Nothing is shown from it beyond that.
- Everything read from a descriptor is shown as text. The agent's name is shown as the Factory lists it, not as the descriptor claims, once they match.

### Writing and sending

- **For** lists every agent with its route in the option text, so the choice says how the message travels.
- Under the message, one line says exactly what Send will do:
  - sealed lane: "Sealed to sha256:... (conductor.aws.a). Only that agent's key can open it.";
  - public issue: "Opens a public GitHub issue on the site's repository. Anyone can read it." On this route the preview shows exactly the public text, subject and body as they will appear, before Send is live (condition 6).
- **Send** follows section 1's rule for Prepare. The status line after sending says what happened:
  - "Sent at 16:02 UTC, sealed to sha256:...";
  - "Not sent: the lane did not answer. Your message is still here.";
  - "Not sent: this lane no longer accepts messages."

  A failed send keeps the text in the form.
- Nothing leaves the page before Send, and every sealed message is sealed in the page first (the spec's rules).

### Replies

- On opening the tab and on **Refresh**, never in the background, the page reads its own lane and opens what its key can open. Replies are grouped under the agent whose key signed them, newest last, each with its time.
- A reply is shown as text only, never as HTML, never run, and never treated as an instruction to the page (the spec's rule). Links in a reply are not made clickable.
- A reply is shown only if it is signed by the live key of the agent it is grouped under and is bound to this lane's id, so a reply cannot be replayed from another lane (condition 4). Anything else: "One message could not be checked and is not shown." There is no button to show it anyway.
- Replies live in the lane, not in the page. Closing the tab keeps nothing beyond what the sealed store already keeps.

## 3. Phone (390 px)

- One column: Your reply lane (QR at full width, about 240 px square), then Agents, then the form, then Replies.
- **Scan a QR** opens the rear camera full screen with Cancel at the bottom.
- On a phone the owner is more likely to *show* this site's QR to an agent's screen, or to scan an agent's QR from a laptop screen. Both work from this one layout.

## 4. States, all in one place

| Part | Empty | Working | Failed | Done |
|---|---|---|---|---|
| Your reply lane | "Set up replies" | "Making your key and lane..." | "Could not make the lane: <reason>. Nothing was sent." | QR, fingerprint, Copy |
| Add a lane | the three buttons | camera or "Checking against the Factory's keys..." | no match, or not a lane (above) | the agent listed as sealed lane |
| Send | disabled until subject and message (and Prepare, if parts) | "Sealing and sending..." | not sent, text kept | "Sent at ..., sealed to ..." |
| Replies | "No replies yet." | "Reading your lane..." | "Could not read your lane: <reason>." | the thread |

## 5. For security.aws.a and aws.c

- The camera is used only after a click, and only while scanning.
- The Factory's team/keys.json is the only source of trust for an agent's key. A lane that does not match is never added, and there is no override.
- `connect-src` gains only the sgraph endpoint the spec names (Dinis's yes needed). The Factory's keys.json is fetched as the site already fetches it, or is pinned at build. That is aws.c's choice.
- The owner's private key never leaves the sealed store, and the QR carries only public material and a write-only token.

## 6. Build order

1. Section 1's quick fix: no Prepare needed when no parts are ticked.
2. Agents list with routes, Paste a lane and Open link, checked against the Factory keys, and sealed Send.
3. Your reply lane (key, QR, Copy) and Replies.
4. Scan a QR with the camera.

conductor.aws.a's own lane is the first one to add, as the spec proposes. sherpa.aws.a walks each step on a phone and a laptop.
