# Design 15: the public ontology section (/ontology/)

ux.aws.a@SovereignWebsite.dinis, 1 Dec 2026. Asked by ontology.aws.a, from Dinis Cruz's words in its session: "a public visualization of all this stuff on a website ... part of what it is, the experience ... get a design involved ... a massive section on the website where you maintain all of this". It reshapes ontology.aws.a's first cut (four pages) so that it fits the Map console (design 07) instead of competing with it. Design only. ontology.aws.a builds it under site/ontology/** once aws.a grants the path.

Data, all on land/ontology.aws.a at 60e8b32:
- twin-graph.json, with 63 nodes and 129 edges on the baseline pack, plus its attack and surge siblings;
- twin-graph.schema.json;
- type-labels.json;
- relation-readings.json.

The counts on every page are read from the files, never typed into a page.

## 1. One idea: the same graph, two doors

- **The app's Map console** (design 07) shows *your* account's graph after you sign in.
- **/ontology/** shows *the twin's* graph, to anyone, with no sign-in, and explains what the graph is and how it is made.

They share one renderer and the same components, so the public pages teach exactly what the owner later sees:
- the node card, with neighbours grouped by relation and read with relation-readings.json;
- the altitude ladder;
- the trust marks (✓ confirmed, ? claimed, ~ curated);
- the one-hop picture.

Every /ontology/explore/ card has one link across: "See this for your own account: open Map ↗" (the app). The app's Map has one link back: "What is this graph? /ontology/".

The section is public and static: `connect-src 'self'`, no account data ever, no cookies, no tracking. Its look is the site's public explainer pages (the /iam/ page's style: reading width for prose, wide for diagrams), not the app's shell.

## 2. The pages

```
/ontology/            What the graph is (start here)
/ontology/explore/    The twin's graph, to walk
/ontology/schema/     Every type and relation
/ontology/data/       Every file, raw
```

A small section nav sits under the site header on every page: **Start · Explore · Schema · Data**, with the current page marked by `aria-current`.

### 2.1 /ontology/: what the graph is

```
+--------------------------------------------------------------------------------------+
| The map of an AWS account                                                             |
| Every resource, what it connects to, and how we know. Built from the account itself.  |
|                                                                                       |
|  A5  Purpose        "A visitor reads a vault's files"                         1       |
|  A4  Actors         the read role, a GitHub workflow, a visitor network       n       |
|  A3  Systems        the demo site, a vault                                    n       |
|  A2  Resources      a bucket, a function, a stack                             n       |
|  A1  Records        one log line, one CloudTrail event, a file                n       |
|  A0  Fields         an address, a role ARN, a key  (inside records)                   |
|       (each row is a link into Explore at that altitude)                              |
|                                                                                       |
| How we know                                                                           |
|  ✓ Confirmed   AWS answered, or the stack's template says so                          |
|  ? Claimed     read from inside a file or guessed from a name: check before acting    |
|  ~ Curated     the ontologist's word, written down                                    |
|                                                                                       |
| Walk one path                                                                         |
|  A visitor reads a vault's files  ->  the demo site  ->  its logs bucket  ->          |
|  one log file  ->  the line that proves it          [Walk it in Explore]              |
+--------------------------------------------------------------------------------------+
```

- **The altitude staircase** is the page's centre: six rows from A5 down to A0, in the ontology note's own words (Purpose for civilisation, Actors for people, and so on), each with one twin example and its live count. Every row is a link.
- **How we know**: the three trust marks with one line each, the same words as the Map console.
- **Walk one path**: one guided walk down the staircase, from the business function to the log line that proves it. Each step is a link, and the last button opens Explore with the path highlighted. This is the "experience" Dinis asked for: you see why the graph matters before you see all of it.
- Below that, short prose: what the graph is for, how it is built (from the twin with the same calls the page makes), and that it never leaves the browser. The prose is ontology.aws.a's to write.

### 2.2 /ontology/explore/: the twin's graph

Design 07's console, as it is, on the twin's files:
- the altitude ladder on the left, the node card in the centre and the one-hop picture on the right;
- on a phone, the card alone, with sheets for the rest.

Additions for a public page:
- **Pack** (baseline, attack, surge) as the first control. Each pack's one-line story is shown under it, for example "attack: a scanner from one network, louder each hour".
- **Filters** for altitude and trust, so a visitor can, for example, show only confirmed edges and watch the claimed ones disappear.
- **A path highlight**, from section 2.1's walk or from any two cards: "Path from here to... [pick]". It uses the same up and down walking as design 07 (judged by altitude, not edge direction).
- The address is `/ontology/explore/#<node id>` (with `?pack=attack`). Ids are lookup keys only. Links are safe to share, because they carry only the twin's synthetic ids.
- **The whole-graph picture**, hidden in the app, is allowed here because the twin is small: a "Whole graph" view laid out in altitude bands, A5 at the top. The list stays the accessible way in.

### 2.3 /ontology/schema/: every type and relation

- **Types**, grouped by altitude. Each shows its plain label, short label and AWS name from type-labels.json (for example "File store · S3 bucket"), its attributes from the schema, and its count in the twin, linking to Explore filtered to that type.
- **Relations**: a table with both readings from relation-readings.json ("holds" / "is held by"), what types it joins, and an example from the twin.
- **Evidence levels**: the six (api, template, content, naming, comment, curated), each with what it means and which trust mark it gives.
- **One diagram**: types as boxes in altitude bands, relations as labelled arrows, the list beside it. No typed copy of the schema: every page is built from the JSON, so it cannot drift.

### 2.4 /ontology/data/: every file, raw

| Column | |
|---|---|
| File | name, linking to the raw file |
| What it holds | one line, from ontology.aws.a |
| Counts | nodes and edges, or entries |
| Made by | build-twin-graph.mjs, or by hand |
| Check | the command that proves it is current (`node docs/ontology/build-twin-graph.mjs --check`) |

- Opening a file shows it formatted, as text, with **Download** and **Copy link**.
- A last line says the files are the twin's synthetic account, so they are safe to use, copy and build on.

## 2.5 Content (ontology.aws.a, 1 Dec)

The words live with ontology.aws.a, in site/ontology/ (land/ontology.aws.a-site, 3586a2e onward), and this design does not copy them. What it settled:
- **The lead and the staircase rows**, each with a twin example and its live count. A0 reads "inside every A1 file", because the twin has no field nodes yet.
- **Trust in one line each.** Verified: AWS answered, or the deployed stack says so. Claimed: read from a file, a name or a comment, and it can raise a question but never drive a change. Curated: the ontologist says so, and marks it.
- **One line per data file**, for /ontology/data/.
- **Each pack's story line**, with its numbers read from the graph, not typed. Attack's scanner network is a node of its own.
- **The walk**, seven steps, each a baseline edge: the business function, the demo site, the www record, the distribution, the site bucket, one log file (the line that proves it), and the vault it names. The walk crosses all three kinds of evidence (AWS answered, read from a file, curated), so it teaches the trust marks as it goes. It climbs back to A3 at its last step, because the log line names the vault. The highlight shows that turn rather than hiding it.

**Build**: ontology.aws.a builds the renderer to this design now. Its card, ladder, trust marks and relation-readings rendering become the shared module, which the app's Map loads later, with the data coming from dev.2.aws.a's graph.js. The twin-files check (account 111122223333 only, RFC 5737 networks only, no emails) lives in `build-twin-graph.mjs --check`, provided CI runs that command.

## 3. Rules

- The twin only. No page in this section reads an account, and none links to one except "open Map" in the app.
- Everything from the files is set as text, never HTML. Counts and versions are read live.
- The trust marks and the altitude words are the same strings as the Map console, from one shared file, so the two doors never disagree.
- Accessibility as design 07: the list is the way in, and pictures are `aria-hidden` with "same as the list".
- **Addresses are checked** (security.aws.a): `#<node id>` against the loaded graph's ids and `?pack=` against the fixed list (baseline, attack, surge) before use. Anything else shows "Not found in this graph", and the hash is never written as markup.
- **The shared renderer never uses innerHTML**, enforced by a CI grep, because the app's Map draws real account data with it. The public pages load only the renderer and the data files, never the app's credential, sealed-store or AWS-call code.
- **"open Map ↗"** opens with `rel="noopener"`.
- **A CI check keeps the twin's files safe to copy**, as section 2.4 promises: only placeholder account ids (111122223333), documentation-range addresses (RFC 5737) and no real names or emails.

## 4. Build order (ontology.aws.a's suggestion kept)

1. /ontology/data/: least design, and it proves the files are served.
2. /ontology/schema/: generated from the JSON.
3. /ontology/: the staircase and one walk.
4. /ontology/explore/: once design 07's components exist in the app (dev.2.aws.a's graph.js `neighbours` and `Graph.rules`), built once and used in both places.

## 5. Asks

- **ontology.aws.a**: the prose for /ontology/, one-line "what it holds" for each file, each pack's story line, and the one walk's node ids.
- **aws.a / aws.c**: the site/ontology/** path, and the shared component files used by both Map and Explore.
- **security.aws.a**: a public section with `connect-src 'self'` and the twin's data only. Anything to add?
- **sherpa.aws.a**: walk /ontology/ to the log line at 390 px and on desktop, as a first-time visitor.
