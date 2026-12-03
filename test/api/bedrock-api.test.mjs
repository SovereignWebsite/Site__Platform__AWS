// BedrockApi (site/api/bedrock-api.js) over the twin, through the real transport and SigV4: the twin's models and
// inference profiles, Converse with the change role only (the read role is refused as IAM would), AWS's Converse rules
// (start with user, alternate, end with user; on-demand vs inference profile; text output only; maxTokens), usage,
// errors as "Code: message", the request shapes (hosts, signing name "bedrock", the model id encoded in the path),
// and the CloudTrail notes. Node 22, no network. Run: node test/api/bedrock-api.test.mjs
import { readFileSync } from "node:fs";
import vm from "node:vm";

const store = {};
const ctx = {
  TextEncoder, TextDecoder, ReadableStream, BigInt, Uint8Array, Uint32Array, DataView, ArrayBuffer, Blob, Response, Headers, URL, URLSearchParams,
  CompressionStream, DecompressionStream, Promise, Error, TypeError, JSON, Date, Math, Number, String, RegExp, Object, Array,
  setTimeout, crypto: globalThis.crypto, console, btoa,
  location: { search: "?twin", origin: "https://example.test" },
  localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
  fetch: () => { throw new Error("a request left the page"); }
};
ctx.window = ctx; ctx.globalThis = ctx;
vm.createContext(ctx);
for (const f of ["sigv4.js", "twin.js", "transport.js", "api/all.js", "api/eventstream.js", "api/bedrock-api.js", "api/cloudtrail-api.js"])
  vm.runInContext(readFileSync(new URL("../../site/" + f, import.meta.url), "utf8"), ctx, { filename: f });
const { BedrockApi, CloudTrailApi, AwsTwin } = ctx;
let failures = 0, passed = 0;
const ok = (c, m) => { if (c) passed++; else { failures++; console.error("FAIL", m); } };
const rejects = async (p, test, m) => { try { await p; ok(false, m + ": did not reject"); } catch (e) { ok(test(e), m + ": " + e.message); } };
const A = AwsTwin.account, R = "eu-west-2";
const assume = async (role) => {
  const r = await ctx.AwsTransport.fetch("https://sts.amazonaws.com/", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ Action: "AssumeRoleWithWebIdentity", RoleArn: "arn:aws:iam::" + A + ":role/" + role, RoleSessionName: "sws-aws-platform", WebIdentityToken: "twin", Version: "2011-06-15" }).toString() });
  const t = await r.text(), g = (k) => (new RegExp("<" + k + ">([^<]*)</" + k + ">").exec(t) || [])[1];
  return { accessKeyId: g("AccessKeyId"), secretAccessKey: g("SecretAccessKey"), sessionToken: g("SessionToken") };
};
const sendAs = (creds) => async (req) => ctx.AwsTransport.fetch(req.url, { method: req.method, headers: await ctx.SigV4.sign({ method: req.method, url: req.url, headers: req.headers, body: req.body }, creds, req.region, req.service), body: req.body || undefined });
await AwsTwin.ready();
const read = BedrockApi(sendAs(await assume("sws-aws-platform-read"))), change = BedrockApi(sendAs(await assume("sws-aws-platform-change")));

// models and profiles
const ms = await read.models(R);
ok(ms.items.length === 4 && ms.items.every((m) => m.provider === "Twin" && /^twin\./.test(m.id)), "four twin models, provider Twin");
const small = ms.items.find((m) => m.id === "twin.echo-small-v1"), large = ms.items.find((m) => m.id === "twin.echo-large-v1");
ok(small.onDemand && !small.viaProfile && small.arn === "arn:aws:bedrock:" + R + "::foundation-model/twin.echo-small-v1", "on-demand model shaped");
ok(!large.onDemand && large.viaProfile && large.input.join() === "TEXT,IMAGE", "profile-only model shaped");
const p1 = await read.profiles(R, { max: 1 });
ok(p1.items.length === 1 && p1.next === "1" && p1.items[0].id === "eu.twin.echo-large-v1" && p1.items[0].models.length === 3, "profiles page 1");
const p2 = await read.profiles(R, { max: 1, next: p1.next });
ok(p2.items.length === 1 && !p2.next && p2.items[0].id === "us.twin.echo-large-v1", "profiles page 2");

