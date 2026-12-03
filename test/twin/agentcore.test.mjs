// The twin's AgentCore Runtime and Bedrock streaming on the wire (site/twin.js), without the API layer: the
// InvokeAgentRuntime reply is text/event-stream with one "data: " JSON line and a blank line per event, the session id
// header, the same input giving the same events (no randomness in what the agent "sees"), screenshots that are plain
// SVG with no script or link out, no real site fetched; ConverseStream for template v3.1's proposed models-run role,
// a session policy naming one model refusing another, and InvokeModelWithResponseStream as the action IAM checks.
// Node only, no network. Run: node test/twin/agentcore.test.mjs
import { readFileSync } from "node:fs"; import vm from "node:vm";
const R = new URL("../../site/", import.meta.url);
let passed = 0; const fail = (m) => { console.error("FAIL", m); process.exit(1); }; const ok = (c, m) => { if (!c) fail(m); passed++; };
const fetched = [];
const store = {}; const ctx = { TextEncoder, TextDecoder, ReadableStream, Uint8Array, Uint32Array, DataView, ArrayBuffer, Blob, Response, Headers, URL, URLSearchParams, CompressionStream, DecompressionStream, Promise, Error, TypeError, JSON, Date, Math, Number, String, RegExp, Object, Array, Map, Set, setTimeout, crypto: globalThis.crypto, console, btoa, atob, BigInt,
  location: { search: "?twin", origin: "http://localhost" }, localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
  fetch: (u) => { fetched.push(String(u)); throw new Error("a request left the page"); }, document: { baseURI: "http://localhost/" } };
ctx.window = ctx; ctx.globalThis = ctx; vm.createContext(ctx);
for (const f of ["sigv4.js", "roles-data.js", "roles.js", "twin-roles.js", "twin.js", "transport.js", "api/eventstream.js"]) vm.runInContext(readFileSync(new URL(f, R), "utf8"), ctx, { filename: f });
await ctx.AwsTwin.ready();
const A = ctx.AwsTwin.account, RT = "arn:aws:bedrock-agentcore:us-east-1:" + A + ":runtime/twin_web_agent-Tw1nW3bAg3";
async function assume(name, extra) {
  const body = new URLSearchParams(Object.assign({ Action: "AssumeRoleWithWebIdentity", Version: "2011-06-15", RoleArn: "arn:aws:iam::" + A + ":role/" + name, RoleSessionName: "plan-abc123-s1", WebIdentityToken: "twin", DurationSeconds: "900" }, extra || {})).toString();
  const r = await ctx.AwsTransport.fetch("https://sts.amazonaws.com/", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body });
  const t = await r.text(), v = (g) => (new RegExp("<" + g + ">([^<]*)</" + g + ">").exec(t) || [])[1];
  if (!r.ok) fail("assume " + name + ": " + t);
  return { accessKeyId: v("AccessKeyId"), secretAccessKey: v("SecretAccessKey"), sessionToken: v("SessionToken") };
}
async function call(c, url, headers, body, service) {
  const h = await ctx.SigV4.sign({ method: "POST", url, headers, body }, c, new URL(url).host.split(".")[1], service);
  return ctx.AwsTransport.fetch(url, { method: "POST", headers: h, body });
}
const agents = await assume("sws-aws-platform-agents-run");
const inv = "https://bedrock-agentcore.us-east-1.amazonaws.com/runtimes/" + encodeURIComponent(RT) + "/invocations";
const sid = "sws-0123456789abcdef0123456789abcdef";
const input = JSON.stringify({ task: "Find the contact page", url: "https://news.example.net/today" });
const once = async () => { const r = await call(agents, inv, { "content-type": "application/json", accept: "text/event-stream", "x-amzn-bedrock-agentcore-runtime-session-id": sid }, input, "bedrock-agentcore"); return { r, t: await r.text() }; };
const a = await once();
ok(a.r.status === 200 && a.r.headers.get("content-type") === "text/event-stream" && a.r.headers.get("x-amzn-bedrock-agentcore-runtime-session-id") === sid, "SSE with the session id");
const blocks = a.t.split("\n\n").filter(Boolean);
ok(blocks.every((b) => /^data: \{.*\}$/.test(b)), "one data line of JSON per event, a blank line after each");
const ev = blocks.map((b) => JSON.parse(b.slice(6)));
ok(ev.at(-1).type === "done" && ev.at(-1).steps === ev.filter((e) => e.type === "step" || e.type === "screenshot").length, "done counts the steps");
ok(ev.some((e) => e.type === "step" && e.action === "click" && e.url === "https://news.example.net/contact"), "followed contact");
const b = await once(), evB = b.t.split("\n\n").filter(Boolean).map((x) => JSON.parse(x.slice(6)));
ok(JSON.stringify(evB.slice(1)) === JSON.stringify(ev.slice(1)) && /turn 2/.test(evB[0].text), "the same input gives the same steps; the session counts turns");
for (const s of ev.filter((e) => e.type === "screenshot")) {
  const svg = Buffer.from(s.data, "base64").toString();
  ok(/^<svg [^>]*xmlns="http:\/\/www.w3.org\/2000\/svg"/.test(svg) && !/<script|href=|on[a-z]+=|<foreignObject|<image/i.test(svg), "a screenshot is plain SVG: no script, link or embedded content");
}
const evil = JSON.stringify({ task: "<script>alert(1)</script> pricing", url: "https://x.example.org/\"><script>" });
const e2 = await call(agents, inv, { "content-type": "application/json", accept: "text/event-stream" }, evil, "bedrock-agentcore");
const shots = (await e2.text()).split("\n\n").filter(Boolean).map((x) => JSON.parse(x.slice(6))).filter((e) => e.type === "screenshot");
ok(shots.length && shots.every((s) => !/<script/i.test(Buffer.from(s.data, "base64").toString())), "text from the task or address is escaped in a screenshot");
ok(fetched.length === 0, "no request left the page");

// ConverseStream with the proposed models-run role, its session policy naming one model.
const pol = JSON.stringify({ Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"], Resource: "arn:aws:bedrock:eu-west-2::foundation-model/twin.echo-small-v1" }] });
const run = await assume("sws-aws-platform-models-run", { Policy: pol });
const body = JSON.stringify({ messages: [{ role: "user", content: [{ text: "hi" }] }] });
const good = await call(run, "https://bedrock-runtime.eu-west-2.amazonaws.com/model/twin.echo-small-v1/converse-stream", { "content-type": "application/json" }, body, "bedrock");
const msgs = ctx.AwsEventStream.decoder().push(new Uint8Array(await good.arrayBuffer()));
ok(good.status === 200 && msgs[0].event === "messageStart", "models-run streams the model its session policy names");
const other = await call(run, "https://bedrock-runtime.eu-west-2.amazonaws.com/model/eu.twin.echo-large-v1/converse-stream", { "content-type": "application/json" }, body, "bedrock");
const ot = await other.json();
ok(other.status === 403 && /InvokeModelWithResponseStream/.test(ot.message) && /inference-profile\/eu.twin.echo-large-v1/.test(ot.message), "another model refused, in IAM's words: " + ot.message);
const look = await assume("sws-aws-platform-read-models");
const lr = await call(look, "https://bedrock-runtime.eu-west-2.amazonaws.com/model/twin.echo-small-v1/converse", { "content-type": "application/json" }, body, "bedrock");
ok(lr.status === 403 && (await lr.json()).__type === "AccessDeniedException", "read-models may not run a model");
console.log("OK (twin agentcore and streaming: " + passed + " checks)");
