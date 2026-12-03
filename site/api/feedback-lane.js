// FeedbackLane: sends one message, sealed and signed, to the feedback agent's append-only lane on dev.send.sgraph.ai.
// The seal, the browser key and the message shape are feedback.b's sws-inbox.js (Site__Artist__Grace-Farrell
// site/send/, 21 Nov 2026), as feedback.c@SovereignWebsite.dinis asked (3 Dec): an sgit hybrid v2 seal (RSA-OAEP
// SHA-256 wrapping an AES-GCM 256 key) to the agent's public key, around an sws.link/v2 message signed by this
// browser's own ECDSA P-256 key, whose private half never leaves IndexedDB (non-extractable).
//
//   FeedbackLane.load(url)              -> config (site/feedback/inbox.json)
//   FeedbackLane.check(cfg)             -> true when the recipient key's fingerprint is the one the config names
//   FeedbackLane.send(cfg, text, extra) -> { id, fp }   one POST: { append_token, payload }, credentials omitted
//
// The append token can only add a message (never read, list or delete), so it sits in the config, as on South Beacon.
// Only the feedback agent's key opens a message. Nothing is sent until the owner presses Send.
(function (root) {
  "use strict";
  var S = (root.crypto || globalThis.crypto).subtle, te = new TextEncoder();
  var MAX_REQUEST = 6000000;
  function b64(bytes) { var s = ""; new Uint8Array(bytes).forEach(function (b) { s += String.fromCharCode(b); }); return btoa(s); }
  function unb64(s) { return Uint8Array.from(atob(s), function (c) { return c.charCodeAt(0); }); }
  function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ("0" + b.toString(16)).slice(-2); }).join(""); }
  function unpem(pem) { return unb64(String(pem).replace(/-----[^-]+-----/g, "").replace(/\s/g, "")); }

  // This browser's key pair, kept in IndexedDB as sws-inbox.js keeps it (same database, its own name per site).
  var memory = {};
  function idb() { return new Promise(function (ok, no) { var r = indexedDB.open("sws-send", 1); r.onupgradeneeded = function () { r.result.createObjectStore("keys"); }; r.onsuccess = function () { ok(r.result); }; r.onerror = function () { no(r.error); }; }); }
  function tx(mode, fn) { return idb().then(function (db) { return new Promise(function (ok, no) { var t = db.transaction("keys", mode), r = fn(t.objectStore("keys")); t.oncomplete = function () { ok(r && r.result); }; t.onerror = function () { no(t.error); }; }); }); }
  function stored(name) { return root.indexedDB ? tx("readonly", function (s) { return s.get(name); }) : Promise.resolve(memory[name]); }
  function keep(name, k) { return root.indexedDB ? tx("readwrite", function (s) { return s.put(k, name); }) : Promise.resolve(memory[name] = k); }
  function browserKeys(site) {
    var name = "me:" + site;
    return stored(name).then(function (k) {
      if (k) return k;
      var sig, enc, pub = {};
      return S.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]).then(function (x) { sig = x;
        return S.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]); }).then(function (x) { enc = x;
        return S.exportKey("jwk", sig.publicKey); }).then(function (j) { pub.sign = j;
        return S.exportKey("jwk", enc.publicKey); }).then(function (j) { pub.enc = j;
        [pub.sign, pub.enc].forEach(function (x) { delete x.key_ops; delete x.ext; });
        return S.exportKey("spki", sig.publicKey); }).then(function (spki) { return S.digest("SHA-256", spki); }).then(function (d) {
        k = { sig: sig.privateKey, enc: enc.privateKey, pub: pub, fp: hex(d).slice(0, 16), made: new Date().toISOString() };
        return keep(name, k).then(function () { return k; });
      });
    });
  }
  // The seal: AES-GCM 256 over the text, its key wrapped with RSA-OAEP SHA-256 to the recipient.
  function seal(pem, text) {
    var aes, iv = (root.crypto || globalThis.crypto).getRandomValues(new Uint8Array(12)), c;
    return S.importKey("spki", unpem(pem), { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]).then(function (pub) {
      return S.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt"]).then(function (k) { aes = k;
        return S.encrypt({ name: "AES-GCM", iv: iv, tagLength: 128 }, aes, te.encode(text)); }).then(function (x) { c = x;
        return S.exportKey("raw", aes); }).then(function (raw) { return S.encrypt({ name: "RSA-OAEP" }, pub, raw); }).then(function (w) {
        return btoa(JSON.stringify({ v: 2, w: b64(w), i: b64(iv), c: b64(c) }));
      });
    });
  }
  function check(cfg) {
    return S.digest("SHA-256", unpem(cfg.recipient.encrypt)).then(function (d) { return "sha256:" + hex(d).slice(0, 16) === cfg.recipient.fingerprint; });
  }
  function load(url) {
    return fetch(url, { cache: "no-store" }).then(function (r) { if (!r.ok) throw new Error("the lane's settings did not load (" + r.status + ")"); return r.json(); }).then(function (cfg) {
      if (!/^https:\/\/dev\.send\.sgraph\.ai$/.test(cfg.endpoint) || !/^[a-z0-9]{6,32}$/.test(cfg.vault_id) || !/^[0-9a-f]{64}$/.test(cfg.append_token)) throw new Error("the lane's settings are not valid");
      return cfg;
    });
  }
  function send(cfg, text, extra) {
    var id = hex((root.crypto || globalThis.crypto).getRandomValues(new Uint8Array(8))), keys, items;
    return check(cfg).then(function (ok) {
      if (!ok) throw new Error("the feedback agent's key on this site does not match its fingerprint; nothing was sent");
      return browserKeys(cfg.site);
    }).then(function (k) {
      keys = k;
      var m = { type: "sws.link/v2", id: id, site: cfg.site, page: (root.location && root.location.pathname) || "/", sent_at: new Date().toISOString(), text: String(text) };
      Object.keys(extra || {}).forEach(function (x) { if (!(x in m)) m[x] = extra[x]; });
      items = JSON.stringify(m);
      return S.sign({ name: "ECDSA", hash: "SHA-256" }, keys.sig, te.encode(items));
    }).then(function (sig) {
      var outer = { type: "sws.link/v2", site: cfg.site, browser: { fp: keys.fp, sign: keys.pub.sign, enc: keys.pub.enc }, signed: { alg: "ECDSA-P256-SHA256-P1363", sig: b64(sig) }, items_json: items };
      return seal(cfg.recipient.encrypt, JSON.stringify(outer));
    }).then(function (env) {
      var body = JSON.stringify({ append_token: cfg.append_token, payload: btoa(env) });
      if (body.length > MAX_REQUEST) throw new Error("the message is too long for the lane; share fewer parts");
      return fetch(cfg.endpoint + "/api/vault/append/write/" + cfg.vault_id, { method: "POST", headers: { "Content-Type": "application/json" }, body: body, credentials: "omit" });
    }).then(function (r) {
      if (!r.ok) throw new Error(r.status === 413 ? "the message is too long" : r.status === 404 ? "the lane no longer takes messages; tell aws.c" : "the lane answered " + r.status);
      return { id: id, fp: keys.fp };
    });
  }
  root.FeedbackLane = { load: load, check: check, send: send, seal: seal };
})(typeof window !== "undefined" ? window : globalThis);
