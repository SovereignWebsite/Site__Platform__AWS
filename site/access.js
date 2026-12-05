// "Show only what I can use" (Dinis, 5 Dec 2026), and the Roles page. A menu, not access control: the page hides the
// sections whose roles the signed-in Google account is not listed for in data/access-map.json. AWS alone decides, each
// time a page asks STS for a role; this file never chooses a role, never calls AWS, and changes no role or page rule.
// The account's key and the roles it matched stay in this page's memory only, and are cleared at sign-out. Only the
// setting itself (on or off) is kept in this browser.
(function () {
  "use strict";
  var P = window.Platform, el = P.el, $ = function (id) { return document.getElementById(id); };
  var SETTING = "sws-aws-only-mine";
  // Which roles each section reads with (consoles.js, s3.js, app.js): a section is shown when the account has any of them.
  var SECTIONS = { dns: ["read-dns"], stacks: ["read-stacks"], s3: ["read-s3-list"], lambda: ["read-lambda"], cloudfront: ["read-cloudfront"],
    iam: ["read-iam"], costs: ["read-billing"], activity: ["read-activity"], models: ["read-models"] };
  // Which page uses each role, from this site's own code.
  var USED_ON = {
    "read-billing": "Costs; Accounts (reading an account); Feedback (costs by service)",
    "read-s3-list": "S3 (buckets and folders)", "read-s3-objects": "S3 (opening a file)", "s3-set-cors": "S3 (the plan that lets a bucket answer this site)",
    "read-lambda": "Lambda", "read-firehose": "Lambda (Firehose streams)", "read-logs": "Lambda (recent runs)",
    "read-cloudfront": "CloudFront", "read-dns": "DNS", "dns-edit-records": "DNS (record plans)", "dns-create-zone": "DNS (new zone plan)",
    "read-stacks": "Stacks; Feedback (stacks)", "read-iam": "Access and IAM", "read-activity": "Activity"
  };
  var STATUS = { v3: "In template v3.1", later: "Later", "v3.2": "Template v3.2 (not yet)" };
  var mem = { key: null, roles: null, entries: null }; // memory only

  // The key: the first 8 hex characters of SHA-256 of the Google subject (UTF-8). One small function, easy to swap.
  function mapKey(sub) {
    return crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(sub))).then(function (b) {
      return Array.prototype.map.call(new Uint8Array(b).slice(0, 4), function (x) { return (x < 16 ? "0" : "") + x.toString(16); }).join("");
    });
  }
  var loading = null;
  function valid(e) { return e && typeof e.key === "string" && /^[0-9a-f]{8}$/.test(e.key) && Array.isArray(e.roles); }
  function loadMap() {
    return loading || (loading = fetch("/data/access-map.json", { cache: "no-store", credentials: "omit" })
      .then(function (r) { return r.ok ? r.json() : { accounts: [] }; }).catch(function () { return { accounts: [] }; })
      .then(function (j) { mem.entries = (Array.isArray(j.accounts) ? j.accounts : []).filter(valid).map(function (e) { return { key: e.key, roles: e.roles.map(String) }; }); return mem.entries; }));
  }
  function on() { try { return localStorage.getItem(SETTING) === "1"; } catch (e) { return false; } }
  function each(sel, f) { Array.prototype.forEach.call(document.querySelectorAll(sel), f); }

  function identify() {
    var me = P.me();
    mem.key = null; mem.roles = null;
    if (!me || !me.sub) return apply();
    var sub = me.sub;
    Promise.all([mapKey(sub), loadMap()]).then(function (x) {
      var now = P.me(); if (!now || now.sub !== sub) return; // signed out or changed meanwhile
      mem.key = x[0];
      var e = x[1].filter(function (y) { return y.key === mem.key; })[0];
      mem.roles = e ? e.roles.slice() : null;
      apply();
    }).catch(function () { apply(); });
  }
  function apply() {
    var only = on() && !!mem.roles, hide = {};
    if (only) Object.keys(SECTIONS).forEach(function (v) { if (!SECTIONS[v].some(function (r) { return mem.roles.indexOf(r) >= 0; })) hide[v] = true; });
    each("#tabs [data-tab]", function (a) { a.hidden = !!hide[a.getAttribute("data-tab")]; });
    each("#home .home-card", function (a) { a.parentNode.hidden = !!hide[a.getAttribute("data-route")]; });
    each("#usecases li[data-uses]", function (li) { li.hidden = !!hide[li.getAttribute("data-uses")]; });
    var box = $("only-mine"); if (box) box.checked = on();
    if ($("map-key")) $("map-key").textContent = mem.key || "(shown once you are signed in)";
    if ($("map-note")) {
      $("map-note").hidden = !(on() && mem.key && !mem.roles && mem.entries);
      $("map-match").hidden = !(on() && mem.roles);
      $("map-match").textContent = mem.roles ? "Shown: the sections for " + mem.roles.length + " role" + (mem.roles.length === 1 ? "" : "s") + " the access map lists for this account." : "";
    }
    document.body.classList.toggle("only-mine", only);
  }
  var box = $("only-mine");
  if (box) box.onchange = function () { try { localStorage.setItem(SETTING, box.checked ? "1" : "0"); } catch (e) { /* this visit only */ } apply(); };
  window.addEventListener("sws-identity", identify);

  // ---- The Roles page: every role in the catalogue, and the access map ----
  function td(t) { return el("td", { text: t }); }
  function renderRoles() {
    var tb = $("roles-table"); if (!tb || !window.ROLES_CATALOGUE) return;
    tb.textContent = "";
    ROLES_CATALOGUE.roles.forEach(function (r) {
      var m = Roles.mark(r.id);
      tb.appendChild(el("tr", {}, [el("td", {}, [el("strong", { text: r.name }), el("br", {}), el("code", { text: r.id })]), td(r.plain || ""),
        el("td", {}, [el("span", { class: "role-mark role-" + m.level, text: "(" + m.mark + ") " + m.word })]),
        td(r.risk === "admin" ? "Admin page only" : STATUS[r.status] || r.status), td(USED_ON[r.id] || "Not used by this site's pages")]));
    });
    loadMap().then(function (entries) {
      var mt = $("map-table"); mt.textContent = "";
      $("map-empty").hidden = !!entries.length; $("map-wrap").hidden = !entries.length;
      entries.forEach(function (e) { mt.appendChild(el("tr", {}, [el("td", {}, [el("code", { text: e.key })]), td(e.roles.map(function (id) { return Roles.label(id); }).join(", "))])); });
    });
  }
  renderRoles();
  identify();
  window.AccessMap = { mapKey: mapKey, apply: apply };
})();
