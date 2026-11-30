// CloudTrail alarm rules: run in the page over the reader's events (ct-reader.js), each rule written in words,
// each result carrying the events that fired it. Reference implementation by cloudtrail.aws.a, kept in docs/
// until a code path is agreed. Rules from the first note and security.aws.c's R-008 (c) and R-005.
(function (root) {
  "use strict";
  var PLATFORM = /^sws-aws-platform-/, DNS_ROLE = "sovereignwebsite-factory-dns", TRAIL_BUCKET = /^aws-cloudtrail-logs-/;
  var TEMPLATES_BUCKET = /^sws-vault-templates-\d{12}-[a-z0-9-]+$/; // cloudformation.aws.a, templates-bucket.yaml (Object Lock, COMPLIANCE)
  // Sets without a prototype, so an action named "constructor" or "__proto__" is not a member (R-021 a).
  function set(names) { var o = Object.create(null); names.forEach(function (n) { o[n] = 1; }); return o; }
  var IAM_CHANGES = set(["UpdateAssumeRolePolicy", "PutRolePolicy", "AttachRolePolicy", "DetachRolePolicy", "DeleteRolePolicy",
    "CreatePolicyVersion", "SetDefaultPolicyVersion", "UpdateRole", "PutRolePermissionsBoundary", "DeleteRolePermissionsBoundary",
    "CreateRole", "DeleteRole", "TagRole", "UntagRole"]);
  // Managed policy writes (P-IAM-004, iam.aws.a 3fe8095): in v1 the boundaries are sws-aws-platform-* managed policies.
  var POLICY_CHANGES = set(["CreatePolicy", "CreatePolicyVersion", "DeletePolicyVersion", "DeletePolicy", "SetDefaultPolicyVersion"]);
  // v1's one admin role (P-IAM-004): any IAM write it makes is high, whatever the target, so a mistake in IAM itself
  // (a role, policy, user, key or provider outside sws-aws-platform-*) is still seen.
  var ADMIN_ROLE = "sws-aws-platform-admin";
  var PLAN = /^plan-([A-Za-z0-9]{1,40})(?:-s([0-9]{1,3}))?$/;
  var STACK_CHANGES = set(["ExecuteChangeSet", "UpdateStack", "DeleteStack"]);
  var TRAIL_CHANGES = set(["StopLogging", "DeleteTrail", "UpdateTrail", "PutEventSelectors", "PutInsightSelectors"]);
  var TRAIL_BUCKET_CHANGES = set(["PutBucketPolicy", "DeleteBucketPolicy", "PutBucketLifecycle", "PutBucketLifecycleConfiguration", "DeleteBucketLifecycle", "DeleteBucket"]);

  var WRITES = set(["PutObject", "CopyObject", "CompleteMultipartUpload"]);
  function objectKey(e) { var p = (e.raw && e.raw.requestParameters) || {}; return typeof p.key === "string" ? p.key : ""; }
  function templatesObject(e) { return e.service === "s3" && names(e, "bucket").some(function (b) { return TEMPLATES_BUCKET.test(b); }); }
  function isPublisher(e, ctx) { var p = ctx.templatesPublisher; return !!p && (e.who.arn === p || e.who.name === p); } // the role's ARN or name
  function names(e, type) { return e.targets.filter(function (t) { return t.type === type; }).map(function (t) { return t.name; }); }
  function hub(n) { return n === "sws-aws-platform" || PLATFORM.test(n); }

  // The three protected things, whether the call succeeded or not; ctx.trailBuckets are the buckets trails write to.
  function hubRoles(e) {
    if (e.service !== "iam") return false;
    if (IAM_CHANGES[e.action] === 1 && names(e, "role").some(function (n) { return PLATFORM.test(n) || n === DNS_ROLE; })) return true;
    if (POLICY_CHANGES[e.action] === 1) {
      var p = (e.raw && e.raw.requestParameters) || {};
      if (typeof p.policyName === "string" && PLATFORM.test(p.policyName)) return true;
      if (names(e, "policy").some(function (n) { return PLATFORM.test(n); })) return true;
    }
    // security.aws.a: every iam: write by the admin, i.e. any action not starting with Get or List (CreateUser,
    // CreateAccessKey, CreateLoginProfile, AddUserToGroup, OIDC or SAML provider writes...), if a boundary mistake lets one through.
    return e.who.kind === "role" && e.who.name === ADMIN_ROLE && typeof e.action === "string" && !/^(Get|List)/.test(e.action);
  }
  function hubStack(e) { return e.service === "cloudformation" && STACK_CHANGES[e.action] === 1 && names(e, "stack").some(hub); }
  function trail(e, ctx) {
    if (e.service === "cloudtrail") return TRAIL_CHANGES[e.action] === 1;
    return e.service === "s3" && TRAIL_BUCKET_CHANGES[e.action] === 1 && names(e, "bucket").some(function (b) { return TRAIL_BUCKET.test(b) || ctx.trailBuckets[b] === 1; });
  }

  // A planned lockdown (P-IAM-003, iam.aws.a 842cb96): an AttachRolePolicy made in an approved plan step's session.
  // The session name alone is not proof (the token holder picks it), so the call's accessKeyId must be one that an
  // AssumeRoleWithWebIdentity in the same read issued for that step name and that role. ctx.stepKeys holds those.
  // Without that sign-in in the read, the call stays a high alarm (the safe side). DetachRolePolicy is never planned:
  // roles-narrow is attach-only, so a detach is always high. security.aws.a's two conditions (review of f6cdc98): the
  // caller must be roles-narrow itself, and the attached policy must be one of the lockdown packs by exact ARN, from
  // the catalogue or template (ctx.lockdownPacks), never from the event. The alarm is the layer that catches a mistake
  // in IAM: an approved step attaching AdministratorAccess because a boundary was widened stays high.
  var NARROW_ROLE = "sws-aws-platform-roles-narrow";
  function plannedLockdown(e, ctx) {
    if (e.service !== "iam" || e.action !== "AttachRolePolicy" || e.failed) return false;
    var u = (e.raw && e.raw.userIdentity) || {}, m = /^arn:aws:sts::\d{12}:assumed-role\/([^/]+)\/(.+)$/.exec(u.arn || "");
    if (u.type !== "AssumedRole" || !m || !u.accessKeyId || m[1] !== NARROW_ROLE) return false;
    var pa = e.raw.requestParameters && e.raw.requestParameters.policyArn;
    if (typeof pa !== "string" || ctx.lockdownPacks[pa] !== 1) return false;
    var k = ctx.stepKeys[m[2]];
    return !!k && k[u.accessKeyId] === m[1];
  }

  // The admin's sessions, oldest first: { key, start, end, events, changes }. A session is one temporary key; a call
  // with no key (should not happen for an assumed role) is its own session.
  function adminSessions(events) {
    var by = Object.create(null), order = [];
    events.forEach(function (e, i) {
      if (e.who.kind !== "role" || e.who.name !== ADMIN_ROLE) return;
      var u = (e.raw && e.raw.userIdentity) || {}, k = u.accessKeyId || ("event:" + i);
      if (!by[k]) { by[k] = { key: k, events: [] }; order.push(k); }
      by[k].events.push(e);
    });
    return order.map(function (k) {
      var s = by[k], times = s.events.map(function (e) { return e.time; });
      s.start = Math.min.apply(null, times); s.end = Math.max.apply(null, times);
      s.changes = s.events.filter(function (e) { return e.change && !e.failed; }).map(function (e) { return e.words; });
      return s;
    }).sort(function (a, b) { return a.start - b.start; });
  }

  var RULES = [
    { id: "iam-trust-or-permissions", level: "high",
      words: "Someone changed who may use, or what may be done by, the hub's roles or the DNS role.",
      match: function (e, ctx) { return !e.failed && hubRoles(e) && !plannedLockdown(e, ctx); } },
    { id: "planned-lockdown", level: "low",
      words: "A deny-only lockdown policy was attached to a role in an approved plan step, by that step's own sign-in.",
      match: function (e, ctx) { return hubRoles(e) && plannedLockdown(e, ctx); } },
    { id: "admin-session", level: "high",
      words: "The admin role was used. Every admin session is shown, with the plan step it named and what it changed.",
      // P-IAM-004 (security.aws.a's should-fix, via iam.aws.a): every call by sws-aws-platform-admin is high, reads
      // included. One alarm per session (its temporary key), so a plan's many calls are one alarm, not hundreds.
      // CloudFormation's own calls on the admin's behalf count too: they are the admin's session at work.
      group: function (events) { return adminSessions(events).map(function (s) { return s.events; }); } },
    { id: "hub-stack-change-applied", level: "high",
      words: "The hub's own stack was changed or deleted (R-008: a change set can rewrite the change role).",
      match: function (e) { return !e.failed && hubStack(e); } },
    { id: "trail-changed", level: "high",
      words: "CloudTrail itself, or the bucket it writes to, was stopped or changed, so later events may be missing.",
      match: function (e, ctx) { return !e.failed && trail(e, ctx); } },
    { id: "vault-templates-bucket", level: "high",
      words: "The Vault templates bucket: the account root changed its settings, or someone changed an object's retention or legal hold (refused attempts included).",
      // Root on any PutBucket*/DeleteBucket*, or PutObjectRetention/PutObjectLegalHold by anyone (cloudformation.aws.a at
      // security.aws.a's request). The object calls are S3 data events: the trail must log data events for this bucket.
      match: function (e) {
        if (e.service !== "s3" || !names(e, "bucket").some(function (b) { return TEMPLATES_BUCKET.test(b); })) return false;
        return (e.who.kind === "root" && /^(PutBucket|DeleteBucket)/.test(e.action || "")) || e.action === "PutObjectRetention" || e.action === "PutObjectLegalHold";
      } },
    { id: "vault-templates-write", level: "high",
      words: "Someone other than the publishing role wrote, or tried to write, an object in the Vault templates bucket.",
      // Any key, not only templates/: the bucket policy lets only the publisher write anywhere. Copy and multipart
      // completion are writes too. The publisher is opts.templatesPublisher (an ARN or role name; the stack takes it as
      // the PublisherRoleArn parameter), "sws-vault-templates-publisher" by default (security.aws.a).
      match: function (e, ctx) { return templatesObject(e) && WRITES[e.action] === 1 && !isPublisher(e, ctx); } },
    { id: "vault-templates-published", level: "low",
      words: "The publishing role published a template, so a new release is live.",
      match: function (e, ctx) { return templatesObject(e) && WRITES[e.action] === 1 && !e.failed && isPublisher(e, ctx) && /^templates\//.test(objectKey(e)); } },
    { id: "vault-templates-publisher-refused", level: "medium",
      words: "The publishing role was refused on the Vault templates bucket: an attempt to overwrite a published template, or to act outside its policy. A bad release, or a compromised pipeline.",
      // Any refused call by the publisher on this bucket (security.aws.a): PreconditionFailed on a write (writes are
      // create-only, If-None-Match: *), AccessDenied outside templates/, or any delete, retention, ACL or bucket call.
      match: function (e, ctx) { return templatesObject(e) && !!e.failed && isPublisher(e, ctx); } },
    { id: "refused-on-protected", level: "medium",
      words: "Someone tried, and was refused, to change the hub's roles, its stack, or CloudTrail.",
      match: function (e, ctx) { return e.failed && (hubRoles(e) || hubStack(e) || trail(e, ctx)); } },
    { id: "refused-burst", level: "medium",
      words: "One identity was refused five times or more within ten minutes.",
      group: function (events) {
        var out = [], by = Object.create(null);
        events.filter(function (e) { return e.failed; }).forEach(function (e) { var k = e.who.kind + ":" + e.who.name; (by[k] = by[k] || []).push(e); });
        Object.keys(by).forEach(function (k) {
          var list = by[k].slice().sort(function (a, b) { return a.time - b.time; });
          for (var i = 0, j = 0; j < list.length; j++) {
            while (list[j].time - list[i].time > 600e3) i++;
            if (j - i + 1 >= 5) {
              while (j + 1 < list.length && list[j + 1].time - list[i].time <= 600e3) j++; // the whole burst, not just the fifth
              out.push(list.slice(i, j + 1)); i = j + 1;
            }
          }
        });
        return out;
      } },
    { id: "new-network", level: "medium",
      words: "A change was made from a network (/24 or /48) not seen in any earlier event.",
      group: function (events) {
        var seen = Object.create(null), out = [];
        var first = true;
        events.slice().sort(function (a, b) { return a.time - b.time; }).forEach(function (e) {
          var ip = e.from.net;
          if (!ip) return; // a service acting, or no address
          if (!first && !seen[ip] && e.change && !e.failed) out.push([e]);
          if (!e.failed && e.change) { seen[ip] = 1; first = false; } // known only through an accepted change or sign-in, never a refusal or a read (security.aws.a)
        });
        return out;
      } }
  ];

  // The plan steps behind an alarm's events (P-IAM-003/004). Two ways, each labelled, never shown as proven:
  // - by "session name": the caller's session is plan-<id>-s<step>.
  // - by "change set": a call CloudFormation made (invokedBy cloudformation.amazonaws.com) with no plan in its own
  //   session is tied to the change sets a plan session executed in the hour before it (boto3.aws.a note 25: those
  //   are forward access sessions, and whether their records carry the caller's session name has no sample record
  //   yet, while ExecuteChangeSet is called by the plan session directly). Every plan with a change set executed in
  //   that hour is listed, so overlapping plans are not hidden behind one.
  var CHANGE_SET_WINDOW = 60 * 60 * 1000;
  function planOfSession(u) {
    var m = /^arn:aws:sts::\d{12}:assumed-role\/[^/]+\/(.+)$/.exec((u && u.arn) || ""), p = m ? PLAN.exec(m[1]) : null;
    return p ? { plan: p[1], step: p[2] ? Number(p[2]) : null } : null;
  }
  function changeSetsOf(events) {
    return events.filter(function (e) { return e.service === "cloudformation" && e.action === "ExecuteChangeSet" && !e.failed; })
      .map(function (e) { var s = planOfSession(e.raw && e.raw.userIdentity); return s && { time: e.time, plan: s.plan, step: s.step }; }).filter(Boolean);
  }
  function plansOf(g, ctx) {
    var out = [], seen = Object.create(null);
    function add(x) { var k = x.plan + "/" + x.step + "/" + x.cloudformation + "/" + x.by; if (!seen[k]) { seen[k] = 1; out.push(x); } }
    g.forEach(function (e) {
      var u = (e.raw && e.raw.userIdentity) || {}, cfn = u.invokedBy === "cloudformation.amazonaws.com", s = planOfSession(u);
      if (s) { add({ plan: s.plan, step: s.step, cloudformation: cfn, by: "session name" }); return; }
      if (!cfn) return;
      ctx.changeSets.forEach(function (c) { if (c.time <= e.time && e.time - c.time <= CHANGE_SET_WINDOW) add({ plan: c.plan, step: c.step, cloudformation: true, by: "change set" }); });
    });
    return out;
  }

  // Returns alarms, newest first: { rule, level, words, events, plans, time }. Levels: high, medium, low (a notice).
  // opts.templatesPublisher: the role allowed to publish Vault templates (ARN or role name).
  // opts.approvedSteps: session names of approved plan steps, plan-<id>-s<step>, from the site's own approval record
  // in page memory, never from the trail and never from a URL (security.aws.a).
  // opts.lockdownPacks: the exact ARNs of the deny-only lockdown packs, from the catalogue or template.
  function run(events, opts) {
    opts = opts || {};
    var alarms = [], ctx = { trailBuckets: Object.create(null), templatesPublisher: opts.templatesPublisher || "sws-vault-templates-publisher", stepKeys: Object.create(null),
      lockdownPacks: set((opts.lockdownPacks || []).filter(function (a) { return typeof a === "string"; })) };
    var approved = set((opts.approvedSteps || []).filter(function (n) { return /^plan-[A-Za-z0-9]{1,40}-s[0-9]{1,3}$/.test(n); }));
    events.forEach(function (e) {
      if (e.service !== "sts" || e.action !== "AssumeRoleWithWebIdentity" || e.failed) return;
      var p = (e.raw && e.raw.requestParameters) || {}, c = e.raw && e.raw.responseElements && e.raw.responseElements.credentials;
      if (approved[p.roleSessionName] !== 1 || typeof p.roleArn !== "string" || !c || typeof c.accessKeyId !== "string") return;
      (ctx.stepKeys[p.roleSessionName] = ctx.stepKeys[p.roleSessionName] || Object.create(null))[c.accessKeyId] = p.roleArn.split("/").pop();
    });
    ctx.changeSets = changeSetsOf(events);
    events.forEach(function (e) { var b = e.service === "cloudtrail" && e.raw && e.raw.requestParameters && e.raw.requestParameters.s3BucketName; if (typeof b === "string") ctx.trailBuckets[b] = 1; });
    RULES.forEach(function (r) {
      var groups = r.group ? r.group(events) : events.filter(function (e) { return r.match(e, ctx); }).map(function (e) { return [e]; });
      groups.forEach(function (g) { alarms.push({ rule: r.id, level: r.level, words: r.words, events: g, plans: plansOf(g, ctx), time: Math.max.apply(null, g.map(function (e) { return e.time; })) }); });
    });
    return alarms.sort(function (a, b) { return b.time - a.time; });
  }

  // For Home: the last admin session, { time, plans, changes, refused, calls } or null. plans come labelled as in alarms.
  function lastAdminSession(events, opts) {
    var all = adminSessions(events);
    if (!all.length) return null;
    var s = all[all.length - 1], ctx = { changeSets: changeSetsOf(events) };
    return { time: s.end, start: s.start, plans: plansOf(s.events, ctx), changes: s.changes,
      refused: s.events.filter(function (e) { return e.failed; }).length, calls: s.events.length };
  }

  root.CloudTrailAlarms = { run: run, lastAdminSession: lastAdminSession, rules: RULES.map(function (r) { return { id: r.id, level: r.level, words: r.words }; }) };
})(typeof window !== "undefined" ? window : globalThis);
