// The graph explorer: every node by altitude, coloured by trust; select one to see what it is connected to,
// read both ways (relation-readings.json) and ordered by trust, as docs/ontology/explain.mjs does.
// By ontology.aws.a@SovereignWebsite.dinis.
(function () {
  "use strict";
  var O = window.Ontology;
  var box = document.getElementById("graph"), panel = document.getElementById("panel"), list = document.getElementById("list");
  var pack = document.getElementById("pack"), find = document.getElementById("find"), filters = document.getElementById("filters");
  var state = { g: null, words: null, labels: null, sel: null, byId: {}, dom: {} };
  var PER_ROW = 9, W = 1200, SUB = 76;

  function layout(g) {
    var rows = O.ALT.filter(function (a) { return g.nodes.some(function (n) { return n.altitude === a; }); }).reverse();
    var y = 20, pos = {}, bands = [];
    rows.forEach(function (a) {
      var ns = g.nodes.filter(function (n) { return n.altitude === a; })
        .sort(function (p, q) { return p.type === q.type ? (p.label < q.label ? -1 : 1) : (p.type < q.type ? -1 : 1); });
      var subs = Math.ceil(ns.length / PER_ROW), top = y;
      ns.forEach(function (n, i) {
        var r = Math.floor(i / PER_ROW), inRow = Math.min(PER_ROW, ns.length - r * PER_ROW), c = i % PER_ROW;
        var step = (W - 150) / inRow;
        pos[n.id] = { x: 140 + step * c + step / 2 + (r % 2 ? step / 4 : 0), y: y + 42 + r * SUB, up: c % 2 === 1 };
      });
      y += 42 + subs * SUB + 10;
      bands.push({ a: a, top: top, bottom: y });
    });
    return { pos: pos, bands: bands, H: y + 10 };
  }

  function draw() {
    var g = state.g, L = layout(g);
    state.byId = {}; state.dom = { nodes: {}, edges: [] };
    g.nodes.forEach(function (n) { state.byId[n.id] = n; });
    var s = O.svg("svg", { viewBox: "0 0 " + W + " " + L.H, role: "group", "aria-label": "Resource graph: " + g.nodes.length + " nodes, " + g.edges.length + " connections" });
    L.bands.forEach(function (b, i) {
      if (i % 2) O.svg("rect", { x: 0, y: b.top, width: W, height: b.bottom - b.top, class: "band" }, s);
      O.svg("text", { x: 10, y: b.top + 18, class: "row-label" }, s).textContent = O.ALT_NAME[b.a];
    });
    var eg = O.svg("g", { "aria-hidden": "true" }, s);
    g.edges.forEach(function (e) {
      var a = L.pos[e.from], b = L.pos[e.to]; if (!a || !b) return;
      var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2 - Math.min(60, Math.abs(a.x - b.x) / 6);
      var p = O.svg("path", { d: "M" + a.x + " " + a.y + " Q" + mx + " " + my + " " + b.x + " " + b.y, class: "e" }, eg);
      state.dom.edges.push({ e: e, p: p });
    });
    var ng = O.svg("g", {}, s);
    g.nodes.forEach(function (n) {
      var p = L.pos[n.id];
      var gr = O.svg("g", { class: "n " + n.trust, tabindex: "0", role: "button", "aria-label": O.kind(n.type) + " " + n.label + ", " + n.trust }, ng);
      O.svg("circle", { cx: p.x, cy: p.y, r: 8 }, gr);
      O.svg("text", { x: p.x, y: p.up ? p.y - 14 : p.y + 23, "text-anchor": "middle" }, gr).textContent = O.short(n);
      O.svg("title", {}, gr).textContent = O.kind(n.type) + ": " + n.label + " (" + n.trust + ")";
      gr.addEventListener("click", function () { select(n.id); });
      gr.addEventListener("keydown", function (ev) { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); select(n.id); } });
      state.dom.nodes[n.id] = gr;
    });
    box.textContent = ""; box.appendChild(s);
    drawList(); apply();
  }

  function drawList() {
    list.textContent = "";
    var byType = {};
    state.g.nodes.forEach(function (n) { (byType[n.type] = byType[n.type] || []).push(n); });
    Object.keys(byType).sort().forEach(function (t) {
      var sec = O.el("section"); sec.appendChild(O.el("h3", {}, O.kind(t) + " (" + byType[t].length + ")"));
      byType[t].sort(function (p, q) { return p.label < q.label ? -1 : 1; }).forEach(function (n) {
        var b = O.el("button", { type: "button" }, O.short(n)); b.addEventListener("click", function () { select(n.id); box.scrollIntoView({ block: "nearest" }); }); sec.appendChild(b);
      });
      list.appendChild(sec);
    });
  }

  function shown() {
    var t = {}; filters.querySelectorAll("input[name=trust]").forEach(function (c) { if (c.checked) t[c.value] = 1; });
    return t;
  }
  function apply() {
    var t = shown(), q = find.value.trim().toLowerCase(), sel = state.sel;
    var near = {}; if (sel) { near[sel] = 1; state.g.edges.forEach(function (e) { if (e.from === sel) near[e.to] = 1; if (e.to === sel) near[e.from] = 1; }); }
    Object.keys(state.dom.nodes).forEach(function (id) {
      var n = state.byId[id], g = state.dom.nodes[id];
      var hit = t[n.trust] && (!q || (n.label + " " + n.type + " " + id).toLowerCase().indexOf(q) >= 0) && (!sel || near[id]);
      g.classList.toggle("dim", !hit); g.classList.toggle("sel", id === sel);
    });
    state.dom.edges.forEach(function (x) {
      var on = sel && (x.e.from === sel || x.e.to === sel);
      x.p.classList.toggle("hi", !!on);
      x.p.classList.toggle("dim", !t[x.e.trust] || (sel && !on));
    });
  }

  function select(id) {
    state.sel = state.sel === id ? null : id; apply(); writeHash();
    if (!state.sel) { panel.textContent = ""; panel.appendChild(O.el("p", {}, "Select a resource in the graph or the list.")); return; }
    var n = state.byId[id], words = state.words, how = words.how;
    panel.textContent = "";
    panel.appendChild(O.el("h3", {}, n.label));
    var lab = state.labels && n.cfn_type && state.labels.types[n.cfn_type];
    panel.appendChild(O.el("div", { class: "kind" }, O.kind(n.type) + " · " + n.altitude + " · " + n.trust + (lab ? " · " + lab.label : "")));
    panel.appendChild(O.el("div", { class: "id" }, n.id));
    var lines = [];
    state.g.edges.forEach(function (e) {
      if (e.from !== id && e.to !== id) return;
      var fwd = e.from === id, other = state.byId[fwd ? e.to : e.from]; if (!other) return;
      var r = words.read[e.rel] || [e.rel, e.rel];
      lines.push({ e: e, other: other, words: r[fwd ? 0 : 1] });
    });
    lines.sort(function (a, b) { return (O.TRUST_ORDER[a.e.trust] - O.TRUST_ORDER[b.e.trust]) || (a.words < b.words ? -1 : 1); });
    ["verified", "claimed", "curated"].forEach(function (tr) {
      var ls = lines.filter(function (l) { return l.e.trust === tr; }); if (!ls.length) return;
      panel.appendChild(O.el("h4", {}, tr + " (" + ls.length + ")"));
      var ul = O.el("ul");
      ls.forEach(function (l) {
        var li = O.el("li"); li.appendChild(document.createTextNode(l.words + " "));
        var b = O.el("button", { type: "button", class: "link" }, O.short(l.other)); b.addEventListener("click", function () { select(l.other.id); });
        li.appendChild(b); li.appendChild(document.createTextNode(" (" + O.kind(l.other.type) + ")"));
        li.appendChild(O.el("small", {}, (how[l.e.evidence] || l.e.evidence) + ": " + l.e.source + (l.e.event ? " [" + l.e.event + " " + l.e.path + "]" : "")));
        ul.appendChild(li);
      });
      panel.appendChild(ul);
    });
    if (!lines.length) panel.appendChild(O.el("p", {}, "Nothing connects to it yet."));
  }

  // Addresses: /ontology/explore/#<node id>?pack=baseline|attack|surge (design 15). The hash is only ever compared
  // with the loaded graph's ids and the three pack names; it is never written into the page as markup (R: design 15, 3).
  var PACKS = { baseline: "twin-graph.json", attack: "twin-graph.attack.json", surge: "twin-graph.surge.json" };
  function readHash() {
    var h = decodeURIComponent(location.hash.slice(1)), q = h.indexOf("?pack="), id = q >= 0 ? h.slice(0, q) : h, p = q >= 0 ? h.slice(q + 6) : "";
    return { id: id, pack: Object.prototype.hasOwnProperty.call(PACKS, p) ? PACKS[p] : null };
  }
  function writeHash() {
    var name = Object.keys(PACKS).filter(function (k) { return PACKS[k] === pack.value; })[0];
    history.replaceState(null, "", state.sel ? "#" + encodeURIComponent(state.sel) + (name !== "baseline" ? "?pack=" + name : "") : location.pathname);
  }
  function start(want) {
    Promise.all([O.load(pack.value), O.load("relation-readings.json"), O.load("type-labels.json")]).then(function (r) {
      state.g = r[0]; state.words = r[1]; state.labels = r[2]; state.sel = null; draw(); select(null);
      if (want) {
        if (state.byId[want]) select(want);
        else { panel.textContent = ""; panel.appendChild(O.el("p", {}, "Not found in this graph.")); }
      }
    }).catch(function (e) { O.fail(box, e); });
  }
  pack.addEventListener("change", function () { start(state.sel); });
  filters.addEventListener("change", apply);
  find.addEventListener("input", apply);
  filters.addEventListener("submit", function (ev) { ev.preventDefault(); });
  function fromHash() {
    var h = readHash();
    if (h.id && h.id === state.sel && (!h.pack || h.pack === pack.value)) return;
    if (h.pack) pack.value = h.pack;
    start(h.id || null);
  }
  window.addEventListener("hashchange", fromHash);
  fromHash();
})();
