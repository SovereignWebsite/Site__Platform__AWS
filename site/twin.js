// The twin: a synthetic AWS that answers the same endpoints, in the same wire formats, inside the page.
// Dinis Cruz, 23 Nov 2026: "the code either hits the AWS from the browser ... or it hits the twin, but the code
// should not know the difference"; "let's create a whole AWS environment that is fully synthetic using the
// digital twins ... even good for demos ... And then we'll wire up the real data."
// Everything here is made up: account 111122223333 is the example account AWS uses in its own documentation.
// It checks that calls are signed (an Authorization header with a twin access key), as AWS would.
(function (root) {
  "use strict";
  var ACCOUNT = "111122223333", REGION = "eu-west-2";
  // Demo packs: each is a whole synthetic world; loading one changes what every view shows.
  // Dinis, 23 Nov 2026: "imagine like you can have multiple twins data sets"; "here's the attack ... or this
  // some extra traffic flying around".
  // Design 02 step 2: a pack is data, not code, in the shape of site/twin/packs/<id>.json (a test keeps the two equal
  // until the page loads the files): a seed, the generators to run in order with their parameters, and where it
  // shows. The generators are code (G, in build()); a pack only names them, and an unknown name is an error.
  var PACKS = {
    baseline: { id: "baseline", title: "Normal day", about: "A small site behind CloudFront, its logs written by Firehose, two vaults in use.", seed: 20261123,
      generate: [
      {"gen": "s3.cors"},
      {"gen": "site.static"},
      {"gen": "cloudfront.traffic", "days": [20, 21, 22], "hours": [9, 10, 11], "perHour": 25},
      {"gen": "lambda.dependencies"},
      {"gen": "cloudtrail.demo"},
      {"gen": "site.archive", "pages": 1203},
      {"gen": "site.dotted"},
      {"gen": "iam.roles"}
      ] },
    attack: { id: "attack", title: "Attack in progress", about: "One address scanning for secrets and admin pages, then trying path traversal on the vault API, among normal visitors.", seed: 20261123, see: {"label": "the CloudFront logs of 22 Nov, 11:00", "bucket": "logs", "prefix": "cloudfront/2026/11/22/11/"},
      generate: [
      {"gen": "s3.cors"},
      {"gen": "site.static"},
      {"gen": "cloudfront.traffic", "days": [20, 21, 22], "hours": [9, 10, 11], "perHour": 25, "probe": {"day": 22, "ip": "203.0.113.66", "perHourStep": 15}},
      {"gen": "lambda.dependencies"},
      {"gen": "cloudtrail.demo"},
      {"gen": "site.archive", "pages": 1203},
      {"gen": "site.dotted"},
      {"gen": "iam.roles"}
      ] },
    surge: { id: "surge", title: "Traffic surge", about: "Ten times the usual visitors, most of them on one vault's files.", seed: 20261123, see: {"label": "the CloudFront logs of 22 Nov, 11:00", "bucket": "logs", "prefix": "cloudfront/2026/11/22/11/"},
      generate: [
      {"gen": "s3.cors"},
      {"gen": "site.static"},
      {"gen": "cloudfront.traffic", "days": [20, 21, 22], "hours": [9, 10, 11], "perHour": 250, "hot": "/vault/vault-demo-001/files", "hotShare": 0.7},
      {"gen": "lambda.dependencies"},
      {"gen": "cloudtrail.demo"},
      {"gen": "site.archive", "pages": 1203},
      {"gen": "site.dotted"},
      {"gen": "iam.roles"}
      ] }
  };
  var pack = "baseline";
  try { var qp = new URLSearchParams(root.location.search).get("pack"); if (qp && own(PACKS, qp)) pack = qp; else { var sp = localStorage.getItem("sws-aws-twin-pack"); if (sp && own(PACKS, sp)) pack = sp; } } catch (e) { /* none */ }
  var enc = new TextEncoder();
  // Who is where (design 03's split, architect.aws.a 23 Nov): every address is in the RFC 5737 documentation ranges,
  // one /24 per kind of client, so a filter on one network (or the graph's actor-net node) is one kind of client.
  //   visitors: 198.51.100.1 to .239 (198.51.100.240/28 is kept for EC2 public addresses); one rnd() per visitor
  //   attacker: 203.0.113.0/24 (the probe's address is in the attack pack)
  //   operator: 192.0.2.0/24, its calls in CloudTrail from 192.0.2.7
  var OPERATOR_IP = "192.0.2.7", EC2_PUBLIC = "198.51.100.240/28";
  var VISITOR_IPS = (function () {
    var out = [], i;
    for (i = 1; i < 240; i++) out.push("198.51.100." + i);
    return out;
  })();

  // ---- deterministic synthetic data: named random streams (design 02) ----
  // Each consumer draws from its own stream, so adding one never shifts the numbers another one gets. v0's data is
  // the "v0" stream with v0's seed, so step 1 gives byte-for-byte v0's output; latency has its own, as before, so the
  // data never depends on how many calls came first.
  var streams = {};
  var DELETED_KEEP = 50; // deleted stacks kept per account once their name is used again (see cloudformation.createStack)
  function rng(name, seed) {
    if (streams[name]) return streams[name];
    var s = seed;
    return (streams[name] = function () { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; });
  }
  function rnd() { return rng("v0", thePack().seed)(); } // one stream for v0's generators, as before
  function pick(a) { return a[Math.floor(rnd() * a.length)]; }
  function lag() { return rng("latency", 7)(); }
  function pad(n, w) { n = String(n); while (n.length < (w || 2)) n = "0" + n; return n; }

  // What the stream's processor (demo-log-enricher) adds to each line: the country (from the edge here; a real
  // enricher would use the client address) and the vault id named in the path. No randomness, so the data is unchanged.
  var COUNTRY = { LHR: "GB", DUB: "IE", AMS: "NL" };
  function enrich(l) { l.country = COUNTRY[l.x_edge_location.slice(0, 3)] || ""; var v = /^\/vault\/([^/]+)\//.exec(l.cs_uri_stem); l.vault_id = v ? v[1] : ""; return l; }
  function gzip(bytes) {
    return new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer().then(function (b) { return new Uint8Array(b); });
  }
  function deflateRaw(bytes) {
    return new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer().then(function (b) { return new Uint8Array(b); });
  }
  var CRC = (function () { var t = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(b) { var c = 0xffffffff; for (var i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  // Entry times in DOS form: 18 Nov 2026 16:50, just before the object's own LastModified.
  var DOS_DATE = ((2026 - 1980) << 9) | (11 << 5) | 18, DOS_TIME = (16 << 11) | (50 << 5);
  // A real zip (deflate entries, central directory at the end), so the page reads it by byte ranges.
  function makeZip(files) {
    return Promise.all(files.map(function (f) { var raw = enc.encode(f[1]); return deflateRaw(raw).then(function (d) { return { name: enc.encode(f[0]), raw: raw, data: d, crc: crc32(raw) }; }); }))
      .then(function (es) {
        var parts = [], central = [], off = 0;
        es.forEach(function (e) {
          var h = new DataView(new ArrayBuffer(30));
          h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x800, true); h.setUint16(8, 8, true);
          h.setUint16(10, DOS_TIME, true); h.setUint16(12, DOS_DATE, true); h.setUint32(14, e.crc, true);
          h.setUint32(18, e.data.length, true); h.setUint32(22, e.raw.length, true); h.setUint16(26, e.name.length, true);
          parts.push(new Uint8Array(h.buffer), e.name, e.data);
          var c = new DataView(new ArrayBuffer(46));
          c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x800, true); c.setUint16(10, 8, true);
          c.setUint16(12, DOS_TIME, true); c.setUint16(14, DOS_DATE, true); c.setUint32(16, e.crc, true); c.setUint32(20, e.data.length, true);
          c.setUint32(24, e.raw.length, true); c.setUint16(28, e.name.length, true); c.setUint32(42, off, true);
          central.push(new Uint8Array(c.buffer), e.name);
          off += 30 + e.name.length + e.data.length;
        });
        var cdSize = central.reduce(function (s, p) { return s + p.length; }, 0);
        var end = new DataView(new ArrayBuffer(22));
        end.setUint32(0, 0x06054b50, true); end.setUint16(8, es.length, true); end.setUint16(10, es.length, true);
        end.setUint32(12, cdSize, true); end.setUint32(16, off, true);
        return new Response(new Blob(parts.concat(central, [new Uint8Array(end.buffer)]))).arrayBuffer().then(function (b) { return new Uint8Array(b); });
      });
  }

  // ---- design 02, step 1: a journal folded into a world ----
  // Every fact in the synthetic account is an entry in one append-only journal, and the world the services answer
  // from is the entries applied in order (design 02, docs/architecture/, architect.aws.a). A pack appends entries;
  // later, generators, scenarios, actors, edits and feeds will too. Services read the world and turn every write
  // into an entry, with the caller as its actor. An entry: { seq, t, actor, op, target, data, why, source }.
  // Bodies stay lazy: data.body is a recipe ({ text }, { gzipText } or { zip: [[name, text], ...] }), made into
  // bytes the first time something reads it, then kept, as v0 kept its promises.
  var journal = [];
  // Maps keyed by request values (bucket, key, role, change set names) have no prototype, so a name such as
  // "__proto__" or "constructor" is only ever a missing entry (security.aws.a's note on 88831eb).
  function map() { return Object.create(null); }
  function emptyWorld() { return { objects: map(), cors: map(), roles: map(), iam: map(), template: null, stackStatus: "CREATE_COMPLETE", stackUpdated: null, stackEvents: [], changeSets: map(), requests: map(), pending: [], marks: [], accounts: map() }; }
  function bodyOf(spec) {
    if (spec.gzipText != null) return gzip(enc.encode(spec.gzipText));
    if (spec.zip) return makeZip(spec.zip);
    return Promise.resolve(enc.encode(spec.text));
  }
  function lazyObject(d) {
    var o = { type: d.type, modified: d.modified, spec: d.body }, made = null;
    Object.defineProperty(o, "body", { enumerable: false, get: function () { return made || (made = bodyOf(o.spec)); } });
    return o;
  }
  // One small function per operation on the world: (world, entry) -> world changed in place.
  var OPS = {
    "s3.putObject": function (w, e) { var d = e.data; (w.objects[d.bucket] = w.objects[d.bucket] || map())[d.key] = lazyObject(d); if (d.bucket === B.logs) { delete w._hours; delete w._lambdaLogs; } },
    "s3.putBucketCors": function (w, e) { w.cors[e.data.bucket] = JSON.parse(JSON.stringify(e.data.cors)); },
    "s3.addCorsRule": function (w, e) { w.cors[e.data.bucket].CorsRules.push(JSON.parse(JSON.stringify(e.data.rule))); },
    "iam.createRole": function (w, e) { w.roles[e.data.name] = JSON.parse(JSON.stringify(e.data.trust)); if (e.data.details) w.iam[e.data.name] = JSON.parse(JSON.stringify(e.data.details)); },
    "iam.updateAssumeRolePolicy": function (w, e) { w.roles[e.data.name] = JSON.parse(JSON.stringify(e.data.trust)); },
    "cloudformation.loadTemplate": function (w, e) { w.template = e.data.body; },
    "cloudformation.createChangeSet": function (w, e) { w.changeSets[e.data.name] = e.data.body; },
    // The hub stack's update: status, last-updated time and two events, newest first (cloudformation.aws.a's patch 01).
    "cloudformation.executeChangeSet": function (w, e) {
      var t = e.data.t || e.t.replace(/\.\d+Z$/, "Z");
      w.template = w.changeSets[e.data.name]; w.stackStatus = "UPDATE_COMPLETE"; w.stackUpdated = t;
      w.stackEvents = [[t, "sws-aws-platform", "AWS::CloudFormation::Stack", "UPDATE_COMPLETE"], [t, "sws-aws-platform", "AWS::CloudFormation::Stack", "UPDATE_IN_PROGRESS", "User Initiated"]].concat(w.stackEvents || []);
    },
    "cloudcontrol.requestFailed": function (w, e) { w.requests[e.data.token] = e.data.message; },
    // ---- Customer accounts (deploy plan step 4): stacks in another account, keyed account -> "region/name" ----
    "cloudformation.createStack": function (w, e) {
      var d = e.data, a = w.accounts[d.account] || (w.accounts[d.account] = { stacks: map() }), key = d.region + "/" + d.name, was = a.stacks[key];
      // A name used again after a delete: the deleted stack stays, found by its stack id (and in ListStacks), as AWS keeps it.
      // Only the last DELETED_KEEP of them per account, so create, delete and reuse cycles cannot grow the world without
      // end (security.aws.a's nit on 5591cad; the twin's bound, AWS keeps deleted stacks for 90 days).
      if (was && was.status === "DELETE_COMPLETE") {
        var gone = a.deleted || (a.deleted = map()); gone[was.stackId] = was;
        var ks = Object.keys(gone); for (var q = 0; q < ks.length - DELETED_KEEP; q++) delete gone[ks[q]];
      }
      a.stacks[key] = { name: d.name, kind: d.kind, mode: d.mode || null, region: d.region, account: d.account, stackId: d.stackId, roleArn: d.roleArn || null,
        params: d.params, created: e.t, status: "CREATE_IN_PROGRESS", resources: map(), outputs: [], ids: d.ids,
        events: [{ id: d.stackId.split("/").pop() + "-" + e.seq, t: e.t, logical: d.name, physical: d.stackId, type: "AWS::CloudFormation::Stack", status: "CREATE_IN_PROGRESS", reason: "User Initiated" }] };
    },
    "cloudformation.deleteStack": function (w, e) {
      var d = e.data, acc = w.accounts[d.account], st = acc && acc.stacks[d.region + "/" + d.name];
      if (!st) return;
      st.status = "DELETE_IN_PROGRESS";
      st.events.unshift({ id: st.stackId.split("/").pop() + "-" + e.seq, t: e.t, logical: d.name, physical: st.stackId, type: "AWS::CloudFormation::Stack", status: "DELETE_IN_PROGRESS", reason: "User Initiated" });
    },
    // One resource's (or the stack's own) step, emitted by the clock: newest first in events, as AWS lists them.
    "cloudformation.stackEvent": function (w, e) {
      var d = e.data, acc = w.accounts[d.account], st = acc && acc.stacks[d.region + "/" + d.name];
      if (!st) return; // a stack step with no stack (a journal cut before its create): nothing to apply
      st.events.unshift({ id: st.stackId.split("/").pop() + "-" + e.seq, t: e.t, logical: d.logical, physical: d.physical || "", type: d.type, status: d.status, reason: d.reason || "" });
      if (d.logical === d.name) { st.status = d.status; if (d.outputs) st.outputs = d.outputs; }
      else st.resources[d.logical] = { type: d.type, physical: d.physical || (st.resources[d.logical] || {}).physical || "", status: d.status, t: e.t, reason: d.reason || "" };
      // What a delete leaves behind stays in the account (the retained bucket, policy and log group), by name.
      if (d.status === "DELETE_SKIPPED" && st.resources[d.logical].physical) (acc.retained || (acc.retained = map()))[d.type + " " + st.resources[d.logical].physical] = true;
    },
    // A marker a scenario or test can schedule (the clock's own op): the world keeps the labels in order.
    "clock.mark": function (w, e) { w.marks.push(e.data.label); }
  };
  // An entry may schedule later entries (e.schedule: [{ at, op, target, data, actor, why }]); they wait in the world's
  // pending list, so a refold rebuilds the list, and leave it when the clock emits them (e.settles: { from, i }).
  function apply(w, e) {
    var f = OPS[e.op]; if (!f) throw new Error("twin: no operation " + e.op); f(w, e);
    if (e.settles) w.pending = w.pending.filter(function (p) { return !(p.from === e.settles.from && p.i === e.settles.i); });
    if (e.schedule) e.schedule.forEach(function (x, i) { w.pending.push({ at: x.at, from: e.seq, i: i, entry: x }); });
    return w;
  }
  function fold(entries) { return entries.reduce(apply, emptyWorld()); }
  // ---- The twin's clock (design 02 step 5, brought forward for deploy step 4; architect.aws.a's rules, 23 Nov) ----
  // now() is the twin's time: real time plus an offset, or frozen while paused; tick(ms) moves it on. Scheduled entries
  // are emitted by catch-up only, each with t = its own at, in at order (ties: the scheduling entry's seq, then its
  // place in that entry's list), so the journal depends on the clock alone, never on who read the twin or when.
  // Catch-up runs on tick, before any new entry is recorded, and on a read while the clock runs.
  var clock = { offset: 0, frozen: null };
  function nowMs() { return clock.frozen != null ? clock.frozen : Date.now() + clock.offset; }
  function nowIso() { return new Date(nowMs()).toISOString(); }
  var settling = false;
  function settle() {
    if (settling || !state) return;
    settling = true;
    try {
      var upTo = nowMs();
      for (;;) {
        var due = state.pending.filter(function (p) { return Date.parse(p.at) <= upTo; });
        if (!due.length) break;
        due.sort(function (a, b) { return Date.parse(a.at) - Date.parse(b.at) || a.from - b.from || a.i - b.i; });
        var p = due[0], x = p.entry;
        append({ t: p.at, actor: x.actor || "twin", op: x.op, target: x.target, data: x.data, why: x.why || "clock.settle", source: "clock",
          settles: { from: p.from, i: p.i }, schedule: x.schedule });
      }
    } finally { settling = false; }
  }
  // A schedule tree is checked whole before anything is appended (architect.aws.a's review of 4aca0ee): every op known,
  // every at a time and never before the entry (or step) that schedules it. Otherwise refused, journal unchanged.
  function checkSchedule(list, notBefore, depth) {
    if (!Array.isArray(list) || depth > 16) throw new Error("twin: a schedule is a list, at most 16 deep");
    return list.map(function (x) {
      if (!x || !own(OPS, x.op)) throw new Error("twin: no operation " + (x && x.op));
      var at = Date.parse(x.at);
      if (!isFinite(at)) throw new Error("twin: a scheduled step needs a time");
      if (at < notBefore) throw new Error("twin: a step cannot be scheduled before the entry that schedules it (" + new Date(at).toISOString() + " < " + new Date(notBefore).toISOString() + ")");
      return { at: new Date(at).toISOString(), op: x.op, target: x.target || null, data: x.data, actor: x.actor || null, why: x.why || null,
        schedule: x.schedule ? checkSchedule(x.schedule, at, depth + 1) : undefined };
    });
  }
  function append(e) {
    var full = { seq: journal.length + 1, t: e.t || nowIso(), actor: e.actor || "twin", op: e.op, target: e.target || null,
      data: e.data, why: e.why || null, source: e.source || "twin" };
    if (e.settles) full.settles = e.settles;
    if (e.schedule) full.schedule = checkSchedule(e.schedule, Date.parse(full.t), 0);
    journal.push(full);
    if (state) apply(state, full);
    return full;
  }
  // Append an entry to the journal and apply it to the live world; anything the clock owes is emitted first.
  function record(e) { settle(); return append(e); }
  // Who made a call: the twin's credentials name the role (ASIATWINREAD, ASIATWINCHANGE).
  // Template v3.1's roles (site/twin-roles.js) have keys ASIATWINV3<n>, looked up for their role and session.
  var V3 = root.AwsTwinRoles || null;
  function v3Of(init) { return V3 && V3.who(init); }
  function actorOf(init) { var v = v3Of(init); if (v && v.role) return "role:" + v.role; var m = /Credential=ASIATWIN(\w+)/.exec(hdr(init, "authorization") || ""); return m ? "role:sws-aws-platform-" + m[1].toLowerCase() : "anonymous"; }

  // ---- the synthetic account ----
  var B = {
    site: ACCOUNT + "--demo-site--" + REGION,
    logs: ACCOUNT + "--demo-cloudfront-logs--" + REGION,
    deps: ACCOUNT + "--demo-lambda-deps--" + REGION,
    trail: "aws-cloudtrail-logs-" + ACCOUNT + "-demo",
    dotted: "demo.static.example"
  };
  var state = null;
  // A derivation (design 02 step 3): one entry per delivered CloudFront log file, { at: ISO hour, lines: [parsed
  // lines] }, read from the log objects' recipes in the world, in the order they were put. The CloudWatch metrics
  // are built from these (lambda.aws.a's patch). Kept on the world, not enumerable, so a refold makes it afresh.
  var LOG_HOUR = /^cloudfront\/(\d{4})\/(\d{2})\/(\d{2})\/(\d{2})\//;
  function hoursOf(w) {
    if (w._hours) return w._hours;
    var logs = w.objects[B.logs] || map(), out = [];
    Object.keys(logs).forEach(function (k) {
      var m = LOG_HOUR.exec(k), spec = logs[k].spec;
      if (!m || !spec || spec.gzipText == null) return;
      out.push({ at: m[1] + "-" + m[2] + "-" + m[3] + "T" + m[4] + ":00:00Z", lines: spec.gzipText.split("\n").filter(Boolean).map(function (l) { return JSON.parse(l); }) });
    });
    Object.defineProperty(w, "_hours", { value: out, enumerable: false, configurable: true });
    return out;
  }
  // ---- Loading the pack (design 02 step 2; architect.aws.a's conditions on 74c254d) ----
  // The pack's JSON comes from, in order: window.AwsTwinPacks set before this file runs ({ <id>: pack }, used by
  // tests that run twin.js alone); in a page served over http(s), twin/packs/<id>.json next to this script; else
  // the in-code PACKS above (until the harnesses and the page menu move over, then PACKS goes). It is parsed with
  // JSON.parse only, at most PACK_MAX bytes, and checked against the generators and their fields before use: an
  // unknown generator or field, or a value out of range, is refused. While it loads, handle() waits; if it fails,
  // every AWS request gets an AWS-shaped 503 and nothing reaches the network (design 01's fail-closed rule).
  var PACK_MAX = 65536, PACK_ID = /^[a-z0-9-]{1,32}$/;
  var NO_PARAMS = {};
  var GEN_FIELDS = {
    "s3.cors": NO_PARAMS, "site.static": NO_PARAMS, "lambda.dependencies": NO_PARAMS, "cloudtrail.demo": NO_PARAMS, "site.dotted": NO_PARAMS, "iam.roles": NO_PARAMS,
    "site.archive": { pages: "int:0:5000" },
    "cloudfront.traffic": { days: "ints:1:28", hours: "ints:0:23", perHour: "int:0:1000", hot: "path?", hotShare: "share?", probe: "probe?" }
  };
  function packError(id, what) { return new Error("twin: pack " + id + ": " + what); }
  function only(id, where, o, allowed) {
    Object.keys(o).forEach(function (k) { if (!own(allowed, k)) throw packError(id, where + " has an unknown field " + k); });
  }
  function checkValue(id, where, kind, v) {
    var opt = /\?$/.test(kind), k = kind.replace(/\?$/, "").split(":");
    if (v === undefined && opt) return;
    var isInt = function (x, lo, hi) { return typeof x === "number" && Math.floor(x) === x && x >= lo && x <= hi; };
    var bad = function () { throw packError(id, where + " is not " + kind); };
    if (k[0] === "int") { if (!isInt(v, +k[1], +k[2])) bad(); }
    else if (k[0] === "ints") { if (!Array.isArray(v) || !v.length || v.length > 31 || !v.every(function (x) { return isInt(x, +k[1], +k[2]); })) bad(); }
    else if (k[0] === "path") { if (typeof v !== "string" || !/^\/[\x21-\x7e]{0,199}$/.test(v)) bad(); }
    else if (k[0] === "share") { if (typeof v !== "number" || !(v >= 0 && v <= 1)) bad(); }
    else if (k[0] === "probe") {
      if (!v || typeof v !== "object" || Array.isArray(v)) bad();
      only(id, where, v, { day: 1, ip: 1, perHourStep: 1 });
      checkValue(id, where + ".day", "int:1:28", v.day); checkValue(id, where + ".perHourStep", "int:0:200", v.perHourStep);
      if (typeof v.ip !== "string" || !/^(\d{1,3}\.){3}\d{1,3}$/.test(v.ip)) throw packError(id, where + ".ip is not an IPv4 address");
    } else bad();
  }
  function checkPack(o, id) {
    if (!o || typeof o !== "object" || Array.isArray(o)) throw packError(id, "not an object");
    only(id, "the pack", o, { id: 1, title: 1, about: 1, seed: 1, see: 1, generate: 1 });
    if (o.id !== id) throw packError(id, "its id is " + JSON.stringify(o.id));
    ["title", "about"].forEach(function (f) { if (typeof o[f] !== "string" || !o[f] || o[f].length > 300) throw packError(id, f + " is not a short text"); });
    checkValue(id, "seed", "int:0:2147483647", o.seed);
    if (o.see !== undefined) {
      if (!o.see || typeof o.see !== "object" || Array.isArray(o.see)) throw packError(id, "see is not an object");
      only(id, "see", o.see, { label: 1, bucket: 1, prefix: 1 });
      if (typeof o.see.label !== "string" || o.see.label.length > 200 || typeof o.see.bucket !== "string" || !own(B, o.see.bucket) ||
        typeof o.see.prefix !== "string" || o.see.prefix.length > 200 || /(^|\/)\.\.(\/|$)/.test(o.see.prefix)) throw packError(id, "see is not { label, bucket, prefix }");
    }
    if (!Array.isArray(o.generate) || !o.generate.length || o.generate.length > 32) throw packError(id, "generate is not a list of 1 to 32 generators");
    var lines = 0;
    o.generate.forEach(function (g, i) {
      var where = "generate[" + i + "]";
      if (!g || typeof g !== "object" || typeof g.gen !== "string" || !own(GEN_FIELDS, g.gen)) throw packError(id, where + " names no generator the twin has");
      var fields = GEN_FIELDS[g.gen], allowed = { gen: 1 };
      Object.keys(fields).forEach(function (f) { allowed[f] = 1; checkValue(id, where + "." + f, fields[f], g[f]); });
      only(id, where, g, allowed);
      if (g.gen === "cloudfront.traffic") {
        if ((g.hot === undefined) !== (g.hotShare === undefined)) throw packError(id, where + ": hot and hotShare go together");
        lines += g.days.length * g.hours.length * g.perHour;
      }
    });
    if (lines > 100000) throw packError(id, "more than 100,000 log lines");
    return o;
  }
  var loaded = null, loadError = null;
  var scriptUrl = (root.document && root.document.currentScript && root.document.currentScript.src) || "";
  var ready = (function () {
    try {
      var pre = root.AwsTwinPacks;
      if (pre && typeof pre === "object") {
        if (!own(pre, pack)) throw packError(pack, "not among the packs given");
        loaded = checkPack(JSON.parse(JSON.stringify(pre[pack])), pack);
        return Promise.resolve();
      }
      if (/^https?:/.test(scriptUrl) && typeof root.fetch === "function" && PACK_ID.test(pack)) {
        return root.fetch(new URL("twin/packs/" + pack + ".json", scriptUrl).href, { credentials: "same-origin" }).then(function (r) {
          if (!r.ok) throw packError(pack, "the file answered " + r.status);
          return r.text();
        }).then(function (t) {
          if (t.length > PACK_MAX) throw packError(pack, "the file is over " + PACK_MAX + " bytes");
          loaded = checkPack(JSON.parse(t), pack);
        }).catch(function (e) { loadError = e; });
      }
      loaded = checkPack(JSON.parse(JSON.stringify(PACKS[pack])), pack);
    } catch (e) { loadError = e; }
    return Promise.resolve();
  })();
  function thePack() { if (!loaded) throw loadError || packError(pack, "not loaded yet"); return loaded; }
  // The pack builds the account by appending entries; nothing else writes the world.
  function build() {
    if (state) return state;
    state = emptyWorld();
    var source = "pack:" + pack;
    // body: a string (text), or a recipe ({ gzipText } or { zip }).
    function put(bucket, key, type, body, when, why) {
      var modified = when || "2026-11-20T09:00:00.000Z";
      record({ t: modified, actor: source, source: source, why: why || "pack.seed", op: "s3.putObject", target: "arn:aws:s3:::" + bucket + "/" + key,
        data: { bucket: bucket, key: key, type: type, modified: modified, body: typeof body === "string" ? { text: body } : body } });
    }
    var G = {};
    G["s3.cors"] = function () {
    var origin = root.location ? root.location.origin : "http://localhost";
    [B.logs, B.deps, B.trail, B.dotted].forEach(function (b) {
      record({ t: "2026-11-18T09:00:00.000Z", actor: source, source: source, why: "pack.seed", op: "s3.putBucketCors", target: "arn:aws:s3:::" + b,
        data: { bucket: b, cors: { CorsRules: [{ Id: "sws-aws-platform", AllowedOrigins: [origin], AllowedMethods: ["GET", "HEAD"], AllowedHeaders: ["*"], ExposedHeaders: ["ETag", "Content-Type", "Content-Length", "Last-Modified"], MaxAge: 3000 }] } } });
    });
    };
    // a small static site
    G["site.static"] = function () {
    put(B.site, "index.html", "text/html", "<!doctype html>\n<html lang=\"en-GB\">\n<head><title>Demo site</title></head>\n<body><h1>Demo site</h1><p>Served from S3 through CloudFront.</p></body>\n</html>\n");
    put(B.site, "assets/site.css", "text/css", "body { font: 16px/1.5 system-ui; }\nh1 { color: #2456c7; }\n");
    put(B.site, "data/vaults.json", "application/json", JSON.stringify({ vaults: [{ id: "vault-demo-001", files: 42, region: REGION }, { id: "vault-demo-002", files: 7, region: "eu-west-1" }] }));
    put(B.site, "config/site.yaml", "application/x-yaml", "site: demo\nregion: eu-west-2\ncache:\n  ttl: 3600   # seconds\n  enabled: true\nlogs: s3://" + B.logs + "/\n");
    };
    // CloudFront logs delivered by Firehose: one gzip of JSON lines per hour. AWS's v2 records carry no distribution id
    // (one delivery source is one distribution; boto3.aws.a via architect.aws.a, design 06 section 4), so each line has
    // the host the visitor asked for: the www alias, or for a small seeded share the distribution's own domain (direct hits).
    G["cloudfront.traffic"] = function (P) {
    var hosts = rng("cloudfront.hosts", thePack().seed), withHost = function (l) { l["x-host-header"] = hosts() < 0.05 ? "d111111abcdef8.cloudfront.net" : "www.example.com"; return l; };
    var names = rng("cloudfront.names", thePack().seed), hex = function (n) { var o = ""; for (var i = 0; i < n; i++) o += "0123456789abcdef"[Math.floor(names() * 16)]; return o; };
    var logUuid = function () { return hex(8) + "-" + hex(4) + "-" + hex(4) + "-" + hex(4) + "-" + hex(12); };
    var paths = ["/", "/index.html", "/assets/site.css", "/data/vaults.json", "/vault/vault-demo-001/files", "/vault/vault-demo-002/files", "/favicon.ico"];
    P.days.forEach(function (day) { P.hours.forEach(function (hour) {
      var lines = [];
      for (var i = 0; i < P.perHour; i++) {
        var p = P.hot && rnd() < P.hotShare ? P.hot : pick(paths);
        lines.push(JSON.stringify(withHost(enrich({ timestamp: "2026-11-" + day + "T" + pad(hour) + ":" + pad(Math.floor(rnd() * 60)) + ":" + pad(Math.floor(rnd() * 60)) + "Z",
          c_ip: VISITOR_IPS[Math.floor(rnd() * VISITOR_IPS.length)], cs_method: "GET", cs_uri_stem: p, sc_status: p === "/favicon.ico" ? 404 : 200,
          sc_bytes: Math.floor(rnd() * 9000 + 300), time_taken: +(rnd() * 0.2).toFixed(3), x_edge_location: pick(["LHR50-C1", "DUB2-C1", "AMS1-C1"]), cs_user_agent: pick(["Mozilla/5.0", "curl/8.5", "python-requests/2.32"]) }))));
      }
      if (P.probe && day === P.probe.day) {
        // One address (TEST-NET-3, documentation range) probing, getting louder each hour.
        var probes = ["/.env", "/.git/config", "/wp-admin/", "/admin", "/config.json", "/backup.zip", "/vault/../../etc/passwd", "/vault/vault-demo-001/files?key=../../secrets", "/api/vaults?id=1%27%20OR%20%271%27=%271"];
        for (var a = 0; a < (hour - 8) * P.probe.perHourStep; a++) {
          var pr = pick(probes);
          lines.push(JSON.stringify(withHost(enrich({ timestamp: "2026-11-22T" + pad(hour) + ":" + pad(Math.floor(rnd() * 60)) + ":" + pad(Math.floor(rnd() * 60)) + "Z",
            c_ip: P.probe.ip, cs_method: pick(["GET", "GET", "POST"]), cs_uri_stem: pr, sc_status: pick([403, 404, 404, 400]), sc_bytes: Math.floor(rnd() * 400 + 100),
            time_taken: +(rnd() * 0.05).toFixed(3), x_edge_location: "AMS1-C1", cs_user_agent: pick(["sqlmap/1.8", "Nuclei - Open-source project", "curl/8.5"]) }))));
        }
        lines.sort();
      }
      // Firehose's object name (boto3.aws.a's note 18): <prefix><stream>-<version>-<yyyy>-<mm>-<dd>-<hh>-<mi>-<ss>-<uuid>.gz;
      // the distribution id is in the records, not the name. The uuid comes from its own stream, so the records are unchanged.
      put(B.logs, "cloudfront/2026/11/" + day + "/" + pad(hour) + "/demo-cloudfront-logs-1-2026-11-" + day + "-" + pad(hour) + "-00-00-" + logUuid() + ".gz", "application/x-gzip", { gzipText: lines.join("\n") + "\n" }, "2026-11-" + day + "T" + pad(hour) + ":59:00.000Z", "cloudfront.traffic");
    }); });
    };
    // Lambda dependencies as zips
    G["lambda.dependencies"] = function () {
    put(B.deps, "lambdas-dependencies/demo-handler==v1.0.0.zip", "application/zip", { zip: [
      ["demo_handler/__init__.py", "from .handler import run\n"],
      ["demo_handler/handler.py", "import json\n\n\ndef run(event, context):\n    # Return the vault ids in the request\n    body = json.loads(event.get('body') or '{}')\n    return {'statusCode': 200, 'body': json.dumps({'vaults': body.get('vaults', [])})}\n"],
      ["demo_handler-1.0.0.dist-info/METADATA", "Metadata-Version: 2.1\nName: demo-handler\nVersion: 1.0.0\n"],
      ["config.json", JSON.stringify({ timeout: 30, memory: 256, region: REGION })]
    ] }, "2026-11-18T16:54:00.000Z", "lambda.dependencies");
    };
    // CloudTrail log files: one per region and five minutes. IAM is global, so its events are written under us-east-1.
    G["cloudtrail.demo"] = function () {
    function trailEvent(n, e) {
      var role = e.write ? "sws-aws-platform-change" : "sws-aws-platform-read";
      return { eventVersion: "1.09", userIdentity: { type: "AssumedRole", principalId: "AROATWIN" + (e.write ? "CHANGE" : "READ") + ":sws-aws-platform",
          arn: "arn:aws:sts::" + ACCOUNT + ":assumed-role/" + role + "/sws-aws-platform", accountId: ACCOUNT, accessKeyId: "ASIATWIN" + (e.write ? "CHANGE" : "READ"),
          sessionContext: { sessionIssuer: { type: "Role", principalId: "AROATWIN" + (e.write ? "CHANGE" : "READ"), arn: "arn:aws:iam::" + ACCOUNT + ":role/" + role, accountId: ACCOUNT, userName: role },
            webIdFederationData: { federatedProvider: "accounts.google.com" }, attributes: { creationDate: "2026-11-22T10:00:00Z", mfaAuthenticated: "false" } } },
        eventTime: e.time, eventSource: e.source, eventName: e.name, awsRegion: e.region, sourceIPAddress: OPERATOR_IP, userAgent: "Mozilla/5.0",
        requestParameters: e.params, responseElements: null, requestID: "TWIN-REQ-" + pad(n, 4), eventID: "00000000-0000-4000-8000-" + pad(n, 12),
        readOnly: !e.write, eventType: "AwsApiCall", managementEvent: !e.data, recipientAccountId: ACCOUNT, eventCategory: e.data ? "Data" : "Management" };
    }
    function trailFile(region, stamp, events, modified) {
      put(B.trail, "AWSLogs/" + ACCOUNT + "/CloudTrail/" + region + "/2026/11/22/" + ACCOUNT + "_CloudTrail_" + region + "_" + stamp + "_demo.json.gz", "application/x-gzip",
        { gzipText: JSON.stringify({ Records: events }) }, modified, "cloudtrail.delivery");
    }
    trailFile(REGION, "20261122T1005Z", [trailEvent(1, { time: "2026-11-22T10:01:02Z", source: "s3.amazonaws.com", name: "GetObject", region: REGION, data: true, params: { bucketName: B.site, key: "data/vaults.json" } })], "2026-11-22T10:05:00.000Z");
    trailFile("us-east-1", "20261122T1005Z", [trailEvent(2, { time: "2026-11-22T10:04:40Z", source: "iam.amazonaws.com", name: "UpdateAssumeRolePolicy", region: "us-east-1", write: true, params: { roleName: "sovereignwebsite-factory-dns", policyDocument: "(the new trust policy)" } })], "2026-11-22T10:05:00.000Z");
    };
    // A folder of more than 1000 keys, so listing pages (max-keys, continuation token) as S3 does.
    G["site.archive"] = function (P) {
    for (var a = 1; a <= P.pages; a++) put(B.site, "archive/2026/page-" + pad(a, 4) + ".json", "application/json", "{\"page\":" + a + "}");
    };
    // A bucket with dots in its name: S3 is reached by the path form for these.
    G["site.dotted"] = function () {
    put(B.dotted, "index.html", "text/html", "<!doctype html>\n<html lang=\"en-GB\"><head><title>Dotted bucket</title></head><body><p>A bucket whose name has dots.</p></body></html>\n");
    };
    G["iam.roles"] = function () {
    var K = "token.actions.githubusercontent.com:sub";
    function platformTrust() {
      return { Version: "2012-10-17", Statement: [{ Effect: "Allow", Principal: { Federated: "accounts.google.com" }, Action: "sts:AssumeRoleWithWebIdentity",
        Condition: { StringEquals: { "accounts.google.com:aud": "twin-client-id.apps.googleusercontent.com", "accounts.google.com:sub": "000000000000000000001" } } }] };
    }
    var roles = { "sws-aws-platform-read": platformTrust(), "sws-aws-platform-change": platformTrust(), "sovereignwebsite-factory-dns": { Version: "2012-10-17", Statement: [{ Effect: "Allow", Principal: { Federated: "arn:aws:iam::" + ACCOUNT + ":oidc-provider/token.actions.githubusercontent.com" }, Action: "sts:AssumeRoleWithWebIdentity",
      Condition: { StringEquals: { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com", [K]: ["repo:SovereignWebsite@358722364/SovereignWebsite__IaC@1464324035:environment:apply", "repo:SovereignWebsite@358722364/SovereignWebsite__Factory@1464324035:environment:apply"] } } }] } };
    // IAM read answers (design 04, dev.2.aws.a): the four demo roles the Lambda and Firehose twins run as, each
    // trusting the service that runs as it, and every role's details, policies and last use (iamSeed).
    function serviceTrust(svc) { return { Version: "2012-10-17", Statement: [{ Effect: "Allow", Principal: { Service: svc }, Action: "sts:AssumeRole" }] }; }
    roles["demo-handler-role"] = serviceTrust("lambda.amazonaws.com");
    roles["demo-log-enricher-role"] = serviceTrust("lambda.amazonaws.com");
    roles["demo-nightly-report-role"] = serviceTrust("lambda.amazonaws.com");
    roles["demo-cloudfront-logs-firehose"] = serviceTrust("firehose.amazonaws.com");
    var details = iamSeed();
    // Template v3.1 (site/twin-roles.js): its small roles, each trusting the owner's Google sign-in, with its policy;
    // in the v3.1 edition v2.2's two roles are gone, as the platform stack update removes them.
    if (V3 && V3.edition() !== "v2.2") {
      V3.ids().forEach(function (id, i) {
        var n = "sws-aws-platform-" + id, R = root.Roles && root.Roles.get(id);
        roles[n] = platformTrust();
        details[n] = { path: "/", maxSession: 3600, id: 20 + i, created: "2026-12-01T09:00:00Z", description: R ? R.plain : "Template v3.1 role " + id, lastUsed: null, attached: [],
          inline: { "permissions": { Version: "2012-10-17", Statement: [{ Sid: "TwinModelOfPlatformJson", Effect: "Allow", Action: V3.actions(id), Resource: "*" }] } } };
      });
      if (V3.edition() === "v3.1") { delete roles["sws-aws-platform-read"]; delete roles["sws-aws-platform-change"]; }
    }
    Object.keys(roles).forEach(function (name) {
      record({ t: "2026-11-18T09:00:00.000Z", actor: source, source: source, why: "pack.seed", op: "iam.createRole", target: "arn:aws:iam::" + ACCOUNT + ":role/" + name, data: { name: name, trust: roles[name], details: details[name] } });
    });
    };
    // The pack's generators, in its order (the random stream is shared, so the order is part of the pack).
    thePack().generate.forEach(function (g) {
      if (!own(G, g.gen)) throw new Error("twin: pack " + pack + " names no generator " + g.gen);
      G[g.gen](g);
    });
    return state;
  }

  // ---- wire helpers ----
  function xml(body, status) { return new Response(body, { status: status || 200, headers: { "content-type": "text/xml" } }); }
  function xmlErr(code, msg, status) { return xml("<ErrorResponse><Error><Code>" + code + "</Code><Message>" + esc(msg) + "</Message></Error></ErrorResponse>", status || 400); }
  function json(o, status) { return new Response(JSON.stringify(o), { status: status || 200, headers: { "content-type": "application/x-amz-json-1.0" } }); }
  function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function hdr(init, name) { var h = init.headers || {}; for (var k in h) if (k.toLowerCase() === name) return h[k]; return null; }
  // A stable synthetic ETag: 32 hex digits like S3's (S3's is an MD5 for a single-part upload; this one is not).
  function etag(b) { var h = "", c = crc32(b); for (var i = 0; i < 4; i++) { c = (Math.imul(c ^ (c >>> 15), 2246822507) ^ i) >>> 0; h += ("0000000" + c.toString(16)).slice(-8); } return h; }
  // Continuation tokens are opaque to the caller: here, the last key returned, as hex.
  function toToken(k) { return Array.prototype.map.call(enc.encode(k), function (b) { return (b < 16 ? "0" : "") + b.toString(16); }).join(""); }
  function fromToken(t) { var b = new Uint8Array((t.match(/../g) || []).map(function (h) { return parseInt(h, 16); })); return new TextDecoder().decode(b); }
  function signed(init) { var a = hdr(init, "authorization"); return a && /Credential=ASIATWIN/.test(a); }
  function collapse(v) { return Array.isArray(v) ? (v.length === 1 ? collapse(v[0]) : v.map(collapse)) : v && typeof v === "object" ? Object.keys(v).reduce(function (o, k) { o[k] = collapse(v[k]); return o; }, {}) : v; }

  // ---- services ----
  function sts(form, init) {
    var A = form.get("Action");
    if (A === "AssumeRoleWithWebIdentity") {
      var role = (form.get("RoleArn") || "").split(":role/")[1] || "", exp = new Date(Date.now() + 3600e3).toISOString();
      var kind = V3 ? V3.kind(role) : (/^sws-aws-platform-(read|change)$/.test(role) ? "legacy" : null);
      if (!kind) return xmlErr("AccessDenied", "Not authorized to perform sts:AssumeRoleWithWebIdentity", 403);
      if (kind === "v3") {
        // As STS checks them, for v3.1 roles: a session name of 2 to 64 of [A-Za-z0-9_+=,.@-], and 900 to 3600 s.
        var session = form.get("RoleSessionName") || "", secs = form.has("DurationSeconds") ? +form.get("DurationSeconds") : 3600;
        if (!/^[A-Za-z0-9_+=,.@-]{2,64}$/.test(session)) return xmlErr("ValidationError", "1 validation error detected: Value at 'roleSessionName' failed to satisfy constraint", 400);
        if (!(secs >= 900 && secs <= 3600)) return xmlErr("ValidationError", "The requested DurationSeconds exceeds the MaxSessionDuration set for this role.", 400);
        var policy = form.get("Policy"); if (policy) { try { JSON.parse(policy); } catch (e) { return xmlErr("MalformedPolicyDocument", "The session policy is not valid JSON.", 400); } }
        exp = new Date(Date.now() + secs * 1000).toISOString();
        var key = V3.issue(role, session, policy, secs);
        return xml("<AssumeRoleWithWebIdentityResponse><AssumeRoleWithWebIdentityResult><Credentials><AccessKeyId>" + key + "</AccessKeyId><SecretAccessKey>twin-secret</SecretAccessKey><SessionToken>twin-session-token</SessionToken><Expiration>" + exp + "</Expiration></Credentials><AssumedRoleUser><Arn>arn:aws:sts::" + ACCOUNT + ":assumed-role/" + role + "/" + esc(session) + "</Arn></AssumedRoleUser></AssumeRoleWithWebIdentityResult></AssumeRoleWithWebIdentityResponse>");
      }
      return xml("<AssumeRoleWithWebIdentityResponse><AssumeRoleWithWebIdentityResult><Credentials><AccessKeyId>ASIATWIN" + (role === "sws-aws-platform-change" ? "CHANGE" : "READ") + "</AccessKeyId><SecretAccessKey>twin-secret</SecretAccessKey><SessionToken>twin-session-token</SessionToken><Expiration>" + exp + "</Expiration></Credentials><AssumedRoleUser><Arn>arn:aws:sts::" + ACCOUNT + ":assumed-role/" + role + "/sws-aws-platform</Arn></AssumedRoleUser></AssumeRoleWithWebIdentityResult></AssumeRoleWithWebIdentityResponse>");
    }
    if (!signed(init)) return xmlErr("MissingAuthenticationToken", "Request is missing Authentication Token", 403);
    if (A === "GetCallerIdentity") {
      var v3 = v3Of(init);
      if (v3 && v3.role) return xml("<GetCallerIdentityResponse><GetCallerIdentityResult><Arn>arn:aws:sts::" + ACCOUNT + ":assumed-role/" + v3.role + "/" + esc(v3.session) + "</Arn><Account>" + ACCOUNT + "</Account></GetCallerIdentityResult></GetCallerIdentityResponse>");
      var who = /Credential=ASIATWIN(\w+)/.exec(hdr(init, "authorization"))[1] === "CHANGE" ? "sws-aws-platform-change" : "sws-aws-platform-read";
      return xml("<GetCallerIdentityResponse><GetCallerIdentityResult><Arn>arn:aws:sts::" + ACCOUNT + ":assumed-role/" + who + "/sws-aws-platform</Arn><Account>" + ACCOUNT + "</Account></GetCallerIdentityResult></GetCallerIdentityResponse>");
    }
    return xmlErr("InvalidAction", "Not in the twin yet: sts " + A);
  }
  // IAM's read answers (design 04). The platform roles' policies mirror site/cloudformation/bootstrap.yaml (a test
  // checks the names match); the demo roles' policies are synthetic. AWS managed policies are attached by ARN, and
  // their documents are a placeholder marked "TwinPlaceholder": AWS's own text is long and changes, so the twin
  // does not copy it. No permissions boundaries yet: they wait for decision 6 (P-IAM-001 v2.4), as on the real
  // account today. Shapes checked by boto3.aws.a against AWS's IAM API reference (docs/boto3/
  // 2026-11-23__06-iam-read-shapes.md, work/boto3.aws.a a83ea2f), except two it could not settle, marked here:
  // an empty <RoleLastUsed/> for a role not used in 400 days (AWS does not say empty or absent; readers take both),
  // and the error envelope (ErrorResponse > Error > Code, Message).
  // Looked up by request values: no prototype, so __proto__ or constructor is a missing entry (security.aws.a, 852c1fe).
  var AWS_MANAGED = Object.assign(Object.create(null), { "arn:aws:iam::aws:policy/SecurityAudit": "SecurityAudit", "arn:aws:iam::aws:policy/job-function/ViewOnlyAccess": "ViewOnlyAccess" });
  function iamSeed() {
    var stmt = function (sid, action, resource, extra) { var o = { Sid: sid, Effect: "Allow", Action: action, Resource: resource }; for (var k in extra || {}) o[k] = extra[k]; return o; };
    var doc = function () { return { Version: "2012-10-17", Statement: [].slice.call(arguments) }; };
    var role = function (o) { o.path = "/"; o.maxSession = 3600; o.attached = o.attached || []; o.inline = o.inline || {}; return o; };
    var logs = function (fn) { return { "logs-write": doc(stmt("OwnLogGroup", ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"], "arn:aws:logs:" + REGION + ":" + ACCOUNT + ":log-group:/aws/lambda/" + fn + ":*")) }; };
    var R = "arn:aws:iam::" + ACCOUNT + ":role/";
    return {
      "sws-aws-platform-read": role({ id: 1, created: "2026-11-22T09:58:00Z", description: "Read-only view of this account from the AWS platform site, the owner's Google sign-in only",
        lastUsed: { when: "2026-11-22T10:01:02Z", region: REGION }, attached: ["arn:aws:iam::aws:policy/job-function/ViewOnlyAccess", "arn:aws:iam::aws:policy/SecurityAudit"],
        inline: { "costs-read": doc(stmt("BudgetsAndCostExplorerRead", ["budgets:ViewBudget", "budgets:DescribeBudgetAction", "budgets:DescribeBudgetActionsForAccount", "ce:GetCostAndUsage", "ce:GetCostForecast", "ce:GetDimensionValues"], "*")),
          "s3-browse": doc(stmt("S3ListAndOpen", ["s3:Get*", "s3:List*"], "*"), stmt("CloudControlListBuckets", ["cloudformation:ListResources", "cloudformation:GetResource"], "*")) } }),
      "sws-aws-platform-change": role({ id: 2, created: "2026-11-22T09:58:00Z", description: "The changes the owner approves on the AWS platform site; grows only by a reviewed change to this template",
        lastUsed: { when: "2026-11-22T10:04:40Z", region: "us-east-1" },
        inline: { "dns-role-trust-only": doc(stmt("TheDnsRoleTrustPolicy", ["iam:GetRole", "iam:UpdateAssumeRolePolicy"], R + "sovereignwebsite-factory-dns")),
          "dns-zones": doc(stmt("CreatePublicHostedZones", "route53:CreateHostedZone", "*"),
            stmt("RecordsOfFourTypes", "route53:ChangeResourceRecordSets", "arn:aws:route53:::hostedzone/*", { Condition: { "ForAllValues:StringEquals": { "route53:ChangeResourceRecordSetsRecordTypes": ["NS", "A", "CNAME", "TXT"], "route53:ChangeResourceRecordSetsActions": ["CREATE", "UPSERT", "DELETE"] } } }),
            stmt("ReadBackWhatChanged", ["route53:GetChange", "route53:GetHostedZone", "route53:ListHostedZones", "route53:ListResourceRecordSets"], "*")),
          "s3-cors": doc(stmt("BucketCorsThroughCloudControl", ["s3:Get*", "s3:List*", "s3:PutBucketCORS", "cloudformation:GetResource", "cloudformation:ListResources", "cloudformation:UpdateResource", "cloudformation:GetResourceRequestStatus"], "*")),
          "self-update": doc(
            stmt("ThisStackOnly", ["cloudformation:DescribeStacks", "cloudformation:DescribeStackEvents", "cloudformation:GetTemplate", "cloudformation:GetTemplateSummary", "cloudformation:CreateChangeSet", "cloudformation:DescribeChangeSet", "cloudformation:ExecuteChangeSet", "cloudformation:DeleteChangeSet"], "arn:aws:cloudformation:us-east-1:" + ACCOUNT + ":stack/sws-aws-platform/*"), // ${AWS::Region} of the hub's stack: the page calls CloudFormation in us-east-1
            stmt("ValidateTemplates", "cloudformation:ValidateTemplate", "*"),
            stmt("ThePlatformRolesThroughCloudFormationOnly", ["iam:GetRole", "iam:GetRolePolicy", "iam:ListRolePolicies", "iam:ListAttachedRolePolicies", "iam:ListRoleTags", "iam:UpdateRole", "iam:UpdateRoleDescription", "iam:PutRolePolicy", "iam:DeleteRolePolicy", "iam:DetachRolePolicy", "iam:UpdateAssumeRolePolicy", "iam:TagRole", "iam:UntagRole"], R + "sws-aws-platform-*",
              { Condition: { "ForAnyValue:StringEquals": { "aws:CalledVia": "cloudformation.amazonaws.com" } } }),
            stmt("AttachOnlyTheseManagedPolicies", "iam:AttachRolePolicy", R + "sws-aws-platform-*",
              { Condition: { "ForAnyValue:StringEquals": { "aws:CalledVia": "cloudformation.amazonaws.com" }, ArnEquals: { "iam:PolicyARN": ["arn:aws:iam::aws:policy/job-function/ViewOnlyAccess", "arn:aws:iam::aws:policy/SecurityAudit"] } } })) } }),
      // Made by the IaC repository's own stack, outside this account's platform template: no policies seeded here.
      "sovereignwebsite-factory-dns": role({ id: 3, created: "2026-11-15T09:00:00Z", description: "DNS changes from the Factory and IaC repositories' apply environment", lastUsed: null }),
      "demo-handler-role": role({ id: 4, created: "2026-11-18T16:50:00Z", description: "Lets demo-handler write its logs", lastUsed: null, inline: logs("demo-handler") }),
      "demo-log-enricher-role": role({ id: 5, created: "2026-11-19T10:10:00Z", description: "Lets demo-log-enricher write its logs", lastUsed: null, inline: logs("demo-log-enricher") }),
      "demo-nightly-report-role": role({ id: 6, created: "2026-11-17T22:35:00Z", description: "Lets demo-nightly-report write its logs", lastUsed: null, inline: logs("demo-nightly-report") }),
      "demo-cloudfront-logs-firehose": role({ id: 7, created: "2026-11-19T10:15:00Z", description: "Lets the demo-cloudfront-logs stream write to its bucket and call its processor", lastUsed: null,
        inline: { "deliver-to-s3": doc(stmt("WriteLogs", ["s3:PutObject", "s3:GetBucketLocation", "s3:ListBucket"], ["arn:aws:s3:::" + B.logs, "arn:aws:s3:::" + B.logs + "/*"]),
          stmt("CallProcessor", ["lambda:InvokeFunction", "lambda:GetFunctionConfiguration"], "arn:aws:lambda:" + REGION + ":" + ACCOUNT + ":function:demo-log-enricher:*")) } })
    };
  }
  var IAM_NS = " xmlns=\"https://iam.amazonaws.com/doc/2010-05-08/\"";
  function iamOk(action, inner) {
    return xml("<" + action + "Response" + IAM_NS + "><" + action + "Result>" + inner + "</" + action + "Result><ResponseMetadata><RequestId>00000000-0000-4000-8000-0000000000aa</RequestId></ResponseMetadata></" + action + "Response>");
  }
  function iamPage(list, form, itemXml, cap) {
    // IAM may return fewer than MaxItems even when more exist (AWS's IAM API reference, on IsTruncated); the twin
    // pages roles two at a time so the paging path runs. Marker is opaque: here, the index to start from.
    // A Marker the twin did not issue is a 400 InvalidInput, as IAM answers a bad one (security.aws.a, 852c1fe).
    var max = Math.min(+(form.get("MaxItems") || 100), cap || 1000), from = 0;
    if (form.get("Marker")) { try { from = +atob(form.get("Marker")); } catch (e) { from = NaN; } }
    if (!(from >= 0 && from === Math.floor(from))) return null;
    var page = list.slice(from, from + max), more = from + max < list.length;
    return { items: page.map(itemXml).join(""), tail: "<IsTruncated>" + more + "</IsTruncated>" + (more ? "<Marker>" + btoa(String(from + max)) + "</Marker>" : "") };
  }
  function iamRoleXml(s, name, withLastUsed) {
    var m = s.iam[name] || { path: "/", maxSession: 3600, created: "2026-11-15T09:00:00Z", id: 0 };
    return "<Path>" + m.path + "</Path><RoleName>" + esc(name) + "</RoleName><RoleId>AROATWIN" + ("0000000000000" + m.id).slice(-13) + "</RoleId>" +
      "<Arn>arn:aws:iam::" + ACCOUNT + ":role" + m.path + esc(name) + "</Arn><CreateDate>" + m.created + "</CreateDate>" +
      "<AssumeRolePolicyDocument>" + encodeURIComponent(JSON.stringify(s.roles[name])) + "</AssumeRolePolicyDocument>" +
      (m.description ? "<Description>" + esc(m.description) + "</Description>" : "") + "<MaxSessionDuration>" + m.maxSession + "</MaxSessionDuration>" +
      (withLastUsed ? "<RoleLastUsed>" + (m.lastUsed ? "<LastUsedDate>" + m.lastUsed.when + "</LastUsedDate><Region>" + m.lastUsed.region + "</Region>" : "") + "</RoleLastUsed>" : "");
  }
  function badMarker() { return xmlErr("InvalidInput", "Invalid Marker.", 400); }
  function iam(form, init) {
    if (!signed(init)) return xmlErr("MissingAuthenticationToken", "Request is missing Authentication Token", 403);
    var s = build(), A = form.get("Action"), name = form.get("RoleName"), page;
    if (A === "ListRoles") {
      page = iamPage(Object.keys(s.roles).sort(), form, function (n) { return "<member>" + iamRoleXml(s, n, false) + "</member>"; }, 2);
      if (!page) return badMarker();
      return iamOk("ListRoles", "<Roles>" + page.items + "</Roles>" + page.tail);
    }
    if (A === "GetOpenIDConnectProvider") {
      if (form.get("OpenIDConnectProviderArn") !== "arn:aws:iam::" + ACCOUNT + ":oidc-provider/token.actions.githubusercontent.com") return xmlErr("NoSuchEntity", "OpenIDConnect Provider not found for arn " + form.get("OpenIDConnectProviderArn"), 404);
      return iamOk("GetOpenIDConnectProvider", "<Url>token.actions.githubusercontent.com</Url><ClientIDList><member>sts.amazonaws.com</member></ClientIDList><CreateDate>2026-11-15T08:55:00Z</CreateDate>");
    }
    if (A === "ListOpenIDConnectProviders")
      return iamOk("ListOpenIDConnectProviders", "<OpenIDConnectProviderList><member><Arn>arn:aws:iam::" + ACCOUNT + ":oidc-provider/token.actions.githubusercontent.com</Arn></member></OpenIDConnectProviderList>");
    if (A === "GetPolicy" || A === "GetPolicyVersion") {
      var arn = form.get("PolicyArn"), pn = own(AWS_MANAGED, arn) ? AWS_MANAGED[arn] : null;
      if (!pn) return xmlErr("NoSuchEntity", "Policy " + arn + " does not exist or is not attachable.", 404);
      var path = arn.slice("arn:aws:iam::aws:policy".length, arn.lastIndexOf("/") + 1);
      if (A === "GetPolicy") return iamOk("GetPolicy", "<Policy><PolicyName>" + pn + "</PolicyName><PolicyId>ANPATWIN" + ("0000000000000" + pn.length).slice(-13) + "</PolicyId><Arn>" + arn + "</Arn><Path>" + path + "</Path>" +
        "<DefaultVersionId>v1</DefaultVersionId><AttachmentCount>1</AttachmentCount><IsAttachable>true</IsAttachable><Description>Twin placeholder for an AWS managed policy: its text is in AWS's documentation</Description>" +
        "<CreateDate>2026-11-01T00:00:00Z</CreateDate><UpdateDate>2026-11-01T00:00:00Z</UpdateDate></Policy>");
      if (form.get("VersionId") !== "v1") return xmlErr("NoSuchEntity", "Policy " + arn + " version " + form.get("VersionId") + " does not exist or is not attachable.", 404);
      return iamOk("GetPolicyVersion", "<PolicyVersion><Document>" + encodeURIComponent(JSON.stringify({ Version: "2012-10-17", Statement: [{ Sid: "TwinPlaceholder", Effect: "Allow", Action: [], Resource: [] }] })) +
        "</Document><VersionId>v1</VersionId><IsDefaultVersion>true</IsDefaultVersion><CreateDate>2026-11-01T00:00:00Z</CreateDate></PolicyVersion>");
    }
    if (!s.roles[name]) return xmlErr("NoSuchEntity", "The role with name " + name + " cannot be found.", 404);
    var info = s.iam[name] || { attached: [], inline: {} };
    if (A === "GetRole") return iamOk("GetRole", "<Role>" + iamRoleXml(s, name, true) + "</Role>");
    if (A === "ListAttachedRolePolicies") {
      page = iamPage(info.attached, form, function (a) { return "<member><PolicyName>" + esc(AWS_MANAGED[a] || a.split("/").pop()) + "</PolicyName><PolicyArn>" + esc(a) + "</PolicyArn></member>"; });
      if (!page) return badMarker();
      return iamOk("ListAttachedRolePolicies", "<AttachedPolicies>" + page.items + "</AttachedPolicies>" + page.tail);
    }
    if (A === "ListRolePolicies") {
      page = iamPage(Object.keys(info.inline).sort(), form, function (n) { return "<member>" + esc(n) + "</member>"; });
      if (!page) return badMarker();
      return iamOk("ListRolePolicies", "<PolicyNames>" + page.items + "</PolicyNames>" + page.tail);
    }
    if (A === "GetRolePolicy") {
      var pol = form.get("PolicyName");
      if (!own(info.inline, pol)) return xmlErr("NoSuchEntity", "The role policy with name " + pol + " cannot be found.", 404);
      return iamOk("GetRolePolicy", "<RoleName>" + esc(name) + "</RoleName><PolicyName>" + esc(pol) + "</PolicyName><PolicyDocument>" + encodeURIComponent(JSON.stringify(info.inline[pol])) + "</PolicyDocument>");
    }
    if (A === "UpdateAssumeRolePolicy") {
      var p = JSON.parse(form.get("PolicyDocument")); p.Statement.forEach(function (st) { st.Condition = collapse(st.Condition); });
      record({ actor: actorOf(init), op: "iam.updateAssumeRolePolicy", target: "arn:aws:iam::" + ACCOUNT + ":role/" + name, data: { name: name, trust: p }, why: "plan.approve" });
      return xml("<UpdateAssumeRolePolicyResponse" + IAM_NS + "><ResponseMetadata><RequestId>00000000-0000-4000-8000-0000000000ab</RequestId></ResponseMetadata></UpdateAssumeRolePolicyResponse>");
    }
    return xmlErr("InvalidAction", "Not in the twin yet: iam " + A);
  }
  // ---- CloudFormation stacks (CF-1: every stack mapped to what it made) ----
  // Synthetic, as docs/cloudformation/seed/cloudformation.json; moves to site/twin/data/ with design 02.
  // sws-aws-platform is the hub's own stack: its status is state.stackStatus, so a plan applied in the twin shows here.
  var STACKS = [
    { name: "sws-aws-platform", region: "us-east-1", id: "00000000-0000-4000-8000-0000000c0001", created: "2026-11-20T09:12:00Z",
      description: "The hub's own stack: the read and change roles.",
      parameters: [["GoogleClientId", "twin-client-id.apps.googleusercontent.com"], ["GoogleSub", "000000000000000000000"]],
      outputs: [["ReadRoleArn", "arn:aws:iam::" + ACCOUNT + ":role/sws-aws-platform-read"], ["ChangeRoleArn", "arn:aws:iam::" + ACCOUNT + ":role/sws-aws-platform-change"]],
      resources: [["PlatformRead", "sws-aws-platform-read", "AWS::IAM::Role"], ["PlatformChange", "sws-aws-platform-change", "AWS::IAM::Role"]],
      events: [["2026-11-20T09:13:10Z", "sws-aws-platform", "AWS::CloudFormation::Stack", "CREATE_COMPLETE"],
        ["2026-11-20T09:13:00Z", "PlatformChange", "AWS::IAM::Role", "CREATE_COMPLETE"], ["2026-11-20T09:12:50Z", "PlatformRead", "AWS::IAM::Role", "CREATE_COMPLETE"],
        ["2026-11-20T09:12:00Z", "sws-aws-platform", "AWS::CloudFormation::Stack", "CREATE_IN_PROGRESS", "User Initiated"]] },
    { name: "demo-site", region: "eu-west-2", id: "00000000-0000-4000-8000-0000000c0002", created: "2026-11-18T14:00:00Z", status: "CREATE_COMPLETE",
      description: "The demo site: its bucket, a CloudFront distribution in front of it, and the distribution's logs bucket.",
      outputs: [["DistributionDomain", "d111111abcdef8.cloudfront.net", "demo-site-distribution-domain"]],
      resources: [["SiteBucket", B.site, "AWS::S3::Bucket"], ["LogsBucket", B.logs, "AWS::S3::Bucket"], ["Distribution", "EDEMOTWIN00001", "AWS::CloudFront::Distribution"]],
      events: [["2026-11-18T14:21:00Z", "demo-site", "AWS::CloudFormation::Stack", "CREATE_COMPLETE"], ["2026-11-18T14:20:30Z", "Distribution", "AWS::CloudFront::Distribution", "CREATE_COMPLETE"],
        ["2026-11-18T14:00:00Z", "demo-site", "AWS::CloudFormation::Stack", "CREATE_IN_PROGRESS", "User Initiated"]] },
    { name: "demo-dns", region: "eu-west-2", id: "00000000-0000-4000-8000-0000000c0003", created: "2026-11-18T15:00:00Z", status: "CREATE_COMPLETE",
      description: "The demo zone and its www alias to the demo site's distribution (imported from demo-site).", imports: ["demo-site-distribution-domain"],
      resources: [["Zone", "Z0DEMOTWIN0001", "AWS::Route53::HostedZone"], ["WwwAlias", "www.example.com", "AWS::Route53::RecordSet"]],
      events: [["2026-11-18T15:02:00Z", "demo-dns", "AWS::CloudFormation::Stack", "CREATE_COMPLETE"], ["2026-11-18T15:00:00Z", "demo-dns", "AWS::CloudFormation::Stack", "CREATE_IN_PROGRESS", "User Initiated"]] },
    { name: "demo-lambda", region: "eu-west-2", id: "00000000-0000-4000-8000-0000000c0004", created: "2026-11-19T11:00:00Z", updated: "2026-11-21T16:40:00Z", status: "UPDATE_ROLLBACK_COMPLETE",
      description: "One function, its role and its dependencies bucket.", parameters: [["HandlerVersion", "v1.0.0"]],
      resources: [["Handler", "demo-handler", "AWS::Lambda::Function", "UPDATE_COMPLETE"], ["HandlerRole", "demo-handler-role", "AWS::IAM::Role"], ["DepsBucket", B.deps, "AWS::S3::Bucket"]],
      events: [["2026-11-21T16:40:00Z", "demo-lambda", "AWS::CloudFormation::Stack", "UPDATE_ROLLBACK_COMPLETE"],
        ["2026-11-21T16:39:30Z", "Handler", "AWS::Lambda::Function", "UPDATE_COMPLETE"],
        ["2026-11-21T16:39:00Z", "demo-lambda", "AWS::CloudFormation::Stack", "UPDATE_ROLLBACK_IN_PROGRESS", "The following resource(s) failed to update: [Handler]."],
        ["2026-11-21T16:38:10Z", "Handler", "AWS::Lambda::Function", "UPDATE_FAILED", "(twin) The dependencies zip for v1.1.0 is not in the bucket."],
        ["2026-11-21T16:38:00Z", "demo-lambda", "AWS::CloudFormation::Stack", "UPDATE_IN_PROGRESS", "User Initiated"]] },
    // A deleted stack: ListStacks keeps a deleted stack for 90 days, DescribeStacks finds it by its stack id only
    // (boto3.aws.a's review of patch 01, docs/boto3/2026-11-23__19-twin-cloudformation-reads.md).
    { name: "demo-site-old", region: "eu-west-2", id: "00000000-0000-4000-8000-0000000c0005", created: "2026-11-10T09:00:00Z", deleted: "2026-11-17T12:00:00Z", status: "DELETE_COMPLETE",
      description: "An earlier demo site, deleted on 17 November.", resources: [],
      events: [["2026-11-17T12:00:00Z", "demo-site-old", "AWS::CloudFormation::Stack", "DELETE_COMPLETE"], ["2026-11-17T11:58:00Z", "demo-site-old", "AWS::CloudFormation::Stack", "DELETE_IN_PROGRESS", "User Initiated"],
        ["2026-11-10T09:02:00Z", "demo-site-old", "AWS::CloudFormation::Stack", "CREATE_COMPLETE"], ["2026-11-10T09:00:00Z", "demo-site-old", "AWS::CloudFormation::Stack", "CREATE_IN_PROGRESS", "User Initiated"]] }
  ];
  // ListStacks in both accounts: StackStatusFilter.member.N if given, paged on NextToken, in the order given. ListStacks takes
  // no page size; the twin's pages are small so that every reader has to follow NextToken. The token is the twin's own.
  var LIST_STACKS_PAGE = 3;
  function listStacksPage(rows, form, statusOf) {
    var want = []; for (var f = 1; f <= 32; f++) { var fv = form.get("StackStatusFilter.member." + f); if (fv) want.push(fv); }
    rows = rows.filter(function (x) { return !want.length || want.indexOf(statusOf(x)) >= 0; });
    var tok = form.get("NextToken"), at = 0;
    if (tok) { var m = /^twin-stacks-([1-9][0-9]{0,3})$/.exec(tok); if (!m || +m[1] >= rows.length) return null; at = +m[1]; }
    return { rows: rows.slice(at, at + LIST_STACKS_PAGE), next: at + LIST_STACKS_PAGE < rows.length ? "twin-stacks-" + (at + LIST_STACKS_PAGE) : null };
  }
  function stackArn(st) { return "arn:aws:cloudformation:" + st.region + ":" + ACCOUNT + ":stack/" + st.name + "/" + st.id; }
  function stackStatus(s, st) { return st.name === "sws-aws-platform" ? s.stackStatus : st.status; }
  function stackUpdated(s, st) { return st.name === "sws-aws-platform" ? s.stackUpdated : st.updated; }
  function el(tag, v) { return v === undefined || v === null ? "" : "<" + tag + ">" + esc(v) + "</" + tag + ">"; }
  function members(list, f) { return (list || []).map(function (x) { return "<member>" + f(x) + "</member>"; }).join(""); }
  function stackEvents(s, st) {
    var ev = st.events.slice();
    if (st.name === "sws-aws-platform") ev = (s.stackEvents || []).concat(ev);
    return ev;
  }
  // The read calls. Each answers for the stacks in the region of the endpoint called, as real CloudFormation does.
  function cfnRead(s, A, form, region) {
    var here = STACKS.filter(function (st) { return st.region === region; });
    var gone = function (st) { return st.status === "DELETE_COMPLETE"; }, live = here.filter(function (st) { return !gone(st); });
    // By name only a live stack; by stack id a deleted one too, as AWS answers.
    var find = function () {
      var n = form.get("StackName"), st = here.filter(function (x) { return (x.name === n && !gone(x)) || stackArn(x) === n; })[0];
      return st || null;
    };
    var missing = function () { return xmlErr("ValidationError", "Stack with id " + form.get("StackName") + " does not exist", 400); };
    var wrap = function (name, inner) { return xml("<" + name + "Response><" + name + "Result>" + inner + "</" + name + "Result></" + name + "Response>"); };
    if (A === "ListStacks") {
      var pg = listStacksPage(here, form, function (st) { return stackStatus(s, st); }); // in the seed's order, as before
      if (!pg) return xmlErr("ValidationError", "Invalid NextToken", 400);
      return wrap("ListStacks", "<StackSummaries>" + members(pg.rows, function (st) {
        return el("StackId", stackArn(st)) + el("StackName", st.name) + el("TemplateDescription", st.description) + el("CreationTime", st.created) + el("LastUpdatedTime", stackUpdated(s, st)) +
          el("DeletionTime", st.deleted) + el("StackStatus", stackStatus(s, st));
      }) + "</StackSummaries>" + el("NextToken", pg.next));
    }
    if (A === "DescribeStacks") {
      var list = form.get("StackName") ? [find()] : live;
      if (!list[0] && form.get("StackName")) return missing();
      return wrap("DescribeStacks", "<Stacks>" + members(list, function (st) {
        return el("StackId", stackArn(st)) + el("StackName", st.name) + el("Description", st.description) +
          "<Parameters>" + members(st.parameters, function (p) { return el("ParameterKey", p[0]) + el("ParameterValue", p[1]); }) + "</Parameters>" +
          el("CreationTime", st.created) + el("LastUpdatedTime", stackUpdated(s, st)) + el("DeletionTime", st.deleted) + el("StackStatus", stackStatus(s, st)) +
          "<Outputs>" + members(st.outputs, function (o) { return el("OutputKey", o[0]) + el("OutputValue", o[1]) + el("ExportName", o[2]); }) + "</Outputs>";
      }) + "</Stacks>");
    }
    if (A === "ListStackResources") {
      var st = find(); if (!st) return missing();
      return wrap("ListStackResources", "<StackResourceSummaries>" + members(st.resources, function (r) {
        var status = r[3] || (/^UPDATE_COMPLETE$/.test(stackStatus(s, st)) ? "UPDATE_COMPLETE" : "CREATE_COMPLETE");
        return el("LogicalResourceId", r[0]) + el("PhysicalResourceId", r[1]) + el("ResourceType", r[2]) + el("LastUpdatedTimestamp", stackUpdated(s, st) || st.created) + el("ResourceStatus", status);
      }) + "</StackResourceSummaries>");
    }
    if (A === "DescribeStackEvents") {
      var se = find(); if (!se) return missing();
      return wrap("DescribeStackEvents", "<StackEvents>" + members(stackEvents(s, se).map(function (e, i) { return [e, i]; }), function (x) {
        var e = x[0], phys = e[1] === se.name ? stackArn(se) : (se.resources.filter(function (r) { return r[0] === e[1]; })[0] || [])[1];
        return el("StackId", stackArn(se)) + el("EventId", se.id + "-" + pad(x[1], 4)) + el("StackName", se.name) + el("LogicalResourceId", e[1]) + el("PhysicalResourceId", phys) +
          el("ResourceType", e[2]) + el("Timestamp", e[0]) + el("ResourceStatus", e[3]) + el("ResourceStatusReason", e[4]);
      }) + "</StackEvents>");
    }
    if (A === "ListExports") {
      var ex = []; live.forEach(function (st) { (st.outputs || []).forEach(function (o) { if (o[2]) ex.push([stackArn(st), o[2], o[1]]); }); });
      return wrap("ListExports", "<Exports>" + members(ex, function (e) { return el("ExportingStackId", e[0]) + el("Name", e[1]) + el("Value", e[2]); }) + "</Exports>");
    }
    if (A === "ListImports") {
      // An export can only be imported in its own region, so both lists are per region.
      var name = form.get("ExportName"), by = live.filter(function (st) { return (st.imports || []).indexOf(name) >= 0; });
      if (!by.length) return xmlErr("ValidationError", "Export '" + name + "' is not imported by any stack.", 400);
      return wrap("ListImports", "<Imports>" + members(by, function (st) { return esc(st.name); }) + "</Imports>");
    }
    return null;
  }
  // ---- Deploy plan step 4: a customer's account, where the Vault's stacks are created ----
  // The customer is a second account in the same journal (AWS's documentation example id). The twin credential
  // ASIATWINCUSTOMER calls as the customer's own administrator, as D3's recommended path has them do in their console.
  // Stacks follow cloudformation.aws.a's Vault stack 0.4.4 and iam.aws.a's vault-access 0.1.1. DeployMode one-stack
  // (the default): no RoleARN, the stack runs as the caller and makes its own boundary (VaultBoundary, wave 1);
  // access-stack: the -access stack makes the deploy role and boundary, and sws-vault-<id> is created with that role.
  // Resources appear wave by wave on
  // the twin clock (the distribution takes minutes), then the stack completes with its outputs. Not yet here: the
  // -edge stack, DNS and the health address answering, DeleteStack, and the CloudTrail records derived from these.
  var CUSTOMER = "444455556666", VAULT_TEMPLATE = "0.5.3-draft";
  // DeletionPolicy per vault.yaml 0.4.7: all three RetainExceptOnCreate, so kept on a later DeleteStack
  // (DELETE_SKIPPED) and deleted when the first create rolls back (AWS's DeletionPolicy page). Retain, kept on any
  // delete, is handled too, for templates that use it.
  var DELETION = { VaultBucket: "RetainExceptOnCreate", VaultLogs: "RetainExceptOnCreate", VaultBucketPolicy: "RetainExceptOnCreate" };
  // The function's image the twin treats as published and reachable from the customer's account. Any other ImageUri
  // fails VaultFunction in wave 3, the likeliest real failure (cloudformation.aws.a, O1: a cross-account repository
  // whose policy does not list the account yet, or a digest not in the region).
  var TWIN_IMAGE = "111122223333.dkr.ecr.eu-west-2.amazonaws.com/sws-vault@sha256:" + "0123456789abcdef".repeat(4);
  var IMAGE_PATTERN = /^[0-9]{12}\.dkr\.ecr\.[a-z0-9-]+\.amazonaws\.com\/[a-z0-9._\/-]+@sha256:[0-9a-f]{64}$/, CUSTOMER_STACKS = 8;
  function customerOf(init) { return /Credential=ASIATWINCUSTOMER\//.test(hdr(init, "authorization") || "") ? CUSTOMER : null; }
  // [logical id, type, seconds to create], wave by wave; each wave starts a second after the last one ends.
  var VAULT_WAVES = {
    access: [[["VaultBoundary", "AWS::IAM::ManagedPolicy", 3]], [["DeployRole", "AWS::IAM::Role", 12]]],
    vault: [
      [["VaultBucket", "AWS::S3::Bucket", 3], ["AccessToken", "AWS::SecretsManager::Secret", 2], ["VaultLogs", "AWS::Logs::LogGroup", 1], ["HealthFunction", "AWS::CloudFront::Function", 4], ["VaultBoundary", "AWS::IAM::ManagedPolicy", 3]],
      [["VaultBucketPolicy", "AWS::S3::BucketPolicy", 2], ["VaultFunctionRole", "AWS::IAM::Role", 12]],
      [["VaultFunction", "AWS::Lambda::Function", 8]],
      [["VaultFunctionUrl", "AWS::Lambda::Url", 2], ["VaultFunctionUrlPermission", "AWS::Lambda::Permission", 1], ["VaultFunctionInvokePermission", "AWS::Lambda::Permission", 1]],
      [["VaultDistribution", "AWS::CloudFront::Distribution", 240]],
      [["VaultRecordA", "AWS::Route53::RecordSet", 35], ["VaultRecordAAAA", "AWS::Route53::RecordSet", 35]]
    ],
    // sws-vault-<id>-edge, in us-east-1 only (vault-edge.yaml 0.6.1): the certificate if there is a domain, the WAF web ACL if
    // the rate limit is on. The seconds are the twin's own; with DNS elsewhere the certificate waits (stackSchedule).
    edge: [[["VaultCertificate", "AWS::CertificateManager::Certificate", 180], ["VaultWebAcl", "AWS::WAFv2::WebACL", 30]]]
  };
  function vaultIds(account, region, name) {
    // Each stack its own stream, seeded from its name, so two stacks do not share ids (R-025 (d)).
    var seed = 20261124 + journal.length; for (var c = 0; c < name.length; c++) seed = (seed * 31 + name.charCodeAt(c)) & 0x7fffffff;
    // Its own stream per create (name and the journal position), so a stack made again under the same name gets new ids.
    var r = rng("vault.ids:" + account + "/" + region + "/" + name + "@" + journal.length, seed), pick = function (abc, n) { var o = ""; for (var i = 0; i < n; i++) o += abc[Math.floor(r() * abc.length)]; return o; };
    var lower = "abcdefghijklmnopqrstuvwxyz0123456789", upper = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    return { stack: pick("0123456789abcdef", 8) + "-" + pick("0123456789abcdef", 4) + "-11ef-" + pick("0123456789abcdef", 4) + "-" + pick("0123456789abcdef", 12),
      url: pick(lower, 32), distribution: "E" + pick(upper, 13), cfDomain: "d" + pick(lower, 13) + ".cloudfront.net", secret: pick("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ", 6),
      // Drawn after the others, so a Vault stack's earlier ids are as before.
      cert: uuid(), acl: uuid(), valName: pick("0123456789abcdef", 32), valValue: pick("0123456789abcdef", 32) + "." + pick("abcdefghijklmnopqrstuvwxyz", 10) };
    function uuid() { var h = "0123456789abcdef"; return pick(h, 8) + "-" + pick(h, 4) + "-4" + pick(h, 3) + "-" + pick("89ab", 1) + pick(h, 3) + "-" + pick(h, 12); }
  }
  function physicalOf(st, logical) {
    var id = st.params.VaultId, a = st.account, rg = st.region, x = st.ids;
    return { VaultBoundary: "arn:aws:iam::" + a + ":policy/sws-vault-" + id + "-boundary", DeployRole: "sws-vault-" + id + "-deploy",
      VaultBucket: "sws-vault-" + id + "-data-" + a + "-" + rg, AccessToken: "arn:aws:secretsmanager:" + rg + ":" + a + ":secret:sws-vault-" + id + "-token-" + x.secret,
      VaultLogs: "/aws/lambda/sws-vault-" + id + "-api", HealthFunction: "arn:aws:cloudfront::" + a + ":function/sws-vault-" + id + "-health",
      VaultBucketPolicy: "sws-vault-" + id + "-data-" + a + "-" + rg, VaultFunctionRole: "sws-vault-" + id + "-api", VaultFunction: "sws-vault-" + id + "-api",
      VaultFunctionUrl: "arn:aws:lambda:" + rg + ":" + a + ":function:sws-vault-" + id + "-api", VaultFunctionUrlPermission: "sws-vault-" + id + "-api-url",
      VaultFunctionInvokePermission: "sws-vault-" + id + "-api-invoke", VaultDistribution: x.distribution,
      VaultRecordA: st.params.DomainName || "", VaultRecordAAAA: st.params.DomainName || "",
      VaultCertificate: "arn:aws:acm:" + rg + ":" + a + ":certificate/" + x.cert, VaultWebAcl: "arn:aws:wafv2:" + rg + ":" + a + ":global/webacl/sws-vault-" + id + "-waf/" + x.acl }[logical] || "";
  }
  function stackOutputs(st) {
    var p = st.params, x = st.ids, id = p.VaultId, a = st.account, rg = st.region, kv = function (k, v) { return { OutputKey: k, OutputValue: v }; };
    if (st.kind === "edge") return [].concat(p.DomainName ? [kv("CertificateArn", physicalOf(st, "VaultCertificate"))] : [],
      p.EnableRateLimit === "true" ? [kv("WebAclArn", physicalOf(st, "VaultWebAcl"))] : []);
    if (st.kind === "access") return [kv("DeployRoleArn", "arn:aws:iam::" + a + ":role/sws-vault-" + id + "-deploy"), kv("BoundaryArn", "arn:aws:iam::" + a + ":policy/sws-vault-" + id + "-boundary")];
    var base = p.DomainName ? "https://" + p.DomainName : "https://" + x.cfDomain;
    var out = [kv("Endpoint", base), kv("HealthCheck", base + "/api/info/health"), kv("DeployCheck", "https://" + x.cfDomain + "/health"),
      kv("TokenSecretArn", physicalOf(st, "AccessToken")), kv("BucketName", physicalOf(st, "VaultBucket")), kv("DistributionId", x.distribution),
      kv("VaultId", id), kv("AccountId", a), kv("Region", rg), kv("DeployMode", st.mode), kv("TemplateVersion", VAULT_TEMPLATE)];
    if (p.DomainName && !p.HostedZoneId) out.push(kv("DnsRecords", p.DomainName + " CNAME " + x.cfDomain));
    return out;
  }
  // The stack's steps on the clock, from the time it was created.
  function stackSchedule(st, t0) {
    var waves = VAULT_WAVES[st.kind].map(function (wv) {
      return wv.filter(function (r) {
        if (st.kind === "vault" && r[0] === "VaultBoundary") return st.mode === "one-stack";
        if (r[0] === "VaultCertificate") return !!st.params.DomainName;
        if (r[0] === "VaultWebAcl") return st.params.EnableRateLimit === "true";
        return !/^VaultRecordA/.test(r[0]) || (st.params.DomainName && st.params.HostedZoneId);
      });
    }).filter(function (wv) { return wv.length; });
    var out = [], at = Date.parse(t0) + 1000, base = { account: st.account, region: st.region, name: st.name };
    var ev = function (ms, logical, type, status, extra) { var d = Object.assign({ logical: logical, type: type, status: status }, base, extra || {});
      out.push({ at: new Date(ms).toISOString(), op: "cloudformation.stackEvent", target: st.stackId, data: d, actor: "aws:cloudformation", why: "clock.settle" }); };
    // A failure, if there is one: { logical, after (seconds into its wave), reason }. On it: what finished in that wave
    // stays CREATE_COMPLETE, the failing resource is CREATE_FAILED, the rest of the wave is cancelled (CREATE_FAILED),
    // ROLLBACK_IN_PROGRESS, everything touched is undone in reverse creation order (a made resource DELETE_IN_PROGRESS
    // then DELETE_COMPLETE; Retain DELETE_SKIPPED; RetainExceptOnCreate deleted, this being the first create), then
    // ROLLBACK_COMPLETE with no outputs. After boto3.aws.a's note 13 (work/boto3.aws.a 6b96561). The twin's own
    // choices, where AWS does not document them: the wording "Resource creation cancelled", the failure reasons, and
    // what a failed or cancelled resource shows in the rollback (DELETE_COMPLETE, or DELETE_SKIPPED if Retain).
    var fail = st.failure, touched = [], waiting = false;
    for (var wi = 0; wi < waves.length; wi++) {
      var wv = waves[wi], end = at, failing = fail && wv.some(function (r) { return r[0] === fail.logical; });
      var fAt = failing ? at + fail.after * 1000 : Infinity;
      wv.forEach(function (r) {
        ev(at, r[0], r[1], "CREATE_IN_PROGRESS");
        // DNS elsewhere: ACM waits for its validation record, which CloudFormation shows in the events (vault-edge.yaml); the
        // twin cannot see the customer's DNS, so the certificate, and the stack, stay in progress. The wording is the twin's.
        if (r[0] === "VaultCertificate" && !st.params.HostedZoneId) {
          ev(at + 400, r[0], r[1], "CREATE_IN_PROGRESS", { physical: physicalOf(st, r[0]), reason: "Resource creation Initiated" });
          ev(at + 20000, r[0], r[1], "CREATE_IN_PROGRESS", { physical: physicalOf(st, r[0]), reason: "Content of DNS Record is: {Name: _" + st.ids.valName + "." + st.params.DomainName +
            ".,Type: CNAME,Value: _" + st.ids.valValue + ".acm-validations.aws.}" });
          waiting = true; return;
        }
        if (at + 400 < fAt) ev(at + 400, r[0], r[1], "CREATE_IN_PROGRESS", { physical: physicalOf(st, r[0]), reason: "Resource creation Initiated" });
        var doneAt = at + r[2] * 1000;
        if (r[0] === (fail || {}).logical && failing) touched.push([r, "failed"]);
        else if (doneAt <= fAt) { ev(doneAt, r[0], r[1], "CREATE_COMPLETE", { physical: physicalOf(st, r[0]) }); touched.push([r, "made"]); }
        else touched.push([r, "cancelled"]);
        end = Math.max(end, doneAt);
      });
      if (failing) {
        var stopped = touched.filter(function (x) { return x[1] !== "made"; });
        ev(fAt, fail.logical, wv.filter(function (r) { return r[0] === fail.logical; })[0][1], "CREATE_FAILED", { reason: fail.reason });
        stopped.forEach(function (x) { if (x[1] === "cancelled") ev(fAt + 100, x[0][0], x[0][1], "CREATE_FAILED", { reason: "Resource creation cancelled" }); });
        ev(fAt + 200, st.name, "AWS::CloudFormation::Stack", "ROLLBACK_IN_PROGRESS", { physical: st.stackId,
          reason: "The following resource(s) failed to create: [" + stopped.map(function (x) { return x[0][0]; }).sort().join(", ") + "]. Rollback requested by user." });
        var t = fAt + 1000;
        touched.slice().reverse().forEach(function (x) {
          var r = x[0], keep = DELETION[r[0]] === "Retain";
          if (keep) { ev(t, r[0], r[1], "DELETE_SKIPPED"); t += 300; return; }
          if (x[1] === "made") { ev(t, r[0], r[1], "DELETE_IN_PROGRESS"); t += 300; }
          ev(t, r[0], r[1], "DELETE_COMPLETE"); t += 300;
        });
        ev(t + 500, st.name, "AWS::CloudFormation::Stack", "ROLLBACK_COMPLETE", { physical: st.stackId });
        return out;
      }
      if (waiting) return out;
      at = end + 1000;
    }
    ev(at, st.name, "AWS::CloudFormation::Stack", "CREATE_COMPLETE", { physical: st.stackId, outputs: stackOutputs(st) });
    return out;
  }
  // What CloudFront checks (cloudformation.aws.a): the certificate exists in us-east-1 in this account, is issued, and covers
  // the domain exactly or by a one-level wildcard; the web ACL exists, CLOUDFRONT scope, in this account. vault.yaml takes
  // any ARN (a customer may bring their own); the twin knows only the certificates and web ACLs it holds, which today are
  // those of the account's completed -edge stacks, so any other ARN is not found. Reasons after CloudFront's
  // InvalidViewerCertificate and InvalidWebACLId; all wording is the twin's until a real call confirms it.
  function edgeFault(acc, account, p) {
    var certs = map(), acls = map();
    Object.keys(acc.stacks).forEach(function (k) {
      var e = acc.stacks[k];
      if (e.kind !== "edge" || e.region !== "us-east-1" || e.status !== "CREATE_COMPLETE" || e.account !== account) return;
      if (e.params.DomainName) certs[physicalOf(e, "VaultCertificate")] = e.params.DomainName;
      if (e.params.EnableRateLimit === "true") acls[physicalOf(e, "VaultWebAcl")] = true;
    });
    var wrap = function (code, m) { return "Resource handler returned message: \"" + m + "\" (Service: CloudFront, Status Code: 400, Error Code: " + code + ") (the twin's wording)"; };
    if (p.CertificateArn && !own(certs, p.CertificateArn)) return wrap("InvalidViewerCertificate", "The specified SSL certificate doesn't exist, isn't in us-east-1 region, isn't valid, or doesn't include a valid certificate chain.");
    if (p.CertificateArn && p.DomainName && !covers(certs[p.CertificateArn], p.DomainName)) return wrap("InvalidViewerCertificate", "To add an alternate domain name (CNAME) to a CloudFront distribution, you must attach a trusted certificate that validates your authorization to use the domain name.");
    // vault.yaml 0.5.3: WebACLId is rebuilt from this account and this VaultId, keeping only the uuid from WebAclArn, so
    // another Vault's ACL, or one in another account, names an ACL that does not exist (cloudformation.aws.a, iam.aws.a 07).
    if (p.WebAclArn && !own(acls, webAclId(account, p))) return wrap("InvalidWebACLId", "Web ACL is not accessible by the requester.");
    return null;
  }
  function webAclId(account, p) { return p.WebAclArn ? "arn:aws:wafv2:us-east-1:" + account + ":global/webacl/sws-vault-" + p.VaultId + "-waf/" + p.WebAclArn.split("/")[3] : ""; }
  // A certificate's name covers a host exactly, or as *.<parent> for one more label (no deeper).
  function covers(name, host) {
    if (name === host) return true;
    if (!/^\*\./.test(name || "")) return false;
    var i = host.indexOf("."); return i > 0 && host.slice(i + 1) === name.slice(2);
  }
  function taken(acc, type, physical) { return !!(acc.retained && acc.retained[type + " " + physical]); }
  function cfnErr(code, msg, status) { return xml("<ErrorResponse xmlns=\"http://cloudformation.amazonaws.com/doc/2010-05-15/\"><Error><Type>Sender</Type><Code>" + code + "</Code><Message>" + esc(msg) + "</Message></Error><RequestId>twin</RequestId></ErrorResponse>", status || 400); }
  function formParams(form, prefix) {
    var out = [];
    for (var i = 1; i <= 64; i++) { var k = form.get(prefix + ".member." + i + ".ParameterKey"); if (k == null) break; out.push([k, form.get(prefix + ".member." + i + ".ParameterValue") || ""]); }
    return out;
  }
  function customerCfn(form, init, region, account) {
    var s = build(), A = form.get("Action"), acc = s.accounts[account] || { stacks: map() };
    // By name, a deleted stack is gone; by stack id it is still found (DELETE_COMPLETE), as AWS answers.
    var live = function (x) { return x.status !== "DELETE_COMPLETE"; };
    // Every stack the account has had: the current ones by region and name, and deleted ones whose name was used again.
    var every = function () { var out = Object.keys(acc.stacks).map(function (k) { return acc.stacks[k]; }); if (acc.deleted) Object.keys(acc.deleted).forEach(function (k) { out.push(acc.deleted[k]); }); return out; };
    var find = function (n) { var st = n && acc.stacks[region + "/" + n]; if (st && !live(st)) st = null; if (!st && n) every().forEach(function (x) { if (x.stackId === n && x.region === region) st = x; }); return st || null; };
    var NS = " xmlns=\"http://cloudformation.amazonaws.com/doc/2010-05-15/\"";
    if (A === "CreateStack") {
      var name = form.get("StackName") || "", params = map(), m = /^sws-vault-([0-9a-f]{12})(-access|-edge)?$/.exec(name);
      formParams(form, "Parameters").forEach(function (kv) { params[kv[0]] = kv[1]; });
      if (!m) return cfnErr("ValidationError", "The twin's customer account holds Vault stacks only: sws-vault-<12 hex digits>, or that with -access or -edge.");
      // Bounds (security.aws.a, R-025 (b)): the twin's region only (us-east-1 for the -edge stack only, which must be
      // there: vault-edge.yaml's rule OnlyInUsEast1), and at most CUSTOMER_STACKS stacks in the account.
      if (m[2] === "-edge" && region !== "us-east-1") return cfnErr("ValidationError", "CloudFront takes certificates and web ACLs from us-east-1 only. Run this stack in us-east-1.");
      if (m[2] !== "-edge" && region !== REGION) return cfnErr("ValidationError", "The twin's customer account is in " + REGION + " only (and us-east-1 for the -edge stack).");
      if (Object.keys(acc.stacks).filter(function (k) { return live(acc.stacks[k]); }).length >= CUSTOMER_STACKS && !find(name)) return cfnErr("LimitExceededException", "The twin's customer account holds at most " + CUSTOMER_STACKS + " stacks.");
      // vault.yaml's AllowedPattern, checked before anything is made, as CloudFormation does (R-025 (c)).
      if (params.ImageUri != null && (params.ImageUri.length > 512 || !IMAGE_PATTERN.test(params.ImageUri)))
        return cfnErr("ValidationError", "Parameter 'ImageUri' must match pattern " + IMAGE_PATTERN.source);
      if (params.VaultId !== m[1]) return cfnErr("ValidationError", "Parameter 'VaultId' must be " + m[1] + " for stack " + name + ".");
      if (!form.get("TemplateURL") && !form.get("TemplateBody")) return cfnErr("ValidationError", "Either Template URL or Template Body must be specified.");
      var existing = find(name);
      if (existing && existing.status !== "DELETE_COMPLETE") return cfnErr("AlreadyExistsException", "Stack [" + name + "] already exists");
      var caps = []; for (var c = 1; c <= 8; c++) { var cv = form.get("Capabilities.member." + c); if (cv) caps.push(cv); }
      if (m[2] !== "-edge" && caps.indexOf("CAPABILITY_NAMED_IAM") < 0) return cfnErr("InsufficientCapabilitiesException", "Requires capabilities : [CAPABILITY_NAMED_IAM]");
      var kind = m[2] === "-access" ? "access" : m[2] === "-edge" ? "edge" : "vault", roleArn = form.get("RoleARN") || null, mode = null, collides = false;
      if (kind === "vault") {
        mode = params.DeployMode || "one-stack";
        if (mode !== "one-stack" && mode !== "access-stack") return cfnErr("ValidationError", "Parameter 'DeployMode' must be one of AllowedValues");
        var access = find(name + "-access"), want = "arn:aws:iam::" + account + ":role/" + name + "-deploy";
        // A RoleARN, in either mode, must be the completed -access stack's deploy role; access-stack mode needs one.
        if ((mode === "access-stack" || roleArn) && (!access || access.status !== "CREATE_COMPLETE" || roleArn !== want))
          return cfnErr("ValidationError", "Role " + (roleArn || "(none)") + " is invalid or cannot be assumed");
        // One-stack mode makes its own boundary; an -access stack's boundary of the same name makes the create fail.
        collides = mode === "one-stack" && !!access && access.status === "CREATE_COMPLETE";
        params.DeployMode = mode;
        // vault.yaml's rule DomainNeedsCertificate, and WebAclArn's AllowedPattern, checked before anything is made.
        if (params.DomainName && !params.CertificateArn) return cfnErr("ValidationError", "With DomainName, CertificateArn (from vault-edge.yaml in us-east-1) is needed.");
        if (params.WebAclArn && (params.WebAclArn.length > 512 || !/^arn:aws:wafv2:us-east-1:[0-9]{12}:global\/webacl\/sws-vault-[0-9a-f]{12}-waf\/[0-9a-f-]{36}$/.test(params.WebAclArn)))
          return cfnErr("ValidationError", "Parameter 'WebAclArn' must match pattern ^$|^arn:aws:wafv2:us-east-1:[0-9]{12}:global/webacl/sws-vault-[0-9a-f]{12}-waf/[0-9a-f-]{36}$");
      }
      if (kind === "edge") {
        // vault-edge.yaml's parameter rules, then its rule SomethingToMake (0.6.1): no domain and no rate limit is refused
        // with the rule's own AssertDescription.
        params.EnableRateLimit = params.EnableRateLimit || "false"; params.RateLimit = params.RateLimit || "1000"; params.RateWindowSec = params.RateWindowSec || "300";
        if (["false", "true"].indexOf(params.EnableRateLimit) < 0) return cfnErr("ValidationError", "Parameter 'EnableRateLimit' must be one of AllowedValues");
        if (["60", "120", "300", "600"].indexOf(params.RateWindowSec) < 0) return cfnErr("ValidationError", "Parameter 'RateWindowSec' must be one of AllowedValues");
        if (!/^[0-9]{1,10}$/.test(params.RateLimit) || +params.RateLimit < 10 || +params.RateLimit > 2000000000) return cfnErr("ValidationError", "Parameter 'RateLimit' must be a number from 10 to 2000000000 (the twin's wording)");
        if (params.DomainName && (params.DomainName.length > 253 || !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(params.DomainName))) return cfnErr("ValidationError", "Parameter 'DomainName' must match pattern of vault-edge.yaml");
        if (params.HostedZoneId && !/^Z[A-Z0-9]{1,31}$/.test(params.HostedZoneId)) return cfnErr("ValidationError", "Parameter 'HostedZoneId' must match pattern ^$|^Z[A-Z0-9]{1,31}$");
        if (!params.DomainName && params.EnableRateLimit !== "true") return cfnErr("ValidationError", "Nothing to create. Give a DomainName (for a certificate) or set EnableRateLimit to true.");
      }
      var ids = vaultIds(account, region, name), stackId = "arn:aws:cloudformation:" + region + ":" + account + ":stack/" + name + "/" + ids.stack;
      var plain = {}; Object.keys(params).forEach(function (k) { plain[k] = params[k]; });
      var failure = null;
      if (collides) failure = { logical: "VaultBoundary", after: 0.9,
        reason: "Resource handler returned message: \"A policy called sws-vault-" + m[1] + "-boundary already exists. Duplicate names are not allowed.\" (HandlerErrorCode: AlreadyExists)" };
      else if (kind === "vault" && taken(acc, "AWS::Logs::LogGroup", "/aws/lambda/sws-vault-" + m[1] + "-api")) failure = { logical: "VaultLogs", after: 0.8,
        // A VaultId used before: its retained log group (and bucket) are still in the account (cloudformation.aws.a). The
        // log group, the quicker resource, fails first; the page must always make a fresh id.
        reason: "Resource handler returned message: \"Resource of type 'AWS::Logs::LogGroup' with identifier '/aws/lambda/sws-vault-" + m[1] + "-api' already exists.\" (HandlerErrorCode: AlreadyExists)" };
      else if (kind === "vault" && edgeFault(acc, account, plain)) failure = { logical: "VaultDistribution", after: 20, reason: edgeFault(acc, account, plain) };
      else if (kind === "vault" && plain.ImageUri && plain.ImageUri !== TWIN_IMAGE) failure = { logical: "VaultFunction", after: 3,
        reason: "Resource handler returned message: \"Lambda can't access the image " + plain.ImageUri + ". Check the repository's policy lists this account and the digest is in " + region + ".\" (twin's wording)" };
      var st = { name: name, kind: kind, region: region, account: account, stackId: stackId, params: plain, ids: ids, mode: mode, failure: failure };
      var t = nowIso();
      record({ t: t, actor: "user:customer-admin@" + account, op: "cloudformation.createStack", target: stackId, why: "deploy.create",
        data: { account: account, region: region, name: name, kind: kind, mode: mode, params: plain, roleArn: roleArn, stackId: stackId, ids: ids }, schedule: stackSchedule(st, t) });
      return xml("<CreateStackResponse" + NS + "><CreateStackResult><StackId>" + esc(stackId) + "</StackId></CreateStackResult></CreateStackResponse>");
    }
    if (A === "DescribeStacks") {
      var one = form.get("StackName"), list = one ? [find(one)] : Object.keys(acc.stacks).map(function (k) { return acc.stacks[k]; }).filter(function (x) { return x.region === region && live(x); });
      if (one && !list[0]) return cfnErr("ValidationError", "Stack with id " + one + " does not exist");
      return xml("<DescribeStacksResponse" + NS + "><DescribeStacksResult><Stacks>" + list.map(function (x) {
        return "<member><StackId>" + esc(x.stackId) + "</StackId><StackName>" + esc(x.name) + "</StackName><CreationTime>" + x.created + "</CreationTime><StackStatus>" + x.status + "</StackStatus>" +
          (x.roleArn ? "<RoleARN>" + esc(x.roleArn) + "</RoleARN>" : "") + "<Capabilities><member>CAPABILITY_NAMED_IAM</member></Capabilities><Parameters>" +
          Object.keys(x.params).map(function (k) { return "<member><ParameterKey>" + esc(k) + "</ParameterKey><ParameterValue>" + esc(x.params[k]) + "</ParameterValue></member>"; }).join("") +
          "</Parameters><Outputs>" + x.outputs.map(function (o) { return "<member><OutputKey>" + esc(o.OutputKey) + "</OutputKey><OutputValue>" + esc(o.OutputValue) + "</OutputValue></member>"; }).join("") +
          "</Outputs><Tags><member><Key>sws-vault</Key><Value>" + esc(x.params.VaultId) + "</Value></member></Tags></member>";
      }).join("") + "</Stacks></DescribeStacksResult></DescribeStacksResponse>");
    }
    if (A === "DescribeStackEvents") {
      var st2 = find(form.get("StackName"));
      if (!st2) return cfnErr("ValidationError", "Stack [" + (form.get("StackName") || "") + "] does not exist");
      return xml("<DescribeStackEventsResponse" + NS + "><DescribeStackEventsResult><StackEvents>" + st2.events.map(function (ev) {
        return "<member><StackId>" + esc(st2.stackId) + "</StackId><EventId>" + esc(ev.id) + "</EventId><StackName>" + esc(st2.name) + "</StackName><LogicalResourceId>" + esc(ev.logical) +
          "</LogicalResourceId><PhysicalResourceId>" + esc(ev.physical) + "</PhysicalResourceId><ResourceType>" + ev.type + "</ResourceType><Timestamp>" + ev.t +
          "</Timestamp><ResourceStatus>" + ev.status + "</ResourceStatus>" + (ev.reason ? "<ResourceStatusReason>" + esc(ev.reason) + "</ResourceStatusReason>" : "") + "</member>";
      }).join("") + "</StackEvents></DescribeStackEventsResult></DescribeStackEventsResponse>");
    }
    if (A === "DeleteStack") {
      // Teardown (cloudformation.aws.a's stack notes): resources in reverse creation order, so the DNS records go before
      // the distribution and nothing goes while something that refers to it remains; Retain and RetainExceptOnCreate
      // resources are DELETE_SKIPPED (the bucket, its policy, the log group stay with the customer); then
      // DELETE_COMPLETE. AWS answers a DeleteStack for a missing, already-deleting or deleted stack with success, and so does the
      // twin. The twin's own choice: a stack still being created or rolled back refuses the delete until it settles.
      var sd = find(form.get("StackName"));
      var ok = xml("<DeleteStackResponse" + NS + "><ResponseMetadata><RequestId>twin</RequestId></ResponseMetadata></DeleteStackResponse>");
      // A stack already deleted (found by its id) deletes quietly too, and stays DELETE_COMPLETE (security.aws.a, 5dc4519).
      if (!sd || sd.status === "DELETE_IN_PROGRESS" || sd.status === "DELETE_COMPLETE") return ok;
      // The exception: an -edge stack whose certificate waits on DNS elsewhere has nothing more scheduled and would never
      // settle, so it holds one of the account's slots for good unless it can go (security.aws.a's note on 1845b40). It
      // can: the waiting certificate is deleted with the rest. AWS lets a stack being created be deleted too; the twin
      // keeps its stricter rule for every other case.
      var waitingEdge = sd.kind === "edge" && sd.status === "CREATE_IN_PROGRESS" && !s.pending.some(function (p) { return p.entry.target === sd.stackId; });
      if (/_IN_PROGRESS$/.test(sd.status) && !waitingEdge) return cfnErr("ValidationError", "Stack [" + sd.name + "] is in " + sd.status + " state and can not be deleted until it settles (the twin's rule).");
      var t0 = nowIso(), at = Date.parse(t0) + 1000, sched = [], base = { account: account, region: region, name: sd.name };
      var ev = function (ms, logical, type, status, extra) { sched.push({ at: new Date(ms).toISOString(), op: "cloudformation.stackEvent", target: sd.stackId,
        data: Object.assign({ logical: logical, type: type, status: status }, base, extra || {}), actor: "aws:cloudformation", why: "clock.settle" }); };
      var roleGone = sd.kind === "vault" && sd.mode === "access-stack" && (!find(sd.name + "-access") || find(sd.name + "-access").status !== "CREATE_COMPLETE");
      if (roleGone) {
        ev(at, sd.name, "AWS::CloudFormation::Stack", "DELETE_FAILED", { physical: sd.stackId, reason: "Role " + sd.roleArn + " is invalid or cannot be assumed" });
      } else {
        var made = sd.events.slice().reverse().map(function (x) { return x.logical; })
          .filter(function (l, i, a) { return l !== sd.name && a.indexOf(l) === i && sd.resources[l] && (sd.resources[l].status === "CREATE_COMPLETE" || (waitingEdge && sd.resources[l].status === "CREATE_IN_PROGRESS")); });
        var took = { "AWS::CloudFront::Distribution": 300, "AWS::Route53::RecordSet": 35, "AWS::IAM::Role": 5 };
        made.reverse().forEach(function (l) {
          var rs = sd.resources[l], keep = /^Retain/.test(DELETION[l] || "");
          ev(at, l, rs.type, "DELETE_IN_PROGRESS", { physical: rs.physical });
          at += keep ? 300 : (took[rs.type] || 2) * 1000;
          ev(at, l, rs.type, keep ? "DELETE_SKIPPED" : "DELETE_COMPLETE", { physical: rs.physical });
          at += 300;
        });
        ev(at + 500, sd.name, "AWS::CloudFormation::Stack", "DELETE_COMPLETE", { physical: sd.stackId });
      }
      record({ t: t0, actor: "user:customer-admin@" + account, op: "cloudformation.deleteStack", target: sd.stackId, why: "deploy.delete",
        data: { account: account, region: region, name: sd.name }, schedule: sched });
      return ok;
    }
    if (A === "ListStacks") {
      // Every stack in the region, newest first, filtered and paged as in the platform account (listStacksPage).
      var pg = listStacksPage(every().filter(function (x) { return x.region === region; })
        .sort(function (a, b) { return a.created < b.created ? 1 : a.created > b.created ? -1 : 0; }), form, function (x) { return x.status; });
      if (!pg) return cfnErr("ValidationError", "Invalid NextToken");
      return xml("<ListStacksResponse" + NS + "><ListStacksResult><StackSummaries>" + pg.rows.map(function (x) {
        return "<member><StackId>" + esc(x.stackId) + "</StackId><StackName>" + esc(x.name) + "</StackName><CreationTime>" + x.created + "</CreationTime><StackStatus>" + x.status +
          "</StackStatus><DriftInformation><StackDriftStatus>NOT_CHECKED</StackDriftStatus></DriftInformation></member>";
      }).join("") + "</StackSummaries>" + (pg.next ? "<NextToken>" + pg.next + "</NextToken>" : "") + "</ListStacksResult></ListStacksResponse>");
    }
    if (A === "ListStackResources") {
      var st3 = find(form.get("StackName"));
      if (!st3) return cfnErr("ValidationError", "Stack with id " + (form.get("StackName") || "") + " does not exist");
      // In creation order (the order the clock first touched them), as the stack's template lists them.
      var order = st3.events.slice().reverse().map(function (ev) { return ev.logical; }).filter(function (l, i, a) { return l !== st3.name && a.indexOf(l) === i; });
      return xml("<ListStackResourcesResponse" + NS + "><ListStackResourcesResult><StackResourceSummaries>" + order.map(function (l) {
        var rs = st3.resources[l];
        return "<member><LogicalResourceId>" + esc(l) + "</LogicalResourceId><PhysicalResourceId>" + esc(rs.physical) + "</PhysicalResourceId><ResourceType>" + rs.type +
          "</ResourceType><LastUpdatedTimestamp>" + rs.t + "</LastUpdatedTimestamp><ResourceStatus>" + rs.status + "</ResourceStatus>" +
          (rs.reason ? "<ResourceStatusReason>" + esc(rs.reason) + "</ResourceStatusReason>" : "") + "</member>";
      }).join("") + "</StackResourceSummaries></ListStackResourcesResult></ListStackResourcesResponse>");
    }
    return cfnErr("InvalidAction", "Not in the twin's customer account yet: cloudformation " + A);
  }
  function cloudformation(form, init, host) {
    if (!signed(init)) return xmlErr("MissingAuthenticationToken", "Request is missing Authentication Token", 403);
    var cust = customerOf(init);
    if (cust) return customerCfn(form, init, host.split(".")[1], cust);
    var s = build(), A = form.get("Action");
    var read = cfnRead(s, A, form, host.split(".")[1]);
    if (read) return read;
    var ready = s.template ? Promise.resolve(s.template) : fetch(new URL("/cloudformation/bootstrap.yaml", location.origin)).then(function (r) { return r.text(); })
      .then(function (t) { record({ op: "cloudformation.loadTemplate", target: "arn:aws:cloudformation:us-east-1:" + ACCOUNT + ":stack/sws-aws-platform", data: { body: t.replace("Description: >-\n", "Description: >-\n  (twin: an older version)\n") } }); return s.template; });
    return ready.then(function () {
      if (A === "GetTemplate") return xml("<GetTemplateResponse><GetTemplateResult><TemplateBody>" + esc(s.template) + "</TemplateBody></GetTemplateResult></GetTemplateResponse>");
      if (A === "CreateChangeSet") { record({ actor: actorOf(init), op: "cloudformation.createChangeSet", target: "arn:aws:cloudformation:us-east-1:" + ACCOUNT + ":stack/sws-aws-platform", data: { name: form.get("ChangeSetName"), body: form.get("TemplateBody") }, why: "plan.approve" }); return xml("<CreateChangeSetResponse><CreateChangeSetResult><Id>twin</Id></CreateChangeSetResult></CreateChangeSetResponse>"); }
      if (A === "DescribeChangeSet") return xml("<DescribeChangeSetResponse><DescribeChangeSetResult><Status>CREATE_COMPLETE</Status><Changes><member><ResourceChange><Action>Modify</Action><LogicalResourceId>PlatformRead</LogicalResourceId><ResourceType>AWS::IAM::Role</ResourceType><Replacement>False</Replacement></ResourceChange></member><member><ResourceChange><Action>Modify</Action><LogicalResourceId>PlatformChange</LogicalResourceId><ResourceType>AWS::IAM::Role</ResourceType><Replacement>False</Replacement></ResourceChange></member></Changes></DescribeChangeSetResult></DescribeChangeSetResponse>");
      if (A === "ExecuteChangeSet") { record({ actor: actorOf(init), op: "cloudformation.executeChangeSet", target: "arn:aws:cloudformation:us-east-1:" + ACCOUNT + ":stack/sws-aws-platform", data: { name: form.get("ChangeSetName"), t: new Date().toISOString().replace(/\.\d+Z$/, "Z") }, why: "plan.approve" }); return xml("<ExecuteChangeSetResponse/>"); }
      return xmlErr("InvalidAction", "Not in the twin yet: cloudformation " + A);
    });
  }
  // ---- CloudFront reads (architect.aws.a's design 06, section 4; boto3.aws.a's note 18 for the API's shape) ----
  // One global endpoint, REST with XML answers: ListDistributions (GET /2020-05-31/distribution), GetDistribution
  // (GET /2020-05-31/distribution/<id>) and ListFunctions (GET /2020-05-31/function), each from the caller's account's
  // world. The platform account has the demo site's distribution; a customer account has each Vault stack's, from
  // when its create settles until its delete settles, with the Function URL origin and the -health function on
  // viewer-request for /health (as vault.yaml's VaultDistribution and HealthFunction). Members given are the ones a
  // reader needs, not every required member of AWS's shapes. The twin's own choices, where AWS's documentation does
  // not say: MaxItems from 1 to 1000 (default 100), the next item's key as NextMarker, the error wording, and
  // ListFunctions without Stage listing both stages of a published function.
  var CF_NS = " xmlns=\"http://cloudfront.amazonaws.com/doc/2020-05-31/\"";
  function cfErr(code, msg, status) { return xml("<?xml version=\"1.0\"?><ErrorResponse" + CF_NS + "><Error><Type>Sender</Type><Code>" + code + "</Code><Message>" + esc(msg) + "</Message></Error><RequestId>twin</RequestId></ErrorResponse>", status || 400); }
  function cfDistributions(s, account) {
    if (account === ACCOUNT) return [{ id: "EDEMOTWIN00001", domain: "d111111abcdef8.cloudfront.net", aliases: ["www.example.com"], status: "Deployed", enabled: true,
      modified: "2026-11-18T14:20:30.000Z", comment: "demo-site", priceClass: "PriceClass_100", httpVersion: "http2", defaultRoot: "index.html",
      origins: [{ id: "demo-site", domain: B.site + ".s3." + REGION + ".amazonaws.com", s3: true }], behaviours: [] }];
    var acc = s.accounts[account], out = [];
    if (!acc) return out;
    Object.keys(acc.stacks).forEach(function (k) {
      var st = acc.stacks[k], r = st.kind === "vault" && st.resources.VaultDistribution;
      if (!r || !(r.status === "CREATE_COMPLETE" || r.status === "DELETE_IN_PROGRESS" || r.status === "DELETE_FAILED")) return;
      var done = r.status === "CREATE_COMPLETE", p = st.params;
      out.push({ id: st.ids.distribution, domain: st.ids.cfDomain, aliases: p.DomainName ? [p.DomainName] : [], status: done ? "Deployed" : "InProgress", enabled: done,
        modified: r.t, comment: "sws-vault-" + p.VaultId, priceClass: "PriceClass_100", httpVersion: "http2and3", defaultRoot: "", webAcl: webAclId(account, p),
        origins: [{ id: "vault-api", domain: st.ids.url + ".lambda-url." + st.region + ".on.aws", s3: false }],
        behaviours: [{ path: "/health", fn: physicalOf(st, "HealthFunction"), event: "viewer-request" }] });
    });
    return out;
  }
  function cfFunctions(s, account) {
    var acc = account !== ACCOUNT && s.accounts[account], out = [];
    if (!acc) return out;
    Object.keys(acc.stacks).forEach(function (k) {
      var st = acc.stacks[k], r = st.kind === "vault" && st.resources.HealthFunction;
      if (!r || !(r.status === "CREATE_COMPLETE" || r.status === "DELETE_IN_PROGRESS" || r.status === "DELETE_FAILED")) return;
      var d = st.resources.VaultDistribution, live = d && (d.status === "CREATE_COMPLETE" || d.status === "DELETE_IN_PROGRESS");
      ["DEVELOPMENT", "LIVE"].forEach(function (stage) {
        out.push({ name: "sws-vault-" + st.params.VaultId + "-health", arn: physicalOf(st, "HealthFunction"), stage: stage, runtime: "cloudfront-js-2.0",
          comment: "Answers /health with the Vault id and template version; never reaches the server.",
          status: stage === "LIVE" && live ? "DEPLOYED" : "UNASSOCIATED", created: r.t, modified: r.t });
      });
    });
    return out;
  }
  function cfPage(items, key, q) {
    var max = q.has("MaxItems") ? q.get("MaxItems") : "100";
    if (!/^[0-9]{1,4}$/.test(max) || +max < 1 || +max > 1000) return { err: cfErr("InvalidArgument", "MaxItems must be a whole number from 1 to 1000 (the twin's bound).") };
    var start = 0, marker = q.get("Marker");
    if (marker) { start = items.map(key).indexOf(marker); if (start < 0) return { err: cfErr("InvalidArgument", "The marker is not valid.") }; }
    var page = items.slice(start, start + +max);
    return { page: page, max: +max, marker: marker || "", next: start + +max < items.length ? key(items[start + +max]) : null };
  }
  function cfQty(name, inner, items) { return "<" + name + "><Quantity>" + items.length + "</Quantity>" + (items.length ? "<Items>" + items.map(inner).join("") + "</Items>" : "") + "</" + name + ">"; }
  function cfOrigins(d) {
    return cfQty("Origins", function (o) {
      return "<Origin><Id>" + esc(o.id) + "</Id><DomainName>" + esc(o.domain) + "</DomainName><OriginPath></OriginPath><CustomHeaders><Quantity>0</Quantity></CustomHeaders>" +
        (o.s3 ? "<S3OriginConfig><OriginAccessIdentity></OriginAccessIdentity></S3OriginConfig>"
              : "<CustomOriginConfig><HTTPPort>80</HTTPPort><HTTPSPort>443</HTTPSPort><OriginProtocolPolicy>https-only</OriginProtocolPolicy><OriginSslProtocols><Quantity>1</Quantity><Items><SslProtocol>TLSv1.2</SslProtocol></Items></OriginSslProtocols></CustomOriginConfig>") + "</Origin>";
    }, d.origins);
  }
  function cfFns(b) { return cfQty("FunctionAssociations", function (f) { return "<FunctionAssociation><FunctionARN>" + esc(f.fn) + "</FunctionARN><EventType>" + f.event + "</EventType></FunctionAssociation>"; }, b ? [b] : []); }
  function cfBehaviours(d) {
    var target = esc(d.origins[0].id);
    return "<DefaultCacheBehavior><TargetOriginId>" + target + "</TargetOriginId><ViewerProtocolPolicy>redirect-to-https</ViewerProtocolPolicy>" + cfFns(null) + "</DefaultCacheBehavior>" +
      cfQty("CacheBehaviors", function (b) { return "<CacheBehavior><PathPattern>" + esc(b.path) + "</PathPattern><TargetOriginId>" + target + "</TargetOriginId><ViewerProtocolPolicy>redirect-to-https</ViewerProtocolPolicy>" + cfFns(b) + "</CacheBehavior>"; }, d.behaviours);
  }
  function cfAliases(d) { return cfQty("Aliases", function (a) { return "<CNAME>" + esc(a) + "</CNAME>"; }, d.aliases); }
  function cfArn(account, id) { return "arn:aws:cloudfront::" + account + ":distribution/" + id; }
  function cloudfront(url, init, account) {
    if (!signed(init)) return cfErr("MissingAuthenticationToken", "Request is missing Authentication Token", 403);
    var s = build(), u = new URL(url), m = /^\/2020-05-31\/(distribution|function)(?:\/([^\/]+))?$/.exec(u.pathname), q = u.searchParams;
    if (!m || (init.method || "GET").toUpperCase() !== "GET" || (m[1] === "function" && m[2] !== undefined))
      return cfErr("NotImplemented", "The twin answers three CloudFront reads only: ListDistributions, GetDistribution and ListFunctions. Twin mode never calls real AWS.", 501);
    if (m[1] === "function") {
      var stage = q.get("Stage");
      if (stage !== null && stage !== "DEVELOPMENT" && stage !== "LIVE") return cfErr("InvalidArgument", "Stage must be DEVELOPMENT or LIVE.");
      var fns = cfFunctions(s, account).filter(function (f) { return stage === null || f.stage === stage; });
      var fp = cfPage(fns, function (f) { return f.name + ":" + f.stage; }, q);
      if (fp.err) return fp.err;
      return xml("<?xml version=\"1.0\"?><FunctionList" + CF_NS + ">" + (fp.next ? "<NextMarker>" + esc(fp.next) + "</NextMarker>" : "") + "<MaxItems>" + fp.max + "</MaxItems>" +
        "<Quantity>" + fp.page.length + "</Quantity>" + (fp.page.length ? "<Items>" + fp.page.map(function (f) {
          return "<FunctionSummary><Name>" + esc(f.name) + "</Name><Status>" + f.status + "</Status><FunctionConfig><Comment>" + esc(f.comment) + "</Comment><Runtime>" + f.runtime + "</Runtime></FunctionConfig>" +
            "<FunctionMetadata><FunctionARN>" + esc(f.arn) + "</FunctionARN><Stage>" + f.stage + "</Stage><CreatedTime>" + f.created + "</CreatedTime><LastModifiedTime>" + f.modified + "</LastModifiedTime></FunctionMetadata></FunctionSummary>";
        }).join("") + "</Items>" : "") + "</FunctionList>");
    }
    var ds = cfDistributions(s, account);
    if (m[2] !== undefined) {
      var d = ds.filter(function (x) { return x.id === m[2]; })[0];
      if (!d) return cfErr("NoSuchDistribution", "The specified distribution does not exist.", 404);
      var r = xml("<?xml version=\"1.0\"?><Distribution" + CF_NS + "><Id>" + d.id + "</Id><ARN>" + cfArn(account, d.id) + "</ARN><Status>" + d.status + "</Status><LastModifiedTime>" + d.modified + "</LastModifiedTime>" +
        "<InProgressInvalidationBatches>0</InProgressInvalidationBatches><DomainName>" + d.domain + "</DomainName><DistributionConfig><CallerReference>twin-" + d.id + "</CallerReference>" + cfAliases(d) +
        "<DefaultRootObject>" + esc(d.defaultRoot) + "</DefaultRootObject>" + cfOrigins(d) + cfBehaviours(d) + "<Comment>" + esc(d.comment) + "</Comment>" +
        "<Logging><Enabled>false</Enabled><IncludeCookies>false</IncludeCookies><Bucket></Bucket><Prefix></Prefix></Logging><PriceClass>" + d.priceClass + "</PriceClass><Enabled>" + d.enabled + "</Enabled>" +
        "<WebACLId>" + esc(d.webAcl || "") + "</WebACLId><HttpVersion>" + d.httpVersion + "</HttpVersion></DistributionConfig></Distribution>");
      r.headers.set("etag", "E" + d.id.slice(1, 8) + d.modified.replace(/[^0-9]/g, "").slice(0, 6));
      return r;
    }
    var dp = cfPage(ds, function (x) { return x.id; }, q);
    if (dp.err) return dp.err;
    return xml("<?xml version=\"1.0\"?><DistributionList" + CF_NS + "><Marker>" + esc(dp.marker) + "</Marker>" + (dp.next ? "<NextMarker>" + dp.next + "</NextMarker>" : "") +
      "<MaxItems>" + dp.max + "</MaxItems><IsTruncated>" + (dp.next ? "true" : "false") + "</IsTruncated><Quantity>" + dp.page.length + "</Quantity>" + (dp.page.length ? "<Items>" + dp.page.map(function (d) {
        return "<DistributionSummary><Id>" + d.id + "</Id><ARN>" + cfArn(account, d.id) + "</ARN><Status>" + d.status + "</Status><LastModifiedTime>" + d.modified + "</LastModifiedTime><DomainName>" + d.domain + "</DomainName>" +
          cfAliases(d) + cfOrigins(d) + cfBehaviours(d) + "<Comment>" + esc(d.comment) + "</Comment><PriceClass>" + d.priceClass + "</PriceClass><Enabled>" + d.enabled + "</Enabled>" +
          "<WebACLId>" + esc(d.webAcl || "") + "</WebACLId><HttpVersion>" + d.httpVersion + "</HttpVersion><Staging>false</Staging></DistributionSummary>";
      }).join("") + "</Items>" : "") + "</DistributionList>");
  }
  // ---- Costs (the Costs tab: billing.aws.a's site/billing.js on CostsApi, site/api/costs-api.js) ----
  // Cost Explorer GetCostAndUsage, GetCostForecast and GetDimensionValues for the twin's account, signed calls only
  // (security.aws.a, R-025 (a)), and Budgets DescribeBudgets (conductor.aws.a's preflight at 2026-11-24T00:47Z found
  // budgets.amazonaws.com allows the site's origin, as ce.us-east-1 does; the SDK's table does not mark it, note 21).
  // Every figure is synthetic and every answer says so (x-twin-note). Figures (billing.aws.a's choice): small round amounts per service per
  // day, in ten-thousandths of a dollar so every view adds up exactly, from 1 September 2026 to today (the twin's clock
  // where it has one); later days are empty, the current month is Estimated, each period echoes the request. The twin's
  // own choices: these services and amounts, region global for CloudFront and Tax, 31 periods a page, a forecast that may
  // not start in the past, the error wording.
  var COST_NOTE = "synthetic figures from the twin, not an AWS bill", COST_FROM = Date.UTC(2026, 8, 1), DAY_MS = 86400000;
  var COST_SERVICES = [
    { name: "AWS Cost Explorer", region: "us-east-1", daily: 500 }, { name: "AWS Lambda", region: REGION, daily: 200 },
    { name: "AWS Secrets Manager", region: "us-east-1", monthly: 4000 }, { name: "Amazon CloudFront", region: "global", daily: 1000 },
    { name: "Amazon Simple Storage Service", region: REGION, daily: 500 }, { name: "Tax", region: "global", daily: 0 }
  ];
  var COST_SPAN_DAYS = 427; // about 14 months: the twin's own bound (security.aws.a), so no request builds a huge answer
  var COST_METRICS = { UnblendedCost: 1, BlendedCost: 1, AmortizedCost: 1, NetUnblendedCost: 1 };
  function costJson(o, status) { var r = new Response(JSON.stringify(o), { status: status || 200, headers: { "content-type": "application/x-amz-json-1.1", "x-twin-note": COST_NOTE } }); return r; }
  function costErr(type, msg, status) { return costJson({ __type: type, message: msg }, status || 400); }
  function costDay(v) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || "")); if (!m) return null; var t = Date.UTC(+m[1], +m[2] - 1, +m[3]); return new Date(t).toISOString().slice(0, 10) === m[0] ? t : null; }
  function costIso(t) { return new Date(t).toISOString().slice(0, 10); }
  function costToday() { var n = new Date(typeof nowMs === "function" ? nowMs() : Date.now()); return Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()); }
  function costOn(svc, t) { return t < COST_FROM || t > costToday() ? 0 : (svc.daily || 0) + (svc.monthly && new Date(t).getUTCDate() === 1 ? svc.monthly : 0); }
  function costSum(svcs, a, b) { var n = 0; svcs.forEach(function (sv) { for (var t = a; t < b; t += DAY_MS) n += costOn(sv, t); }); return n; }
  function costExpected(t) { var n = 0; COST_SERVICES.forEach(function (sv) { n += (sv.daily || 0) + (sv.monthly && new Date(t).getUTCDate() === 1 ? sv.monthly : 0); }); return n; }
  function costAmount(n) { return Math.floor(n / 10000) + "." + String(n % 10000).padStart(4, "0") + "000000"; }
  function costPeriods(start, end, gran) {
    var out = [], t = start;
    while (t < end) { var d = new Date(t), next = gran === "DAILY" ? t + DAY_MS : Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); out.push([t, Math.min(next, end)]); t = Math.min(next, end); }
    return out;
  }
  function ce(init, target, body) {
    if (!signed(init)) return costErr("AccessDeniedException", "Missing Authentication Token", 403);
    var q; try { q = JSON.parse(body || "{}"); } catch (e) { return costErr("ValidationException", "The body is not JSON."); }
    var tp = q.TimePeriod || {}, start = costDay(tp.Start), end = costDay(tp.End), gran = q.Granularity || "MONTHLY";
    if (start === null || end === null || start >= end) return costErr("ValidationException", "TimePeriod needs Start before End, both YYYY-MM-DD (End is exclusive).");
    if (end - start > COST_SPAN_DAYS * DAY_MS) return costErr("ValidationException", "TimePeriod is at most " + COST_SPAN_DAYS + " days (about 14 months) in the twin.");
    if (gran !== "DAILY" && gran !== "MONTHLY") return costErr("ValidationException", "Granularity is DAILY or MONTHLY in the twin.");
    var action = String(target || "").replace(/^AWSInsightsIndexService\./, "");
    if (action === "GetCostAndUsage") {
      var metrics = Array.isArray(q.Metrics) ? q.Metrics : [];
      if (!metrics.length || !metrics.every(function (m) { return typeof m === "string" && Object.prototype.hasOwnProperty.call(COST_METRICS, m); })) return costErr("ValidationException", "Metrics are UnblendedCost, BlendedCost, AmortizedCost or NetUnblendedCost in the twin.");
      var group = Array.isArray(q.GroupBy) && q.GroupBy[0] ? q.GroupBy[0] : null;
      if (group && (q.GroupBy.length > 1 || group.Type !== "DIMENSION" || (group.Key !== "SERVICE" && group.Key !== "REGION"))) return costErr("ValidationException", "GroupBy is one DIMENSION, SERVICE or REGION, in the twin.");
      var periods = costPeriods(start, end, gran), from = 0;
      if (q.NextPageToken) { var pm = /^twin-costs-(\d{1,4})$/.exec(String(q.NextPageToken)); if (!pm || +pm[1] >= periods.length) return costErr("ValidationException", "The NextPageToken is not valid."); from = +pm[1]; }
      var today = new Date(costToday()), monthStart = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1);
      var money = function (n) { var o = {}; metrics.forEach(function (m) { o[m] = { Amount: costAmount(n), Unit: "USD" }; }); return o; };
      var out = { ResultsByTime: periods.slice(from, from + 31).map(function (p) {
        var r = { TimePeriod: { Start: costIso(p[0]), End: costIso(p[1]) }, Total: {}, Groups: [], Estimated: p[1] > monthStart };
        if (!group) r.Total = money(costSum(COST_SERVICES, p[0], p[1]));
        else {
          var keys = {};
          COST_SERVICES.forEach(function (sv) { var k = group.Key === "SERVICE" ? sv.name : sv.region; keys[k] = (keys[k] || 0) + costSum([sv], p[0], p[1]); });
          r.Groups = Object.keys(keys).sort().map(function (k) { return { Keys: [k], Metrics: money(keys[k]) }; });
        }
        return r;
      }), DimensionValueAttributes: [] };
      if (group) out.GroupDefinitions = [{ Type: "DIMENSION", Key: group.Key }];
      if (from + 31 < periods.length) out.NextPageToken = "twin-costs-" + (from + 31);
      return costJson(out);
    }
    if (action === "GetCostForecast") {
      if (!/^(UNBLENDED|BLENDED|AMORTIZED|NET_UNBLENDED)_COST$/.test(String(q.Metric || ""))) return costErr("ValidationException", "Metric is UNBLENDED_COST, BLENDED_COST, AMORTIZED_COST or NET_UNBLENDED_COST in the twin.");
      if (start < costToday()) return costErr("ValidationException", "The forecast may not start in the past (the twin's rule).");
      var expected = costExpected;
      var fr = costPeriods(start, end, gran).map(function (p) { var n = 0; for (var t = p[0]; t < p[1]; t += DAY_MS) n += expected(t); return [p, n]; }), total = 0;
      fr.forEach(function (x) { total += x[1]; });
      return costJson({ Total: { Amount: costAmount(total), Unit: "USD" }, ForecastResultsByTime: fr.map(function (x) {
        return { TimePeriod: { Start: costIso(x[0][0]), End: costIso(x[0][1]) }, MeanValue: costAmount(x[1]), PredictionIntervalLowerBound: costAmount(Math.round(x[1] * 0.9)), PredictionIntervalUpperBound: costAmount(Math.round(x[1] * 1.1)) };
      }) });
    }
    if (action === "GetDimensionValues") {
      if (q.Dimension !== "SERVICE" && q.Dimension !== "REGION") return costErr("ValidationException", "Dimension is SERVICE or REGION in the twin.");
      var vals = {};
      COST_SERVICES.forEach(function (sv) { if (costSum([sv], start, end) > 0) vals[q.Dimension === "SERVICE" ? sv.name : sv.region] = 1; });
      var vs = Object.keys(vals).sort();
      return costJson({ DimensionValues: vs.map(function (v) { return { Value: v, Attributes: {} }; }), ReturnSize: vs.length, TotalSize: vs.length });
    }
    return costErr("ValidationException", "The twin answers three Cost Explorer reads only: GetCostAndUsage, GetCostForecast and GetDimensionValues.");
  }
  // Budgets DescribeBudgets: signed only, the caller's account only, one synthetic budget (the twin's choice): a 10 USD
  // monthly cap whose actual spend is this month's Cost Explorer total to today and whose forecast adds the expected
  // days to month end, so it agrees with the Costs tab's other views. One page; MaxResults 1 to 100.
  function budgets(init, target, body) {
    if (!signed(init)) return costErr("AccessDeniedException", "Missing Authentication Token", 403);
    if (target !== "AWSBudgetServiceGateway.DescribeBudgets") return costErr("ValidationException", "The twin answers one Budgets read only: DescribeBudgets.");
    var q; try { q = JSON.parse(body || "{}"); } catch (e) { return costErr("ValidationException", "The body is not JSON."); }
    if (!q || q.AccountId !== ACCOUNT) return costErr("AccessDeniedException", "The account id is not the caller's.", 403);
    if (q.MaxResults !== undefined && !(Number.isInteger(q.MaxResults) && q.MaxResults >= 1 && q.MaxResults <= 100)) return costErr("InvalidParameterException", "MaxResults is 1 to 100.");
    if (q.NextToken !== undefined) return costErr("InvalidNextTokenException", "The twin's budgets are one page.");
    var today = costToday(), d = new Date(today), m0 = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1), m1 = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    var actual = costSum(COST_SERVICES, m0, today + DAY_MS), rest = 0;
    for (var day = today + DAY_MS; day < m1; day += DAY_MS) rest += costExpected(day);
    return costJson({ Budgets: [{ BudgetName: "Monthly cap (synthetic)", BudgetLimit: { Amount: "10.0", Unit: "USD" }, TimeUnit: "MONTHLY", BudgetType: "COST",
      TimePeriod: { Start: COST_FROM / 1000, End: Date.UTC(2027, 7, 31) / 1000 },
      CalculatedSpend: { ActualSpend: { Amount: costAmount(actual), Unit: "USD" }, ForecastedSpend: { Amount: costAmount(actual + rest), Unit: "USD" } } }] });
  }
  function cloudcontrol(target, body, init, host) {
    if (!signed(init)) return json({ __type: "AccessDeniedException", message: "Missing signature" }, 403);
    var s = build(), q = JSON.parse(body || "{}"), region = host.split(".")[1];
    if (target === "ListResources") return json({ ResourceDescriptions: Object.keys(s.objects).map(function (b) { return { Identifier: b }; }) });
    if (target === "GetResource") {
      var bucketRegion = /us-east-1/.test(q.Identifier) ? "us-east-1" : REGION;
      var props = { BucketName: q.Identifier, RegionalDomainName: q.Identifier + ".s3." + bucketRegion + ".amazonaws.com" };
      if (s.cors[q.Identifier]) props.CorsConfiguration = s.cors[q.Identifier];
      return json({ TypeName: q.TypeName, ResourceDescription: { Identifier: q.Identifier, Properties: JSON.stringify(props) } });
    }
    if (target === "UpdateResource") {
      if (region !== REGION) { record({ actor: actorOf(init), op: "cloudcontrol.requestFailed", target: "arn:aws:s3:::" + q.Identifier, data: { token: "bad", message: "The bucket you are attempting to access must be addressed using the specified endpoint." } }); return json({ ProgressEvent: { RequestToken: "bad", OperationStatus: "IN_PROGRESS" } }); }
      JSON.parse(q.PatchDocument).forEach(function (op) {
        var who = actorOf(init), target = "arn:aws:s3:::" + q.Identifier;
        if (op.path === "/CorsConfiguration") record({ actor: who, op: "s3.putBucketCors", target: target, data: { bucket: q.Identifier, cors: op.value }, why: "plan.approve" });
        else if (op.path === "/CorsConfiguration/CorsRules/-") record({ actor: who, op: "s3.addCorsRule", target: target, data: { bucket: q.Identifier, rule: op.value }, why: "plan.approve" });
      });
      return json({ ProgressEvent: { RequestToken: "ok", OperationStatus: "IN_PROGRESS" } });
    }
    if (target === "GetResourceRequestStatus") return json({ ProgressEvent: q.RequestToken === "bad" ? { OperationStatus: "FAILED", StatusMessage: s.requests.bad } : { OperationStatus: "SUCCESS" } });
    return json({ __type: "UnsupportedActionException", message: "Not in the twin yet: " + target }, 400);
  }
  function s3(url, init) {
    var s = build(), u = new URL(url), m = /^([^.]+(?:--[^.]*)?)\.s3\.([a-z0-9-]+)\.amazonaws\.com$/.exec(u.host), bucket, key;
    if (m) { bucket = m[1]; key = decodeURIComponent(u.pathname.slice(1)); }
    else { var parts = u.pathname.split("/"); bucket = decodeURIComponent(parts[1]); key = decodeURIComponent(parts.slice(2).join("/")); }
    if (!s.objects[bucket]) return xml("<Error><Code>NoSuchBucket</Code><Message>The specified bucket does not exist</Message></Error>", 404);
    if (!s.cors[bucket]) return Promise.reject(new TypeError("Failed to fetch")); // a real browser sees a CORS failure
    if (!signed(init)) return xml("<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>", 403);
    if (!key && u.searchParams.has("cors")) {
      // GetBucketCors: the bucket's rules as S3 returns them (Cloud Control's CorsRules, in S3's XML names).
      var tag = function (t, v) { return "<" + t + ">" + esc(String(v)) + "</" + t + ">"; }, many = function (t, a) { return (a || []).map(function (v) { return tag(t, v); }).join(""); };
      return xml("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<CORSConfiguration xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\">" + s.cors[bucket].CorsRules.map(function (r) {
        return "<CORSRule>" + (r.Id ? tag("ID", r.Id) : "") + many("AllowedHeader", r.AllowedHeaders) + many("AllowedMethod", r.AllowedMethods) + many("AllowedOrigin", r.AllowedOrigins) +
          many("ExposeHeader", r.ExposedHeaders) + (r.MaxAge !== undefined ? tag("MaxAgeSeconds", r.MaxAge) : "") + "</CORSRule>";
      }).join("") + "</CORSConfiguration>");
    }
    if (!key) {
      // ListObjectsV2: keys and common prefixes in key order, max-keys of them (default 1000) a page.
      var q = u.searchParams, prefix = q.get("prefix") || "", delim = q.get("delimiter"), max = Math.min(+(q.get("max-keys") || 1000), 1000);
      var after = q.get("continuation-token") ? fromToken(q.get("continuation-token")) : q.get("start-after") || "";
      var all = Object.keys(s.objects[bucket]).sort().filter(function (k) { return k.indexOf(prefix) === 0; }), items = [], seen = {};
      all.forEach(function (k) {
        var rest = k.slice(prefix.length), cut = delim ? rest.indexOf(delim) : -1;
        if (cut >= 0) { var cp = prefix + rest.slice(0, cut + 1); if (!seen[cp]) { seen[cp] = 1; items.push({ prefix: cp }); } }
        else items.push({ key: k });
      });
      items = items.filter(function (it) { return (it.key || it.prefix) > after; });
      var pageItems = items.slice(0, max), more = items.length > max;
      return Promise.all(pageItems.map(function (it) { return it.key ? s.objects[bucket][it.key].body : null; })).then(function (bodies) {
        var parts = pageItems.map(function (it, i) {
          return it.prefix ? "<CommonPrefixes><Prefix>" + esc(it.prefix) + "</Prefix></CommonPrefixes>"
            : "<Contents><Key>" + esc(it.key) + "</Key><LastModified>" + s.objects[bucket][it.key].modified + "</LastModified><ETag>&quot;" + etag(bodies[i]) + "&quot;</ETag><Size>" + bodies[i].length + "</Size><StorageClass>STANDARD</StorageClass></Contents>";
        });
        var last = pageItems.length ? pageItems[pageItems.length - 1] : null;
        return xml("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<ListBucketResult xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\"><Name>" + esc(bucket) + "</Name><Prefix>" + esc(prefix) + "</Prefix>" +
          (q.get("continuation-token") ? "<ContinuationToken>" + esc(q.get("continuation-token")) + "</ContinuationToken>" : "") +
          (more ? "<NextContinuationToken>" + esc(toToken(last.key || last.prefix)) + "</NextContinuationToken>" : "") +
          "<KeyCount>" + pageItems.length + "</KeyCount><MaxKeys>" + max + "</MaxKeys>" + (delim ? "<Delimiter>" + esc(delim) + "</Delimiter>" : "") +
          "<IsTruncated>" + more + "</IsTruncated>" + parts.join("") + "</ListBucketResult>");
      });
    }
    var o = s.objects[bucket][key];
    if (!o) return xml("<Error><Code>NoSuchKey</Code><Message>The specified key does not exist.</Message></Error>", 404);
    return o.body.then(function (b) {
      var h = { "content-type": o.type, "etag": "\"" + etag(b) + "\"", "last-modified": new Date(o.modified).toUTCString(), "accept-ranges": "bytes" };
      var range = hdr(init, "range"), r = range && /^bytes=(\d*)-(\d*)$/.exec(range);
      if (r && (r[1] || r[2])) {
        // bytes=a-b, bytes=a- (to the end) and bytes=-n (the last n bytes), as S3 answers them.
        var from = r[1] ? +r[1] : Math.max(b.length - +r[2], 0), to = r[1] && r[2] ? Math.min(+r[2], b.length - 1) : b.length - 1;
        if (from >= b.length || (r[1] && r[2] && +r[2] < +r[1])) return xml("<Error><Code>InvalidRange</Code><Message>The requested range is not satisfiable</Message><RangeRequested>" + esc(range) + "</RangeRequested><ActualObjectSize>" + b.length + "</ActualObjectSize></Error>", 416);
        h["content-range"] = "bytes " + from + "-" + to + "/" + b.length;
        return new Response(b.slice(from, to + 1), { status: 206, headers: h });
      }
      return new Response(b, { status: 200, headers: h });
    });
  }

  // Lambda (REST JSON, API version 2015-03-31) and Firehose (JSON 1.1, Firehose_20150804): read calls only.
  // lambda.aws.a, 23 Nov 2026. Three synthetic functions; demo-handler is built from the dependency zip in the
  // deps bucket (its CodeSize and CodeSha256 are that zip's), and one Firehose stream whose S3 destination is the
  // CloudFront logs bucket, so the hourly files already in the twin are its output. Synthetic simplification:
  // the twin writes one file per hour, where Firehose would write one per buffer interval (at most 900 s).
  var ROLE = function (n) { return "arn:aws:iam::" + ACCOUNT + ":role/" + n; };
  var FN = {
    "demo-handler": { Runtime: "python3.12", Handler: "demo_handler.handler.run", Timeout: 30, MemorySize: 256, Description: "Returns the vault ids in a request (vault API)", LastModified: "2026-11-18T16:54:00.000+0000", zip: "lambdas-dependencies/demo-handler==v1.0.0.zip" },
    "demo-log-enricher": { Runtime: "python3.12", Handler: "enricher.handler", Timeout: 60, MemorySize: 128, Description: "Adds the country and the vault id to each CloudFront log line before Firehose writes it", LastModified: "2026-11-19T10:12:00.000+0000", CodeSize: 4182 },
    "demo-nightly-report": { Runtime: "python3.12", Handler: "report.handler", Timeout: 300, MemorySize: 512, Description: "Counts yesterday's requests per vault and writes a summary", LastModified: "2026-11-17T22:40:00.000+0000", CodeSize: 9031 }
  };
  function fnArn(n) { return "arn:aws:lambda:" + REGION + ":" + ACCOUNT + ":function:" + n; }
  function own(o, k) { return typeof k === "string" && Object.prototype.hasOwnProperty.call(o, k); }
  function b64(bytes) { var s = ""; for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return btoa(s); }
  function fnConfig(n) {
    var f = FN[n], o = build().objects[B.deps][f.zip || ""];
    var code = o ? o.body.then(function (b) { return crypto.subtle.digest("SHA-256", b).then(function (h) { return { size: b.length, sha: b64(new Uint8Array(h)) }; }); })
      : Promise.resolve({ size: f.CodeSize, sha: b64(enc.encode(("twin-" + n + "-code-sha256-padding!").slice(0, 32))) });
    return code.then(function (c) {
      return { FunctionName: n, FunctionArn: fnArn(n), Runtime: f.Runtime, Role: ROLE(n + "-role"), Handler: f.Handler, CodeSize: c.size, Description: f.Description,
        Timeout: f.Timeout, MemorySize: f.MemorySize, LastModified: f.LastModified, CodeSha256: c.sha, Version: "$LATEST", State: "Active", LastUpdateStatus: "Successful",
        PackageType: "Zip", Architectures: ["x86_64"] };
    });
  }
  function lambdaJson(o, status, type) { var h = { "content-type": "application/json" }; if (type) h["x-amzn-errortype"] = type; return new Response(JSON.stringify(o), { status: status || 200, headers: h }); }
  function lambda(url, init) {
    if (!signed(init)) return lambdaJson({ message: "Missing Authentication Token" }, 403, "MissingAuthenticationTokenException");
    if ((init.method || "GET").toUpperCase() !== "GET") return lambdaJson({ Type: "User", Message: "Not in the twin yet: read calls only" }, 400, "InvalidRequestContentException");
    var path = new URL(url).pathname, m;
    // ListFunctions returns a subset of FunctionConfiguration: no State or LastUpdateStatus fields (AWS's
    // ListFunctions reference); NextMarker only when more functions follow, so none here (three functions, up to 50 a page).
    if (/^\/2015-03-31\/functions\/?$/.test(path)) return Promise.all(Object.keys(FN).sort().map(fnConfig)).then(function (fs) {
      return lambdaJson({ Functions: fs.map(function (c) { var o = Object.assign({}, c); delete o.State; delete o.LastUpdateStatus; return o; }) });
    });
    if ((m = /^\/2015-03-31\/functions\/([^/]+)\/configuration\/?$/.exec(path))) {
      var n = decodeURIComponent(m[1]).replace(/^arn:aws:lambda:[a-z0-9-]+:\d{12}:function:/, "");
      if (!own(FN, n)) return lambdaJson({ Type: "User", Message: "Function not found: " + fnArn(n) }, 404, "ResourceNotFoundException");
      return fnConfig(n).then(function (c) { return lambdaJson(c); });
    }
    return lambdaJson({ Type: "User", Message: "Not in the twin yet: " + path }, 400, "InvalidRequestContentException");
  }
  var STREAMS = { "demo-cloudfront-logs": { created: 1794819600, prefix: "cloudfront/", bucket: function () { return B.logs; }, processor: "demo-log-enricher" } };
  function firehoseJson(o, status) { return new Response(JSON.stringify(o), { status: status || 200, headers: { "content-type": "application/x-amz-json-1.1" } }); }
  function firehose(target, body, init) {
    if (!signed(init)) return firehoseJson({ __type: "MissingAuthenticationTokenException", message: "Missing Authentication Token" }, 403);
    var q = {}; try { q = JSON.parse(body || "{}"); } catch (e) { return firehoseJson({ __type: "SerializationException", message: "Body is not JSON" }, 400); }
    if (target === "ListDeliveryStreams") return firehoseJson({ DeliveryStreamNames: Object.keys(STREAMS).sort(), HasMoreDeliveryStreams: false });
    if (target === "DescribeDeliveryStream") {
      var st = own(STREAMS, q.DeliveryStreamName) ? STREAMS[q.DeliveryStreamName] : null;
      if (!st) return firehoseJson({ __type: "ResourceNotFoundException", message: "Firehose " + q.DeliveryStreamName + " under account " + ACCOUNT + " not found." }, 400);
      return firehoseJson({ DeliveryStreamDescription: { DeliveryStreamName: q.DeliveryStreamName, DeliveryStreamARN: "arn:aws:firehose:" + REGION + ":" + ACCOUNT + ":deliverystream/" + q.DeliveryStreamName,
        DeliveryStreamStatus: "ACTIVE", DeliveryStreamType: "DirectPut", VersionId: "1", CreateTimestamp: st.created, HasMoreDestinations: false,
        Destinations: [{ DestinationId: "destinationId-000000000001", ExtendedS3DestinationDescription: { RoleARN: ROLE(q.DeliveryStreamName + "-firehose"), BucketARN: "arn:aws:s3:::" + st.bucket(),
          Prefix: st.prefix, ErrorOutputPrefix: "errors/", BufferingHints: { SizeInMBs: 5, IntervalInSeconds: 900 }, CompressionFormat: "GZIP",
          EncryptionConfiguration: { NoEncryptionConfig: "NoEncryption" }, S3BackupMode: "Disabled",
          ProcessingConfiguration: { Enabled: true, Processors: [{ Type: "Lambda", Parameters: [{ ParameterName: "LambdaArn", ParameterValue: fnArn(st.processor) + ":$LATEST" }] }] } } }] } });
    }
    return firehoseJson({ __type: "UnknownOperationException", message: "Not in the twin yet: " + target }, 400);
  }

  // CloudWatch GetMetricData (Query protocol, API version 2010-08-01), read only. lambda.aws.a, 23 Nov 2026.
  // Every value comes from the hourly log files the stream delivered, so charts and logs agree:
  // AWS/Firehose IncomingRecords and DeliveryToS3.Records = lines in that hour's file;
  // AWS/Lambda for demo-handler (the vault API) = requests to /vault/<id>/files (Errors: those answered 4xx or 5xx;
  // Duration: their mean time_taken in ms); demo-log-enricher runs once per 900 s buffer, 4 times an hour, its
  // Duration growing with the lines; demo-nightly-report runs at night, so these hours have no datapoints.
  // Synthetic, as the rest of the twin. Datapoints exist only for the hours that have log files.
  function metricSeries(ns, name, dims, stat, h) {
    var d = Object.create(null); dims.forEach(function (x) { d[x[0]] = x[1]; });
    if (dims.length !== 1) return null; // a metric is matched on its exact dimension set, as CloudWatch does
    var L = h.lines, api = L.filter(function (l) { return /^\/vault\/[^/]+\/files/.test(l.cs_uri_stem); });
    var mean = function (a) { return a.length ? a.reduce(function (s, l) { return s + l.time_taken * 1000; }, 0) / a.length : null; };
    if (ns === "AWS/Firehose" && d.DeliveryStreamName === "demo-cloudfront-logs" && (name === "IncomingRecords" || name === "DeliveryToS3.Records")) return stat === "Sum" ? L.length : null;
    if (ns !== "AWS/Lambda") return null;
    if (d.FunctionName === "demo-handler") {
      if (name === "Invocations") return stat === "Sum" ? api.length : null;
      if (name === "Errors") return stat === "Sum" ? api.filter(function (l) { return l.sc_status >= 400; }).length : null;
      if (name === "Duration") return stat === "Average" && api.length ? +mean(api).toFixed(2) : null;
    }
    if (d.FunctionName === "demo-log-enricher") {
      if (name === "Invocations") return stat === "Sum" ? 4 : null;
      if (name === "Errors") return stat === "Sum" ? 0 : null;
      if (name === "Duration") return stat === "Average" ? +(40 + L.length * 0.8 / 4).toFixed(2) : null;
    }
    return null;
  }
  function cloudwatch(form, init) {
    if (!signed(init)) return xmlErr("MissingAuthenticationToken", "Request is missing Authentication Token", 403);
    if (form.get("Action") !== "GetMetricData") return xmlErr("InvalidAction", "Not in the twin yet: cloudwatch " + form.get("Action"));
    var t0 = Date.parse(form.get("StartTime") || ""), t1 = Date.parse(form.get("EndTime") || "");
    if (isNaN(t0) || isNaN(t1) || t1 <= t0) return xmlErr("InvalidParameterValue", "The parameter StartTime must be less than the parameter EndTime.");
    var asc = form.get("ScanBy") === "TimestampAscending", s = build(), out = [];
    for (var i = 1; form.get("MetricDataQueries.member." + i + ".Id"); i++) {
      var q = "MetricDataQueries.member." + i + ".", m = q + "MetricStat.Metric.", dims = [];
      for (var j = 1; form.get(m + "Dimensions.member." + j + ".Name"); j++) dims.push([form.get(m + "Dimensions.member." + j + ".Name"), form.get(m + "Dimensions.member." + j + ".Value")]);
      var period = +form.get(q + "MetricStat.Period"), stat = form.get(q + "MetricStat.Stat"), ns = form.get(m + "Namespace"), name = form.get(m + "MetricName");
      // Period: AWS takes 1, 5, 10, 30 or any multiple of 60 seconds (boto3.aws.a, against AWS's reference). The twin
      // keeps hourly datapoints: multiples of 3600 are aggregated from them (Sum adds; Average is over all the samples,
      // each hour weighted by its sample count); shorter periods answer Complete with no datapoints and a note (TwinHourlyOnly is the twin's own code, not an AWS one).
      if (!(period > 0 && (period % 60 === 0 || [1, 5, 10, 30].indexOf(period) >= 0))) return xmlErr("InvalidParameterValue", "The parameter Period must be 1, 5, 10, 30 or a multiple of 60.");
      var note = "";
      var samples = function (h) { // samples behind an hour's Average: demo-handler's vault API requests, else the enricher's 4 runs
        if (ns === "AWS/Lambda" && dims.length === 1 && dims[0][1] === "demo-handler") return h.lines.filter(function (l) { return /^\/vault\/[^/]+\/files/.test(l.cs_uri_stem); }).length;
        return 4;
      };
      var hourly = hoursOf(s).filter(function (h) { var t = Date.parse(h.at); return t >= t0 && t < t1; })
        .map(function (h) { return [h.at, metricSeries(ns, name, dims, stat, h), samples(h)]; }).filter(function (p) { return p[1] !== null; });
      var pts = [];
      if (period % 3600 !== 0) { if (hourly.length) note = "<Messages><member><Code>TwinHourlyOnly</Code><Value>The twin keeps hourly datapoints; ask with a Period that is a multiple of 3600.</Value></member></Messages>"; }
      else {
        var buckets = {}, order = [];
        hourly.forEach(function (p) {
          var b = new Date(Math.floor(Date.parse(p[0]) / (period * 1000)) * period * 1000).toISOString().replace(".000Z", "Z");
          if (!buckets[b]) { buckets[b] = []; order.push(b); } buckets[b].push(p);
        });
        // Average over all the samples in the period (boto3.aws.a): each hour weighted by its sample count.
        pts = order.map(function (b) {
          var v = buckets[b], sum = v.reduce(function (a, p) { return a + p[1]; }, 0);
          if (stat !== "Average") return [b, sum];
          var n = v.reduce(function (a, p) { return a + p[2]; }, 0);
          return n > 0 ? [b, +(v.reduce(function (a, p) { return a + p[1] * p[2]; }, 0) / n).toFixed(2)] : null;
        }).filter(function (p) { return p !== null; });
      }
      if (!asc) pts.reverse();
      out.push("<member><Id>" + esc(form.get(q + "Id")) + "</Id><Label>" + esc(form.get(q + "Label") || name || "") + "</Label><Timestamps>" +
        pts.map(function (p) { return "<member>" + p[0] + "</member>"; }).join("") + "</Timestamps><Values>" +
        pts.map(function (p) { return "<member>" + p[1] + "</member>"; }).join("") + "</Values><StatusCode>Complete</StatusCode>" + note + "</member>");
    }
    return xml("<GetMetricDataResponse xmlns=\"http://monitoring.amazonaws.com/doc/2010-08-01/\"><GetMetricDataResult><MetricDataResults>" + out.join("") +
      "</MetricDataResults><Messages/></GetMetricDataResult><ResponseMetadata><RequestId>twin-metrics</RequestId></ResponseMetadata></GetMetricDataResponse>");
  }

  // CloudWatch Logs (JSON 1.1, target prefix Logs_20140328), read only: DescribeLogGroups and FilterLogEvents for the
  // Lambda log groups. lambda.aws.a, 23 Nov 2026. Built from the same hourly log files as the metrics above, so a
  // function's log lines, its GetMetricData numbers and the delivered CloudFront logs agree: one START, END and REPORT
  // per invocation (Duration in REPORT is the request's time_taken for demo-handler, the metric's hourly mean for
  // demo-log-enricher), an [ERROR] line for each vault request answered 4xx or 5xx (the metric's Errors), one log
  // stream per function and hour. demo-nightly-report's group exists with no events in these hours. Synthetic.
  var LOG_RETENTION = 30;
  function logGroupOf(fn) { return "/aws/lambda/" + fn; }
  function logsJson(o, status) { return new Response(JSON.stringify(o), { status: status || 200, headers: { "content-type": "application/x-amz-json-1.1" } }); }
  function logsErr(type, msg, status) { return logsJson({ __type: type, message: msg }, status || 400); }
  function uuidOf(s) { var h = etag(enc.encode(s)); return h.slice(0, 8) + "-" + h.slice(8, 12) + "-4" + h.slice(13, 16) + "-8" + h.slice(17, 20) + "-" + h.slice(20, 32); }
  function lambdaLogEvents(fn) {
    var s = build(); // the cache is kept on the world, not enumerable, as hoursOf does, so a refold makes it afresh
    if (!s._lambdaLogs) Object.defineProperty(s, "_lambdaLogs", { value: Object.create(null), enumerable: false, configurable: true });
    if (s._lambdaLogs[fn]) return s._lambdaLogs[fn];
    var ev = [], mem = FN[fn].MemorySize;
    var iso = function (t) { return new Date(t).toISOString(); };
    hoursOf(s).forEach(function (h, hi) {
      var stream = h.at.slice(0, 10).replace(/-/g, "/") + "/[$LATEST]" + etag(enc.encode(fn + "@" + h.at)), runs = [];
      if (fn === "demo-handler") h.lines.forEach(function (l, li) {
        if (!/^\/vault\/[^/]+\/files/.test(l.cs_uri_stem)) return;
        runs.push({ t: Date.parse(l.timestamp), ms: l.time_taken * 1000, id: uuidOf(fn + h.at + li),
          err: l.sc_status >= 400 ? "Request refused with " + l.sc_status + ": " + l.cs_method + " " + l.cs_uri_stem : "" });
      });
      if (fn === "demo-log-enricher") for (var q = 0; q < 4; q++) {
        var at = Date.parse(h.at) + q * 900000 + 30000, n = h.lines.filter(function (l) { return Math.floor(+l.timestamp.slice(14, 16) / 15) === q; }).length;
        runs.push({ t: at, ms: 40 + h.lines.length * 0.8 / 4, id: uuidOf(fn + h.at + q), info: "Enriched " + n + " records" });
      }
      runs.sort(function (a, b) { return a.t - b.t; }).forEach(function (r, k) {
        var end = r.t + Math.max(1, Math.round(r.ms)), used = Math.min(mem, 48 + ((hi * 7 + k * 3) % 23));
        var add = function (t, m) { ev.push({ logStreamName: stream, timestamp: t, message: m, ingestionTime: t + 1800 + ((k * 37) % 900) }); };
        add(r.t, "START RequestId: " + r.id + " Version: $LATEST\n");
        if (r.info) add(r.t + 1, "[INFO]\t" + iso(r.t + 1) + "\t" + r.id + "\t" + r.info + "\n");
        if (r.err) add(r.t + 1, "[ERROR]\t" + iso(r.t + 1) + "\t" + r.id + "\t" + r.err + "\n");
        add(end, "END RequestId: " + r.id + "\n");
        add(end, "REPORT RequestId: " + r.id + "\tDuration: " + r.ms.toFixed(2) + " ms\tBilled Duration: " + Math.ceil(r.ms) + " ms\tMemory Size: " + mem + " MB\tMax Memory Used: " + used + " MB\t\n");
      });
    });
    ev.sort(function (a, b) { return a.timestamp - b.timestamp; });
    ev.forEach(function (e, i) { e.eventId = String(e.timestamp) + pad(i, 43); }); // 56 digits like AWS's sample; unique and ordered here, opaque in AWS
    return (s._lambdaLogs[fn] = ev);
  }
  // A filter pattern for unstructured events, as CloudWatch Logs reads one: every plain term must appear, no -term may;
  // ?terms alone mean at least one must, but combined with other terms they are ignored (AWS's filter pattern page, via
  // boto3.aws.a's note 11); "quoted phrases" match whole; matching is case-sensitive. Terms match as substrings here:
  // whether AWS matches whole words is not documented (note 11, to confirm). JSON ({...}),
  // space-delimited ([...]) and regex (%...%) patterns are not in the twin yet.
  function logFilter(p) {
    p = String(p || "").trim();
    if (!p) return function () { return true; };
    if (/^[{[%]/.test(p)) return null;
    var all = [], none = [], any = [];
    (p.match(/[?-]?"[^"]*"|\S+/g) || []).forEach(function (t) {
      var list = t[0] === "?" ? any : t[0] === "-" ? none : all, w = list === all ? t : t.slice(1);
      list.push(w.replace(/^"([^"]*)"$/, "$1"));
    });
    return function (m) {
      return all.every(function (w) { return m.indexOf(w) >= 0; }) && !none.some(function (w) { return m.indexOf(w) >= 0; }) &&
        (!any.length || all.length || none.length || any.some(function (w) { return m.indexOf(w) >= 0; }));
    };
  }
  function logs(target, body, init) {
    if (!signed(init)) return logsErr("MissingAuthenticationTokenException", "Missing Authentication Token", 403);
    var q; try { q = JSON.parse(body || "{}"); } catch (e) { return logsErr("SerializationException", "Body is not JSON"); }
    if (!q || typeof q !== "object") return logsErr("SerializationException", "Body is not a JSON object");
    var groups = Object.keys(FN).sort().map(logGroupOf), arnOf = function (g) { return "arn:aws:logs:" + REGION + ":" + ACCOUNT + ":log-group:" + g; };
    if (target === "DescribeLogGroups") {
      // logGroupNamePrefix (at least 1 character) or logGroupNamePattern (a case-sensitive substring), not both; with a
      // pattern AWS returns only arn, creationTime and logGroupName (note 11). limit 1 to 50, then nextToken.
      if (q.logGroupNamePrefix !== undefined && q.logGroupNamePattern !== undefined) return logsErr("InvalidParameterException", "LogGroup name prefix and LogGroup name pattern are mutually exclusive parameters.");
      if (q.logGroupNamePrefix !== undefined && !(typeof q.logGroupNamePrefix === "string" && q.logGroupNamePrefix.length >= 1)) return logsErr("InvalidParameterException", "1 validation error detected: Value at 'logGroupNamePrefix' failed to satisfy constraint: Member must have length greater than or equal to 1");
      var dl = q.limit === undefined ? 50 : q.limit;
      if (!(dl >= 1 && dl <= 50 && dl === Math.floor(dl))) return logsErr("InvalidParameterException", "1 validation error detected: Value at 'limit' failed to satisfy constraint: Member must have value between 1 and 50");
      var dfrom = 0;
      if (q.nextToken !== undefined) { var dt = /^twin-(\d+)$/.exec(String(q.nextToken)); if (!dt) return logsErr("InvalidParameterException", "The specified nextToken is invalid."); dfrom = +dt[1]; }
      var pre = typeof q.logGroupNamePrefix === "string" ? q.logGroupNamePrefix : "", pat = typeof q.logGroupNamePattern === "string" ? q.logGroupNamePattern : null;
      var sel = groups.filter(function (g) { return pat !== null ? g.indexOf(pat) >= 0 : g.indexOf(pre) === 0; });
      var dout = { logGroups: sel.slice(dfrom, dfrom + dl).map(function (g) {
        var fn = g.slice(12), created = Date.parse(FN[fn].LastModified.replace("+0000", "Z"));
        if (pat !== null) return { logGroupName: g, creationTime: created, arn: arnOf(g) + ":*" };
        var bytes = lambdaLogEvents(fn).reduce(function (a, e) { return a + e.message.length; }, 0);
        return { logGroupName: g, creationTime: created, retentionInDays: LOG_RETENTION, metricFilterCount: 0,
          arn: arnOf(g) + ":*", storedBytes: bytes, logGroupClass: "STANDARD", logGroupArn: arnOf(g) };
      }) };
      if (dfrom + dl < sel.length) dout.nextToken = "twin-" + (dfrom + dl);
      return logsJson(dout);
    }
    if (target !== "FilterLogEvents") return logsErr("UnknownOperationException", "Not in the twin yet: logs " + target, 404); // 404 per the Logs CommonErrors page (note 11)
    if (!q.logGroupName && !q.logGroupIdentifier) return logsErr("InvalidParameterException", "Should provide either logGroupName or logGroupIdentifier."); // message not documented
    if (q.logGroupName && q.logGroupIdentifier) return logsErr("InvalidParameterException", "LogGroup name and LogGroup ARN are mutually exclusive parameters.");
    var raw = String(q.logGroupIdentifier || q.logGroupName || ""), arnm = /^arn:aws:logs:([a-z0-9-]+):(\d{12}):log-group:/.exec(raw);
    if (arnm && (arnm[1] !== REGION || arnm[2] !== ACCOUNT)) return logsErr("ResourceNotFoundException", "The specified log group does not exist.");
    var g = raw.replace(/^arn:aws:logs:[a-z0-9-]+:\d{12}:log-group:/, "").replace(/:\*$/, "");
    if (groups.indexOf(g) < 0) return logsErr("ResourceNotFoundException", "The specified log group does not exist.");
    if (q.logStreamNames && q.logStreamNamePrefix) return logsErr("InvalidParameterException", "logStreamNames and logStreamNamePrefix are mutually exclusive parameters.");
    var limit = q.limit === undefined ? 10000 : q.limit;
    if (!(limit >= 1 && limit <= 10000 && limit === Math.floor(limit))) return logsErr("InvalidParameterException", "1 validation error detected: Value at 'limit' failed to satisfy constraint: Member must have value between 1 and 10000");
    var match = logFilter(q.filterPattern);
    if (!match) return logsErr("InvalidParameterException", "Not in the twin yet: JSON, space-delimited and regex filter patterns");
    // startFromHead (botocore logs 2014-03-28, FilterLogEventsRequest): default true; false gives the latest events first
    // and is refused when startTime is before 1 Jan 2024; on later pages the direction in nextToken wins over it.
    var from = 0, head = q.startFromHead !== false;
    if (q.nextToken !== undefined) { var tk = /^twin-(head|tail)-(\d+)$/.exec(String(q.nextToken)); if (!tk) return logsErr("InvalidParameterException", "The specified nextToken is invalid."); head = tk[1] === "head"; from = +tk[2]; }
    else if (!head && !(q.startTime >= Date.UTC(2024, 0, 1))) return logsErr("InvalidParameterException", "startFromHead false is supported only when startTime is on or after Jan 1, 2024 00:00:00 UTC."); // message not documented
    if (Array.isArray(q.logStreamNames) && (q.logStreamNames.length < 1 || q.logStreamNames.length > 100))
      return logsErr("InvalidParameterException", "1 validation error detected: Value at 'logStreamNames' failed to satisfy constraint: Member must have length between 1 and 100");
    var names = Array.isArray(q.logStreamNames) ? q.logStreamNames : null, prefix = typeof q.logStreamNamePrefix === "string" ? q.logStreamNamePrefix : null;
    var hit = lambdaLogEvents(g.slice(12)).filter(function (e) {
      return (q.startTime === undefined || e.timestamp >= q.startTime) && (q.endTime === undefined || e.timestamp <= q.endTime) &&
        (!names || names.indexOf(e.logStreamName) >= 0) && (prefix === null || e.logStreamName.indexOf(prefix) === 0) && match(e.message);
    });
    if (!head) hit.reverse();
    var page = hit.slice(from, from + limit), out = { events: page.map(function (e) { return Object.assign({}, e); }), searchedLogStreams: [] };
    if (from + limit < hit.length) out.nextToken = "twin-" + (head ? "head" : "tail") + "-" + (from + limit);
    return logsJson(out);
  }

  // Answer a request as AWS would. Returns a Promise of a Response, or null if the host is not AWS.
  var AWS_HOST = /(^|\.)amazonaws\.com$/;
  function handle(url, init) {
    init = init || {};
    var host = new URL(url).host;
    if (!AWS_HOST.test(host)) return null;
    // Wait for the pack; if it did not load, an AWS-shaped 503 (fail closed: nothing reaches the network).
    return ready.then(function () {
      if (loaded && clock.frozen == null) { build(); settle(); }
      if (!loaded) return xmlErr("ServiceUnavailable", "The twin's demo pack did not load (" + ((loadError && loadError.message) || "unknown") + "). Twin mode never calls real AWS.", 503);
      return answer(url, init, host);
    });
  }
  // ---- Route 53: three reads (cloudformation.aws.a's seed, docs/cloudformation/seed/route53.json; boto3.aws.a note 20) ----
  // ListHostedZones, GetHostedZone and ListResourceRecordSets for the platform account; every other Route 53 call is a
  // 501. Global: route53.amazonaws.com, rest-xml. CORS on the real endpoint is per the SDK v2 metadata and is to be
  // confirmed with one real call (aws.c, with Dinis's approval); each answer says so in an x-twin-note header. The
  // twin's own choices, where AWS's documentation does not say: maxitems 1 to 100 for zones and 1 to 300 for records,
  // a record start that must name an existing record, the error wording, and the seed's record order. The www alias's
  // AliasTarget.HostedZoneId is left out, as in the seed (CloudFront's fixed alias zone id needs a source).
  var R53_NS = " xmlns=\"https://route53.amazonaws.com/doc/2013-04-01/\"", R53_NOTE = "CORS per SDK v2 metadata, confirm with one real call";
  var R53_ZONES = [{ id: "Z0DEMOTWIN0001", name: "example.com.", comment: "demo zone (made by stack demo-dns)", ns: ["ns-0000.awsdns-00.org", "ns-0001.awsdns-01.co.uk"],
    records: [
      { name: "example.com.", type: "NS", ttl: 172800, values: ["ns-0000.awsdns-00.org.", "ns-0001.awsdns-01.co.uk."] },
      { name: "example.com.", type: "SOA", ttl: 900, values: ["ns-0000.awsdns-00.org. awsdns-hostmaster.amazon.com. 1 7200 900 1209600 86400"] },
      { name: "www.example.com.", type: "A", alias: { dns: "d111111abcdef8.cloudfront.net.", health: false } },
      // Made by no stack, and points at an S3 website bucket that is not in the account: a dangling name (the seed's finding).
      { name: "old.example.com.", type: "CNAME", ttl: 300, values: ["old.example.com.s3-website.eu-west-2.amazonaws.com"] }
    ] }];
  function r53(body, status) { var r = xml("<?xml version=\"1.0\"?>" + body, status); r.headers.set("x-twin-note", R53_NOTE); return r; }
  function r53Err(code, msg, status) { return r53("<ErrorResponse" + R53_NS + "><Error><Type>Sender</Type><Code>" + code + "</Code><Message>" + esc(msg) + "</Message></Error><RequestId>twin</RequestId></ErrorResponse>", status || 400); }
  function r53Max(q, top) { var v = q.has("maxitems") ? q.get("maxitems") : String(top); return /^[0-9]{1,3}$/.test(v) && +v >= 1 && +v <= top ? +v : null; }
  function r53Zone(z) {
    return "<HostedZone><Id>/hostedzone/" + z.id + "</Id><Name>" + esc(z.name) + "</Name><CallerReference>twin-" + z.id + "</CallerReference><Config><Comment>" + esc(z.comment) +
      "</Comment><PrivateZone>false</PrivateZone></Config><ResourceRecordSetCount>" + z.records.length + "</ResourceRecordSetCount></HostedZone>";
  }
  function r53Record(r) {
    return "<ResourceRecordSet><Name>" + esc(r.name) + "</Name><Type>" + r.type + "</Type>" + (r.alias
      ? "<AliasTarget><DNSName>" + esc(r.alias.dns) + "</DNSName><EvaluateTargetHealth>" + r.alias.health + "</EvaluateTargetHealth></AliasTarget>"
      : "<TTL>" + r.ttl + "</TTL><ResourceRecords>" + r.values.map(function (v) { return "<ResourceRecord><Value>" + esc(v) + "</Value></ResourceRecord>"; }).join("") + "</ResourceRecords>") + "</ResourceRecordSet>";
  }
  // Writes (Dinis, 28 Nov 2026): CreateHostedZone and ChangeResourceRecordSets for NS, A, CNAME and TXT, with CREATE,
  // UPSERT and DELETE, as template v2.2's change role allows; GetChange answers INSYNC (the twin has one server). Only the
  // change role's credentials may write, as IAM would refuse the read role. Checks as Route 53 documents them: a CREATE of
  // a record that exists, or a DELETE that does not match a record exactly (TTL and values), fails the whole batch.
  var R53_CHANGES = {}, R53_N = 0;
  function r53Change(id) { var c = R53_CHANGES[id]; return "<ChangeInfo><Id>/change/" + id + "</Id><Status>INSYNC</Status><SubmittedAt>" + c.at + "</SubmittedAt></ChangeInfo>"; }
  function r53NewChange() { R53_N++; var id = "C0TWIN" + pad(R53_N, 6); R53_CHANGES[id] = { at: new Date().toISOString() }; return id; }
  function tagText(x, t) { var mm = new RegExp("<" + t + ">([\\s\\S]*?)</" + t + ">").exec(x); return mm ? mm[1].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&amp;/g, "&") : null; }
  function tagsText(x, t) { var out = [], re = new RegExp("<" + t + ">([\\s\\S]*?)</" + t + ">", "g"), mm; while ((mm = re.exec(x))) out.push(mm[1]); return out; }
  function r53Write(m, body, init) {
    var auth = hdr(init, "authorization") || "";
    if (!/Credential=ASIATWINCHANGE/.test(auth) && !(v3Of(init) && v3Of(init).id)) return r53Err("AccessDenied", "User: the read role is not authorized to perform this Route 53 change (the twin, as IAM would answer).", 403);
    if (m[1] === undefined) {
      var name = String(tagText(body, "Name") || "").toLowerCase(), ref = tagText(body, "CallerReference");
      if (!/^([a-z0-9_-]+\.)+[a-z]{2,63}\.?$/.test(name) || !ref) return r53Err("InvalidInput", "A name and a caller reference are required.");
      if (!/\.$/.test(name)) name += ".";
      if (R53_ZONES.some(function (z) { return z.ref === ref; })) return r53Err("HostedZoneAlreadyExists", "A hosted zone was already created with this caller reference.", 409);
      R53_N++;
      var id = "Z0TWINNEW" + pad(R53_N, 4), ns = ["ns-" + (100 + R53_N) + ".awsdns-" + pad(R53_N % 64, 2) + ".org", "ns-" + (900 + R53_N) + ".awsdns-" + pad((R53_N + 7) % 64, 2) + ".co.uk",
        "ns-" + (1500 + R53_N) + ".awsdns-" + pad((R53_N + 13) % 64, 2) + ".net", "ns-" + (2000 + R53_N) + ".awsdns-" + pad((R53_N + 29) % 64, 2) + ".com"];
      var zone = { id: id, name: name, comment: tagText(body, "Comment") || "", ns: ns, ref: ref, records: [
        { name: name, type: "NS", ttl: 172800, values: ns.map(function (n) { return n + "."; }) },
        { name: name, type: "SOA", ttl: 900, values: [ns[0] + ". awsdns-hostmaster.amazon.com. 1 7200 900 1209600 86400"] }] };
      R53_ZONES.push(zone);
      var cid = r53NewChange();
      var res = r53("<CreateHostedZoneResponse" + R53_NS + ">" + r53Zone(zone) + r53Change(cid).replace("INSYNC", "PENDING") + "<DelegationSet><NameServers>" + ns.map(function (n) { return "<NameServer>" + n + "</NameServer>"; }).join("") + "</NameServers></DelegationSet></CreateHostedZoneResponse>", 201);
      return res;
    }
    var zone2 = R53_ZONES.filter(function (z) { return z.id === m[1]; })[0];
    if (!zone2) return r53Err("NoSuchHostedZone", "No hosted zone found with ID: " + m[1], 404);
    if (!m[2]) return r53Err("NotImplemented", "The twin does not change a hosted zone itself.", 501);
    var changes = tagsText(body, "Change").map(function (c) {
      return { action: tagText(c, "Action"), name: String(tagText(c, "Name") || "").toLowerCase(), type: tagText(c, "Type"), ttl: Number(tagText(c, "TTL")),
        values: tagsText(c, "Value").map(function (v) { return v.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&amp;/g, "&"); }) };
    });
    if (!changes.length) return r53Err("InvalidChangeBatch", "The change batch has no changes.");
    var next = zone2.records.slice(), problems = [];
    changes.forEach(function (c) {
      if (["NS", "A", "CNAME", "TXT"].indexOf(c.type) < 0) return problems.push("Not allowed: " + c.type + " (the change role allows NS, A, CNAME and TXT)");
      if (["CREATE", "UPSERT", "DELETE"].indexOf(c.action) < 0) return problems.push("Not allowed: " + c.action);
      if (!/\.$/.test(c.name)) c.name += ".";
      if (c.name !== zone2.name && c.name.slice(-(zone2.name.length + 1)) !== "." + zone2.name) return problems.push("RRSet with DNS name " + c.name + " is not permitted in zone " + zone2.name);
      var at = -1; next.forEach(function (r, i) { if (r.name === c.name && r.type === c.type) at = i; });
      if (c.type === "CNAME" && c.action !== "DELETE" && next.some(function (r) { return r.name === c.name && r.type !== "CNAME"; })) return problems.push("RRSet of type CNAME with DNS name " + c.name + " is not permitted as it conflicts with other records with the same DNS name");
      if (c.action === "CREATE") { if (at >= 0) return problems.push("Tried to create resource record set [name='" + c.name + "', type='" + c.type + "'] but it already exists"); next.push({ name: c.name, type: c.type, ttl: c.ttl, values: c.values }); }
      if (c.action === "UPSERT") { if (at >= 0) next[at] = { name: c.name, type: c.type, ttl: c.ttl, values: c.values }; else next.push({ name: c.name, type: c.type, ttl: c.ttl, values: c.values }); }
      if (c.action === "DELETE") {
        if (at < 0 || next[at].ttl !== c.ttl || next[at].values.join("\n") !== c.values.join("\n")) return problems.push("Tried to delete resource record set [name='" + c.name + "', type='" + c.type + "'] but the values provided do not match the current values");
        if (c.type === "NS" && c.name === zone2.name) return problems.push("A HostedZone must contain at least one NS record for the zone itself.");
        next.splice(at, 1);
      }
    });
    if (problems.length) return r53Err("InvalidChangeBatch", problems.join("; "));
    zone2.records = next;
    return r53("<ChangeResourceRecordSetsResponse" + R53_NS + ">" + r53Change(r53NewChange()).replace("INSYNC", "PENDING") + "</ChangeResourceRecordSetsResponse>");
  }
  function route53(url, init) {
    if (!signed(init)) return r53Err("MissingAuthenticationToken", "Request is missing Authentication Token", 403);
    var u = new URL(url), q = u.searchParams, m = /^\/2013-04-01\/hostedzone(?:\/([^\/]+)(\/rrset)?)?\/?$/.exec(u.pathname);
    var method = (init.method || "GET").toUpperCase(), cm = /^\/2013-04-01\/change\/([A-Z0-9]+)$/.exec(u.pathname);
    if (cm && method === "GET") return R53_CHANGES[cm[1]] ? r53("<GetChangeResponse" + R53_NS + ">" + r53Change(cm[1]) + "</GetChangeResponse>") : r53Err("NoSuchChange", "A change with the specified change ID does not exist.", 404);
    if (m && method === "POST") return r53Write(m, typeof init.body === "string" ? init.body : "", init);
    if (!m || method !== "GET")
      return r53Err("NotImplemented", "The twin answers three Route 53 reads only: ListHostedZones, GetHostedZone and ListResourceRecordSets. Twin mode never calls real AWS.", 501);
    if (m[1] === undefined) {
      var zmax = r53Max(q, 100);
      if (zmax === null) return r53Err("InvalidInput", "maxitems must be a whole number from 1 to 100 (the twin's bound).");
      var zfrom = 0, mk = q.get("marker");
      if (mk) { zfrom = R53_ZONES.map(function (z) { return z.id; }).indexOf(mk); if (zfrom < 0) return r53Err("InvalidInput", "The marker is not valid."); }
      var zp = R53_ZONES.slice(zfrom, zfrom + zmax), zmore = zfrom + zmax < R53_ZONES.length;
      return r53("<ListHostedZonesResponse" + R53_NS + "><HostedZones>" + zp.map(r53Zone).join("") + "</HostedZones><Marker>" + esc(mk || "") + "</Marker><IsTruncated>" + zmore + "</IsTruncated>" +
        (zmore ? "<NextMarker>" + R53_ZONES[zfrom + zmax].id + "</NextMarker>" : "") + "<MaxItems>" + zmax + "</MaxItems></ListHostedZonesResponse>");
    }
    if (!/^Z[A-Z0-9]{1,32}$/.test(m[1])) return r53Err("InvalidInput", "The hosted zone id is not valid.");
    var zone = R53_ZONES.filter(function (z) { return z.id === m[1]; })[0];
    if (!zone) return r53Err("NoSuchHostedZone", "No hosted zone found with ID: " + m[1], 404);
    if (!m[2]) return r53("<GetHostedZoneResponse" + R53_NS + ">" + r53Zone(zone) + "<DelegationSet><NameServers>" + zone.ns.map(function (n) { return "<NameServer>" + n + "</NameServer>"; }).join("") +
      "</NameServers></DelegationSet></GetHostedZoneResponse>");
    var rmax = r53Max(q, 300);
    if (rmax === null) return r53Err("InvalidInput", "maxitems must be a whole number from 1 to 300 (the twin's bound).");
    var rs = zone.records, rfrom = 0;
    if (q.has("name")) {
      rfrom = -1;
      for (var i = 0; i < rs.length; i++) if (rs[i].name === q.get("name") && (!q.has("type") || rs[i].type === q.get("type")) && !q.has("identifier")) { rfrom = i; break; }
      if (rfrom < 0) return r53Err("InvalidInput", "The start record is not in the zone (the twin's bound).");
    } else if (q.has("type") || q.has("identifier")) return r53Err("InvalidInput", "type and identifier need a name.");
    var rp = rs.slice(rfrom, rfrom + rmax), rnext = rs[rfrom + rmax];
    return r53("<ListResourceRecordSetsResponse" + R53_NS + "><ResourceRecordSets>" + rp.map(r53Record).join("") + "</ResourceRecordSets><IsTruncated>" + !!rnext + "</IsTruncated>" +
      (rnext ? "<NextRecordName>" + esc(rnext.name) + "</NextRecordName><NextRecordType>" + rnext.type + "</NextRecordType>" : "") + "<MaxItems>" + rmax + "</MaxItems></ListResourceRecordSetsResponse>");
  }
  // ---- CloudTrail LookupEvents: what this site's browser sessions did (Dinis, 28 Nov 2026: "a great way to really
  // understand what is going on, and what these 'browser based accounts' have done") ----
  // Every signed management call the page makes to the twin is noted as a CloudTrail event, as a real trail would, after a
  // few seeded ones from earlier days; S3 object reads are data events, which LookupEvents never returns, so they are
  // not noted. LookupEvents filters by one LookupAttribute (Username, EventName, EventSource, ReadOnly), a time window,
  // MaxResults (1 to 50) and NextToken; newest first. JSON 1.1, CloudTrail_20131101.LookupEvents. Twin's choices: the
  // event ids, the token (an offset), and that the AssumeRoleWithWebIdentity user name is the Google subject.
  var TRAIL = [], TRAIL_N = 0;
  var READ_ACTION = /^(Get|List|Describe|Lookup|Head|Filter|Search|Select|Check|Query|Scan|View)/;
  function trailNote(t, source, name, region, role, sub, params, session) {
    session = session || "sws-aws-platform";
    TRAIL_N++;
    var assumed = role && role !== "web-identity", ev = {
      eventVersion: "1.09", eventTime: new Date(t).toISOString().replace(/\.\d+Z$/, "Z"), eventSource: source, eventName: name, awsRegion: region,
      sourceIPAddress: OPERATOR_IP, userAgent: "Mozilla/5.0 (the AWS platform site)", requestParameters: params || null, responseElements: null,
      eventID: "00000000-0000-4000-9000-" + pad(TRAIL_N, 12), readOnly: READ_ACTION.test(name), eventType: "AwsApiCall", managementEvent: true,
      recipientAccountId: ACCOUNT, eventCategory: "Management",
      userIdentity: assumed ? { type: "AssumedRole", principalId: "AROATWIN" + (role === "sws-aws-platform-change" ? "CHANGE" : role === "sws-aws-platform-read" ? "READ" : role.replace(/^sws-aws-platform-/, "").replace(/-/g, "").toUpperCase()) + ":" + session,
        arn: "arn:aws:sts::" + ACCOUNT + ":assumed-role/" + role + "/" + session, accountId: ACCOUNT,
        sessionContext: { sessionIssuer: { type: "Role", arn: "arn:aws:iam::" + ACCOUNT + ":role/" + role, accountId: ACCOUNT, userName: role },
          webIdFederationData: { federatedProvider: "accounts.google.com" } } }
        : { type: "WebIdentityUser", principalId: "accounts.google.com:twin-client-id.apps.googleusercontent.com:" + sub, userName: sub, identityProvider: "accounts.google.com" }
    };
    TRAIL.push({ id: ev.eventID, name: name, source: source, time: t, readOnly: ev.readOnly, user: assumed ? session : sub, region: region, record: ev });
  }
  (function seedTrail() {
    var day = Date.UTC(2026, 10, 22, 10, 0, 0);
    [["sts.amazonaws.com", "AssumeRoleWithWebIdentity", "us-east-1", "web-identity", { roleArn: "arn:aws:iam::" + ACCOUNT + ":role/sws-aws-platform-read" }],
     ["sts.amazonaws.com", "GetCallerIdentity", "us-east-1", "sws-aws-platform-read"],
     ["ce.amazonaws.com", "GetCostAndUsage", "us-east-1", "sws-aws-platform-read"],
     ["cloudcontrolapi.amazonaws.com", "ListResources", "us-east-1", "sws-aws-platform-read", { typeName: "AWS::S3::Bucket" }],
     ["sts.amazonaws.com", "AssumeRoleWithWebIdentity", "us-east-1", "web-identity", { roleArn: "arn:aws:iam::" + ACCOUNT + ":role/sws-aws-platform-change" }],
     ["iam.amazonaws.com", "GetRole", "us-east-1", "sws-aws-platform-change", { roleName: "sovereignwebsite-factory-dns" }],
     ["iam.amazonaws.com", "UpdateAssumeRolePolicy", "us-east-1", "sws-aws-platform-change", { roleName: "sovereignwebsite-factory-dns" }],
     ["cloudcontrolapi.amazonaws.com", "UpdateResource", "us-east-1", "sws-aws-platform-change", { typeName: "AWS::S3::Bucket", identifier: B.site }]
    ].forEach(function (e, i) { trailNote(day + i * 61000, e[0], e[1], e[2], e[3], "000000000000000000001", e[4]); });
  })();
  // Notes a call the page makes (from answer, before it is answered). Unsigned STS is the web identity sign-in itself.
  function noteCall(url, init, host, body) {
    var auth = hdr(init, "authorization") || "", m = /Credential=ASIATWIN(\w+)/.exec(auth), v3 = v3Of(init);
    var role = v3 && v3.role ? v3.role : m ? (m[1] === "CHANGE" ? "sws-aws-platform-change" : "sws-aws-platform-read") : null, session = v3 && v3.session;
    var svc = host.split(".")[0], region = (host.split(".")[1] && /-\d$/.test(host.split(".")[1])) ? host.split(".")[1] : "us-east-1", name = null, params = null;
    var target = hdr(init, "x-amz-target");
    if (svc === "s3" || /\.s3\./.test("." + host)) return; // data events: not returned by LookupEvents
    if (svc === "cloudtrail") return;                       // reading the trail is not noted, so the view does not fill itself
    // AgentCore: whether InvokeAgentRuntime reaches Event history is asked of cloudtrail.aws.a (not yet answered), so
    // the twin notes nothing rather than guess.
    if (svc === "bedrock-agentcore") return;
    if (svc === "bedrock" || svc === "bedrock-runtime") {
      var bp = new URL(url).pathname;
      name = bp === "/foundation-models" ? "ListFoundationModels" : bp === "/inference-profiles" ? "ListInferenceProfiles" : /\/converse$/.test(bp) ? "Converse" : /\/converse-stream$/.test(bp) ? "ConverseStream" : null;
      if (name === "Converse" || name === "ConverseStream") params = { modelId: decodeURIComponent(bp.split("/")[2]) };
      svc = "bedrock";
    } else if (target) name = target.split(".").pop();
    else if (body && /Action=/.test(body)) { var q = new URLSearchParams(body); name = q.get("Action"); if (q.get("RoleArn")) params = { roleArn: q.get("RoleArn") }; if (q.get("RoleName")) params = { roleName: q.get("RoleName") }; if (q.get("StackName")) params = { stackName: q.get("StackName") }; }
    else { var path = new URL(url).pathname; name = ((init.method || "GET").toUpperCase() === "GET" ? "Get" : "Change") + " " + path.split("/").filter(Boolean).slice(-1)[0]; }
    if (!name) return;
    if (!role && name !== "AssumeRoleWithWebIdentity") return; // unsigned and refused: AWS records nothing either
    trailNote(Date.now(), (svc === "monitoring" ? "monitoring" : svc) + ".amazonaws.com", name, region, role || "web-identity", "000000000000000000001", params, session);
  }
  function cloudtrail(target, body, init) {
    if (!signed(init)) return json({ __type: "AccessDeniedException", message: "Missing Authentication Token" }, 403);
    if (target !== "LookupEvents") return json({ __type: "UnknownOperationException", message: "The twin answers one CloudTrail read only: LookupEvents." }, 400);
    var q; try { q = JSON.parse(body || "{}"); } catch (e) { return json({ __type: "SerializationException", message: "The body is not JSON." }, 400); }
    var max = q.MaxResults === undefined ? 50 : +q.MaxResults;
    if (!(max >= 1 && max <= 50)) return json({ __type: "InvalidMaxResultsException", message: "MaxResults must be from 1 to 50." }, 400);
    var attrs = q.LookupAttributes || [];
    if (attrs.length > 1) return json({ __type: "InvalidLookupAttributesException", message: "Only one lookup attribute is allowed." }, 400);
    var a = attrs[0], key = a && a.AttributeKey, val = a && a.AttributeValue;
    var start = q.StartTime ? q.StartTime * 1000 : 0, end = q.EndTime ? q.EndTime * 1000 : Infinity;
    var list = TRAIL.filter(function (e) {
      if (e.time < start || e.time > end) return false;
      if (!key) return true;
      if (key === "Username") return e.user === val;
      if (key === "EventName") return e.name === val;
      if (key === "EventSource") return e.source === val;
      if (key === "ReadOnly") return String(e.readOnly) === String(val);
      return true;
    }).slice().reverse();
    var from = q.NextToken ? +q.NextToken : 0, page = list.slice(from, from + max);
    return json({ Events: page.map(function (e) {
      return { EventId: e.id, EventName: e.name, ReadOnly: String(e.readOnly), AccessKeyId: e.record.userIdentity.type === "AssumedRole" ? "ASIATWIN" : "", EventTime: e.time / 1000,
        EventSource: e.source, Username: e.user, Resources: [], CloudTrailEvent: JSON.stringify(e.record) };
    }), NextToken: from + max < list.length ? String(from + max) : undefined });
  }

  // ---- Bedrock (3 Dec 2026): ListFoundationModels and ListInferenceProfiles on bedrock.<region>, Converse on
  // bedrock-runtime.<region>, REST JSON. The models are the twin's own (provider "Twin", ids twin.*): no real model is
  // named or run. Converse answers with a fixed, clearly synthetic reply and token counts by words, and for v2.2's
  // change role or a v3 role twin-roles.js allows bedrock:InvokeModel; v2.2's read role is refused, as IAM would.
  var BR_MODELS = [
    { modelId: "twin.echo-small-v1", modelName: "Twin Echo Small", providerName: "Twin", inputModalities: ["TEXT"], outputModalities: ["TEXT"], responseStreamingSupported: true, inferenceTypesSupported: ["ON_DEMAND"], modelLifecycle: { status: "ACTIVE" } },
    { modelId: "twin.echo-large-v1", modelName: "Twin Echo Large", providerName: "Twin", inputModalities: ["TEXT", "IMAGE"], outputModalities: ["TEXT"], responseStreamingSupported: true, inferenceTypesSupported: ["INFERENCE_PROFILE"], modelLifecycle: { status: "ACTIVE" } },
    { modelId: "twin.echo-legacy-v0", modelName: "Twin Echo Legacy", providerName: "Twin", inputModalities: ["TEXT"], outputModalities: ["TEXT"], responseStreamingSupported: false, inferenceTypesSupported: ["ON_DEMAND"], modelLifecycle: { status: "LEGACY" } },
    { modelId: "twin.picture-v1", modelName: "Twin Picture", providerName: "Twin", inputModalities: ["TEXT"], outputModalities: ["IMAGE"], responseStreamingSupported: false, inferenceTypesSupported: ["ON_DEMAND"], modelLifecycle: { status: "ACTIVE" } }];
  function brErr(type, message, status) { return new Response(JSON.stringify({ message: message }), { status: status, headers: { "content-type": "application/json", "x-amzn-errortype": type + ":http://internal.amazon.com/coral/com.amazon.bedrock/" } }); }
  function brOk(o) { return new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } }); }
  function bedrock(url, init, region) {
    if (!signed(init)) return brErr("UnrecognizedClientException", "The security token included in the request is invalid.", 403);
    var u = new URL(url), method = (init.method || "GET").toUpperCase();
    var models = BR_MODELS.map(function (m) { var o = JSON.parse(JSON.stringify(m)); o.modelArn = "arn:aws:bedrock:" + region + "::foundation-model/" + m.modelId; return o; });
    if (method === "GET" && u.pathname === "/foundation-models") return brOk({ modelSummaries: models });
    if (method === "GET" && u.pathname === "/inference-profiles") {
      var all = [{ inferenceProfileId: "eu.twin.echo-large-v1", inferenceProfileName: "EU Twin Echo Large", description: "Routes Twin Echo Large across the twin's EU regions", status: "ACTIVE", type: "SYSTEM_DEFINED",
        models: ["eu-west-1", "eu-west-2", "eu-central-1"].map(function (r) { return { modelArn: "arn:aws:bedrock:" + r + "::foundation-model/twin.echo-large-v1" }; }) },
        { inferenceProfileId: "us.twin.echo-large-v1", inferenceProfileName: "US Twin Echo Large", description: "Routes Twin Echo Large across the twin's US regions", status: "ACTIVE", type: "SYSTEM_DEFINED",
        models: ["us-east-1", "us-east-2", "us-west-2"].map(function (r) { return { modelArn: "arn:aws:bedrock:" + r + "::foundation-model/twin.echo-large-v1" }; }) }];
      all.forEach(function (p) { p.inferenceProfileArn = "arn:aws:bedrock:" + region + ":" + ACCOUNT + ":inference-profile/" + p.inferenceProfileId; });
      var max = +(u.searchParams.get("maxResults") || 1000), from = +(u.searchParams.get("nextToken") || 0);
      return brOk({ inferenceProfileSummaries: all.slice(from, from + max), nextToken: from + max < all.length ? String(from + max) : undefined });
    }
    return brErr("UnknownOperationException", "The twin answers two Bedrock reads only: ListFoundationModels and ListInferenceProfiles. Twin mode never calls real AWS.", 404);
  }
  // Converse and ConverseStream share one synthetic reply: { error: Response } or { words, stop, usage, latency }.
  function brReply(m, init, region, body) {
    if (!/Credential=ASIATWINCHANGE/.test(hdr(init, "authorization") || "") && !(v3Of(init) && v3Of(init).id)) return { error: brErr("AccessDeniedException", "User: the read role is not authorized to perform: bedrock:" + (m[2] === "converse-stream" ? "InvokeModelWithResponseStream" : "InvokeModel") + " (the twin, as IAM would answer).", 403) };
    var id = decodeURIComponent(m[1]), base = id.replace(/^(eu|us)\./, "");
    var mod = BR_MODELS.filter(function (x) { return x.modelId === base; })[0];
    if (!mod || (id !== base && mod.inferenceTypesSupported.indexOf("INFERENCE_PROFILE") < 0)) return { error: brErr("ValidationException", "The provided model identifier is invalid.", 400) };
    if (id === base && mod.inferenceTypesSupported.indexOf("ON_DEMAND") < 0) return { error: brErr("ValidationException", "Invocation of model ID " + id + " with on-demand throughput isn't supported. Retry your request with the ID or ARN of an inference profile that contains this model.", 400) };
    if (mod.outputModalities.indexOf("TEXT") < 0) return { error: brErr("ValidationException", "This model doesn't support the Converse API.", 400) };
    if (m[2] === "converse-stream" && !mod.responseStreamingSupported) return { error: brErr("ValidationException", "The model is unsupported for streaming.", 400) };
    var q; try { q = JSON.parse(body || "{}"); } catch (e) { return { error: brErr("ValidationException", "Malformed input request, please reformat your input and try again.", 400) }; }
    var msgs = q.messages || [];
    if (!msgs.length || msgs[0].role !== "user") return { error: brErr("ValidationException", "A conversation must start with a user message. Try again with a conversation that starts with a user message.", 400) };
    for (var i = 1; i < msgs.length; i++) if (msgs[i].role === msgs[i - 1].role) return { error: brErr("ValidationException", "A conversation must alternate between user and assistant roles. Make sure the conversation alternates between user and assistant roles and try again.", 400) };
    if (msgs[msgs.length - 1].role !== "user") return { error: brErr("ValidationException", "A conversation must end with a user message.", 400) };
    var ic = q.inferenceConfig || {}, maxT = ic.maxTokens === undefined ? 512 : +ic.maxTokens;
    if (!(maxT >= 1)) return { error: brErr("ValidationException", "1 validation error detected: Value at 'inferenceConfig.maxTokens' failed to satisfy constraint: Member must have value greater than or equal to 1", 400) };
    var words = function (t) { return String(t || "").split(/\s+/).filter(Boolean); };
    var textOf = function (mm) { return (mm.content || []).map(function (c) { return c.text || ""; }).join(" "); };
    var inTok = msgs.reduce(function (n, mm) { return n + words(textOf(mm)).length; }, 0) + (q.system || []).reduce(function (n, s) { return n + words(s.text).length; }, 0);
    var last = words(textOf(msgs[msgs.length - 1]));
    var out = ("Twin reply (synthetic: no model ran, nothing was charged). " + mod.modelName + " in " + region + " read " + msgs.length + " message" + (msgs.length === 1 ? "" : "s") +
      (q.system && q.system.length ? " and a system prompt" : "") + ". Your last message had " + last.length + " words: \"" + last.slice(0, 24).join(" ") + (last.length > 24 ? " ..." : "") + "\"").split(" ");
    var stop = "end_turn"; if (out.length > maxT) { out = out.slice(0, maxT); stop = "max_tokens"; }
    return { words: out, stop: stop, usage: { inputTokens: inTok, outputTokens: out.length, totalTokens: inTok + out.length }, latency: 180 + Math.round(lag() * 400),
      // A synthetic trigger for the mid-stream error path: a last message containing "twin:stream-error".
      failMidway: /twin:stream-error/.test(last.join(" ")) };
  }
  // AWS's event stream encoding, written here independently of site/api/eventstream.js (which reads it), so the
  // two meet only on the wire: prelude (total length, headers length), prelude CRC32, string headers (type 7),
  // payload, message CRC32. Source: Amazon Transcribe Developer Guide, "Event stream encoding".
  var CRC_T = (function () { var t = [], c; for (var n = 0; n < 256; n++) { c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc(b, n) { var c = 0xffffffff; for (var i = 0; i < n; i++) c = CRC_T[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  function esMessage(heads, payload) {
    var enc = new TextEncoder(), hs = [], hl = 0;
    Object.keys(heads).forEach(function (k) { var nb = enc.encode(k), vb = enc.encode(heads[k]); hs.push([nb, vb]); hl += 1 + nb.length + 1 + 2 + vb.length; });
    var pb = typeof payload === "string" ? enc.encode(payload) : payload, total = 12 + hl + pb.length + 4, b = new Uint8Array(total), dv = new DataView(b.buffer), i = 12;
    dv.setUint32(0, total); dv.setUint32(4, hl); dv.setUint32(8, crc(b, 8));
    hs.forEach(function (h) { b[i++] = h[0].length; b.set(h[0], i); i += h[0].length; b[i++] = 7; dv.setUint16(i, h[1].length); i += 2; b.set(h[1], i); i += h[1].length; });
    b.set(pb, i); dv.setUint32(total - 4, crc(b, total - 4));
    return b;
  }
  // A Response whose body arrives in pieces, gap ms apart (a ReadableStream: the page reads it as it comes).
  function trickle(pieces, gap, headers, status) {
    var i = 0, gone = false;
    var stream = new ReadableStream({ pull: function (ctl) {
      return new Promise(function (res) { setTimeout(function () {
        if (!gone) { if (i < pieces.length) ctl.enqueue(pieces[i++]); else { gone = true; ctl.close(); } }
        res(); }, i ? gap : 0); });
    }, cancel: function () { gone = true; } });
    return new Response(stream, { status: status || 200, headers: headers });
  }
  function bedrockRuntime(url, init, region, body) {
    if (!signed(init)) return brErr("UnrecognizedClientException", "The security token included in the request is invalid.", 403);
    var u = new URL(url), m = /^\/model\/([^/]+)\/(converse|converse-stream)$/.exec(u.pathname);
    if ((init.method || "GET").toUpperCase() !== "POST" || !m) return brErr("UnknownOperationException", "The twin answers two Bedrock runtime calls only: Converse and ConverseStream. Twin mode never calls real AWS.", 404);
    var r = brReply(m, init, region, body);
    if (r.error) return r.error;
    if (m[2] === "converse") return brOk({ output: { message: { role: "assistant", content: [{ text: r.words.join(" ") }] } }, stopReason: r.stop, usage: r.usage, metrics: { latencyMs: r.latency } });
    // ConverseStream: the events AWS's API reference lists, in its order, a few words per contentBlockDelta.
    var ev = function (type, o) { return esMessage({ ":event-type": type, ":content-type": "application/json", ":message-type": "event" }, JSON.stringify(o)); };
    var pieces = [ev("messageStart", { role: "assistant" })];
    for (var k = 0; k < r.words.length; k += 3) {
      if (r.failMidway && k >= 6) { pieces.push(esMessage({ ":exception-type": "modelStreamErrorException", ":content-type": "application/json", ":message-type": "exception" }, JSON.stringify({ message: "The twin stopped this stream on purpose (twin:stream-error)." }))); break; }
      pieces.push(ev("contentBlockDelta", { contentBlockIndex: 0, delta: { text: (k ? " " : "") + r.words.slice(k, k + 3).join(" ") } }));
    }
    if (!r.failMidway) pieces.push(ev("contentBlockStop", { contentBlockIndex: 0 }), ev("messageStop", { stopReason: r.stop }), ev("metadata", { usage: r.usage, metrics: { latencyMs: r.latency } }));
    return trickle(pieces, 15, { "content-type": "application/vnd.amazon.eventstream" });
  }

  // ---- AgentCore Runtime (3 Dec 2026, docs/models/02-agentcore.md): InvokeAgentRuntime on
  // bedrock-agentcore.<region>.amazonaws.com, POST /runtimes/<runtime ARN, encoded>/invocations, signed for the service
  // "bedrock-agentcore". The twin has one agent, in us-east-1 only, that "browses" synthetic pages made from the URL:
  // no real site is fetched, no browser runs, nothing is charged. The agent's contract (input { task, url, maxSteps },
  // its server-sent events) is ours, written in 02-agentcore.md; the envelope (path, headers, errors) is AWS's.
  var AC_RUNTIME = "arn:aws:bedrock-agentcore:us-east-1:" + ACCOUNT + ":runtime/twin_web_agent-Tw1nW3bAg3", AC_SESSIONS = {};
  function acErr(type, message, status) { return new Response(JSON.stringify({ message: message }), { status: status, headers: { "content-type": "application/json", "x-amzn-errortype": type } }); }
  function acPage(url, path) {
    var u = new URL(url), host = u.hostname, words = host.split(".").slice(0, -1).join(" ");
    var p = path || u.pathname || "/", name = p === "/" ? "Home" : p.replace(/^\//, "").replace(/[-_/]+/g, " ");
    return { url: "https://" + host + p, title: name.charAt(0).toUpperCase() + name.slice(1) + ": " + host + " (synthetic)",
      heading: "A synthetic page standing in for " + words + (p === "/" ? "" : ", " + name),
      text: "The twin made this page from the address alone. It did not fetch " + host + " and knows nothing about it.",
      links: ["/about", "/pricing", "/contact", "/docs"] };
  }
  function acShot(page, n) {
    var esc2 = function (t) { return String(t).replace(/[<>&"]/g, function (c) { return { "<": "&lt;", ">": "&gt;", "&": "&amp;", "\"": "&quot;" }[c]; }); };
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400"><rect width="640" height="400" fill="#f4f4f0"/>' +
      '<rect width="640" height="36" fill="#d8d8d0"/><text x="12" y="23" font-family="sans-serif" font-size="13" fill="#333">' + esc2(page.url) + '</text>' +
      '<text x="24" y="90" font-family="sans-serif" font-size="22" fill="#222">' + esc2(page.heading) + '</text>' +
      '<text x="24" y="130" font-family="sans-serif" font-size="13" fill="#444">' + esc2(page.text) + '</text>' +
      page.links.map(function (l, i) { return '<text x="24" y="' + (180 + i * 26) + '" font-family="sans-serif" font-size="14" fill="#1a4f9c" text-decoration="underline">' + esc2(l.slice(1)) + '</text>'; }).join("") +
      '<text x="24" y="380" font-family="sans-serif" font-size="12" fill="#a33">Twin screenshot ' + n + ': synthetic, no browser ran</text></svg>';
    return btoa(unescape(encodeURIComponent(svg)));
  }
  function agentcore(url, init, region, body) {
    if (!signed(init)) return acErr("AccessDeniedException", "Missing Authentication Token", 403);
    var u = new URL(url), m = /^\/runtimes\/([^/]+)\/invocations\/?$/.exec(u.pathname);
    if ((init.method || "GET").toUpperCase() !== "POST" || !m) return acErr("UnknownOperationException", "The twin answers one AgentCore call only: InvokeAgentRuntime. Twin mode never calls real AWS.", 404);
    if (!/Credential=ASIATWINCHANGE/.test(hdr(init, "authorization") || "") && !(v3Of(init) && v3Of(init).id)) return acErr("AccessDeniedException", "User: the read role is not authorized to perform: bedrock-agentcore:InvokeAgentRuntime (the twin, as IAM would answer).", 403);
    var id = decodeURIComponent(m[1]), acct = u.searchParams.get("accountId");
    var arn = /^arn:/.test(id) ? id : acct ? "arn:aws:bedrock-agentcore:" + region + ":" + acct + ":runtime/" + id : null;
    if (!arn) return acErr("ValidationException", "accountId is required when agentRuntimeArn is an agent id.", 400);
    var q = u.searchParams.get("qualifier");
    if (arn !== AC_RUNTIME || region !== "us-east-1") return acErr("ResourceNotFoundException", "No agent runtime " + arn + " in " + region + " (the twin has one, in us-east-1).", 404);
    if (q && q !== "DEFAULT") return acErr("ResourceNotFoundException", "No endpoint " + q + " on this agent runtime (the twin has DEFAULT only).", 404);
    var sid = hdr(init, "x-amzn-bedrock-agentcore-runtime-session-id");
    if (sid !== null && (sid.length < 33 || sid.length > 256)) return acErr("ValidationException", "1 validation error detected: Value at 'runtimeSessionId' failed to satisfy constraint: Member must have length greater than or equal to 33", 400);
    if (!sid) sid = "twin-session-" + pad(Object.keys(AC_SESSIONS).length + 1, 24);
    // The agent's own checks: it answers 400 and AgentCore passes that on as RuntimeClientError (424), as AWS's
    // HTTP contract says ("Your agent's container returned a 4xx or 5xx error").
    var input; try { input = JSON.parse(body || ""); } catch (e) { input = null; }
    var why = !input || typeof input !== "object" ? "the input is not a JSON object" : typeof input.task !== "string" || !input.task.trim() || input.task.length > 2000 ? "task must be a string of 1 to 2000 characters" :
      typeof input.url !== "string" || !/^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+(\/[^\s]*)?$/i.test(input.url) || /^https:\/\/(localhost|[\d.]+)(\/|$)/i.test(input.url) ? "url must be an https address with a public host name" :
      input.maxSteps !== undefined && !(input.maxSteps >= 1 && input.maxSteps <= 20) ? "maxSteps must be from 1 to 20" : null;
    if (why) return acErr("RuntimeClientError", "Received error (400) from runtime. The agent says: " + why + ".", 424);
    var sess = AC_SESSIONS[sid] = AC_SESSIONS[sid] || { turns: 0 }; sess.turns++;
    var max = input.maxSteps || 6, task = input.task.trim(), events = [], n = 0, page = acPage(input.url);
    var step = function (action, pg, note) { n++; events.push({ type: "step", n: n, action: action, url: pg.url, title: pg.title, note: note }); };
    events.push({ type: "status", text: "Twin agent (synthetic): no browser runs, no site is fetched, nothing is charged. Session turn " + sess.turns + "." });
    step("navigate", page, "Opened " + page.url);
    if (n < max) { n++; events.push({ type: "screenshot", n: n, url: page.url, mime: "image/svg+xml", data: acShot(page, n) }); }
    if (n < max) step("read", page, "Read the heading: " + page.heading);
    var want = page.links.filter(function (l) { return new RegExp("\\b" + l.slice(1), "i").test(task); })[0];
    if (want && n < max) { page = acPage(input.url, want); step("click", page, "Followed the link \"" + want.slice(1) + "\""); if (n < max) { n++; events.push({ type: "screenshot", n: n, url: page.url, mime: "image/svg+xml", data: acShot(page, n) }); } }
    var answer = "Twin answer (synthetic). The task was: \"" + task.slice(0, 160) + (task.length > 160 ? " ..." : "") + "\". I took " + n + " step" + (n === 1 ? "" : "s") + " on synthetic pages; the last was " + page.url + ", whose heading says \"" + page.heading + "\". A real agent would answer from the real site.";
    if (n >= max) events.push({ type: "status", text: "Stopped at the step limit (" + max + ")." });
    answer.split(/(?<=\. )/).forEach(function (t) { events.push({ type: "text", text: t }); });
    events.push({ type: "done", answer: answer, steps: n, stopped: n >= max ? "max_steps" : "end", browserSeconds: 0 });
    var heads = { "content-type": "text/event-stream", "x-amzn-bedrock-agentcore-runtime-session-id": sid };
    if (/application\/json/.test(hdr(init, "accept") || "") && !/text\/event-stream/.test(hdr(init, "accept") || ""))
      return new Response(JSON.stringify({ answer: answer, steps: events.filter(function (e) { return e.type === "step" || e.type === "screenshot"; }), stopped: events[events.length - 1].stopped }),
        { status: 200, headers: { "content-type": "application/json", "x-amzn-bedrock-agentcore-runtime-session-id": sid } });
    var enc = new TextEncoder();
    return trickle(events.map(function (e) { return enc.encode("data: " + JSON.stringify(e) + "\n\n"); }), 40, heads);
  }

  function answer(url, init, host) {
    var body = typeof init.body === "string" ? init.body : "";
    // The customer's account has only its CloudFormation stacks and, from them, its CloudFront distributions and functions
    // (design 06) in the twin so far: every other service refuses the customer credential rather than answer with the
    // platform account's resources (security.aws.a, R-025 (a)).
    if (customerOf(init) && !/^cloudformation\.[a-z0-9-]+\.amazonaws\.com$/.test(host) && host !== "cloudfront.amazonaws.com")
      return Promise.resolve(xmlErr("AccessDenied", "Not in the twin's customer account yet: only CloudFormation and CloudFront answer it. Twin mode never calls real AWS.", 403));
    var p;
    try { noteCall(url, init, host, body); } catch (e) { /* noting never stops an answer */ }
    // A template v3.1 role may make only the calls its policy (and its session policy) allows, as IAM would answer.
    var refused = V3 ? V3.check(url, init, host, body) : null;
    if (refused) {
      var jsonish = !!hdr(init, "x-amz-target") || /^(lambda|bedrock|bedrock-runtime|bedrock-agentcore)\./.test(host), bad = /^INVALID:/.test(refused);
      refused = refused.replace(/^INVALID:/, "");
      return Promise.resolve(jsonish ? json({ __type: bad ? "UnrecognizedClientException" : "AccessDeniedException", message: refused }, 403)
        : /Action=/.test(body) ? xmlErr(bad ? "InvalidClientTokenId" : "AccessDenied", refused, 403)
        : xml("<Error><Code>" + (bad ? "InvalidAccessKeyId" : "AccessDenied") + "</Code><Message>" + esc(refused) + "</Message></Error>", 403));
    }
    try {
      if (host === "sts.amazonaws.com" || /^sts\.[a-z0-9-]+\.amazonaws\.com$/.test(host)) p = sts(new URLSearchParams(body), init);
      else if (host === "iam.amazonaws.com") p = iam(new URLSearchParams(body), init);
      else if (/^cloudformation\.[a-z0-9-]+\.amazonaws\.com$/.test(host)) p = cloudformation(new URLSearchParams(body), init, host);
      else if (/^ce\.[a-z0-9-]+\.amazonaws\.com$/.test(host)) p = ce(init, hdr(init, "x-amz-target"), body);
      else if (host === "budgets.amazonaws.com") p = budgets(init, hdr(init, "x-amz-target"), body);
      else if (/^cloudcontrolapi\.[a-z0-9-]+\.amazonaws\.com$/.test(host)) p = cloudcontrol((hdr(init, "x-amz-target") || "").split(".")[1], body, init, host);
      else if (/^lambda\.[a-z0-9-]+\.amazonaws\.com$/.test(host)) p = lambda(url, init);
      else if (/^monitoring\.[a-z0-9-]+\.amazonaws\.com$/.test(host)) p = cloudwatch(new URLSearchParams(body), init);
      else if (/^logs\.[a-z0-9-]+\.amazonaws\.com$/.test(host)) p = logs((hdr(init, "x-amz-target") || "").split(".")[1], body, init);
      else if (/^firehose\.[a-z0-9-]+\.amazonaws\.com$/.test(host)) p = firehose((hdr(init, "x-amz-target") || "").split(".")[1], body, init);
      else if (/\.?s3\.[a-z0-9-]+\.amazonaws\.com$/.test(host)) p = s3(url, init);
      else if (host === "cloudfront.amazonaws.com") p = cloudfront(url, init, customerOf(init) || ACCOUNT);
      else if (host === "route53.amazonaws.com") p = route53(url, init);
      else if (/^cloudtrail\.[a-z0-9-]+\.amazonaws\.com$/.test(host)) p = cloudtrail((hdr(init, "x-amz-target") || "").split(".").pop(), body, init);
      else if (/^bedrock\.[a-z0-9-]+\.amazonaws\.com$/.test(host)) p = bedrock(url, init, host.split(".")[1]);
      else if (/^bedrock-runtime\.[a-z0-9-]+\.amazonaws\.com$/.test(host)) p = bedrockRuntime(url, init, host.split(".")[1], body);
      else if (/^bedrock-agentcore\.[a-z0-9-]+\.amazonaws\.com$/.test(host)) p = agentcore(url, init, host.split(".")[1], body);
      else p = xmlErr("NotImplemented", "The twin does not answer " + host + " yet. Twin mode never calls real AWS.", 501);
    } catch (e) { p = xmlErr("InternalFailure", e.message, 500); }
    return Promise.resolve(p).then(function (r) { return new Promise(function (res) { setTimeout(function () { res(r); }, 60 + lag() * 120); }); });
  }

  root.AwsTwin = { handle: handle, account: ACCOUNT, buckets: B, agentRuntime: AC_RUNTIME, reset: function () { state = null; journal = []; streams = {}; clock.offset = 0; clock.frozen = null; },
    // The journal (design 02): a copy of every entry so far, and a fold of any list of entries into a world.
    journal: function () { build(); return JSON.parse(JSON.stringify(journal)); },
    // The twin's clock: now() (ISO), tick(ms) moves it on and emits what is due, pause() freezes it, resume() runs it
    // on from the frozen time; schedule(at, entry) records a clock.mark entry that schedules entry at that time.
    clock: {
      now: function () { return nowIso(); },
      paused: function () { return clock.frozen != null; },
      // Set the twin's time while paused (a scenario's or pack's start); time never moves back past an entry.
      at: function (iso) { var t = Date.parse(iso); if (clock.frozen == null || !isFinite(t)) throw new Error("twin: clock.at needs a paused clock and a time");
        if (journal.length && t < Date.parse(journal[journal.length - 1].t)) throw new Error("twin: clock.at would move time back past the journal"); clock.frozen = t; return nowIso(); },
      pause: function () { if (clock.frozen == null) clock.frozen = Date.now() + clock.offset; },
      resume: function () { if (clock.frozen != null) { clock.offset = clock.frozen - Date.now(); clock.frozen = null; } },
      tick: function (ms) { if (typeof ms !== "number" || !(ms >= 0)) throw new Error("twin: tick needs a number of ms");
        if (clock.frozen != null) clock.frozen += ms; else clock.offset += ms; build(); settle(); return nowIso(); },
      schedule: function (label, entries) { build(); return append({ op: "clock.mark", data: { label: String(label) }, why: "clock.schedule", schedule: entries }).seq; }
    },
    // Resolves once the pack has loaded (or failed to: then every AWS request is a 503); loadError says why.
    ready: function () { return ready; }, loadError: function () { return loadError ? loadError.message : null; },
    fold: function (entries) { return fold(entries); },
    packs: PACKS, pack: function () { return pack; },
    networks: { visitors: ["198.51.100.0/24"], attacker: "203.0.113.0/24", operator: OPERATOR_IP, operatorNet: "192.0.2.0/24", reserved: [EC2_PUBLIC] },
    usePack: function (name) { if (!own(PACKS, name)) return; try { localStorage.setItem("sws-aws-twin-pack", name); } catch (e) { /* none */ } } };
})(window);
