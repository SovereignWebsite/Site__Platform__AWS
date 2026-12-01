// Roles: which AWS role each part of the page uses, for how long, under what session name and session policy.
// Template v3.1 (iam.aws.a, P-IAM-003) gives many small roles; template v2.2 has two (read, change). Callers ask
// for a catalogue id ("read-dns", "dns-edit-records"); this file says which role that is in each edition.
// The catalogue is bundled (roles-data.js), never fetched. The page keeps its own floors whatever the catalogue
// says (security.aws.a, design 12 section 1a): only look roles are ever sealed, and only look roles last past 900 s.
// Pure functions, no network, so the same code is tested in CI and run in the page.
(function (root) {
  "use strict";
  var CAT = (root.ROLES_CATALOGUE || { roles: [] }), BY = Object.create(null);
  CAT.roles.forEach(function (r) { BY[r.id] = r; });
  var LEGACY = { "sws-aws-platform-read": "look", "sws-aws-platform-change": "change" };
  var CEILING = { look: 3600, "look-sensitive": 900, change: 900, "change-wide": 900, admin: 900 };
  var MARK = { look: "L", "look-sensitive": "S", change: "C", "change-wide": "W", admin: "A" };
  var WORD = { look: "Look", "look-sensitive": "Look, sensitive", change: "Change", "change-wide": "Change, wide", admin: "Admin" };

  function get(id) { return BY[id] || null; }
  function risk(id) { return BY[id] ? BY[id].risk : LEGACY[id] || "admin"; }
  // A role this page may hold at all: a v3 everyday role. Admin roles live on the roles-admin page only; later
  // and v3.2 roles do not exist yet.
  function usable(id) { var r = BY[id]; return !!r && r.status === "v3" && r.risk !== "admin"; }
  // Seconds asked of STS: the catalogue's value, never more than the level's ceiling, never less than STS's 900.
  function duration(id) {
    var c = CEILING[risk(id)] || 900, r = BY[id], d = r && r.duration_seconds ? r.duration_seconds : c;
    return Math.max(900, Math.min(d, c));
  }
  // Kept in the sealed store across a reload: look roles only, and only when the catalogue says so.
  function storable(id) {
    if (LEGACY[id]) return LEGACY[id] === "look";
    var r = BY[id]; return !!r && r.risk === "look" && /^sealed/.test(String(r.stored || ""));
  }
  function isChange(id) { return /^change/.test(risk(id)); }
  // The role's name in an edition: "v3.1" (the catalogue's role_name) or "v2.2" (read for every look, change for
  // every change). Null where the edition has no such role.
  function roleName(id, edition) {
    if (LEGACY[id]) return edition === "v2.2" ? id : null;
    if (!usable(id)) return null;
    if (edition === "v2.2") return isChange(id) ? "sws-aws-platform-change" : "sws-aws-platform-read";
    return BY[id].role_name;
  }
  // Role session names: plan-<id>-s<step> for a plan's step (iam.aws.a's behaviours, cloudtrail.aws.a a472f4e);
  // sws-aws-platform for reads. STS allows 2 to 64 of [A-Za-z0-9_+=,.@-].
  var SESSION = /^[A-Za-z0-9_+=,.@-]{2,64}$/;
  function sessionName(plan, step) {
    if (plan === undefined || plan === null) return "sws-aws-platform";
    var n = "plan-" + plan + "-s" + (step || 1);
    if (!SESSION.test(n) || !/^[a-z0-9]+$/i.test(String(plan))) throw new Error("Not a plan id: " + plan);
    return n;
  }
  function newPlanId() {
    var b = new Uint8Array(3); (root.crypto || globalThis.crypto).getRandomValues(b);
    return Array.prototype.map.call(b, function (x) { return (x < 16 ? "0" : "") + x.toString(16); }).join("");
  }
  // A session policy from the catalogue's template, its <placeholders> filled from values. Every placeholder must be
  // given; values are plain names (no quotes, spaces or wildcards), so a value cannot widen the policy.
  var VALUE = /^[A-Za-z0-9._:\/-]{1,255}$/;
  function fill(s, values, used) {
    return s.replace(/<([a-z]+)>/g, function (m, k) {
      if (!Object.prototype.hasOwnProperty.call(values || {}, k)) throw new Error("The session policy needs " + k + ".");
      var v = String(values[k]);
      if (!VALUE.test(v)) throw new Error("Not a value a session policy may hold: " + k);
      used[k] = true; return v;
    });
  }
  function walk(x, f) { return Array.isArray(x) ? x.map(function (y) { return walk(y, f); }) : x && typeof x === "object" ? Object.keys(x).reduce(function (o, k) { o[k] = walk(x[k], f); return o; }, {}) : typeof x === "string" ? f(x) : x; }
  function policy(id, values) {
    var r = BY[id]; if (!r || !r.session_policy) return null;
    var used = {}; return JSON.stringify(walk(r.session_policy, function (s) { return fill(s, values, used); }));
  }
  function words(id, values) {
    var r = BY[id]; if (!r || !r.session_policy_words) return "";
    try { return fill(r.session_policy_words, values, {}); } catch (e) { return r.session_policy_words; }
  }
  // Page rule (iam.aws.a 8327ca5, conductor.aws.a 2g): no plan may create a zone for, or change a record of,
  // sovereignweb.site or any name under it. IAM cannot deny CreateHostedZone by name, so the page refuses.
  function protectedName(name) {
    var n = String(name || "").trim().toLowerCase().replace(/\.$/, "");
    return n === "sovereignweb.site" || /\.sovereignweb\.site$/.test(n);
  }
  function label(id) { var r = BY[id]; return r ? r.name : id === "sws-aws-platform-change" ? "Change (template v2.2)" : id === "sws-aws-platform-read" ? "Read (template v2.2)" : id; }
  function mark(id) { var k = risk(id); return { mark: MARK[k], word: WORD[k], level: k }; }

  root.Roles = { get: get, risk: risk, usable: usable, duration: duration, storable: storable, isChange: isChange, roleName: roleName,
    sessionName: sessionName, newPlanId: newPlanId, policy: policy, words: words, protectedName: protectedName, label: label, mark: mark,
    legacy: function (id) { return !!LEGACY[id]; }, ids: function () { return CAT.roles.map(function (r) { return r.id; }); } };
})(typeof window !== "undefined" ? window : globalThis);
