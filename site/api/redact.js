// Redact: values dropped at parse, before anything is held, shown or stored (send.aws.a's rules, docs/send/
// 01-data-request.md part 5; security.aws.a's page rule on e5a81d4 for tag values). Over-dropping is fine.
//   Redact.secretKey(key)      true if a value under this key must be dropped (secret-like key)
//   Redact.secretValue(value)  true if the value itself looks like a credential (the backstop, whatever its key)
//   Redact.tags(list)          [{ Key, Value }] or { key: value } -> [{ key, value | null, dropped: bool }]
//   Redact.url(u)              the URL without its query string (scheme, host and path kept)
// Pure functions, no network.
(function (root) {
  "use strict";
  var KEY = /(secret|token|password|passwd|pwd|pass|api[_-]?key|private[_-]?key|auth|credential|cred|bearer|session|cookie|signature|sig|conn(ection)?string)/i;
  var VALUE = [/(AKIA|ASIA)[A-Z0-9]{16}/, /-----BEGIN/, /ya29\./, /gh[pousr]_/, /xox[abpr]-/, /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/, /[A-Za-z0-9+\/=_-]{41,}/];
  function secretKey(k) { return KEY.test(String(k || "")); }
  function secretValue(v) { var s = String(v == null ? "" : v); return VALUE.some(function (re) { return re.test(s); }); }
  function tags(list) {
    var pairs = Array.isArray(list) ? list.map(function (t) { return [t.Key !== undefined ? t.Key : t.key, t.Value !== undefined ? t.Value : t.value]; })
      : Object.keys(list || {}).map(function (k) { return [k, list[k]]; });
    return pairs.map(function (p) { var drop = secretKey(p[0]) || secretValue(p[1]); return { key: String(p[0]), value: drop ? null : String(p[1] == null ? "" : p[1]), dropped: drop }; });
  }
  function url(u) { var s = String(u || ""), q = s.search(/[?#]/); return q >= 0 ? s.slice(0, q) : s; }
  root.Redact = { secretKey: secretKey, secretValue: secretValue, tags: tags, url: url };
})(typeof window !== "undefined" ? window : globalThis);
