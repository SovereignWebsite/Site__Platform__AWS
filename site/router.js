// Paths for the views (Dinis, 5 Dec 2026: back and forward work, and each view has its own address; paths, not
// hashes, as the view names are not sensitive and the server's logs help debugging). One page (index.html) holds every
// view; the address names the view, and for DNS the zone open in it. Nothing else goes in a path: never a record
// value, an account ID or who is signed in.
// GitHub Pages has no server to send every path to the page, so a path such as /dns/example.com/ is answered by
// 404.html, which loads this file too: for a path that names a view it goes on to /?__route=<path> (the query kept), and
// the page puts the path back with history.replaceState before anything reads it. Any other path stays a real 404.
// Loaded first, before every other script. No network, no storage.
(function (root) {
  "use strict";
  var loc = root.location, doc = root.document;
  // view name (data-tab and data-panel in the page) -> its first path segment ("" is the home page)
  var VIEWS = { home: "", accounts: "accounts", s3: "s3", dns: "dns", stacks: "stacks", lambda: "lambda", cloudfront: "cloudfront",
    iam: "access", plans: "plans", roles: "roles", costs: "costs", activity: "activity", models: "models", feedback: "feedback",
    about: "how-it-works", usecases: "use-cases", settings: "settings" };
  var SUB = { dns: true }; // views whose path may name one thing below them (a zone)
  var BY = {}; Object.keys(VIEWS).forEach(function (k) { BY[VIEWS[k]] = k; });

  function parse(path) {
    var segs = String(path || "/").split("/").filter(Boolean);
    if (!segs.length || (segs.length === 1 && segs[0] === "index.html")) return { view: "home", sub: null };
    var v = BY[segs[0]];
    if (!v) return null;
    if (segs.length === 1) return { view: v, sub: null };
    if (segs.length === 2 && SUB[v]) { try { return { view: v, sub: decodeURIComponent(segs[1]) }; } catch (e) { return null; } }
    return null;
  }
  function path(view, sub) {
    var s = VIEWS[view];
    if (s === undefined || !s) return "/";
    return "/" + s + "/" + (sub && SUB[view] ? encodeURIComponent(String(sub)) + "/" : "");
  }
  // The query (twin mode, a demo pack, a roles edition) goes with every view; the S3 browser's own #/s3/... place only
  // with S3.
  function href(view, sub) { return path(view, sub) + loc.search + (view === "s3" && /^#\/s3\//.test(loc.hash) ? loc.hash : ""); }

  // ---- 404.html: send a path that names a view on to the page ----
  if (doc.documentElement.hasAttribute("data-not-found")) {
    if (parse(loc.pathname) && loc.pathname !== "/") {
      loc.replace("/?__route=" + encodeURIComponent(loc.pathname).replace(/%2F/gi, "/") + (loc.search ? "&" + loc.search.slice(1) : "") + loc.hash);
    }
    return;
  }

  // ---- the page: put the path back (from 404.html), and old addresses in their new place ----
  (function restore() {
    var parts = loc.search.replace(/^\?/, "").split("&").filter(Boolean), want = null;
    var rest = parts.filter(function (p) { if (/^__route=/.test(p)) { try { want = decodeURIComponent(p.slice(8)); } catch (e) { want = "/"; } return false; } return true; });
    var search = rest.length ? "?" + rest.join("&") : "";
    if (want !== null) {
      // Only a path this page knows, written by 404.html: anything else is the home page.
      var r = parse(want) || { view: "home", sub: null };
      root.history.replaceState(null, "", path(r.view, r.sub) + search + loc.hash);
    } else if ((loc.pathname === "/" || loc.pathname === "/index.html") && /^#\/s3\//.test(loc.hash)) {
      // An S3 link from before paths (/#/s3/<bucket>/...): the same place, under /s3/.
      root.history.replaceState(null, "", "/s3/" + search + loc.hash);
    }
  })();

  var listeners = [];
  function current() { return parse(loc.pathname) || { view: "home", sub: null, unknown: true }; }
  function notify() { var r = current(); listeners.forEach(function (f) { f(r); }); }
  // go: write the address for a view (pushState, or replaceState with replace), without telling anyone; the caller
  // shows the view itself. navigate: the same, then every listener is told (a link was followed).
  function go(view, sub, opts) {
    var url = href(view, sub);
    if (url === loc.pathname + loc.search + loc.hash) return false;
    root.history[opts && opts.replace ? "replaceState" : "pushState"]({ view: view, sub: sub || null }, "", url);
    return true;
  }
  function navigate(view, sub, opts) { if (go(view, sub, opts)) notify(); }
  root.addEventListener("popstate", notify);
  // A link to a view (data-route, data-sub) is followed in the page; a click with a modifier key, or a middle click,
  // opens it in a new tab as any link does.
  doc.addEventListener("click", function (ev) {
    var a = ev.target && ev.target.closest ? ev.target.closest("a[data-route]") : null;
    if (!a || ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || (a.target && a.target !== "_self")) return;
    ev.preventDefault();
    navigate(a.getAttribute("data-route"), a.getAttribute("data-sub"));
  });
  // Every link to a view gets its real address (the page's HTML says "/", which works without this script).
  function links(scope) {
    Array.prototype.forEach.call((scope || doc).querySelectorAll("a[data-route]"), function (a) { a.setAttribute("href", href(a.getAttribute("data-route"), a.getAttribute("data-sub"))); });
  }
  function link(view, sub, text, cls) {
    var a = doc.createElement("a"); a.setAttribute("data-route", view); if (sub) a.setAttribute("data-sub", sub);
    if (cls) a.className = cls; a.textContent = text; a.setAttribute("href", href(view, sub)); return a;
  }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", function () { links(); }); else links();
  root.Router = { views: VIEWS, parse: parse, path: path, href: href, current: current, go: go, navigate: navigate, links: links, link: link,
    onChange: function (f) { listeners.push(f); } };
})(window);
