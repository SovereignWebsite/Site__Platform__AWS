// Shared by the ontology pages: load the generated files, name things in plain words, draw SVG.
// By ontology.aws.a@SovereignWebsite.dinis. No libraries; the data is the twin's, public and synthetic.
(function () {
  "use strict";
  var DATA = "/ontology/data/";
  var cache = {};
  function load(name) {
    if (!cache[name]) cache[name] = fetch(DATA + name).then(function (r) {
      if (!r.ok) throw new Error(name + ": HTTP " + r.status);
      return r.json();
    });
    return cache[name];
  }
  var NS = "http://www.w3.org/2000/svg";
  function svg(tag, attrs, parent) {
    var el = document.createElementNS(NS, tag);
    for (var k in attrs) if (attrs[k] !== undefined) el.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(el);
    return el;
  }
  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    for (var k in attrs || {}) e.setAttribute(k, attrs[k]);
    if (text !== undefined) e.textContent = text;
    return e;
  }
  var ALT = ["A0", "A1", "A2", "A3", "A4", "A5"];
  var ALT_NAME = { A0: "A0 atoms", A1: "A1 cells", A2: "A2 resources", A3: "A3 systems", A4: "A4 who acts", A5: "A5 business" };
  var TRUST_ORDER = { verified: 0, claimed: 1, curated: 2 };
  function kind(t) { return t.replace(/_/g, " "); }
  // A short name for a node: an object's file name, a record's name and type, otherwise its label.
  function short(n) {
    if (n.type === "object") return n.label.split("/").pop();
    return n.label.length > 26 ? n.label.slice(0, 24) + "…" : n.label;
  }
  // The type graph: which kinds of node connect to which, by relation, with counts.
  function typeGraph(g) {
    var byId = {}, types = {}, links = {};
    g.nodes.forEach(function (n) { byId[n.id] = n; types[n.type] = types[n.type] || { type: n.type, alt: n.altitude, count: 0 }; types[n.type].count++; });
    g.edges.forEach(function (e) {
      var a = byId[e.from], b = byId[e.to]; if (!a || !b) return;
      var k = a.type + "|" + e.rel + "|" + b.type;
      links[k] = links[k] || { from: a.type, rel: e.rel, to: b.type, count: 0 };
      links[k].count++;
    });
    return { types: Object.keys(types).map(function (k) { return types[k]; }), links: Object.keys(links).map(function (k) { return links[k]; }) };
  }
  // Draws the type graph into box: one row per altitude, boxes per type, curved lines per relation.
  function drawTypeGraph(box, g) {
    var tg = typeGraph(g), W = 1100, rowH = 100, subH = 56, PER = 7, top = 10, pos = {}, y = top, labels = [];
    var rows = ALT.filter(function (a) { return tg.types.some(function (t) { return t.alt === a; }); }).reverse();
    rows.forEach(function (a) {
      var ts = tg.types.filter(function (t) { return t.alt === a; }).sort(function (p, q) { return p.type < q.type ? -1 : 1; });
      var subs = Math.ceil(ts.length / PER), h = rowH + (subs - 1) * subH;
      labels.push([a, y]);
      ts.forEach(function (t, j) {
        var r = Math.floor(j / PER), inRow = Math.min(PER, ts.length - r * PER), step = (W - 150) / inRow;
        pos[t.type] = { x: 140 + step * (j % PER) + step / 2, y: y + rowH / 2 + r * subH };
      });
      y += h;
    });
    var H = y + 10;
    var s = svg("svg", { viewBox: "0 0 " + W + " " + H, role: "img", "aria-labelledby": "tgtitle" });
    svg("title", { id: "tgtitle" }, s).textContent = "Kinds of node by altitude, and the relations seen between them";
    labels.forEach(function (l) { svg("text", { x: 10, y: l[1] + 18, class: "row-label" }, s).textContent = ALT_NAME[l[0]]; });
    var lg = svg("g", {}, s);
    var max = Math.max.apply(null, tg.links.map(function (l) { return l.count; }));
    tg.links.forEach(function (l) {
      var a = pos[l.from], b = pos[l.to]; if (!a || !b) return;
      var d = a === b ? "M" + (a.x - 20) + " " + (a.y - 14) + " C" + (a.x - 50) + " " + (a.y - 60) + " " + (a.x + 50) + " " + (a.y - 60) + " " + (a.x + 20) + " " + (a.y - 14)
        : "M" + a.x + " " + a.y + " Q" + ((a.x + b.x) / 2) + " " + ((a.y + b.y) / 2 - 30) + " " + b.x + " " + b.y;
      var p = svg("path", { d: d, class: "te", "stroke-width": (1 + 4 * l.count / max).toFixed(1) }, lg);
      svg("title", {}, p).textContent = kind(l.from) + " " + l.rel.replace(/_/g, " ") + " " + kind(l.to) + " (" + l.count + ")";
    });
    tg.types.forEach(function (t) {
      var p = pos[t.type], label = kind(t.type) + " · " + t.count, w = Math.max(70, label.length * 6.6 + 16);
      var gr = svg("g", { class: "t" }, s);
      svg("rect", { x: p.x - w / 2, y: p.y - 13, width: w, height: 26 }, gr);
      svg("text", { x: p.x, y: p.y + 4, "text-anchor": "middle" }, gr).textContent = label;
    });
    box.textContent = "";
    box.appendChild(s);
  }
  function fail(box, err) { box.textContent = "Could not load the graph: " + err.message; }
  window.Ontology = { load: load, svg: svg, el: el, ALT: ALT, ALT_NAME: ALT_NAME, TRUST_ORDER: TRUST_ORDER, kind: kind, short: short, typeGraph: typeGraph, drawTypeGraph: drawTypeGraph, fail: fail };
})();
