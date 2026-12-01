// Explore (design 15): opens on a node's card, with the picture one hop around it; "Whole graph" shows every node
// in altitude bands and "The walk" highlights walk.json's path. Addresses: #<node id>?pack=<pack>&alt=<A0..A5>, or
// #walk. The hash is only ever compared with the loaded graph's ids, the three pack names and the altitudes, and is
// never written as markup (security.aws.a, design 15 section 3). By ontology.aws.a@SovereignWebsite.dinis.
(function () {
  "use strict";
  var O = window.Ontology;
  var PACKS = { baseline: "twin-graph.json", attack: "twin-graph.attack.json", surge: "twin-graph.surge.json" };
  var STORY = {
    baseline: "Baseline: an ordinary day. Visitors read two vaults, each about an eighth of all requests.",
    attack: "Attack: a scanner's network, 203.0.113.0/24, sends 90 requests and all 90 are refused. It targets vault-demo-001.",
    surge: "Surge: one vault takes off. vault-demo-001 has three quarters of all requests."
  };
  var START = "urn:sws:business-function:visitor-reads-vault-files";
  var $ = function (id) { return document.getElementById(id); };
  var st = { pack: "baseline", g: null, words: null, labels: null, walk: null, sel: START, view: "hop", alt: "" };

  function readHash() {
    var h;
    try { h = decodeURIComponent(location.hash.slice(1)); } catch (e) { return { id: "\u0000not-an-id" }; } // a malformed escape: "Not found"
    var q = h.indexOf("?"), out = { id: q >= 0 ? h.slice(0, q) : h };
    (q >= 0 ? h.slice(q + 1) : "").split("&").forEach(function (kv) {
      var i = kv.indexOf("="), k = kv.slice(0, i), v = kv.slice(i + 1);
      if (k === "pack" && Object.prototype.hasOwnProperty.call(PACKS, v)) out.pack = v;
      if (k === "alt" && O.ALT.indexOf(v) >= 0) out.alt = v;
    });
    return out;
  }
  function writeHash() {
    var q = [];
    if (st.pack !== "baseline") q.push("pack=" + st.pack);
    if (st.alt) q.push("alt=" + st.alt);
    var h = (st.view === "walk" ? "walk" : st.sel === START ? "" : encodeURIComponent(st.sel)) + (q.length ? "?" + q.join("&") : "");
    history.replaceState(null, "", h ? "#" + h : location.pathname);
  }
  function trust() { var t = {}; document.querySelectorAll("input[name=trust]").forEach(function (c) { if (c.checked) t[c.value] = 1; }); return t; }
  function walkPath() { var p = {}; st.walk.steps.forEach(function (s) { p[s.id] = 1; }); return p; }

  function render() {
    var ctx = { words: st.words, labels: st.labels, onPick: pick, sel: st.sel, trust: trust(), alt: st.alt, path: st.view === "walk" ? walkPath() : null };
    O.card($("card"), st.g, st.sel, ctx);
    if (st.view === "walk") walkNote();
    if (st.view === "hop") O.ego($("graph"), st.g, st.sel, ctx); else O.whole($("graph"), st.g, ctx);
    ["hop", "all", "walk"].forEach(function (v) { $("v-" + v).setAttribute("aria-pressed", String(st.view === v)); });
    $("graph").classList.toggle("wide-svg", st.view !== "hop");
    $("story").textContent = STORY[st.pack];
    list();
    writeHash();
  }
  function walkNote() {
    var box = O.el("section", { class: "walk-note" });
    O.el("h3", {}, st.walk.title, box);
    var ol = O.el("ol", {}, null, box);
    st.walk.steps.forEach(function (s) {
      var n = st.g._byId[s.id], li = O.el("li", {}, null, ol);
      if (!n) { O.el("span", {}, "Not in this demo pack: " + O.mid(s.id, 40), li); return; }
      var b = O.el("button", { type: "button", class: "link", title: n.id }, O.mid(O.name(n), 34), li);
      b.addEventListener("click", function () { pick(s.id); });
      O.el("span", {}, " " + s.says, li);
    });
    $("card").insertBefore(box, $("card").firstChild);
  }
  function list() {
    var box = $("list"), q = $("find").value.trim().toLowerCase(), t = trust(), byType = {};
    box.textContent = "";
    st.g.nodes.forEach(function (n) {
      if (!t[n.trust] || (st.alt && n.altitude !== st.alt)) return;
      if (q && (n.label + " " + n.type + " " + n.id).toLowerCase().indexOf(q) < 0) return;
      (byType[n.type] = byType[n.type] || []).push(n);
    });
    var types = Object.keys(byType).sort();
    if (!types.length) O.el("p", {}, "Nothing matches.", box);
    types.forEach(function (ty) {
      var sec = O.el("section", {}, null, box);
      O.el("h3", {}, O.kind(ty) + " (" + byType[ty].length + ")", sec);
      byType[ty].sort(function (a, b) { return a.label < b.label ? -1 : 1; }).forEach(function (n) {
        var b = O.el("button", { type: "button", title: n.id }, O.mid(O.name(n), 40), sec);
        b.addEventListener("click", function () { pick(n.id); $("card").scrollIntoView({ block: "start" }); });
      });
    });
  }
  function pick(id) { st.sel = id; if (st.view === "walk") st.view = "hop"; render(); }
  function loadPack() {
    Promise.all([O.load(PACKS[st.pack]), O.load("relation-readings.json"), O.load("type-labels.json"), O.load("walk.json")]).then(function (r) {
      st.g = O.index(r[0]); st.words = r[1]; st.labels = r[2]; st.walk = r[3];
      render();
    }).catch(function (e) { O.fail($("card"), e); });
  }
  function fromHash() {
    var h = readHash();
    st.pack = h.pack || "baseline"; st.alt = h.alt || ""; $("pack").value = st.pack; $("alt").value = st.alt;
    if (h.id === "walk") { st.view = "walk"; st.sel = START; }
    else { if (st.view === "walk") st.view = "hop"; if (st.alt) st.view = "all"; st.sel = h.id || START; }
    loadPack();
  }
  $("pack").addEventListener("change", function () { st.pack = $("pack").value; loadPack(); });
  $("alt").addEventListener("change", function () { st.alt = $("alt").value; if (st.alt) st.view = "all"; render(); });
  $("filters").addEventListener("change", function (ev) { if (ev.target.name === "trust") render(); });
  $("filters").addEventListener("submit", function (ev) { ev.preventDefault(); });
  $("find").addEventListener("input", list);
  $("v-hop").addEventListener("click", function () { st.view = "hop"; render(); });
  $("v-all").addEventListener("click", function () { st.view = "all"; render(); });
  $("v-walk").addEventListener("click", function () { st.view = "walk"; st.sel = START; render(); });
  window.addEventListener("hashchange", function () {
    var h = readHash();
    if (h.id === "walk" ? st.view !== "walk" : (h.id || START) !== st.sel || (h.pack || "baseline") !== st.pack || (h.alt || "") !== st.alt) fromHash();
  });
  // On a phone the card comes first and the picture waits behind its button (design 15).
  if (window.matchMedia && window.matchMedia("(max-width: 40rem)").matches) $("picture").removeAttribute("open");
  O.legend($("legend"));
  fromHash();
})();
