// The ontology overview (design 15): headline numbers, the altitude staircase, the trust marks and one walk.
// By ontology.aws.a@SovereignWebsite.dinis.
(function () {
  "use strict";
  var O = window.Ontology;
  var EXAMPLES = { A5: "urn:sws:business-function:visitor-reads-vault-files", A4: "arn:aws:iam::111122223333:role/sws-aws-platform-read",
    A3: "urn:sws:site:demo", A2: "arn:aws:cloudfront::111122223333:distribution/EDEMOTWIN00001",
    A1: "arn:aws:s3:::111122223333--demo-cloudfront-logs--eu-west-2/cloudfront/2026/11/20/09/demo-cloudfront-logs-1-2026-11-20-09-00-00-60d0b979-a047-e548-d287-b047f387d3e9.gz" };
  Promise.all([O.load("twin-graph.json"), O.load("walk.json")]).then(function (r) {
    var g = O.index(r[0]), walk = r[1];
    var trust = { verified: 0 }; g.nodes.forEach(function (n) { trust[n.trust] = (trust[n.trust] || 0) + 1; });
    var types = {}, rels = {}; g.nodes.forEach(function (n) { types[n.type] = 1; }); g.edges.forEach(function (e) { rels[e.rel] = 1; });
    var stats = document.getElementById("stats");
    [[g.nodes.length, "resources and things"], [g.edges.length, "connections"], [Object.keys(types).length, "kinds of thing"],
      [Object.keys(rels).length, "kinds of connection"], [trust.verified, "✓ confirmed by AWS's own answers"]].forEach(function (s) {
      var d = O.el("div", { class: "stat" }, null, stats); O.el("b", {}, String(s[0]), d); O.el("span", {}, s[1], d);
    });
    O.ladder(document.getElementById("ladder"), g, EXAMPLES, function (a) { return "/ontology/explore/#?alt=" + a; });
    O.legend(document.getElementById("legend"));
    var ol = document.getElementById("walk");
    walk.steps.forEach(function (s, i) {
      var n = g._byId[s.id]; if (!n) return;
      var li = O.el("li", { class: "step " + n.altitude }, null, ol);
      var a = O.el("a", { href: "/ontology/explore/#" + encodeURIComponent(s.id), title: n.id }, O.mid(O.name(n), 40), li);
      O.el("span", { class: "alt" }, " " + n.altitude + " " + O.kind(n.type), li);
      var from = s.via || (i ? walk.steps[i - 1].id : null), e = from && g.edges.filter(function (x) { return (x.from === from && x.to === s.id) || (x.to === from && x.from === s.id); })[0];
      if (e) { li.appendChild(document.createTextNode(" ")); O.mark(e.trust, li); }
      O.el("p", {}, s.says, li);
    });
  }).catch(function (e) { O.fail(document.getElementById("ladder"), e); });
})();
