// The schema page (design 15): the lists first (types by altitude, relations read both ways), then the type graph
// one pair of altitude bands at a time, then the evidence levels. All generated from the JSON, never typed.
// By ontology.aws.a@SovereignWebsite.dinis.
(function () {
  "use strict";
  var O = window.Ontology;
  function table(parent, head, rows, codeCol) {
    var wrap = O.el("div", { class: "tablewrap" }, null, parent), t = O.el("table", {}, null, wrap);
    var tr = O.el("tr", {}, null, O.el("thead", {}, null, t));
    head.forEach(function (h) { O.el("th", { scope: "col" }, h, tr); });
    var tb = O.el("tbody", {}, null, t);
    rows.forEach(function (r) {
      var row = O.el("tr", {}, null, tb);
      r.forEach(function (c, i) { var td = O.el("td", {}, null, row); if (i === (codeCol || 0)) O.el("code", {}, c, td); else td.textContent = c; });
    });
  }
  Promise.all([O.load("twin-graph.json"), O.load("twin-graph.schema.json"), O.load("relation-readings.json"), O.load("type-labels.json")]).then(function (r) {
    var g = O.index(r[0]), defs = r[1].$defs || {}, words = r[2], labels = r[3];
    var types = (defs.node_type || {}).enum || [], rels = (defs.relation || {}).enum || Object.keys(words.read), ev = (defs.evidence || {}).enum || Object.keys(words.how);
    var seenT = {}, altOf = {}, seenR = {};
    g.nodes.forEach(function (n) { seenT[n.type] = (seenT[n.type] || 0) + 1; altOf[n.type] = n.altitude; });
    g.edges.forEach(function (e) { seenR[e.rel] = (seenR[e.rel] || 0) + 1; });
    var plain = {};
    Object.keys(labels.types).forEach(function (cfn) { var l = labels.types[cfn]; (plain[l.node_type] = plain[l.node_type] || []).push(l.short + " (" + l.aws + ")"); });
    var byAlt = {}; types.forEach(function (t) { var a = altOf[t] || "not in the twin yet"; (byAlt[a] = byAlt[a] || []).push(t); });
    var tbox = document.getElementById("types");
    O.ALT.slice().reverse().concat(["not in the twin yet"]).forEach(function (a) {
      if (!byAlt[a]) return;
      O.el("h3", {}, O.ALT_NAME[a] || a, tbox);
      table(tbox, ["type", "in plain words", "in the twin"], byAlt[a].sort().map(function (t) { return [t, (plain[t] || []).join("; ") || O.kind(t), String(seenT[t] || 0)]; }));
    });
    table(document.getElementById("relations"), ["relation", "read from its start", "read from its end", "in the twin"],
      rels.map(function (k) { var w = words.read[k] || ["", ""]; return [k, w[0], w[1], String(seenR[k] || 0)]; }));
    var trustOf = { api: "verified", template: "verified", content: "claimed", naming: "claimed", comment: "claimed", curated: "curated" };
    table(document.getElementById("evidence"), ["evidence", "what it means", "trust"], ev.map(function (k) { return [k, words.how[k] || "", O.MARK[trustOf[k]] || ""]; }));
    var pairs = document.getElementById("pairs"), box = document.getElementById("typegraph"), cap = document.getElementById("paircap");
    var uppers = ["A5", "A4", "A3", "A2"].filter(function (a) { return g.nodes.some(function (n) { return n.altitude === a; }); });
    function show(a) {
      O.bandPair(box, g, a, words);
      cap.textContent = O.ALT_NAME[a] + " and " + O.ALT_NAME[O.ALT[O.ALT.indexOf(a) - 1]] + ": hover a line for its relation and count.";
      pairs.querySelectorAll("button").forEach(function (b) { b.setAttribute("aria-pressed", String(b.value === a)); });
    }
    uppers.forEach(function (a) {
      var b = O.el("button", { type: "button", value: a, "aria-pressed": "false" }, a + " and " + O.ALT[O.ALT.indexOf(a) - 1], pairs);
      b.addEventListener("click", function () { show(a); });
    });
    show("A3");
  }).catch(function (e) { O.fail(document.getElementById("types"), e); });
})();
