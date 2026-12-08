// Plans: pure functions that turn what AWS holds now into what it will hold after the change.
// No network here, so the same code is tested in CI and run in the page.
(function (root) {
  "use strict";

  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function asList(v) { return v === undefined ? [] : Array.isArray(v) ? v : [v]; }

  // iam.add_oidc_subjects: add subjects to the one statement whose condition lists plan.condition_key.
  // Refuses if there is not exactly one such statement. Changes nothing else.
  function addOidcSubjects(policy, plan) {
    var after = clone(policy);
    var found = [];
    asList(after.Statement).forEach(function (st) {
      Object.keys(st.Condition || {}).forEach(function (op) {
        if (Object.prototype.hasOwnProperty.call(st.Condition[op], plan.condition_key)) found.push({ st: st, op: op });
      });
    });
    if (found.length !== 1) throw new Error("expected one condition on " + plan.condition_key + ", found " + found.length);
    var f = found[0];
    if (!/^(ForAnyValue:)?String(Equals|Like)$/.test(f.op)) throw new Error("unexpected condition operator " + f.op);
    var subs = asList(f.st.Condition[f.op][plan.condition_key]);
    var added = plan.add.filter(function (s) { return subs.indexOf(s) < 0; });
    if (!added.length) return { after: after, added: [], unchanged: true };
    // A single value under a plain StringEquals becomes a list: IAM treats a list as "any of".
    f.st.Condition[f.op][plan.condition_key] = plan.add.filter(function (s) { return added.indexOf(s) >= 0; }).concat(subs);
    return { after: after, added: added, unchanged: false };
  }

  // iam.remove_oidc_subjects: remove subjects from that same statement. Refuses to remove the last one,
  // and changes nothing else.
  function removeOidcSubjects(policy, plan) {
    var after = clone(policy), found = [];
    asList(after.Statement).forEach(function (st) {
      Object.keys(st.Condition || {}).forEach(function (op) {
        if (Object.prototype.hasOwnProperty.call(st.Condition[op], plan.condition_key)) found.push({ st: st, op: op });
      });
    });
    if (found.length !== 1) throw new Error("expected one condition on " + plan.condition_key + ", found " + found.length);
    var f = found[0], subs = asList(f.st.Condition[f.op][plan.condition_key]);
    var removed = subs.filter(function (s) { return plan.remove.indexOf(s) >= 0; });
    if (!removed.length) return { after: after, removed: [], unchanged: true };
    var kept = subs.filter(function (s) { return plan.remove.indexOf(s) < 0; });
    if (!kept.length) throw new Error("refused: that would leave the role trusting no subject at all");
    // Kept as a list even when one is left (IAM reads a list of one the same way), so the diff shows only the removal.
    f.st.Condition[f.op][plan.condition_key] = Array.isArray(f.st.Condition[f.op][plan.condition_key]) ? kept : kept[0];
    return { after: after, removed: removed, unchanged: false };
  }

  function apply(policy, plan) {
    if (plan.action === "iam.add_oidc_subjects") return addOidcSubjects(policy, plan);
    if (plan.action === "iam.remove_oidc_subjects") return removeOidcSubjects(policy, plan);
    throw new Error("unknown plan action " + plan.action);
  }

  // Same content, whatever the order of object keys (IAM does not keep it); arrays keep their order.
  // IAM stores a list of one as the bare value (["a"] reads back as "a"), so for policies the two are the same.
  function canonical(x) {
    if (Array.isArray(x)) return x.length === 1 ? canonical(x[0]) : "[" + x.map(canonical).join(",") + "]";
    if (x && typeof x === "object") return "{" + Object.keys(x).sort().map(function (k) { return JSON.stringify(k) + ":" + canonical(x[k]); }).join(",") + "}";
    return JSON.stringify(x);
  }
  function same(a, b) { return canonical(a) === canonical(b); }

  // Line diff (longest common subsequence): [{ op: " " | "-" | "+", line }].
  // norm(line), if given, decides which lines count as the same (the after line is shown).
  function lineDiff(a, b, norm) {
    var x = a.replace(/\r/g, "").split("\n"), y = b.replace(/\r/g, "").split("\n"), n = x.length, m = y.length, i, j;
    var nx = norm ? x.map(norm) : x, ny = norm ? y.map(norm) : y;
    var L = []; for (i = 0; i <= n; i++) { L.push(new Array(m + 1).fill(0)); }
    for (i = n - 1; i >= 0; i--) for (j = m - 1; j >= 0; j--) L[i][j] = nx[i] === ny[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    var out = []; i = 0; j = 0;
    while (i < n && j < m) {
      if (nx[i] === ny[j]) { out.push({ op: " ", line: y[j] }); i++; j++; }
      else if (L[i + 1][j] >= L[i][j + 1]) { out.push({ op: "-", line: x[i] }); i++; }
      else { out.push({ op: "+", line: y[j] }); j++; }
    }
    for (; i < n; i++) out.push({ op: "-", line: x[i] });
    for (; j < m; j++) out.push({ op: "+", line: y[j] });
    return out;
  }

  // The CORS rule that lets this site list and open a bucket's objects, as a Cloud Control JSON patch.
  // Adds one rule (Id sws-aws-platform) and keeps every rule already there; nothing if it is already present.
  var CORS_ID = "sws-aws-platform";
  function corsRule(origin) {
    return { Id: CORS_ID, AllowedOrigins: [origin], AllowedMethods: ["GET", "HEAD"], AllowedHeaders: ["*"],
      ExposedHeaders: ["ETag", "Content-Type", "Content-Length", "Last-Modified"], MaxAge: 3000 };
  }
  function corsPlan(props, origin) {
    var before = (props && props.CorsConfiguration) || null;
    var rules = (before && before.CorsRules) || [];
    if (rules.some(function (r) { return r.Id === CORS_ID && (r.AllowedOrigins || []).indexOf(origin) >= 0; }))
      return { unchanged: true, before: before, after: before, patch: [] };
    var rule = corsRule(origin);
    var after = { CorsRules: rules.concat([rule]) };
    var patch = before && before.CorsRules ? [{ op: "add", path: "/CorsConfiguration/CorsRules/-", value: rule }]
      : [{ op: "add", path: "/CorsConfiguration", value: { CorsRules: [rule] } }];
    return { unchanged: false, before: before, after: after, patch: patch };
  }

  // Two templates are the same if they differ only in parameter Default lines (the download fills those in).
  function sameTemplate(a, b) {
    function norm(t) { return t.replace(/\r/g, "").split("\n").filter(function (l) { return !/^    Default: /.test(l); }).join("\n").trim(); }
    return norm(a) === norm(b);
  }

  // The narrower change-set refusal (security.aws.a, controls for option A, 2b.3): until template v3.1 is in, the
  // page never executes a change set on sws-aws-platform that changes either v2.2 role's policies, trust, managed
  // policies or boundary, or that carries a Transform or a custom resource. Fails closed: a change to any other IAM
  // resource (a policy could name the roles from outside them), a role added, removed or replaced, or a role
  // modification AWS did not detail, is refused too. changes: [{ action, logicalId, physicalId, type, replacement,
  // details: [{ attribute, name }] }] from DescribeChangeSet. Returns the reasons; none means it may be offered.
  var V22_ROLES = { "sws-aws-platform-read": 1, "sws-aws-platform-change": 1, PlatformRead: 1, PlatformChange: 1 };
  var GUARDED = { Policies: 1, AssumeRolePolicyDocument: 1, ManagedPolicyArns: 1, PermissionsBoundary: 1 };
  // Reviewed exceptions (Dinis Cruz, 8 Dec 2026 ~03:25 UTC, in cl-2.aws.dev's session: change the page's guard so the
  // Licence to Execute role is made from the site: "we need to be able to also make some of these changes for now on
  // that main account. You don't want to be logging into the console"). Pinned by the SHA-256 of the exact template
  // (normalised as sameTemplate does); for any other template nothing changes. Each allows only the listed IAM
  // changes; every other rule above and below still applies, and anything not listed is refused as before.
  // Reviewed: template v2.3a/v2.3b by cl-2.aws.iam gen 2 and cl-2.security gen 7 (Site__Agent__Security 866e1c4).
  var REVIEWED = {
    // v2.3a: the change role may create and delete exactly role/sws-aws-platform-read-s3-list, via CloudFormation.
    "e2f384e2965740f520dc7a557371b1df1a2a4254c3755bdc50a56eb263484058": [{ logicalId: "PlatformChange", action: "Modify", props: ["Policies"] }],
    // v2.3b: v2.3a plus the role itself (s3:ListAllMyBuckets only; trust: this site's client and the owner's sub).
    "3b626df0d3426cc54d2b64bf70194b32f2fe8b648168d6d46a4723ea35e8f58f": [{ logicalId: "PlatformChange", action: "Modify", props: ["Policies"] },
      { logicalId: "PlatformReadS3List", action: "Add", type: "AWS::IAM::Role" }]
  };
  function allowedByReview(c, allow) {
    return (allow || []).some(function (a) {
      if (c.logicalId !== a.logicalId || c.action !== a.action) return false;
      if (a.type && c.type !== a.type) return false;
      if (a.action === "Add") return true;
      if (c.replacement && c.replacement !== "False") return false;
      var d = c.details || [];
      return d.length > 0 && d.every(function (x) { return x.attribute === "Properties" && a.props.indexOf(x.name) >= 0; });
    });
  }
  // SHA-256 (hex) of a template's exact text (line endings normalised only). Default lines are NOT dropped here
  // (cl-2.aws.iam gen 2: a Default could otherwise change the new role's trust under a matching hash).
  function templateHash(t) {
    var n = String(t || "").replace(/\r/g, "");
    return globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(n)).then(function (b) {
      return Array.prototype.map.call(new Uint8Array(b), function (x) { return x.toString(16).padStart(2, "0"); }).join("");
    });
  }
  // The parameters a template declares (top-level Parameters block, two-space keys).
  function templateParameters(t) {
    var m = String(t || "").replace(/\r/g, "").match(/\nParameters:\n((?:  .*\n|\n)*)/);
    return m ? (m[1].match(/^  ([A-Za-z0-9]+):/gm) || []).map(function (x) { return x.trim().replace(/:$/, ""); }) : [];
  }
  // previousKeys: the parameters the change set sends as UsePreviousValue. A reviewed exception holds only when every
  // parameter the template declares is among them, so the trust (GoogleClientId, GoogleSub) stays the live stack's.
  function refuseChangeSet(template, changes, hash, previousKeys) {
    var why = [], t = String(template || ""), allow = hash && Object.prototype.hasOwnProperty.call(REVIEWED, hash) ? REVIEWED[hash] : null;
    if (allow && !templateParameters(t).every(function (k) { return (previousKeys || []).indexOf(k) >= 0; })) allow = null;
    if (/^Transform\s*:/m.test(t) || /"Transform"\s*:/.test(t)) why.push("the template has a Transform (a macro rewrites it before AWS runs it)");
    if (/AWS::CloudFormation::(CustomResource|Macro)|Custom::|AWS::Serverless::/.test(t)) why.push("the template has a custom resource or macro");
    (changes || []).forEach(function (c) {
      var type = String(c.type || ""), name = c.logicalId + " (" + type + ")";
      if (/^Custom::|^AWS::CloudFormation::(CustomResource|Macro)$/.test(type)) { why.push(name + " is a custom resource"); return; }
      if (!/^AWS::IAM::/.test(type)) return;
      if (allow && allowedByReview(c, allow)) return;
      var platform = type === "AWS::IAM::Role" && (V22_ROLES[c.logicalId] || V22_ROLES[c.physicalId]);
      if (!platform) { why.push(name + ": " + (c.action || "a change") + " to an IAM resource"); return; }
      if (c.action !== "Modify") { why.push(name + ": " + (c.action || "an unknown action") + " of a platform role"); return; }
      if (c.replacement && c.replacement !== "False") { why.push(name + ": replaced (replacement " + c.replacement + ")"); return; }
      var d = c.details || [];
      if (!d.length) { why.push(name + ": AWS did not say what changes"); return; }
      d.forEach(function (x) {
        if (x.attribute === "Properties" && (!x.name || GUARDED[x.name])) why.push(name + ": changes " + (x.name || "an unnamed property"));
      });
    });
    return why;
  }

  root.Plans = { apply: apply, same: same, lineDiff: lineDiff, corsPlan: corsPlan, sameTemplate: sameTemplate, refuseChangeSet: refuseChangeSet, templateHash: templateHash, templateParameters: templateParameters, REVIEWED: REVIEWED };
})(typeof window !== "undefined" ? window : globalThis);
