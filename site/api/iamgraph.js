// IamGraph: the engine behind design 13's five views of AWS behaviour policies (ux.aws.a, land/ux.aws.a), for both
// /iam/ (the catalogue and the twin) and the app's Access and IAM tab (the owner's account). Pure: no network, no DOM,
// no storage. It reads four files, passed in already parsed:
//   catalogue     iam.aws.a's docs/iam/roles/catalogue.json (also site/iam/catalogue.json)
//   behaviours    iam.aws.a's docs/iam/behaviours/behaviours.json
//   escalation    security.aws.a's docs/security/catalogue/escalation-catalogue.json (0.3 or later, match_groups)
//   actionEvents  cloudtrail.aws.a's docs/cloudtrail/behaviour/action-events.json (view 4 only)
//   rules         iam.aws.a's docs/iam/rules.json, over-privilege rules v1.1 (view 5's findings; optional)
//
//   var g = IamGraph({ catalogue, behaviours, escalation, actionEvents });
//   g.about                       -> { kinds, version, entries }   counts read from the escalation file, never typed
//   g.behaviours()                -> [{ id, name, plain, escalation }]
//   g.check()                     -> { ok, steps: [{ behaviour, step, role, ok, reasons }], role_edges, problems }
//                                    iam.aws.a's check_behaviours.py --json, in JavaScript, reasons word for word
//   (1) g.fromBehaviour(id)       -> { id, name, plain, escalation, steps, roles, longestHold, canGrant, ok } | null
//         step = { n, why, role: ref, actsAs, demands: [{ actions, resource, conditions }], seconds, ok, reasons }
//   (2) g.fromResource(arn, { account }) -> { resource, read, change, canGrant }
//         read/change rows { principal, role: ref | null, actions, evidence, site }; canGrant rows add entry
//   (3) g.escalationPaths(principal) -> { principal, paths, sentence, notChecked, about }
//         principal: a catalogue role id, or { name, statements } (an account role's policy statements)
//         path = { entry: { id, kind, severity, effect }, via: [{ action, resource, sid }], proven, evidence }
//   (4) g.grantedVsUsed(roleId, events, { dataEvents }) -> { role, window, used, never, cannotTell, inferred, refused }
//   (5) g.inventory({ roles, users }, { now, knownAccounts }) -> rows, ways to grant first, then worst finding, then unused
//   g.findings(role, opts)        -> [{ rule, name, severity, evidence, plain, level, detail }]   rules v1.1 for one role
//                                    (role.arn for E1's self case; opts.roles: the account's role ARNs, for reachable roles)
//   g.rules()                     -> [{ id, name, severity, evidence, available }]
//   role ref = { id, name, risk, mark }: mark L look, S look sensitive, C change, W change wide, A admin.
//
// Evidence is policy text, never evaluation (iam.aws.a's rule): "the policy says" can raise a finding but never claims
// a principal can. Escalation paths read Allow statements only: Denies, conditions, boundaries and the catalogue's
// not_an_edge_when are not weighed (security.aws.a), so a path means "the policy says", not "proven reachable", and
// is labelled so; "none found" stays sound, since leaving those out can only over-report. Escalation is matched as security.aws.a's catalogue says: every match group needs one held action
// (wildcards in the policy cover the catalogue's actions; NotAction allows are read as covering every action they do not
// name, so they over-report, as the catalogue asks). Everything from an account (names, policy text, conditions) comes
// back as plain strings: set it as text. Written by dev.2.aws.a, 1 Dec 2026.
(function (root) {
  "use strict";
  var MARK = { "look": "L", "look-sensitive": "S", "change": "C", "change-wide": "W", "admin": "A" };
  // From check_behaviours.py (iam.aws.a, 30 Nov 2026): the same samples, holders and ceilings, so results agree.
  var SAMPLE = { "<account>": "123456789012", "<region>": "eu-west-2", "<zone>": "Z0123456789ABCDEFGHIJ",
    "<name>": "app.example-site-name.co.uk", "<type>": "CNAME", "<action>": "UPSERT",
    "<bucket>": "a-bucket-name-of-a-realistic-length-1234", "<role>": "dns-edit-records",
    "<changeset>": "plan-2026-11-30T17-40-00Z-0123abcd" };
  var ROLE_SAMPLE = { "${AWS::AccountId}": "123456789012", "${AWS::Region}": "eu-west-2", "${PlatformRegion}": "eu-west-2" };
  var ESCALATION_HOLDERS = { "roles-admin": 1, "cfn-roles": 1 };
  var LEVEL_CEILING = { "look": 3600, "look-sensitive": 900, "change": 900, "change-wide": 900, "admin": 900 };
  var SESSION_NAME = /^plan-[A-Za-z0-9]{1,40}-s[0-9]{1,2}$/;
  var NOT_CHECKED = [
    "SCPs and other organisation policies",
    "Resource policies in other accounts",
    "Roles in other accounts",
    "What secrets contain (the \"secret\" kind stops at \"unknown beyond\")",
    "Catalogue entries still marked \"confirm\"",
    "Deny statements: each way to grant is what the policy text allows, not proven reachable",
    "Conditions on the statements that allow it",
    "Permissions boundaries",
    "The catalogue's not_an_edge_when exceptions"
  ];
  var READ_VERB = /^(Get|List|Describe|View|Lookup|Filter|Search|Head|Select|Test|Validate|Estimate|Batch(Get|Describe))/;
  var MAX_TEXT = 2000; // text taken from an account is capped before it is returned

  function lst(x) { return x === undefined || x === null ? [] : Array.isArray(x) ? x : [x]; }
  function str(x) { return typeof x === "string" ? x : x === undefined || x === null ? "" : String(x); }
  function cap(s) { s = str(s); return s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) + "…" : s; }
  function own(o, k) { return o !== null && typeof o === "object" && Object.prototype.hasOwnProperty.call(o, k); }

  // fnmatch.fnmatchcase: * any run, ? one character, [seq] a set; everything else literal. Compiled once per pattern.
  var globCache = Object.create(null);
  function glob(p) {
    var re = globCache[p];
    if (re) return re;
    var out = "", i = 0;
    while (i < p.length) {
      var c = p[i++];
      if (c === "*") out += "[\\s\\S]*";
      else if (c === "?") out += "[\\s\\S]";
      else if (c === "[") {
        var j = p.indexOf("]", i + (p[i] === "!" ? 1 : 0) + (p[i] === "]" ? 1 : 0));
        if (j < 0) { out += "\\["; continue; }
        var set = p.slice(i, j); i = j + 1;
        if (set[0] === "!") set = "^" + set.slice(1);
        out += "[" + set.replace(/\\/g, "\\\\") + "]";
      } else out += c.replace(/[.+^${}()|\\\/\]]/g, "\\$&");
    }
    try { re = new RegExp("^" + out + "$"); } catch (e) { re = /(?!)/; }
    if (Object.keys(globCache).length > 5000) globCache = Object.create(null);
    return (globCache[p] = re);
  }
  function fnmatch(name, pattern) { return glob(pattern).test(name); }
  function covers(pattern, value) { return fnmatch(str(value).toLowerCase(), str(pattern).toLowerCase()); }
  // A policy action pattern (maybe with *) covers a catalogue action (maybe with *), either way round.
  function holds(patterns, action) { return patterns.some(function (p) { return fnmatch(action, p) || fnmatch(p, action); }); }

  function fill(o, table) {
    if (Array.isArray(o)) return o.map(function (x) { return fill(x, table); });
    if (o && typeof o === "object") { var r = {}; Object.keys(o).forEach(function (k) { r[k] = fill(o[k], table); }); return r; }
    if (typeof o === "string") Object.keys(table).forEach(function (k) { o = o.split(k).join(table[k]); });
    return o;
  }

  function IamGraph(files) {
    files = files || {};
    var cat = files.catalogue, beh = files.behaviours, esc = files.escalation, map = files.actionEvents || null;
    if (!cat || !Array.isArray(cat.roles)) throw new TypeError("IamGraph needs the role catalogue ({ roles: [...] })");
    if (!beh || !Array.isArray(beh.behaviours)) throw new TypeError("IamGraph needs the behaviours file ({ behaviours: [...] })");
    if (!esc || !Array.isArray(esc.entries)) throw new TypeError("IamGraph needs the escalation catalogue ({ entries: [...] })");

    var roles = Object.create(null), byRoleName = Object.create(null);
    cat.roles.forEach(function (r) { if (r && typeof r.id === "string") { roles[r.id] = r; if (r.role_name) byRoleName[r.role_name] = r; } });
    var entries = esc.entries.filter(function (e) { return e && typeof e.id === "string" && typeof e.kind === "string"; });
    var kinds = esc.kinds && typeof esc.kinds === "object" ? Object.keys(esc.kinds) : entries.map(function (e) { return e.kind; }).filter(function (k, i, a) { return a.indexOf(k) === i; });
    var about = { kinds: kinds.length, version: str(esc.version) || "unversioned", entries: entries.length };

    function ref(id) {
      var r = roles[id];
      return r ? { id: r.id, name: str(r.name || r.id), risk: str(r.risk), mark: MARK[r.risk] || "?" } : { id: str(id), name: str(id), risk: "", mark: "?" };
    }
    // An entry's match groups: all needed, any one action per group (check_behaviours.py's groups()).
    function groups(e) {
      if (Array.isArray(e.match_groups) && e.match_groups.length) return e.match_groups.map(function (g) { return lst(g).map(function (a) { return str(a).toLowerCase(); }); });
      var acts = [];
      lst(e.actions).forEach(function (a) { str(a).split("|").forEach(function (x) { acts.push(x.trim().toLowerCase()); }); });
      if (e.kind === "pass-role") return [["iam:passrole"], acts.filter(function (a) { return a !== "iam:passrole"; })];
      return [acts];
    }
    var entryGroups = entries.map(groups);
    function edges(patterns) {
      var pats = patterns.map(function (p) { return str(p).toLowerCase(); });
      return entries.filter(function (e, i) { return entryGroups[i].every(function (g) { return g.some(function (a) { return holds(pats, a); }); }); });
    }
    function allowed(roleId, role, entry, behaviour) {
      if (entry.kind === "secret") return role.risk === "look-sensitive" || role.risk === "admin";
      if (!own(ESCALATION_HOLDERS, roleId)) return false;
      return !behaviour || (!!behaviour.escalation && roleId === "roles-admin");
    }
    function conditionsFit(roleCond, demandCond) {
      roleCond = roleCond || {}; demandCond = demandCond || {};
      return Object.keys(roleCond).every(function (op) {
        return Object.keys(roleCond[op] || {}).every(function (key) {
          var dv = own(demandCond[op], key) ? demandCond[op][key] : undefined;
          if (dv === undefined || dv === null) return true; // the role still enforces its own condition
          var rv = lst(roleCond[op][key]).map(String);
          return lst(dv).map(String).every(function (v) { return rv.indexOf(v) >= 0; });
        });
      });
    }
    function sessionPolicy(step) {
      return { Version: "2012-10-17", Statement: lst(step.demands).map(function (d) {
        var s = { Effect: "Allow", Action: d.actions, Resource: d.resource };
        if (d.conditions && Object.keys(d.conditions).length) s.Condition = d.conditions;
        return s;
      }) };
    }
    function statementActions(r) { var a = []; lst(r.statements).forEach(function (st) { lst(st.Action).forEach(function (x) { a.push(x); }); }); return a; }

    // check_behaviours.py, step for step. Problems that carry no reason (a session name, a role's own holdings) still
    // make ok false, as the script's exit code does.
    var checked = null;
    function check() {
      if (checked) return checked;
      var problems = [], results = [], holders = {};
      cat.roles.forEach(function (r) {
        if (!r || r.status !== "v3") return;
        edges(statementActions(r)).forEach(function (e) {
          (holders[r.id] = holders[r.id] || []).push(e.id);
          if (!allowed(r.id, r, e)) problems.push("role " + r.id + ": holds " + e.id + " (" + e.kind + "), not allowed for a " + r.risk + " role");
        });
      });
      beh.behaviours.forEach(function (b) {
        lst(b.steps).forEach(function (s) {
          var where = b.id + " step " + s.n, reasons = [], r = roles[s.role];
          if (!r || r.status !== "v3") {
            problems.push(where + ": role " + s.role + " is not a v3 role");
            results.push({ behaviour: b.id, step: s.n, role: s.role, ok: false, reasons: ["Step " + s.n + " asks for " + s.role + ", which is not a role in this template"] });
            return;
          }
          var rname = r.name || s.role;
          var capS = Math.min(r.duration_seconds || 3600, own(LEVEL_CEILING, r.risk) ? LEVEL_CEILING[r.risk] : 900);
          if (!(s.duration_seconds >= 900 && s.duration_seconds <= capS)) {
            problems.push(where + ": " + s.duration_seconds + " s is outside 900 s to " + capS + " s (the role's cap and its " + r.risk + " level's ceiling)");
            reasons.push("Step " + s.n + " asks for " + Math.floor(s.duration_seconds / 60) + " minutes, longer than " + rname + " allows");
          }
          var stmts = fill(lst(r.statements), ROLE_SAMPLE).filter(function (st) { return (st.Effect || "Allow") === "Allow"; });
          lst(s.demands).forEach(function (d) {
            var res = fill(d.resource, SAMPLE), dcond = fill(d.conditions, SAMPLE);
            lst(d.actions).forEach(function (a) {
              var ok = stmts.some(function (st) {
                return lst(st.Action).some(function (p) { return covers(p, a); }) && lst(st.Resource).some(function (p) { return covers(p, res); }) && conditionsFit(st.Condition, dcond);
              });
              if (!ok) {
                problems.push(where + ": " + a + " on " + d.resource + " is outside role " + s.role);
                reasons.push("Step " + s.n + " demands " + a + " on " + d.resource + ", which " + rname + " does not allow");
              }
            });
          });
          lst(r.boundary_denies_extra).forEach(function (dn) {
            var cond = dn.Condition || {}, pats = [], keys = [];
            Object.keys(cond).forEach(function (op) { Object.keys(cond[op] || {}).forEach(function (k) { keys.push(k); lst(cond[op][k]).forEach(function (x) { pats.push(x); }); }); });
            var denied = lst(dn.Action).map(function (x) { return str(x).toLowerCase(); });
            lst(s.demands).forEach(function (d) {
              if (!lst(d.actions).some(function (a) { return denied.indexOf(str(a).toLowerCase()) >= 0; })) return;
              var asked = [], dc = fill(d.conditions || {}, SAMPLE);
              Object.keys(dc).forEach(function (op) { Object.keys(dc[op] || {}).forEach(function (k) { if (keys.indexOf(k) >= 0) lst(dc[op][k]).forEach(function (x) { asked.push(x); }); }); });
              if (asked.some(function (x) { return pats.some(function (p) { return fnmatch(String(x).toLowerCase(), str(p).toLowerCase()); }); })) {
                problems.push(where + ": demands a name its role's boundary denies (" + dn.Sid + ")");
                reasons.push("Step " + s.n + " names a record the platform protects (" + pats.join(", ") + ")");
              }
            });
          });
          var demanded = []; lst(s.demands).forEach(function (d) { lst(d.actions).forEach(function (a) { demanded.push(a); }); });
          edges(demanded).forEach(function (e) {
            if (!allowed(s.role, r, e, b)) {
              problems.push(where + ": demands " + e.id + " (" + e.kind + ") outside where the catalogue allows it");
              reasons.push("Step " + s.n + " demands an escalation (" + str(e.effect).replace(/\.+$/, "") + "), which only a marked change-a-role behaviour may do");
            }
          });
          var name = str(b.session_name || beh.session_name || "plan-<id>-s<step>").replace("<id>", "7f3a9c").replace("<step>", String(s.n));
          if (!SESSION_NAME.test(name) || !/^[A-Za-z0-9_+=,.@-]{2,64}$/.test(name)) problems.push(where + ": session name " + name + " does not fit plan-<id>-s<step> and STS's rules");
          var size = JSON.stringify(fill(sessionPolicy(s), SAMPLE)).length;
          if (size > 2048) {
            problems.push(where + ": session policy is " + size + " characters, over 2,048");
            reasons.push("Step " + s.n + "'s limits are too long for AWS (" + size + " of 2,048 characters)");
          }
          results.push({ behaviour: b.id, step: s.n, role: s.role, ok: !reasons.length, reasons: reasons });
        });
      });
      return (checked = { ok: !problems.length, steps: results, role_edges: holders, problems: problems });
    }

    function behaviours() {
      return beh.behaviours.map(function (b) { return { id: str(b.id), name: str(b.name), plain: str(b.plain), escalation: !!b.escalation }; });
    }

    // (1) From a behaviour: each step's role, exact demands (its session policy), hold and fit.
    function fromBehaviour(id) {
      var b = null;
      beh.behaviours.forEach(function (x) { if (x.id === id) b = x; });
      if (!b) return null;
      var c = check(), seen = Object.create(null), canGrant = [], longest = 0;
      var steps = lst(b.steps).map(function (s) {
        var res = c.steps.filter(function (x) { return x.behaviour === b.id && x.step === s.n; })[0] || { ok: false, reasons: [] };
        seen[s.role] = 1; longest = Math.max(longest, s.duration_seconds || 0);
        lst(c.role_edges[s.role]).forEach(function (e) { if (b.escalation && canGrant.indexOf(e) < 0 && s.role === "roles-admin") canGrant.push(e); });
        return { n: s.n, why: str(s.why), role: ref(s.role), actsAs: s.acts_as ? ref(s.acts_as) : null,
          demands: lst(s.demands).map(function (d) { return { actions: lst(d.actions).map(str), resource: str(d.resource), conditions: d.conditions || null }; }),
          seconds: s.duration_seconds, ok: res.ok, reasons: res.reasons.slice() };
      });
      return { id: str(b.id), name: str(b.name), plain: str(b.plain), escalation: !!b.escalation, steps: steps,
        roles: Object.keys(seen).length, longestHold: longest, canGrant: canGrant, ok: steps.every(function (s) { return s.ok; }) };
    }

    // A principal's Allow statements as { sid, actions, notActions, resources }, from a catalogue role id or an
    // account principal { name, statements }.
    function principalOf(p) {
      if (typeof p === "string") {
        var r = roles[p];
        if (!r) return null;
        return { name: str(r.role_name || r.id), role: ref(r.id), site: true, statements: fill(lst(r.statements), ROLE_SAMPLE) };
      }
      if (!p || typeof p !== "object") return null;
      var site = byRoleName[p.name];
      return { name: cap(p.name), role: site ? ref(site.id) : null, site: !!site, statements: lst(p.statements) };
    }
    function allows(statements) {
      return statements.filter(function (st) { return st && (st.Effect || "Allow") === "Allow"; }).map(function (st, i) {
        return { sid: cap(st.Sid || "statement " + (i + 1)), actions: lst(st.Action).map(str), notActions: lst(st.NotAction).map(str),
          resources: lst(st.Resource).length ? lst(st.Resource).map(str) : lst(st.NotResource).length ? ["*"] : ["*"] };
      });
    }
    // Which statement, if any, holds a catalogue action: { sid, resource } or null. NotAction allows cover what they
    // do not name (over-reporting, as the catalogue asks).
    function heldBy(stmts, action) {
      for (var i = 0; i < stmts.length; i++) {
        var st = stmts[i], pats = st.actions.map(function (x) { return x.toLowerCase(); });
        var nots = st.notActions.map(function (x) { return x.toLowerCase(); });
        if ((pats.length && holds(pats, action)) || (!pats.length && nots.length && !holds(nots, action))) return { sid: st.sid, resource: st.resources.join(", ") };
      }
      return null;
    }

    // (3) Escalation paths: one edge per catalogue entry the principal's policy text satisfies. The aim is none.
    function escalationPaths(principal) {
      var p = principalOf(principal);
      if (!p) return null;
      var stmts = allows(p.statements), paths = [];
      entries.forEach(function (e, i) {
        var via = [];
        var ok = entryGroups[i].every(function (g) {
          for (var k = 0; k < g.length; k++) { var h = heldBy(stmts, g[k]); if (h) { via.push({ action: g[k], resource: cap(h.resource), sid: h.sid }); return true; } }
          return false;
        });
        if (ok) paths.push({ entry: { id: e.id, kind: e.kind, severity: str(e.severity), effect: str(e.effect) }, via: via, proven: !e.requires, evidence: "the policy says" });
      });
      var sentence = paths.length ? paths.length + (paths.length === 1 ? " way" : " ways") + " to grant permissions"
        : "None found among the " + about.kinds + " kinds we check (catalogue " + about.version + ")";
      return { principal: { name: p.name, role: p.role, site: p.site }, paths: paths, sentence: sentence, notChecked: NOT_CHECKED.slice(), about: about };
    }

    function isRead(action) {
      var m = map && map.actions && own(map.actions, action) ? map.actions[action] : null;
      if (m && typeof m.readOnly === "boolean") return m.readOnly;
      return READ_VERB.test(str(action).split(":")[1] || "");
    }
    function resourceCovered(patterns, arn) { return patterns.some(function (p) { return covers(p.replace(/\$\{[^}]*\}/g, "*"), arn); }); }

    // (2) From a resource: who can read it and who can change it (actions of the ARN's own service, on statements whose
    // Resource covers it), and apart, who can grant: every principal with an escalation path, since a path to more
    // permissions reaches this resource too, whatever its statements name.
    function fromResource(arn, opts) {
      arn = str(arn);
      var svc = /^arn:aws[a-z-]*:([a-z0-9-]+):/.exec(arn);
      if (!svc) throw new TypeError("fromResource needs an ARN (arn:aws:<service>:...)");
      svc = svc[1];
      opts = opts || {};
      var out = { resource: arn, read: [], change: [], canGrant: [] };
      var principals = cat.roles.filter(function (r) { return r && r.status === "v3"; }).map(function (r) { return principalOf(r.id); })
        .concat(lst(opts.account).map(principalOf).filter(function (p) { return p && !p.site; }));
      principals.forEach(function (p) {
        var acts = [];
        allows(p.statements).forEach(function (st) {
          if (!resourceCovered(st.resources, arn)) return;
          st.actions.forEach(function (a) { var pre = str(a).split(":")[0].toLowerCase(); if ((pre === svc || pre === "*") && acts.indexOf(a) < 0) acts.push(a); });
        });
        var reads = acts.filter(isRead), changes = acts.filter(function (a) { return !isRead(a); });
        var row = function (a) { return { principal: p.name, role: p.role, actions: a, evidence: "the policy says", site: p.site }; };
        if (reads.length) out.read.push(row(reads));
        if (changes.length) out.change.push(row(changes));
        escalationPaths(p.site && p.role ? p.role.id : { name: p.name, statements: p.statements })
          .paths.forEach(function (x) { out.canGrant.push({ principal: p.name, role: p.role, entry: x.entry, actions: x.via.map(function (v) { return v.action; }), evidence: "the policy says", site: p.site }); });
      });
      return out;
    }

    // (4) Granted against used, for one catalogue role: cloudtrail.aws.a's ct-usage.js grantedVsUsed (a472f4e on
    // work/cloudtrail.aws.a), its statuses mapped to design 13's three states (and inferred for iam:PassRole).
    var PLAN = /^plan-([A-Za-z0-9]{1,40})(?:-s([0-9]{1,3}))?$/;
    function sessionOf(e) {
      var u = (e && e.raw && e.raw.userIdentity) || {};
      if (u.type !== "AssumedRole") return null;
      var m = /^arn:aws:sts::\d{12}:assumed-role\/([^/]+)\/(.+)$/.exec(str(u.arn));
      var role = (u.sessionContext && u.sessionContext.sessionIssuer && u.sessionContext.sessionIssuer.userName) || (m && m[1]) || null;
      var name = m ? m[2] : null, pl = name ? PLAN.exec(name) : null;
      return { role: role, name: name, plan: pl ? pl[1] : null, step: pl && pl[2] ? Number(pl[2]) : null, accessKeyId: u.accessKeyId || null };
    }
    function bare(n) { return str(n).replace(/20[0-9]{6}(v[0-9]+)?$/, "").toLowerCase(); }
    function grantedVsUsed(roleId, events, opts) {
      var r = roles[roleId];
      if (!r) return null;
      if (!map || !map.actions) throw new TypeError("grantedVsUsed needs the action-events mapping (actionEvents)");
      opts = opts || {}; events = lst(events);
      var mine = events.filter(function (e) { var s = sessionOf(e); return s && s.role === r.role_name; });
      var acts = Object.create(null);
      lst(r.actions).concat(statementActions(r)).forEach(function (x) { acts[str(x).split(" (")[0]] = 1; });
      var out = { role: ref(r.id), window: { from: null, to: null }, used: [], never: [], cannotTell: [], inferred: [], refused: 0 };
      events.forEach(function (e) { if (typeof e.time === "number") { if (out.window.from === null || e.time < out.window.from) out.window.from = e.time; if (out.window.to === null || e.time > out.window.to) out.window.to = e.time; } });
      Object.keys(acts).sort().forEach(function (a) {
        var m = own(map.actions, a) ? map.actions[a] : null, used = 0, refused = 0, last = null;
        if (!m) { out.cannotTell.push({ action: a, why: "not in the mapping", refused: 0 }); return; }
        if (m.kind === "not-an-event") {
          mine.forEach(function (e) {
            var p = (e.raw && e.raw.requestParameters) || {};
            if (e.service === "cloudformation" && typeof (p.roleARN || p.roleArn) === "string") { if (e.failed) refused++; else { used++; if (last === null || e.time > last) last = e.time; } }
          });
          out.refused += refused;
          if (used) out.used.push({ action: a, times: used, last: last, refused: refused, why: "passed a role in a CloudFormation call" });
          else out.inferred.push({ action: a, why: "Passes a role inside another call; seen only when a change set names a role.", refused: refused });
          return;
        }
        var names = lst(m.eventNames).map(bare);
        mine.forEach(function (e) {
          var src = e.raw && e.raw.eventSource;
          if (src === m.eventSource && names.indexOf(bare(e.action)) >= 0) { if (e.failed) refused++; else { used++; if (last === null || e.time > last) last = e.time; } }
        });
        out.refused += refused;
        var unsure = !!m.unsure || (m.kind === "data" && !opts.dataEvents);
        if (used) out.used.push({ action: a, times: used, last: last, refused: refused });
        else if (unsure) out.cannotTell.push({ action: a, why: m.kind === "data" ? "a data event; this trail did not record data events" : str(m.unsure), refused: refused });
        else out.never.push({ action: a, why: "granted, not seen in the trail", refused: refused });
      });
      return out;
    }

    // Clean-up rules: iam.aws.a's over-privilege rules v1.1 as data (docs/iam/rules.json), each detect kind read here.
    // A finding is { rule, name, severity, evidence, plain, level, detail }: level "finding", "information" or
    // "mistake" (a condition that matches nothing). Claimed findings are worded as the rules give them ("The policy
    // says ..."); none claims what a role can do. Roles under /aws-service-role/ are never flagged (the rules' skip).
    var rulesDoc = files.rules && Array.isArray(files.rules.rules) ? files.rules : null;
    var SKIP = rulesDoc && rulesDoc.skip ? rulesDoc.skip : { role_path: "/aws-service-role/", show_as: "AWS manages these" };
    // Trust in IamApi's shape ({ statements: [{ effect, actions, principals: [{ kind, id }], conditions: [{ op, key,
    // values }] }] }), from that shape or from AWS's own document form.
    function trustOf(t) {
      if (!t) return [];
      if (Array.isArray(t.statements)) return t.statements;
      return lst(t.Statement !== undefined ? t.Statement : t).map(function (st) {
        var pr = [], p = st.Principal;
        if (p === "*") pr.push({ kind: "aws", id: "*" });
        else if (p && typeof p === "object") Object.keys(p).forEach(function (k) {
          var kind = k === "AWS" ? "aws" : k === "Service" ? "service" : k === "Federated" ? "federated" : k === "CanonicalUser" ? "canonical" : k.toLowerCase();
          lst(p[k]).forEach(function (id) { pr.push({ kind: kind, id: str(id) }); });
        });
        var cs = [];
        Object.keys(st.Condition || {}).forEach(function (op) { Object.keys(st.Condition[op] || {}).forEach(function (key) { cs.push({ op: op, key: key, values: lst(st.Condition[op][key]).map(str) }); }); });
        return { effect: st.Effect || "Allow", actions: lst(st.Action).map(str), notActions: lst(st.NotAction).map(str), principals: pr, conditions: cs };
      });
    }
    function allowStmts(statements) { return lst(statements).filter(function (st) { return st && (st.Effect || "Allow") === "Allow"; }); }
    function anyStar(res) { return lst(res).some(function (x) { return x === "*"; }); }
    // AWS's matching: a policy pattern (with * and ?) covers an action; not the other way round.
    function policyHolds(st, action) {
      var a = action.toLowerCase();
      if (lst(st.Action).some(function (p) { return fnmatch(a, str(p).toLowerCase()); })) return true;
      return lst(st.NotAction).length > 0 && !lst(st.NotAction).some(function (p) { return fnmatch(a, str(p).toLowerCase()); });
    }
    function finding(rule, level, detail, severity) {
      return { rule: rule.id, name: str(rule.name), severity: level === "information" ? "information" : str(severity || rule.severity), evidence: str(rule.evidence),
        plain: str(rule.plain), level: level, detail: detail ? cap(detail) : null };
    }
    // Grant-kind actions for E1's self_or_reachable: the escalation catalogue's grant and identity kinds, and iam:PassRole.
    var GRANT_ACTIONS = (function () {
      var a = ["iam:PassRole"], seen = { "iam:passrole": 1 };
      entries.forEach(function (e) { if (e.kind === "grant" || e.kind === "identity") lst(e.actions).forEach(function (x) { str(x).split("|").forEach(function (y) { y = y.trim(); if (y && !seen[y.toLowerCase()]) { seen[y.toLowerCase()] = 1; a.push(y); } }); }); });
      return a;
    })();
    // A statement's Resource covers an ARN as AWS matches it (NotResource covers what it does not name).
    function resourceCovers(st, arn) {
      if (lst(st.Resource).length) return lst(st.Resource).some(function (p) { return covers(str(p).replace(/\$\{[^}]*\}/g, "*"), arn); });
      if (lst(st.NotResource).length) return !lst(st.NotResource).some(function (p) { return covers(str(p), arn); });
      return false;
    }
    function st0Cond(stmts) { return stmts.some(function (st) { return st.Condition && Object.keys(st.Condition).length; }); }
    function days(when, now) { var t = Date.parse(str(when)); return isNaN(t) ? null : (now - t) / 86400000; }
    function rulesFor(r, opts) {
      if (!rulesDoc) return [];
      var out = [], now = typeof opts.now === "number" ? opts.now : Date.now();
      var stmts = allowStmts(r.statements), trust = trustOf(r.trust).filter(function (t) { return (t.effect || "Allow") === "Allow"; });
      rulesDoc.rules.forEach(function (rule) {
        var d = rule.detect || {};
        if (rule.available === false) return;
        if (d.kind === "role_last_used") {
          var when = r.lastUsed && (r.lastUsed.when || r.lastUsed.LastUsedDate);
          if (!when) { if (d.missing_counts) out.push(finding(rule, "finding", "No use recorded in AWS's window (about 400 days)")); return; }
          var age = days(when, now);
          if (age !== null && age > (d.older_than_days || 90)) out.push(finding(rule, "finding", "Last used " + str(when).slice(0, 10)));
        } else if (d.kind === "policy_allow" && rule.id === "W1") {
          var w1 = stmts.filter(function (st) { return (lst(st.Action).indexOf("*") >= 0 && anyStar(st.Resource)) || (d.also_not_action && lst(st.NotAction).length); });
          if (w1.length) out.push(finding(rule, "finding", w1.map(function (st) { return st.Sid || (lst(st.NotAction).length ? "NotAction " + lst(st.NotAction).join(", ") : "* on *"); }).join("; ")));
        } else if (d.kind === "policy_allow" && rule.id === "W2") {
          var w2 = [];
          stmts.forEach(function (st) {
            var wide = anyStar(st.Resource) || (d.also_not_resource && lst(st.NotResource).length);
            lst(st.Action).forEach(function (a) { if (wide && /^[a-z0-9-]+:\*$/i.test(str(a)) && w2.indexOf(a) < 0) w2.push(str(a)); });
          });
          if (w2.length) out.push(finding(rule, "finding", w2.join(", ") + " on anything"));
        } else if (d.kind === "managed_policy_attached") {
          var hit = lst(r.attached).map(function (x) { return str(x && x.arn !== undefined ? x.arn : x); }).filter(function (a) { return lst(d.arns).indexOf(a) >= 0; });
          if (hit.length) out.push(finding(rule, "finding", hit.join(", ")));
        } else if (d.kind === "policy_allow") { // E1 and any like it: escalation actions on anything
          var wideSt = stmts.filter(function (st) { return anyStar(st.Resource) || (d.also_not_resource && lst(st.NotResource).length) || (d.also_not_action && lst(st.NotAction).length); });
          var held = lst(d.action_any).filter(function (a) { return wideSt.some(function (st) { return policyHolds(st, a); }); });
          var bnote = r.boundary ? "; a boundary is present, not evaluated" : "";
          if (held.length) out.push(finding(rule, "finding", held.join(", ") + bnote));
          // self_or_reachable (R-029): a grant-kind action whose Resource covers the role's own ARN, or a role it can
          // assume or pass, is critical whatever else scopes it; conditions (aws:CalledVia) do not exempt it. Roles it can
          // reach are the known account roles (opts.roles, the inventory's) its sts:AssumeRole or iam:PassRole cover.
          if (d.self_or_reachable) {
            var self = str(r.arn), known = lst(opts.roles).map(str).filter(function (a) { return a && a !== self; });
            var reach = known.filter(function (arn) { return stmts.some(function (st) {
              return (policyHolds(st, "sts:AssumeRole") || policyHolds(st, "iam:PassRole")) && resourceCovers(st, arn); }); });
            var hits = [];
            stmts.forEach(function (st) {
              var acts = GRANT_ACTIONS.filter(function (a) { return policyHolds(st, a); });
              if (!acts.length) return;
              var targets = (self && resourceCovers(st, self) ? ["itself"] : []).concat(reach.filter(function (arn) { return resourceCovers(st, arn); }));
              if (targets.length) hits.push(acts.join(", ") + " on " + targets.join(", ") + (st.Sid ? " (" + st.Sid + ")" : ""));
            });
            if (hits.length) out.push(finding(rule, "finding", "May grant to " + hits.join("; ") + (st0Cond(stmts) ? "; a condition does not exempt it" : "") + bnote, d.self_or_reachable.severity || "critical"));
          }
          var pr = d.pass_role;
          if (pr && wideSt.some(function (st) { return policyHolds(st, pr.action); })) {
            var withRun = lst(pr.finding_only_with_any_of).filter(function (a) { return stmts.some(function (st) { return policyHolds(st, a); }); });
            if (withRun.length) { if (!held.length) out.push(finding(rule, "finding", pr.action + " with " + withRun.join(", ") + bnote)); else out[out.length - 1].detail = cap(out[out.length - 1].detail + "; " + pr.action + " with " + withRun.join(", ")); }
            else out.push(finding(rule, "information", pr.action + " on anything, with no service here that runs code" + bnote));
          }
        } else if (d.kind === "trust_principal") {
          var pins = lst(d.pinned_by_any).map(function (k) { return str(k).toLowerCase(); });
          trust.forEach(function (t) {
            if (!lst(t.principals).some(function (p) { return p.kind === "aws" && p.id === "*"; })) return;
            if (!lst(t.conditions).some(function (c) { return pins.indexOf(str(c.key).toLowerCase()) >= 0; })) out.push(finding(rule, "finding", "Principal * with no account or source condition"));
          });
        } else if (d.kind === "trust_oidc_github") {
          var host = str(d.provider), subKey = host + ":sub", audKey = host + ":aud";
          trust.forEach(function (t) {
            if (!lst(t.principals).some(function (p) { return p.kind === "federated" && str(p.id).indexOf(host) >= 0; })) return;
            var subs = lst(t.conditions).filter(function (c) { return str(c.key).toLowerCase() === subKey; });
            var auds = lst(t.conditions).filter(function (c) { return str(c.key).toLowerCase() === audKey; });
            if (!subs.length) { out.push(finding(rule, "finding", "No " + subKey + " condition: any repository")); return; }
            subs.forEach(function (c) {
              var exact = /^StringEquals(IgnoreCase)?$/.test(str(c.op).replace(/^ForAnyValue:|^ForAllValues:/, ""));
              c.values.forEach(function (v) {
                if (exact && /[*?]/.test(v)) out.push(finding(rule, "mistake", "sub " + v + " under " + c.op + " matches nothing (a wildcard needs StringLike)"));
                else if (v === "*" || v === "repo:*") out.push(finding(rule, "finding", "sub " + v + ": any repository"));
                else if (/^repo:[^/]*[*?]/.test(v)) out.push(finding(rule, "finding", "sub " + v + ": an owner prefix without its slash also matches other owners"));
                else if (/^repo:[^/*?]+\/[^/*?:]+:\*$/.test(v)) out.push(finding(rule, "information", "sub " + v + ": any branch or environment of one repository"));
                else if (/^repo:[^/*?]+\/\*$/.test(v)) out.push(finding(rule, "finding", "any repository of " + v.slice(5, -2) + " may become it", d.owner_wide_severity || "medium"));
              });
            });
            auds.forEach(function (c) { if (c.values.some(function (v) { return v !== "sts.amazonaws.com"; })) out.push(finding(rule, "finding", "aud is " + c.values.join(", ") + ", not sts.amazonaws.com")); });
          });
        } else if (d.kind === "trust_oidc_aud") {
          trust.forEach(function (t) {
            lst(t.principals).filter(function (p) { return p.kind === "federated" && !/saml-provider\//.test(str(p.id)); }).forEach(function (p) {
              var host = str(p.id).replace(/^arn:aws:iam::\d{12}:oidc-provider\//, "").toLowerCase();
              if (!lst(t.conditions).some(function (c) { return str(c.key).toLowerCase() === host + ":aud"; })) out.push(finding(rule, "finding", host + " with no " + host + ":aud condition"));
            });
          });
        } else if (d.kind === "trust_other_account") {
          if (!Array.isArray(opts.knownAccounts)) return; // shown only once the platform's own account list exists
          var mine = opts.knownAccounts.map(str).concat(opts.account ? [str(opts.account)] : []);
          trust.forEach(function (t) {
            lst(t.principals).filter(function (p) { return p.kind === "aws"; }).forEach(function (p) {
              var m = /^(?:arn:aws:iam::)?(\d{12})(?::|$)/.exec(str(p.id));
              if (!m || mine.indexOf(m[1]) >= 0) return;
              if (!lst(t.conditions).some(function (c) { return str(c.key).toLowerCase() === "sts:externalid"; })) out.push(finding(rule, "finding", "Account " + m[1] + " with no sts:ExternalId"));
            });
          });
        }
      });
      return out;
    }
    var SEV = { critical: 0, high: 1, medium: 2, low: 3, information: 4 };
    function worst(fs) { return fs.filter(function (f) { return f.level !== "information"; }).reduce(function (m, f) { return Math.min(m, own(SEV, f.severity) ? SEV[f.severity] : 4); }, 4); }

    // (5) Inventory: every role and user in an account (or the twin), with its ways to grant, its findings (rules
    // v1.1) and last use, riskiest first. Access keys show only their last 4 characters; no secret is read or returned.
    // account.roles: [{ name, arn, path, serviceLinked, lastUsed, boundary, statements (inline and customer-managed),
    // attached ([arn] or [{ arn }]), trust }]; opts: { now (ms), knownAccounts ([12 digits], for T4), account }.
    function inventory(account, opts) {
      account = account || {}; opts = opts || {};
      var rows = [];
      lst(account.roles).forEach(function (r) {
        if (!r || typeof r.name !== "string") return;
        var site = byRoleName[r.name], managed = !!r.serviceLinked || str(r.path).indexOf(SKIP.role_path || "/aws-service-role/") === 0;
        var paths = managed ? { paths: [] } : escalationPaths({ name: r.name, statements: lst(r.statements) });
        var fs = managed ? [] : rulesFor(r, Object.assign({}, opts, { roles: opts.roles || lst(account.roles).map(function (x) { return x && x.arn; }).filter(Boolean) }));
        rows.push({ name: cap(r.name), kind: "role", arn: cap(r.arn), lastUsed: r.lastUsed && r.lastUsed.when ? str(r.lastUsed.when) : null,
          keys: [], waysToGrant: paths.paths.length, grants: paths.paths.map(function (x) { return x.entry.id; }), site: !!site,
          role: site ? ref(site.id) : null, serviceLinked: managed, managedNote: managed ? str(SKIP.show_as || "AWS manages these") : null, findings: fs });
      });
      lst(account.users).forEach(function (u) {
        if (!u || typeof u.name !== "string") return;
        var paths = escalationPaths({ name: u.name, statements: lst(u.statements) });
        var keys = lst(u.keys).map(function (k) { return { last4: str(k && k.id).slice(-4), lastUsed: k && k.lastUsed ? str(k.lastUsed) : null }; });
        var lu = [u.lastUsed].concat(keys.map(function (k) { return k.lastUsed; })).filter(Boolean).map(str).sort().pop() || null;
        // Rules v1.1 cover roles only; users get their ways to grant and keys, no findings yet.
        rows.push({ name: cap(u.name), kind: "user", arn: cap(u.arn), lastUsed: lu, keys: keys, waysToGrant: paths.paths.length,
          grants: paths.paths.map(function (x) { return x.entry.id; }), site: false, role: null, serviceLinked: false, managedNote: null, findings: [] });
      });
      // Riskiest first: ways to grant, then the worst finding, then unused longest (never used in IAM's window before
      // any date), then name. Roles AWS manages go last.
      rows.sort(function (a, b) {
        if (a.serviceLinked !== b.serviceLinked) return a.serviceLinked ? 1 : -1;
        if (a.waysToGrant !== b.waysToGrant) return b.waysToGrant - a.waysToGrant;
        var wa = worst(a.findings), wb = worst(b.findings);
        if (wa !== wb) return wa - wb;
        if (a.lastUsed !== b.lastUsed) return a.lastUsed === null ? -1 : b.lastUsed === null ? 1 : a.lastUsed < b.lastUsed ? -1 : 1;
        return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
      });
      return rows;
    }
    function rules() { return rulesDoc ? rulesDoc.rules.map(function (x) { return { id: str(x.id), name: str(x.name), severity: str(x.severity), evidence: str(x.evidence), available: x.available !== false }; }) : []; }

    return { about: about, behaviours: behaviours, check: check, fromBehaviour: fromBehaviour, fromResource: fromResource,
      escalationPaths: escalationPaths, grantedVsUsed: grantedVsUsed, inventory: inventory, rules: rules, findings: function (r, o) { return rulesFor(r || {}, o || {}); }, sessionOf: sessionOf };
  }
  IamGraph.MARK = MARK;
  IamGraph.NOT_CHECKED = NOT_CHECKED;
  root.IamGraph = IamGraph;
})(typeof window !== "undefined" ? window : globalThis);
