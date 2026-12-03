// AwsEventStream (site/api/eventstream.js), AWS's event stream encoding: the one complete message AWS publishes in the
// Amazon Transcribe Developer Guide (streaming-setting-up.html: :date and :chunk-signature headers, empty payload)
// decodes with both CRCs checked; a message split at every byte boundary decodes the same; a changed byte, a wrong
// length or a cut-off stream is refused; the twin's encoder (twin.js, written separately) meets this decoder on the
// wire for every header value type it uses. Node 22, no network. Run: node test/api/eventstream.test.mjs
import { readFileSync } from "node:fs";
import vm from "node:vm";

const ctx = { TextEncoder, TextDecoder, Uint8Array, Uint32Array, DataView, ArrayBuffer, Date, Math, Number, String, Object, Array, JSON, Error, TypeError, BigInt, console };
ctx.window = ctx; ctx.globalThis = ctx; vm.createContext(ctx);
vm.runInContext(readFileSync(new URL("../../site/api/eventstream.js", import.meta.url), "utf8"), ctx, { filename: "eventstream.js" });
const ES = ctx.AwsEventStream;
let failures = 0, passed = 0;
const ok = (c, m) => { if (c) passed++; else { failures++; console.error("FAIL", m); } };
const throws = (f, re, m) => { try { f(); ok(false, m + ": did not throw"); } catch (e) { ok(re.test(e.message), m + ": " + e.message); } };
const b64 = (s) => new Uint8Array(Buffer.from(s, "base64"));

// AWS's published message (Transcribe guide, "Setting up an HTTP/2 stream", the signed message frame).
const aws = b64("AAAAUwAAAEP1RHpYBTpkYXRlCAAAAWiXUkMLEDpjaHVuay1zaWduYXR1cmUGACCt6Zy+uymwEK2SrLp/zVBI5eGn83jdBwCaRUBJA+eaDafqjqI=");
ok(ES.crc32(new TextEncoder().encode("123456789")) === 0xcbf43926, "CRC32 check value (gzip)");
const m = ES.decode(aws);
ok(m.headers[":date"].toISOString() === "2019-01-29T01:56:17.291Z", ":date is the timestamp AWS prints beside it (2019-01-29T01:56:17.291Z): " + m.headers[":date"].toISOString());
ok(m.headers[":chunk-signature"].length === 32, ":chunk-signature is 32 bytes");
ok(Buffer.from(m.headers[":chunk-signature"]).toString("hex").startsWith("ade99cbebb29b010"), "signature bytes");
ok(m.payload.length === 0, "empty payload (the end frame)");
for (let cut = 1; cut < aws.length; cut++) {
  const d = ES.decoder(); const a = d.push(aws.slice(0, cut)), b = d.push(aws.slice(cut)); d.end();
  if (a.length !== 0 || b.length !== 1) { ok(false, "split at " + cut); break; }
}
passed++;
const two = new Uint8Array(aws.length * 2); two.set(aws); two.set(aws, aws.length);
ok(ES.decoder().push(two).length === 2, "two messages in one chunk");
const bent = aws.slice(); bent[40] ^= 1;
throws(() => ES.decode(bent), /message CRC/, "a changed header byte is refused");
const pre = aws.slice(); pre[7] ^= 1;
throws(() => ES.decode(pre), /prelude CRC/, "a changed length is refused");
throws(() => ES.decode(aws.slice(0, 50)), /length says/, "a short message is refused");
throws(() => { const d = ES.decoder(); d.push(aws.slice(0, 30)); d.end(); }, /left over/, "a stream cut inside a message is refused");

// The twin's encoder, through the twin's ConverseStream, meets this decoder.
const tctx = { TextEncoder, TextDecoder, Uint8Array, Uint32Array, DataView, ArrayBuffer, Blob, Response, Headers, URL, URLSearchParams, ReadableStream,
  CompressionStream, DecompressionStream, Promise, Error, TypeError, JSON, Date, Math, Number, String, RegExp, Object, Array, setTimeout, crypto: globalThis.crypto, console, btoa,
  location: { search: "?twin&roles=v2.2", origin: "https://example.test" }, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, fetch: () => { throw new Error("a request left the page"); } };
tctx.window = tctx; tctx.globalThis = tctx; vm.createContext(tctx);
for (const f of ["sigv4.js", "twin.js", "transport.js"]) vm.runInContext(readFileSync(new URL("../../site/" + f, import.meta.url), "utf8"), tctx, { filename: f });
await tctx.AwsTwin.ready();
const sts = await tctx.AwsTransport.fetch("https://sts.amazonaws.com/", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ Action: "AssumeRoleWithWebIdentity", RoleArn: "arn:aws:iam::" + tctx.AwsTwin.account + ":role/sws-aws-platform-change", RoleSessionName: "t", WebIdentityToken: "twin", Version: "2011-06-15" }).toString() });
const st = await sts.text(), g = (k) => (new RegExp("<" + k + ">([^<]*)</" + k + ">").exec(st) || [])[1];
const creds = { accessKeyId: g("AccessKeyId"), secretAccessKey: g("SecretAccessKey"), sessionToken: g("SessionToken") };
const url = "https://bedrock-runtime.eu-west-2.amazonaws.com/model/twin.echo-small-v1/converse-stream", body = JSON.stringify({ messages: [{ role: "user", content: [{ text: "hello stream" }] }] });
const r = await tctx.AwsTransport.fetch(url, { method: "POST", headers: await tctx.SigV4.sign({ method: "POST", url, headers: { "content-type": "application/json" }, body }, creds, "eu-west-2", "bedrock"), body });
ok(r.headers.get("content-type") === "application/vnd.amazon.eventstream", "event stream content type");
const raw = new Uint8Array(await r.arrayBuffer()), msgs = ES.decoder().push(raw);
ok(msgs.length >= 5 && msgs.every((x) => x.type === "event" && x.headers[":content-type"] === "application/json"), "every message an event with a JSON payload");
ok(msgs[0].event === "messageStart" && msgs.at(-1).event === "metadata" && msgs.at(-2).event === "messageStop" && msgs.at(-3).event === "contentBlockStop", "events in AWS's order: " + msgs.map((x) => x.event).join(","));
ok(msgs.at(-1).json().usage.outputTokens > 0, "metadata carries usage");

console.log(failures ? failures + " failed, " + passed + " passed" : "OK (event stream: " + passed + " checks)");
process.exit(failures ? 1 : 0);
