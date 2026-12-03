// FeedbackLane (site/api/feedback-lane.js): a message is sealed to the recipient's key and signed by the browser's key,
// in feedback.b's sws.link/v2 shape; the POST is exactly { append_token, payload } with credentials omitted and only
// Content-Type; a recipient key whose fingerprint is not the config's is refused before anything is sent; the real
// config (site/feedback/inbox.json) names feedback.c's key and the page's CSP allows that one lane path only.
// Node 22, no network. Run: node test/feedback-lane.test.mjs
import { readFileSync } from "node:fs";
import vm from "node:vm";
const S = globalThis.crypto.subtle;
let failures = 0, passed = 0;
const ok = (c, m) => { if (c) passed++; else { failures++; console.error("FAIL", m); } };
const calls = [];
const ctx = { crypto: globalThis.crypto, TextEncoder, TextDecoder, Uint8Array, btoa, atob, JSON, Promise, Error, Object, Array, String, Date, Math,
  location: { pathname: "/" }, fetch: async (url, init) => { calls.push({ url, init }); return new Response("{}", { status: 200 }); } };
ctx.globalThis = ctx; ctx.window = ctx;
vm.createContext(ctx);
vm.runInContext(readFileSync(new URL("../site/api/feedback-lane.js", import.meta.url), "utf8"), ctx);
const L = ctx.FeedbackLane;

const kp = await S.generateKey({ name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["encrypt", "decrypt"]);
const spki = new Uint8Array(await S.exportKey("spki", kp.publicKey));
const pem = "-----BEGIN PUBLIC KEY-----\n" + Buffer.from(spki).toString("base64").replace(/(.{64})/g, "$1\n") + "\n-----END PUBLIC KEY-----\n";
const fp = "sha256:" + Buffer.from(await S.digest("SHA-256", spki)).toString("hex").slice(0, 16);
const cfg = { agent: "test", site: "aws-platform", endpoint: "https://dev.send.sgraph.ai", vault_id: "abc123", append_token: "a".repeat(64), recipient: { fingerprint: fp, encrypt: pem } };

ok(await L.check(cfg), "the right key passes");
const r = await L.send(cfg, "Please chart the costs.", { to: "billing", subject: "Costs" });
ok(calls.length === 1 && calls[0].url === "https://dev.send.sgraph.ai/api/vault/append/write/abc123", "one POST to the lane");
const init = calls[0].init;
ok(init.method === "POST" && init.credentials === "omit" && JSON.stringify(Object.keys(init.headers)) === '["Content-Type"]', "no credentials, one header");
const body = JSON.parse(init.body);
ok(JSON.stringify(Object.keys(body)) === '["append_token","payload"]' && body.append_token === cfg.append_token, "body is token and payload only");
// open it as the recipient would
const env = JSON.parse(Buffer.from(Buffer.from(body.payload, "base64").toString(), "base64").toString());
ok(env.v === 2, "sgit hybrid v2");
const raw = await S.decrypt({ name: "RSA-OAEP" }, kp.privateKey, Buffer.from(env.w, "base64"));
const aes = await S.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
const outer = JSON.parse(new TextDecoder().decode(await S.decrypt({ name: "AES-GCM", iv: Buffer.from(env.i, "base64") }, aes, Buffer.from(env.c, "base64"))));
ok(outer.type === "sws.link/v2" && outer.site === "aws-platform" && outer.browser.fp === r.fp && outer.signed.alg === "ECDSA-P256-SHA256-P1363", "outer shape");
const m = JSON.parse(outer.items_json);
ok(m.text === "Please chart the costs." && m.to === "billing" && m.subject === "Costs" && m.id === r.id && m.type === "sws.link/v2", "the message inside");
const vk = await S.importKey("jwk", outer.browser.sign, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
ok(await S.verify({ name: "ECDSA", hash: "SHA-256" }, vk, Buffer.from(outer.signed.sig, "base64"), new TextEncoder().encode(outer.items_json)), "signed by the browser's key");
// the same browser key next time
await L.send(cfg, "again"); ok(JSON.parse(calls[1].init.body).payload && calls.length === 2, "second send");
// a wrong key is refused before sending
const bad = JSON.parse(JSON.stringify(cfg)); bad.recipient.fingerprint = "sha256:0000000000000000";
try { await L.send(bad, "x"); ok(false, "wrong key sent"); } catch (e) { ok(/does not match/.test(e.message) && calls.length === 2, "wrong key refused, nothing sent"); }

// the real settings and the page's CSP
const real = JSON.parse(readFileSync(new URL("../site/feedback/inbox.json", import.meta.url), "utf8"));
ok(real.agent === "feedback.c@SovereignWebsite.dinis" && real.recipient.fingerprint === "sha256:b5b5c8df2bdb9c80" && await L.check(real), "feedback.c's key, fingerprint checked");
ok(/^[0-9a-f]{64}$/.test(real.append_token) && real.endpoint === "https://dev.send.sgraph.ai", "lane settings");
const html = readFileSync(new URL("../site/index.html", import.meta.url), "utf8");
const csp = /connect-src ([^;]+);/.exec(html)[1].split(" ");
ok(csp.includes("https://dev.send.sgraph.ai/api/vault/append/write/" + real.vault_id) && !csp.includes("https://dev.send.sgraph.ai") && !csp.some((x) => /sgraph\.ai\/?$/.test(x)), "CSP: the one lane path, never the bare host");

console.log(failures ? failures + " failed, " + passed + " passed" : "OK (feedback lane: " + passed + " checks)");
process.exit(failures ? 1 : 0);
