// The ontology overview: headline numbers and the type graph. By ontology.aws.a@SovereignWebsite.dinis.
(function () {
  "use strict";
  var O = window.Ontology;
  O.load("twin-graph.json").then(function (g) {
    var trust = { verified: 0, claimed: 0, curated: 0 };
    g.nodes.forEach(function (n) { trust[n.trust] = (trust[n.trust] || 0) + 1; });
    var types = {}; g.nodes.forEach(function (n) { types[n.type] = 1; });
    var rels = {}; g.edges.forEach(function (e) { rels[e.rel] = 1; });
    var stats = document.getElementById("stats");
    [[g.nodes.length, "resources and things"], [g.edges.length, "connections"], [Object.keys(types).length, "kinds of thing"],
      [Object.keys(rels).length, "kinds of connection"], [trust.verified, "verified by AWS's own answers"]].forEach(function (s) {
      var d = O.el("div", { class: "stat" }); d.appendChild(O.el("b", {}, String(s[0]))); d.appendChild(O.el("span", {}, s[1])); stats.appendChild(d);
    });
    O.drawTypeGraph(document.getElementById("typegraph"), g);
  }).catch(function (e) { O.fail(document.getElementById("typegraph"), e); });
})();
