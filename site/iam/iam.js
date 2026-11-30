// How we think about IAM: renders /iam/catalogue.json as cards, a permission tree, a role-by-service matrix.
// Static, no dependencies, no network beyond this site. Text from the catalogue is set as text, never as HTML.
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, kids = []) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "text") n.textContent = v; else if (k === "class") n.className = v; else n.setAttribute(k, v);
    }
    for (const c of [].concat(kids)) if (c) n.append(c);
    return n;
  };
  const RISK = ["look", "look-sensitive", "change", "change-wide", "admin"];
  const RISK_LABEL = { look: "look", "look-sensitive": "look, sensitive", change: "change", "change-wide": "change, wide", admin: "admin" };
  const pill = (r) => el("span", { class: "pill r-" + r, text: RISK_LABEL[r] || r });
  const actionName = (a) => String(a).split(" ")[0];
  const service = (a) => actionName(a).split(":")[0];
  const READ = /^(Get|List|Describe|View|Lookup|Filter|Validate)/;
  const kindOf = (a) => {
    const [svc, verb = ""] = actionName(a).split(":");
    if (READ.test(verb)) return "read";
    if (svc === "iam") return "iam";
    return "write";
  };
  const SVC = { ce: "Cost Explorer", budgets: "Budgets", s3: "S3", cloudformation: "CloudFormation", lambda: "Lambda", cloudfront: "CloudFront",
    route53: "Route 53", iam: "IAM", cloudtrail: "CloudTrail", logs: "CloudWatch Logs", sts: "STS" };
  const svcName = (s) => SVC[s] || s;

  function list(title, items, cls) {
    if (!items || !items.length) return null;
    return el("div", { class: "list" + (cls ? " " + cls : "") }, [el("h4", { text: title }), el("ul", {}, items.map((t) => el("li", { text: t })))]);
  }

  function card(r) {
    const later = r.status === "later";
    const c = el("article", { class: "card " + r.risk + (later ? " later" : "") });
    c.append(el("header", {}, [
      el("div", {}, [el("h3", { text: r.name }), el("div", { class: "id", text: r.role_name || r.id })]),
      el("div", { class: "badges" }, [pill(r.risk), el("span", { class: "st", text: later ? "later" : "in " + (r.status || "v3") })]),
    ]));
    if (r.plain) c.append(el("p", { class: "plain", text: r.plain }));
    const kind = { area: "area role", "use case": "use-case role", service: "service role, never assumed by the page" }[r.kind] || r.kind;
    const tabs = r.tabs || [];
    c.append(el("p", { class: "meta", text: r.area + " · " + kind + (tabs.length ? " · used by " + tabs.join(", ") : "") }));
    if (r.use_case) c.append(el("p", { class: "uc", text: "For: " + r.use_case }));
    if (later && r.later_reason) c.append(el("p", { class: "aside", text: "Later: " + r.later_reason }));
    if (r.session_policy_words) c.append(el("p", { class: "limit", text: "Each session: " + r.session_policy_words }));
    if (r.duration_seconds) c.append(el("p", { class: "limit", text: "Credentials: " + Math.round(r.duration_seconds / 60) + " min, kept: " + (r.stored || "never") }));
    if (r.note) c.append(el("p", { class: "aside", text: "Note: " + r.note }));
    c.append(list("Can", r.can) || "", list("Cannot", r.cannot) || "", list("Side effects", r.side_effects, "fx") || "");
    const acts = r.actions || [];
    c.append(el("details", {}, [
      el("summary", { text: "Exact permissions (" + acts.length + ")" }),
      el("pre", { text: acts.join("\n") + "\n\nOn: " + (r.resources || "") + (r.boundary ? "\nBoundary: " + r.boundary : "") }),
    ]));
    return c;
  }

  const state = { area: "All", risk: "All", status: "All" };
  function chips(label, key, values) {
    const g = el("div", { class: "group", role: "group", "aria-label": label }, [el("span", { text: label })]);
    for (const v of ["All"].concat(values)) {
      const b = el("button", { class: "chip", type: "button", "aria-pressed": String(state[key] === v), text: key === "risk" && v !== "All" ? RISK_LABEL[v] : v });
      b.addEventListener("click", () => {
        state[key] = v;
        g.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
        renderCards();
      });
      g.append(b);
    }
    return g;
  }
  let DATA, count;
  function renderCards() {
    const shown = DATA.roles
      .filter((r) => (state.area === "All" || r.area === state.area) && (state.risk === "All" || r.risk === state.risk) && (state.status === "All" || (r.status || "v3") === state.status))
      .sort((a, b) => RISK.indexOf(a.risk) - RISK.indexOf(b.risk));
    const g = $("#grid");
    g.textContent = "";
    shown.forEach((r) => g.append(card(r)));
    if (!shown.length) g.append(el("p", { text: "No role matches these filters." }));
    count.textContent = shown.length + " of " + DATA.roles.length + " roles";
  }

  function renderTree() {
    const root = el("details", { class: "t0", open: "" }, [el("summary", {}, [el("b", { text: "Owner's sign-in" }), el("span", { class: "tc", text: " · " + DATA.roles.length + " roles" })])]);
    const areas = [...new Set(DATA.roles.map((r) => r.area))];
    const ul = el("ul");
    for (const a of areas) {
      const roles = DATA.roles.filter((r) => r.area === a).sort((x, y) => RISK.indexOf(x.risk) - RISK.indexOf(y.risk));
      const ad = el("details", { class: "t1", open: "" }, [el("summary", {}, [el("b", { text: a }), el("span", { class: "tc", text: " · " + roles.length + (roles.length === 1 ? " role" : " roles") })])]);
      const rl = el("ul");
      for (const r of roles) {
        const acts = r.actions || [];
        const nWrite = acts.filter((x) => kindOf(x) !== "read").length;
        const rd = el("details", { class: "t2" }, [el("summary", {}, [
          pill(r.risk), " ", el("b", { text: r.id }), r.status === "later" ? el("span", { class: "st", text: "later" }) : "",
          el("span", { class: "tc", text: " · " + acts.length + " actions" + (nWrite ? ", " + nWrite + " change" : "") }),
        ])]);
        const box = el("div", { class: "limits" }, [
          el("div", { class: "lim b" }, [el("b", { text: "Boundary " }), el("span", { text: r.boundary || "not yet defined (later)" })]),
          el("div", { class: "lim p" }, [el("b", { text: "Role policy " }), el("span", { text: r.resources || "" })]),
          el("div", { class: "lim s" }, [el("b", { text: "Session " }), el("span", { text: r.session_policy_words || (r.duration_seconds ? Math.round(r.duration_seconds / 60) + " min, the whole role" : "not set") })]),
        ]);
        const by = {};
        for (const x of acts) (by[service(x)] = by[service(x)] || []).push(x);
        const sl = el("ul");
        for (const [s, xs] of Object.entries(by)) {
          sl.append(el("li", {}, [el("span", { class: "svc", text: svcName(s) }),
            el("ul", { class: "acts" }, xs.map((x) => el("li", { class: "a " + kindOf(x), text: x })))]));
        }
        rd.append(box, sl);
        rl.append(el("li", {}, rd));
      }
      ad.append(rl);
      ul.append(el("li", {}, ad));
    }
    root.append(ul);
    $("#tree").append(root);
  }

  function renderMatrix() {
    const svcs = [...new Set(DATA.roles.flatMap((r) => (r.actions || []).map(service)))];
    const t = $("#matrix");
    t.append(el("thead", {}, el("tr", {}, [el("th", { scope: "col", text: "Role" }), el("th", { scope: "col", text: "Risk" })].concat(svcs.map((s) => el("th", { scope: "col", text: svcName(s) }))))));
    const tb = el("tbody");
    for (const r of [...DATA.roles].sort((a, b) => RISK.indexOf(a.risk) - RISK.indexOf(b.risk))) {
      const tr = el("tr", { class: r.status === "later" ? "later" : "" }, [el("th", { scope: "row", text: r.id }), el("td", {}, pill(r.risk))]);
      for (const s of svcs) {
        const ks = new Set((r.actions || []).filter((x) => service(x) === s).map(kindOf));
        const td = el("td");
        if (ks.has("read")) td.append(el("span", { class: "m read", text: "R", title: "reads" }));
        if (ks.has("write")) td.append(el("span", { class: "m write", text: "W", title: "changes" }));
        if (ks.has("iam")) td.append(el("span", { class: "m iam", text: "IAM", title: "changes IAM" }));
        tr.append(td);
      }
      tb.append(tr);
    }
    t.append(tb);
  }

  function tabs() {
    const btns = [...document.querySelectorAll('[role="tab"]')];
    const show = (v, focus) => {
      btns.forEach((b) => {
        const on = b.dataset.view === v;
        b.setAttribute("aria-selected", String(on));
        b.tabIndex = on ? 0 : -1;
        $("#v-" + b.dataset.view).hidden = !on;
        if (on && focus) b.focus();
      });
    };
    btns.forEach((b, i) => {
      b.addEventListener("click", () => { show(b.dataset.view); try { history.replaceState(null, "", "#" + b.dataset.view); } catch (e) { /* ignore */ } });
      b.addEventListener("keydown", (e) => {
        const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
        if (d) show(btns[(i + d + btns.length) % btns.length].dataset.view, true);
      });
    });
    const h = location.hash.slice(1);
    show(btns.some((b) => b.dataset.view === h) ? h : "roles");
  }

  fetch("/iam/catalogue.json").then((r) => r.json()).then((d) => {
    DATA = d;
    (d.every_role || []).forEach((t) => $("#every").append(el("li", { text: t })));
    for (const k of RISK) if (d.risk_levels && d.risk_levels[k]) $("#scale").append(el("div", {}, [pill(k), el("span", { text: d.risk_levels[k] })]));
    count = el("span", { class: "count", "aria-live": "polite" });
    $("#controls").append(chips("Area", "area", [...new Set(d.roles.map((r) => r.area))]), chips("Risk", "risk", RISK), chips("When", "status", [...new Set(d.roles.map((r) => r.status || "v3"))]), count);
    if ((d.lockdown_packs || []).length) {
      for (const k of d.lockdown_packs) $("#packs").append(el("article", {}, [el("h3", { text: k.name || k.id }), el("p", { text: k.plain || "" }), el("p", { class: "id", text: k.policy_name || "" })]));
      if (d.lockdown_packs_note) $("#packs-note").textContent = d.lockdown_packs_note;
      $("#packs-sec").hidden = false;
    }
    renderCards();
    renderTree();
    renderMatrix();
    tabs();
  }).catch(() => { $("#grid").append(el("p", { text: "The role list could not be loaded. It is at /iam/catalogue.json." })); });
})();