// converse
await rejects(read.converse(R, "twin.echo-small-v1", { messages: [{ role: "user", text: "hello" }] }), (e) => e.code === "AccessDeniedException" && e.status === 403, "the read role may not run a model");
const r1 = await change.converse(R, "twin.echo-small-v1", { system: "Be brief.", messages: [{ role: "user", text: "hello there twin" }], maxTokens: 400 });
ok(/^Twin reply \(synthetic/.test(r1.text) && r1.stopReason === "end_turn" && r1.usage.input === 5 && r1.usage.output > 0 && r1.usage.total === r1.usage.input + r1.usage.output, "a reply with usage: " + JSON.stringify(r1.usage));
ok(r1.message.role === "assistant" && r1.message.content[0].text === r1.text && r1.latencyMs > 0, "AWS's message kept to append");
const r2 = await change.converse(R, "eu.twin.echo-large-v1", { messages: [{ role: "user", text: "one" }, { message: r1.message }, { role: "user", text: "two" }], maxTokens: 5 });
ok(r2.stopReason === "max_tokens" && r2.usage.output === 5, "maxTokens stops the reply");
await rejects(change.converse(R, "twin.echo-large-v1", { messages: [{ role: "user", text: "x" }] }), (e) => e.code === "ValidationException" && /inference profile/.test(e.message), "profile-only model refused on demand");
await rejects(change.converse(R, "eu.twin.echo-small-v1", { messages: [{ role: "user", text: "x" }] }), (e) => e.code === "ValidationException" && /identifier is invalid/.test(e.message), "no such profile");
await rejects(change.converse(R, "twin.picture-v1", { messages: [{ role: "user", text: "x" }] }), (e) => e.code === "ValidationException", "image model refused");
await rejects(change.converse(R, "twin.nope", { messages: [{ role: "user", text: "x" }] }), (e) => e.status === 400, "unknown model");
await rejects(change.converse(R, "twin.echo-small-v1", { messages: [{ role: "assistant", text: "x" }] }), (e) => /start with a user/.test(e.message), "must start with user");
await rejects(change.converse(R, "twin.echo-small-v1", { messages: [{ role: "user", text: "a" }, { role: "user", text: "b" }] }), (e) => /alternate/.test(e.message), "must alternate");
await rejects(change.converse(R, "twin.echo-small-v1", { messages: [] }), (e) => e instanceof TypeError, "no messages");
await rejects(change.converse("not-a-region", "twin.echo-small-v1", { messages: [{ role: "user", text: "x" }] }), (e) => e instanceof TypeError, "region checked");
const unsigned = await ctx.AwsTransport.fetch("https://bedrock." + R + ".amazonaws.com/foundation-models", { method: "GET", headers: {} });
ok(unsigned.status === 403, "unsigned refused");

// ConverseStream: the same reply, arriving in pieces as AWS's event stream (decoded by site/api/eventstream.js)
const pieces = [];
const s1 = await change.converseStream(R, "twin.echo-small-v1", { system: "Be brief.", messages: [{ role: "user", text: "hello there twin" }], maxTokens: 400, onText: (soFar, p) => pieces.push([soFar, p]) });
ok(s1.streamed && s1.text === r1.text, "the streamed reply is the reply Converse gives");
ok(pieces.length > 3 && pieces.at(-1)[0] === s1.text && pieces.every((p, i) => i === 0 || p[0].length > pieces[i - 1][0].length), "the text grows piece by piece: " + pieces.length + " pieces");
ok(s1.stopReason === "end_turn" && s1.usage.input === 5 && s1.usage.output === r1.usage.output && s1.latencyMs > 0, "usage and stop from messageStop and metadata");
ok(s1.message.role === "assistant" && s1.message.content[0].text === s1.text, "the message to append");
const s2 = await change.converseStream(R, "eu.twin.echo-large-v1", { messages: [{ role: "user", text: "one" }], maxTokens: 4 });
ok(s2.stopReason === "max_tokens" && s2.usage.output === 4 && s2.text.split(" ").length === 4, "maxTokens stops a stream");
await rejects(change.converseStream(R, "twin.echo-small-v1", { messages: [{ role: "user", text: "please twin:stream-error now" }] }), (e) => e.code === "ModelStreamErrorException" && /on purpose/.test(e.message), "an exception mid-stream fails the call");
await rejects(change.converseStream(R, "twin.echo-legacy-v0", { messages: [{ role: "user", text: "x" }] }), (e) => e.code === "ValidationException" && /streaming/.test(e.message), "a model without streaming refused");
await rejects(read.converseStream(R, "twin.echo-small-v1", { messages: [{ role: "user", text: "x" }] }), (e) => e.code === "AccessDeniedException" && /InvokeModelWithResponseStream/.test(e.message), "the read role may not stream a model");
const recS = []; await BedrockApi((req) => { recS.push(req); return Promise.resolve(new Response(new Uint8Array(0), { status: 200 })); }).converseStream("us-east-1", "vendor.model-v1:0", { messages: [{ role: "user", text: "q" }] });
ok(recS[0].url === "https://bedrock-runtime.us-east-1.amazonaws.com/model/vendor.model-v1%3A0/converse-stream" && recS[0].service === "bedrock", "converse-stream request: " + recS[0].url);
await rejects(BedrockApi(() => Promise.resolve(new Response(new Uint8Array([0, 0, 0, 40, 0, 0]), { status: 200 }))).converseStream("us-east-1", "m.x", { messages: [{ role: "user", text: "q" }] }), (e) => /left over/.test(e.message), "a stream cut inside a message fails");

// request shapes, over a recording send
const seen = [];
const rec = BedrockApi((req) => { seen.push(req); return Promise.resolve(new Response(JSON.stringify({ output: { message: { role: "assistant", content: [{ text: "hi" }] } }, stopReason: "end_turn", usage: {} }), { status: 200 })); });
await rec.converse("us-east-1", "vendor.model-v1:0", { messages: [{ role: "user", text: "q" }], maxTokens: 10, temperature: 0.2 });
await rec.models("us-east-1");
ok(seen[0].url === "https://bedrock-runtime.us-east-1.amazonaws.com/model/vendor.model-v1%3A0/converse" && seen[0].service === "bedrock" && seen[0].method === "POST", "converse request: " + seen[0].url);
const body = JSON.parse(seen[0].body);
ok(body.messages[0].content[0].text === "q" && body.inferenceConfig.maxTokens === 10 && body.inferenceConfig.temperature === 0.2 && !body.system, "converse body");
ok(seen[1].url === "https://bedrock.us-east-1.amazonaws.com/foundation-models" && seen[1].service === "bedrock" && seen[1].method === "GET", "models request");
const err = BedrockApi(() => Promise.resolve(new Response(JSON.stringify({ message: "Too many requests" }), { status: 429, headers: { "x-amzn-errortype": "ThrottlingException:http://internal.amazon.com/coral/com.amazon.bedrock/" } })));
await rejects(err.models("us-east-1"), (e) => e.code === "ThrottlingException" && e.status === 429 && e.message === "ThrottlingException: Too many requests", "error from the header");

// CloudTrail notes what the site did
const trail = await CloudTrailApi(sendAs(await assume("sws-aws-platform-read"))).events(R, { attribute: { key: "EventSource", value: "bedrock.amazonaws.com" }, max: 50 });
const names = trail.items.map((e) => e.name);
ok(names.includes("Converse") && names.includes("ConverseStream") && names.includes("ListFoundationModels") && names.includes("ListInferenceProfiles"), "noted in the trail: " + [...new Set(names)].join(", "));
ok(trail.items.some((e) => e.name === "Converse" && e.role === "sws-aws-platform-change"), "Converse noted with the change role");

console.log(failures ? failures + " failed, " + passed + " passed" : "OK (bedrock api: " + passed + " checks)");
process.exit(failures ? 1 : 0);
