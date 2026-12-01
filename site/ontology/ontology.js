// The ontology's shared components (a.ux.aws's design 15): the node card, the altitude ladder, the trust marks,
// relation readings, the one-hop picture and the whole graph in altitude bands. The public /ontology/ pages load it
// with the twin's files; the app's Map can load it with a graph built in the browser.
// Rules (security.aws.a, design 15 section 3): no HTML parsing of data anywhere, text only through textContent; no credential
// or AWS code; data in, elements out. By ontology.aws.a@SovereignWebsite.dinis.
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
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) if (attrs[k] !== undefined) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function el(tag, attrs, text, parent) {
    var e = document.createElement(tag);
    for (var k in attrs || {}) e.setAttribute(k, attrs[k]);
    if (text !== undefined && text !== null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  var ALT = ["A0", "A1", "A2", "A3", "A4", "A5"];
  var ALT_NAME = { A0: "A0 atoms", A1: "A1 cells", A2: "A2 resources", A3: "A3 systems", A4: "A4 who acts", A5: "A5 business" };
  var ALT_SAYS = { A0: "fields and values inside every file", A1: "events and objects: log files, CloudTrail records",
    A2: "resources: buckets, the distribution, stacks, functions, DNS records", A3: "systems: the demo site and its vaults",
    A4: "who acts: roles, sign-in providers, visitors' networks", A5: "business functions: what the account is for" };
  // Trust marks, the same strings as the Map console (design 07): never colour alone.
  var MARK = { verified: "✓ confirmed", claimed: "? claimed", curated: "~ curated" };
  var MARK_SAYS = { verified: "AWS answered it, or the stack AWS deployed says so",
    claimed: "read from a file, a name or a comment: it can raise a question, never drive a change",
    curated: "the ontologist says so, and marks it" };
  var TRUST_ORDER = { verified: 0, claimed: 1, curated: 2 };
  function kind(t) { return t.replace(/_/g, " "); }
  // Middle ellipsis: keep the start and the end, which is where names differ.
  function mid(s, n) { n = n || 30; return s.length <= n ? s : s.slice(0, Math.ceil(n / 2) - 1) + "…" + s.slice(s.length - Math.floor(n / 2) + 1); }
  function name(n) { return n.type === "object" ? n.label.split("/").pop() : n.label; }
  function folder(n) {
    if (n.type !== "object") return null;
    var m = /^arn:aws:s3:::[^/]+\/([^/]+\/)/.exec(n.id);
    return m ? m[1] : "/";
  }
  function index(g) {
    if (g._byId) return g;
    g._byId = {}; g._adj = {};
    g.nodes.forEach(function (n) { g._byId[n.id] = n; g._adj[n.id] = []; });
    g.edges.forEach(function (e) {
      if (g._adj[e.from]) g._adj[e.from].push({ e: e, fwd: true, other: e.to });
      if (g._adj[e.to] && e.to !== e.from) g._adj[e.to].push({ e: e, fwd: false, other: e.from });
    });
    return g;
  }
  function mark(trust, parent) {
    return el("span", { class: "mark-t " + trust, title: MARK_SAYS[trust] || "" }, MARK[trust] || trust, parent);
  }
  function legend(parent) {
    var ul = el("ul", { class: "legend", "aria-label": "Trust" }, null, parent);
    ["verified", "claimed", "curated"].forEach(function (t) {
      var li = el("li", {}, null, ul); el("span", { class: "dot " + t, "aria-hidden": "true" }, null, li); mark(t, li);
      el("span", { class: "says" }, " " + MARK_SAYS[t], li);
    });
    el("p", { class: "legend-note" }, "A dot's mark is about the thing; a line's mark is about the connection.", parent);
    return ul;
  }
  function pick(onPick, id) { return function (ev) { ev.preventDefault(); onPick(id); }; }
  function nodeLink(n, onPick, parent) {
    var b = el("button", { type: "button", class: "link", title: n.id }, mid(name(n), 34), parent);
    b.addEventListener("click", pick(onPick, n.id));
    return b;
  }
  // The node card: what it is, then its neighbours grouped by relation (read from this end), objects folded per
  // folder, each line with its trust mark and how it is known.
  function card(parent, g, id, ctx) {
    index(g); parent.textContent = "";
    var n = g._byId[id];
    if (!n) { el("p", {}, "Not found in this graph.", parent); return; }
    var words = ctx.words, lab = ctx.labels && n.cfn_type && ctx.labels.types[n.cfn_type];
    var head = el("div", { class: "card-head" }, null, parent);
    el("div", { class: "kind" }, kind(n.type) + " · " + ALT_NAME[n.altitude], head);
    el("h2", { class: "card-title", title: n.id }, mid(name(n), 48), head);
    var t = el("p", { class: "card-trust" }, null, head); mark(n.trust, t);
    if (lab) el("p", { class: "card-plain" }, lab.label + " (" + lab.aws + ")", head);
    var id_ = el("p", { class: "id" }, null, head); el("code", {}, n.id, id_);
    var groups = {};
    g._adj[id].forEach(function (a) {
      var o = g._byId[a.other]; if (!o) return;
      var r = (words.read[a.e.rel] || [a.e.rel, a.e.rel])[a.fwd ? 0 : 1];
      (groups[r] = groups[r] || []).push({ a: a, o: o });
    });
    var keys = Object.keys(groups).sort(function (x, y) {
      var tx = Math.min.apply(null, groups[x].map(function (i) { return TRUST_ORDER[i.a.e.trust]; }));
      var ty = Math.min.apply(null, groups[y].map(function (i) { return TRUST_ORDER[i.a.e.trust]; }));
      return tx - ty || (x < y ? -1 : 1);
    });
    if (!keys.length) el("p", {}, "Nothing connects to it yet.", parent);
    keys.forEach(function (r) {
      var sec = el("section", { class: "rel" }, null, parent);
      el("h3", {}, r + " (" + groups[r].length + ")", sec);
      var ul = el("ul", {}, null, sec), byFolder = {};
      groups[r].sort(function (x, y) { return TRUST_ORDER[x.a.e.trust] - TRUST_ORDER[y.a.e.trust] || (name(x.o) < name(y.o) ? -1 : 1); })
        .forEach(function (i) {
          var f = folder(i.o);
          if (f && groups[r].filter(function (j) { return folder(j.o) === f; }).length > 2) { (byFolder[f] = byFolder[f] || []).push(i); return; }
          line(ul, i, onPickOf(ctx), words);
        });
      Object.keys(byFolder).forEach(function (f) {
        var items = byFolder[f], li = el("li", {}, null, ul), d = el("details", {}, null, li);
        var s = el("summary", {}, null, d); mark(items[0].a.e.trust, s);
        el("span", {}, " " + items.length + " files in " + f + (items.every(function (i) { return i.o.first; }) ? dates(items) : ""), s);
        el("small", {}, (words.how[items[0].a.e.evidence] || items[0].a.e.evidence) + ": " + items[0].a.e.source, li);
        var inner = el("ul", {}, null, d);
        items.forEach(function (i) { line(inner, i, onPickOf(ctx), words); });
      });
    });
  }
  function dates(items) {
    var all = items.map(function (i) { return i.o.first.slice(0, 10); }).sort();
    var f = function (d) { var m = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]; return +d.slice(8, 10) + " " + m[+d.slice(5, 7) - 1]; };
    return all[0] === all[all.length - 1] ? ", " + f(all[0]) : ", " + f(all[0]) + " to " + f(all[all.length - 1]);
  }
  function onPickOf(ctx) { return ctx.onPick || function () {}; }
  function line(ul, i, onPick, words) {
    var li = el("li", {}, null, ul);
    mark(i.a.e.trust, li); li.appendChild(document.createTextNode(" "));
    nodeLink(i.o, onPick, li);
    el("span", { class: "k" }, " " + kind(i.o.type), li);
    el("small", {}, (words.how[i.a.e.evidence] || i.a.e.evidence) + ": " + i.a.e.source + (i.a.e.event ? " (" + i.a.e.event + " " + i.a.e.path + ")" : ""), li);
  }
  // The altitude ladder: A5 at the top, each row one example and its live count, linking into Explore.
  function ladder(parent, g, examples, href) {
    var ol = el("ol", { class: "ladder", reversed: "" }, null, parent);
    ALT.slice().reverse().forEach(function (a) {
      var ns = g.nodes.filter(function (n) { return n.altitude === a; });
      var li = el("li", { class: "step " + a }, null, ol);
      var link = el("a", { href: href(a) }, null, li);
      el("b", {}, ALT_NAME[a], link);
      el("span", { class: "count" }, ns.length ? ns.length + " in the twin" : "none as nodes yet", link);
      el("span", { class: "says" }, ALT_SAYS[a], li);
      var ex = examples[a] && g.nodes.filter(function (n) { return n.id === examples[a]; })[0];
      if (ex) el("span", { class: "ex" }, "e.g. " + mid(name(ex), 40), li);
    });
    return ol;
  }
  // One hop around a node: higher altitudes above, lower below, the same altitude beside; objects folded per folder.
  function ego(parent, g, id, ctx) {
    index(g); parent.textContent = "";
    var n = g._byId[id]; if (!n) return;
    var W = 760, cx = W / 2, rowH = 92, rank = function (a) { return ALT.indexOf(a); };
    var near = {}, folded = {};
    g._adj[id].forEach(function (a) {
      var o = g._byId[a.other]; if (!o) return;
      var f = folder(o), key = f && g._adj[id].filter(function (b) { return g._byId[b.other] && folder(g._byId[b.other]) === f; }).length > 2 ? "folder:" + f : o.id;
      if (!near[key]) near[key] = { key: key, node: key === o.id ? o : null, folder: key === o.id ? null : f, alt: o.altitude, trust: o.trust, rels: {}, members: 0, first: o.id };
      near[key].rels[a.e.rel] = 1; near[key].members++;
    });
    var items = Object.keys(near).map(function (k) { return near[k]; });
    var dy = function (it) { return rank(it.alt) - rank(n.altitude); };
    var levels = {}; items.forEach(function (it) { var d = Math.max(-2, Math.min(2, dy(it))); (levels[d] = levels[d] || []).push(it); });
    var ds = Object.keys(levels).map(Number).concat([0]).filter(function (v, i, a) { return a.indexOf(v) === i; }).sort(function (a, b) { return b - a; });
    var H = ds.length * rowH + 40, rowOf = {}; ds.forEach(function (d, i) { rowOf[d] = 30 + i * rowH + rowH / 2; });
    var s = svg("svg", { viewBox: "0 0 " + W + " " + H, role: "group", "aria-label": "One hop around " + name(n) + ": " + items.length + " neighbours" });
    var pos = {}; pos[id] = { x: cx, y: rowOf[0] };
    ds.forEach(function (d) {
      var row = (levels[d] || []).slice().sort(function (a, b) { return (a.node ? name(a.node) : a.folder) < (b.node ? name(b.node) : b.folder) ? -1 : 1; });
      if (d === 0) { var left = row.filter(function (x, i) { return i % 2 === 0; }), right = row.filter(function (x, i) { return i % 2 === 1; });
        left.forEach(function (it, i) { pos[it.key] = { x: cx - 150 - i * 130, y: rowOf[0] + (i % 2 ? 28 : 0) }; });
        right.forEach(function (it, i) { pos[it.key] = { x: cx + 150 + i * 130, y: rowOf[0] + (i % 2 ? 28 : 0) }; });
        return; }
      var step = (W - 60) / Math.max(1, row.length);
      row.forEach(function (it, i) { pos[it.key] = { x: 30 + step * i + step / 2, y: rowOf[d] + (row.length > 6 && i % 2 ? 26 : 0) }; });
    });
    items.forEach(function (it) {
      var p = pos[it.key]; if (!p) return;
      var hi = ctx.path && ctx.path[id] && it.node && ctx.path[it.node.id];
      svg("line", { x1: cx, y1: rowOf[0], x2: p.x, y2: p.y, class: "e" + (hi ? " hi" : "") }, s);
    });
    function dot(key, label, trust, sub, target, isCentre) {
      var p = pos[key], gr = svg("g", { class: "n " + trust + (isCentre ? " sel" : "") + (ctx.path && target && ctx.path[target] ? " onpath" : ""), tabindex: target && !isCentre ? "0" : undefined, role: target && !isCentre ? "button" : undefined }, s);
      if (target && !isCentre) gr.setAttribute("aria-label", label + ", " + (MARK[trust] || trust));
      svg("circle", { cx: p.x, cy: p.y, r: isCentre ? 11 : 8 }, gr);
      svg("text", { x: p.x, y: p.y + (isCentre ? 28 : 22), "text-anchor": "middle" }, gr).textContent = mid(label, isCentre ? 36 : 20);
      if (sub) svg("text", { x: p.x, y: p.y + (isCentre ? 42 : 35), "text-anchor": "middle", class: "sub" }, gr).textContent = sub;
      svg("title", {}, gr).textContent = label + (sub ? " (" + sub + ")" : "") + ": " + (MARK[trust] || trust);
      if (target && !isCentre && ctx.onPick) {
        gr.addEventListener("click", function () { ctx.onPick(target); });
        gr.addEventListener("keydown", function (ev) { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); ctx.onPick(target); } });
      }
    }
    items.forEach(function (it) {
      if (it.node) dot(it.key, name(it.node), it.trust, kind(it.node.type), it.node.id, false);
      else dot(it.key, it.members + " files in " + it.folder, it.trust, "folder", it.first, false);
    });
    dot(id, name(n), n.trust, kind(n.type), id, true);
    parent.appendChild(s);
  }
  // The whole graph in altitude bands (the twin is small enough to show at once).
  function whole(parent, g, ctx) {
    index(g); parent.textContent = "";
    var W = 1200, PER = 9, SUB = 76, rows = ALT.filter(function (a) { return g.nodes.some(function (n) { return n.altitude === a; }); }).reverse();
    var y = 20, pos = {}, bands = [];
    rows.forEach(function (a) {
      var ns = g.nodes.filter(function (n) { return n.altitude === a; }).sort(function (p, q) { return p.type === q.type ? (p.label < q.label ? -1 : 1) : (p.type < q.type ? -1 : 1); });
      var top = y;
      ns.forEach(function (n, i) {
        var r = Math.floor(i / PER), inRow = Math.min(PER, ns.length - r * PER), c = i % PER, step = (W - 150) / inRow;
        pos[n.id] = { x: 140 + step * c + step / 2, y: y + 42 + r * SUB, up: c % 2 === 1 };
      });
      y += 42 + Math.ceil(ns.length / PER) * SUB + 10; bands.push({ a: a, top: top, bottom: y });
    });
    var s = svg("svg", { viewBox: "0 0 " + W + " " + (y + 10), role: "group", "aria-label": "Whole graph: " + g.nodes.length + " nodes in altitude bands" });
    bands.forEach(function (b, i) {
      if (i % 2) svg("rect", { x: 0, y: b.top, width: W, height: b.bottom - b.top, class: "band" }, s);
      svg("text", { x: 10, y: b.top + 18, class: "row-label" }, s).textContent = ALT_NAME[b.a];
    });
    var eg = svg("g", { "aria-hidden": "true" }, s);
    g.edges.forEach(function (e) {
      var a = pos[e.from], b = pos[e.to]; if (!a || !b) return;
      var on = ctx.sel && (e.from === ctx.sel || e.to === ctx.sel), path = ctx.path && ctx.path[e.from] && ctx.path[e.to];
      if (ctx.trust && !ctx.trust[e.trust]) return;
      svg("path", { d: "M" + a.x + " " + a.y + " Q" + (a.x + b.x) / 2 + " " + ((a.y + b.y) / 2 - Math.min(60, Math.abs(a.x - b.x) / 6)) + " " + b.x + " " + b.y,
        class: "e" + (on || path ? " hi" : ctx.sel || ctx.path ? " dim" : "") }, eg);
    });
    g.nodes.forEach(function (n) {
      var p = pos[n.id], hidden = (ctx.trust && !ctx.trust[n.trust]) || (ctx.alt && ctx.alt !== n.altitude);
      var gr = svg("g", { class: "n " + n.trust + (n.id === ctx.sel ? " sel" : "") + (hidden ? " dim" : "") + (ctx.path && ctx.path[n.id] ? " onpath" : ""), tabindex: "0", role: "button", "aria-label": kind(n.type) + " " + n.label + ", " + MARK[n.trust] }, s);
      svg("circle", { cx: p.x, cy: p.y, r: 8 }, gr);
      svg("text", { x: p.x, y: p.up ? p.y - 14 : p.y + 23, "text-anchor": "middle" }, gr).textContent = mid(name(n), 22);
      svg("title", {}, gr).textContent = kind(n.type) + ": " + n.label + " (" + MARK[n.trust] + ")";
      gr.addEventListener("click", function () { ctx.onPick(n.id); });
      gr.addEventListener("keydown", function (ev) { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); ctx.onPick(n.id); } });
    });
    parent.appendChild(s);
  }
  // The type graph for a pair of altitude bands: which kinds of node connect, by relation, with counts.
  function typeLinks(g) {
    index(g); var links = {}, types = {};
    g.nodes.forEach(function (n) { types[n.type] = types[n.type] || { type: n.type, alt: n.altitude, count: 0 }; types[n.type].count++; });
    g.edges.forEach(function (e) {
      var a = g._byId[e.from], b = g._byId[e.to]; if (!a || !b) return;
      var k = a.type + "|" + e.rel + "|" + b.type;
      links[k] = links[k] || { from: a.type, rel: e.rel, to: b.type, count: 0 }; links[k].count++;
    });
    return { types: types, links: Object.keys(links).map(function (k) { return links[k]; }) };
  }
  function bandPair(parent, g, upper, words) {
    var tl = typeLinks(g), lower = ALT[ALT.indexOf(upper) - 1], W = 900, H = 230, pos = {};
    parent.textContent = "";
    var s = svg("svg", { viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": "Kinds of node in " + ALT_NAME[upper] + " and " + ALT_NAME[lower] + ", and the relations between them" });
    [[upper, 50], [lower, 180]].forEach(function (row) {
      var ts = Object.keys(tl.types).map(function (k) { return tl.types[k]; }).filter(function (t) { return t.alt === row[0]; }).sort(function (a, b) { return a.type < b.type ? -1 : 1; });
      svg("text", { x: 10, y: row[1] - 30, class: "row-label" }, s).textContent = ALT_NAME[row[0]];
      var step = (W - 40) / Math.max(1, ts.length);
      ts.forEach(function (t, i) { pos[t.type] = { x: 20 + step * i + step / 2, y: row[1] }; });
    });
    var max = 1; tl.links.forEach(function (l) { if (pos[l.from] && pos[l.to]) max = Math.max(max, l.count); });
    tl.links.forEach(function (l) {
      var a = pos[l.from], b = pos[l.to]; if (!a || !b || a.y === b.y) return;
      var p = svg("path", { d: "M" + a.x + " " + a.y + " L" + b.x + " " + b.y, class: "te", "stroke-width": (1 + 4 * l.count / max).toFixed(1) }, s);
      svg("title", {}, p).textContent = kind(l.from) + " " + ((words.read[l.rel] || [l.rel])[0]) + " " + kind(l.to) + " (" + l.count + ")";
    });
    Object.keys(pos).forEach(function (t) {
      var p = pos[t], label = kind(t) + " · " + tl.types[t].count, w = Math.max(70, label.length * 6.6 + 16), gr = svg("g", { class: "t" }, s);
      svg("rect", { x: p.x - w / 2, y: p.y - 13, width: w, height: 26 }, gr);
      svg("text", { x: p.x, y: p.y + 4, "text-anchor": "middle" }, gr).textContent = label;
    });
    parent.appendChild(s);
  }
  function fail(box, err) { box.textContent = "Could not load the graph: " + err.message; }
  window.Ontology = { load: load, svg: svg, el: el, ALT: ALT, ALT_NAME: ALT_NAME, ALT_SAYS: ALT_SAYS, MARK: MARK, MARK_SAYS: MARK_SAYS,
    TRUST_ORDER: TRUST_ORDER, kind: kind, mid: mid, name: name, index: index, mark: mark, legend: legend, card: card, ladder: ladder,
    ego: ego, whole: whole, typeLinks: typeLinks, bandPair: bandPair, fail: fail };
})();
