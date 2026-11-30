// AWS behaviour policies, CloudTrail's part (brief 2026-11-30, part 3): tie each event to the role session and the
// plan step that made it, and compare what each role is granted with what it used. Reference implementation by
// cloudtrail.aws.a, kept in docs/ until a code path is agreed. No network, no DOM. Reads the reader's events
// (ct-reader.js), iam.aws.a's role catalogue and docs/cloudtrail/behaviour/action-events.json.
(function (root) {
  "use strict";
  // Session names: the site names a change session plan-<plan id>, and (proposed here) a step's session
  // plan-<plan id>-s<step>. STS allows 2 to 64 of [A-Za-z0-9_+=,.@-]. The token holder picks the name, so it is
  // bookkeeping, not proof (P-IAM-003): the proof that a call came from a session is its accessKeyId.
  var PLAN = /^plan-([A-Za-z0-9]{1,40})(?:-s([0-9]{1,3}))?$/;

  // The session an event ran in: { role, name, plan, step, accessKeyId } or null when it was not an assumed role.
  function sessionOf(e) {
    var u = (e.raw && e.raw.userIdentity) || {};
    if (u.type !== "AssumedRole") return null;
    var m = /^arn:aws:sts::\d{12}:assumed-role\/([^/]+)\/(.+)$/.exec(u.arn || "");
    var role = (u.sessionContext && u.sessionContext.sessionIssuer && u.sessionContext.sessionIssuer.userName) || (m && m[1]) || null;
    var name = m ? m[2] : null, p = name ? PLAN.exec(name) : null;
    return { role: role, name: name, plan: p ? p[1] : null, step: p && p[2] ? Number(p[2]) : null, accessKeyId: u.accessKeyId || null };
  }
  // A session's start: the AssumeRoleWithWebIdentity event that made the credentials, if the read holds it.
  function sessionStart(e) {
    if (e.service !== "sts" || !/^AssumeRole/.test(e.action || "")) return null;
    var p = (e.raw && e.raw.requestParameters) || {}, r = (e.raw && e.raw.responseElements) || {};
    var role = typeof p.roleArn === "string" ? p.roleArn.split("/").pop() : null, name = p.roleSessionName || null, m = name ? PLAN.exec(name) : null;
    return { role: role, name: name, plan: m ? m[1] : null, step: m && m[2] ? Number(m[2]) : null,
      accessKeyId: (r.credentials && r.credentials.accessKeyId) || null, failed: !!e.failed, time: e.time };
  }

  // Groups events by plan and step: { "<plan>": { steps: { "<step or ''>": [events] }, roles: [names] } }.
  function byPlan(events) {
    var out = Object.create(null);
    events.forEach(function (e) {
      var s = sessionOf(e) || sessionStart(e);
      if (!s || !s.plan) return;
      var p = out[s.plan] || (out[s.plan] = { steps: Object.create(null), roles: [] });
      var k = s.step === null ? "" : String(s.step);
      (p.steps[k] = p.steps[k] || []).push(e);
      if (s.role && p.roles.indexOf(s.role) < 0) p.roles.push(s.role);
    });
    return out;
  }

  function actionsOf(role) {
    var a = {};
    (role.actions || []).forEach(function (x) { a[x.split(" (")[0]] = 1; });
    (role.statements || []).forEach(function (st) { [].concat(st.Action || []).forEach(function (x) { a[x.split(" (")[0]] = 1; }); });
    return Object.keys(a).sort();
  }
  function eventSource(e) { return (e.raw && e.raw.eventSource) || null; }
  // Names are compared without case (AWS's own Cost Explorer example writes GetCostandUsage) and without Lambda's
  // version suffix (GetFunctionConfiguration20150331v2), as boto3.aws.a advises (note 23).
  function bare(n) { return String(n || "").replace(/20[0-9]{6}(v[0-9]+)?$/, "").toLowerCase(); }

  // Granted against used, per role. map is action-events.json; opts.dataEvents: true only when the trail read had
  // data event selectors for the resources in question. Each action gets one status:
  //   used     a successful event of this action by this role (refused attempts are counted apart);
  //   unused   none, and the action is a management event, so absence over the window is evidence;
  //   unknown  none, and the action is a data event that this trail did not record, or its event is unsure;
  //   inferred a permission with no event of its own (iam:PassRole), judged from the events that pass a role.
  function grantedVsUsed(catalogue, map, events, opts) {
    opts = opts || {};
    return catalogue.roles.filter(function (r) { return r.role_name; }).map(function (r) {
      var mine = events.filter(function (e) { var s = sessionOf(e); return s && s.role === r.role_name; });
      var rows = actionsOf(r).map(function (a) {
        var m = map.actions[a] || null, row = { action: a, kind: m ? m.kind : "unmapped", used: 0, refused: 0 };
        if (!m) { row.status = "unknown"; row.why = "not in the mapping"; return row; }
        if (m.kind === "not-an-event") {
          var passes = mine.filter(function (e) { var p = (e.raw && e.raw.requestParameters) || {}; return e.service === "cloudformation" && typeof (p.roleARN || p.roleArn) === "string"; });
          row.used = passes.filter(function (e) { return !e.failed; }).length; row.refused = passes.length - row.used;
          row.status = row.used ? "used" : "inferred"; row.why = row.used ? "passed a role in a CloudFormation call" : "no call passed a role; " + (m.note || "");
          return row;
        }
        var names = m.eventNames.map(bare);
        mine.forEach(function (e) {
          if (eventSource(e) === m.eventSource && names.indexOf(bare(e.action)) >= 0) { if (e.failed) row.refused++; else row.used++; }
        });
        // m.unsure: the event's name, source or logging is not confirmed, so its absence is no evidence.
        var unsure = !!m.unsure || (m.kind === "data" && !opts.dataEvents);
        row.status = row.used ? "used" : unsure ? "unknown" : "unused";
        if (row.status === "unknown") row.why = m.kind === "data" ? "a data event; this trail did not record data events" : m.unsure;
        return row;
      });
      return { role: r.id, role_name: r.role_name, risk: r.risk, sessions: mine.length, actions: rows,
        unused: rows.filter(function (x) { return x.status === "unused"; }).map(function (x) { return x.action; }) };
    });
  }

  root.CloudTrailUsage = { sessionOf: sessionOf, sessionStart: sessionStart, byPlan: byPlan, grantedVsUsed: grantedVsUsed, PLAN: PLAN };
})(typeof window !== "undefined" ? window : globalThis);
