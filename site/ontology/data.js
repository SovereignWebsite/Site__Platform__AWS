// The data page: every generated file, what it holds, and its size. By ontology.aws.a@SovereignWebsite.dinis.
(function () {
  "use strict";
  var O = window.Ontology;
  var FILES = [
    ["twin-graph.json", "The graph of the twin's account, baseline demo pack: every node and edge, with evidence and trust."],
    ["twin-graph.attack.json", "The same account during a scan: the scanner's network appears as an actor."],
    ["twin-graph.surge.json", "The same account during a traffic surge on one vault."],
    ["twin-graph.schema.json", "The JSON Schema every graph is checked against before it is written."],
    ["relation-readings.json", "How each relation reads from either end, and how each kind of evidence is said."],
    ["type-labels.json", "Plain words for each AWS resource type, for people who do not know AWS."],
    ["walk.json", "One path through the baseline graph, from the business function down to the log line that proves it."]
  ];
  var box = document.getElementById("files"), ul = O.el("ul", { class: "plain" });
  box.appendChild(ul);
  FILES.forEach(function (f) {
    var li = O.el("li"), a = O.el("a", { href: "/ontology/data/" + f[0] }, f[0]);
    li.appendChild(a); li.appendChild(document.createTextNode(": " + f[1]));
    var meta = O.el("small"); li.appendChild(document.createTextNode(" ")); li.appendChild(meta);
    ul.appendChild(li);
    if (/^twin-graph(\.\w+)?\.json$/.test(f[0]) && f[0] !== "twin-graph.schema.json")
      O.load(f[0]).then(function (g) { meta.textContent = "(" + g.nodes.length + " nodes, " + g.edges.length + " edges)"; }).catch(function () {});
  });
})();
