// The role wallet (ux.aws.a design 12): what this page holds now, by account, each role with its risk, its limits,
// minutes left and Drop. Drop forgets credentials in this page only; they stay valid at AWS until they expire, and the
// wallet says until when. While a change role is held, a line under the header says so and is never hidden.
// Text only (textContent): role names and session policies come from the bundled catalogue and this page itself.
(function () {
  "use strict";
  var P = window.Platform, el = P.el, $ = function (id) { return document.getElementById(id); };
  var box = $("wallet"), sum = $("wallet-summary"), body = $("wallet-body"), bar = $("wallet-change"), st = $("wallet-status");
  if (!box || !window.Roles) return;
  function hhmm(t) { return new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" }) + " UTC"; }
  function mins(t) { var m = Math.max(0, Math.floor((t - Date.now()) / 60000)); return m + " min"; }
  function scope(c) { return c.plan ? "for one plan (" + c.session + ")" : c.tab ? "for this tab" : Roles.storable(c.id) ? "kept for the hour" : "for this visit"; }
  function account(id) { var a = P.accounts().filter(function (x) { return x.id === id; })[0]; return a ? a.label : "Account"; }
  function drop(key) { P.say(st, P.drop(key).trim().replace(/^(.*) dropped from this page \(valid at AWS until (.*)\)\.$/, "Dropped $1 from this page. Still valid at AWS until $2."), "ok"); }
  function line(c) {
    var r = Roles.get(c.id) || {}, m = Roles.mark(c.id), go = el("button", { type: "button", class: "quiet", text: "Drop" });
    go.setAttribute("aria-label", "Drop " + Roles.label(c.id)); go.onclick = function () { drop(c.key); };
    var kids = [el("div", { class: "wallet-role" }, [el("span", { class: "role-mark role-" + m.level, text: "(" + m.mark + ") " + m.word }), el("strong", { text: " " + Roles.label(c.id) }),
      el("span", { class: "small", text: "  " + scope(c) + " · " + mins(c.expiration) + " · template " + c.edition + (window.AwsTransport && AwsTransport.isTwin() ? " · synthetic" : "") }), go]),
      el("div", { class: "small", text: (r.plain || "") + (c.words ? ". " + c.words.replace(/^./, function (x) { return x.toUpperCase(); }) : "") })];
    if (c.policy) kids.push(el("details", {}, [el("summary", { text: "What exactly (the session policy sent to STS)" }), el("pre", { text: JSON.stringify(JSON.parse(c.policy), null, 2) })]));
    return el("li", { "data-role": c.id }, kids);
  }
  function render() {
    var held = P.signedIn() || P.held().length ? P.held() : [], change = held.filter(function (c) { return Roles.isChange(c.id); });
    box.hidden = !P.signedIn();
    sum.textContent = "Roles " + held.length + (change.length ? " · " + change.length + " change" : "");
    box.classList.toggle("holding-change", !!change.length);
    body.textContent = "";
    if (!held.length) body.appendChild(el("p", { class: "small", text: "None held. A tab picks up its look role when it reads; sensitive reads and changes are got on a press, for that tab or plan only." }));
    var by = {};
    held.forEach(function (c) { (by[c.account] = by[c.account] || []).push(c); });
    Object.keys(by).forEach(function (id) {
      body.appendChild(el("h4", {}, [document.createTextNode(account(id) + " (ending "), el("span", { "data-mask": "", text: id.slice(-4) }), document.createTextNode(")")]));
      body.appendChild(el("ul", { class: "wallet-list" }, by[id].sort(function (a, b) { return a.expiration - b.expiration; }).map(line)));
    });
    var all = el("button", { type: "button", class: "quiet", text: "Drop all" });
    all.onclick = function () { P.say(st, P.dropAll().trim().replace(/^(.*) dropped from this page \(valid at AWS until (.*)\)\.$/, "Dropped $1 from this page. Still valid at AWS until $2.") || "Nothing to drop.", "ok"); };
    if (held.length) body.appendChild(el("div", { class: "row" }, [all]));
    body.appendChild(el("p", { class: "small" }, [document.createTextNode("Drop forgets a role in this page only: AWS keeps it valid until it ends, which is why change roles last 15 minutes. Changing what the roles can do is not done here: "),
      el("a", { href: "https://roles.aws.platform.sovereignweb.site/", target: "_blank", rel: "noopener noreferrer", text: "Manage roles" }),
      document.createTextNode(" opens its own site in a new tab, with its own sign-in (being set up).")]));
    bar.hidden = !change.length; bar.textContent = "";
    if (change.length) {
      var c = change[0], d = el("button", { type: "button", class: "quiet", text: "Drop" }); d.onclick = function () { drop(c.key); };
      bar.appendChild(el("span", { text: "Holding " + Roles.label(c.id) + " " + scope(c) + " · " + mins(c.expiration) + (change.length > 1 ? " (and " + (change.length - 1) + " more change role" + (change.length > 2 ? "s" : "") + ")" : "") }));
      bar.appendChild(d);
    }
  }
  $("wallet-close").onclick = function () { box.open = false; sum.focus(); };
  window.addEventListener("sws-roles", render);
  setInterval(render, 30000);
  render();
  window.Wallet = { render: render };
})();
