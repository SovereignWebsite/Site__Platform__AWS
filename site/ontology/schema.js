// The schema page: the type graph, every relation read both ways, every type with its plain words, and the
// evidence levels, all from the generated files. By ontology.aws.a@SovereignWebsite.dinis.
(function () {
  "use strict";
  var O = window.Ontology;
  function table(head, rows) {
    var wrap = O.el("div", { class: "tablewrap" }), t = O.el("table"), tr = O.el("tr");
    head.forEach(function (h) { tr.appendChild(O.el("th", { scope: "col" }, h)); });
    var th = O.el("thead"); th.appendChild(tr); t.appendChild(th);
    var tb = O.el("tbody");
    rows.forEach(function (r) {
      var row = O.el("tr");
      r.forEach(function (c, i) { var td = O.el("td"); if (i === 0) td.appendChild(O.el("code", {}, c)); else td.textContent = c; row.appendChild(td); });
      tb.appendChild(row);
    });
    t.appendChild(tb); wrap.appendChild(t); return wrap;
  }
  Promise.all([O.load("twin-graph.json"), O.load("twin-graph.schema.json"), O.load("relation-readings.json"), O.load("type-labels.json")]).then(function (r) {
    var g = r[0], schema = r[1], words = r[2], labels = r[3];
    O.drawTypeGraph(document.getElementById("typegraph"), g);
    var defs = schema.$defs || {};
    var types = (defs.node_type || {}).enum || [];
    var rels = (defs.relation || {}).enum || Object.keys(words.read);
    var seenT = {}, seenR = {};
    g.nodes.forEach(function (n) { seenT[n.type] = (seenT[n.type] || 0) + 1; });
    g.edges.forEach(function (e) { seenR[e.rel] = (seenR[e.rel] || 0) + 1; });
    document.getElementById("relations").appendChild(table(["relation", "read from its start", "read from its end", "in the twin"],
      rels.map(function (k) { var w = words.read[k] || ["", ""]; return [k, w[0], w[1], String(seenR[k] || 0)]; })));
    var byNode = {};
    Object.keys(labels.types).forEach(function (cfn) { var l = labels.types[cfn]; (byNode[l.node_type] = byNode[l.node_type] || []).push(l.aws + ": " + l.label); });
    document.getElementById("types").appendChild(table(["type", "in plain words", "in the twin"],
      types.map(function (t) { return [t, (byNode[t] || []).join("; ") || O.kind(t), String(seenT[t] || 0)]; })));
    var ev = (defs.evidence || {}).enum || Object.keys(words.how);
    var trust = { api: "verified", template: "verified", content: "claimed", naming: "claimed", comment: "claimed", curated: "curated" };
    document.getElementById("evidence").appendChild(table(["evidence", "what it means", "trust"],
      ev.map(function (k) { return [k, words.how[k] || "", trust[k] || ""]; })));
  }).catch(function (e) { O.fail(document.getElementById("typegraph"), e); });
})();
