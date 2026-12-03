// AgentCoreApi (site/api/agentcore-api.js) over the twin's InvokeAgentRuntime (site/twin.js), through the real
// transport and SigV4: the request AWS's API reference describes (host, path with the ARN encoded, signing name
// "bedrock-agentcore", the session id header of 33 to 256 characters); the agent's events streamed as server-sent
// events, in order, as they arrive; screenshots only as base64 images; the JSON reply when only JSON is accepted;
// AWS's errors (404 for no runtime or endpoint, 400 for a short session id, 424 RuntimeClientError when the agent
// refuses its input, 403 for the read role); template v3.1's proposed agents-run role, narrowed by a session policy to
// one runtime; nothing noted in Event history (an open question for cloudtrail.aws.a). Node 22, no network.
// Run: node test/api/agentcore-api.test.mjs
import { readFileSync } from "node:fs";
import vm from "node:vm";

function twin(search) {
  const store = {};
  const ctx = {
    TextEncoder, TextDecoder, ReadableStream, Uint8Array, Uint32Array, DataView, ArrayBuffer, Blob, Response, Headers, URL, URLSearchParams,
    CompressionStream, DecompressionStream, Promise, Error, TypeError, JSON, Date, Math, Number, String, RegExp, Object, Array, Map, Set,
    setTimeout, crypto: globalThis.crypto, console, btoa, atob,
    location: { search, origin: "https://example.test" },
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    fetch: () => { throw new Error("a request left the page"); }, document: { baseURI: "https://example.test/" }
  };
  ctx.window = ctx; ctx.globalThis = ctx; vm.createContext(ctx);
  for (const f of ["sigv4.js", "roles-data.js", "roles.js", "twin-roles.js", "twin.js", "transport.js", "api/all.js", "api/agentcore-api.js", "api/cloudtrail-api.js"])
    vm.runInContext(readFileSync(new URL("../../site/" + f, import.meta.url), "utf8"), ctx, { filename: f });
  return ctx;
}
let failures = 0, passed = 0;
const ok = (c, m) => { if (c) passed++; else { failures++; console.error("FAIL", m); } };
const rejects = async (p, test, m) => { try { await p; ok(false, m + ": did not reject"); } catch (e) { ok(test(e), m + ": " + e.message); } };
async function assume(ctx, role, extra) {
  const r = await ctx.AwsTransport.fetch("https://sts.amazonaws.com/", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(Object.assign({ Action: "AssumeRoleWithWebIdentity", RoleArn: "arn:aws:iam::" + ctx.AwsTwin.account + ":role/" + role, RoleSessionName: "plan-abc123-s1", WebIdentityToken: "twin", DurationSeconds: "900", Version: "2011-06-15" }, extra || {})).toString() });
  const t = await r.text(), g = (k) => (new RegExp("<" + k + ">([^<]*)</" + k + ">").exec(t) || [])[1];
  return { status: r.status, text: t, creds: { accessKeyId: g("AccessKeyId"), secretAccessKey: g("SecretAccessKey"), sessionToken: g("SessionToken") } };
}
const sendAs = (ctx, creds, seen) => async (req) => { if (seen) seen.push(req); return ctx.AwsTransport.fetch(req.url, { method: req.method, headers: await ctx.SigV4.sign({ method: req.method, url: req.url, headers: req.headers, body: req.body }, creds, req.region, req.service), body: req.body || undefined }); };

// ---- template v2.2: the change role may invoke, the read role may not
let T = twin("?twin&roles=v2.2");
await T.AwsTwin.ready();
const A = T.AwsTwin.account, RT = "arn:aws:bedrock-agentcore:us-east-1:" + A + ":runtime/twin_web_agent-Tw1nW3bAg3";
const seen = [];
const api = T.AgentCoreApi(sendAs(T, (await assume(T, "sws-aws-platform-change")).creds, seen));
const events = [], arrived = [];
const t0 = Date.now();
const r1 = await api.invoke(RT, { task: "What does their pricing page say?", url: "https://shop.example.org/", onEvent: (e) => { events.push(e); arrived.push(Date.now() - t0); } });
const q = seen[0];
ok(q.url === "https://bedrock-agentcore.us-east-1.amazonaws.com/runtimes/" + encodeURIComponent(RT) + "/invocations" && q.method === "POST" && q.service === "bedrock-agentcore" && q.region === "us-east-1", "request shape: " + q.url);
ok(q.headers["x-amzn-bedrock-agentcore-runtime-session-id"].length >= 33 && q.headers["content-type"] === "application/json" && /text\/event-stream/.test(q.headers.accept), "headers");
ok(JSON.parse(q.body).task === "What does their pricing page say?" && JSON.parse(q.body).url === "https://shop.example.org/", "the agent's input");
ok(r1.sessionId === q.headers["x-amzn-bedrock-agentcore-runtime-session-id"], "the session id comes back");
const types = events.map((e) => e.type);
ok(types[0] === "status" && types.at(-1) === "done" && types.includes("step") && types.includes("screenshot") && types.includes("text"), "events in order: " + types.join(","));
ok(events.filter((e) => e.type === "step").map((e) => e.action).join() === "navigate,read,click", "navigate, read, then click the link the task names");
ok(events.some((e) => e.type === "step" && e.url === "https://shop.example.org/pricing"), "followed /pricing");
const shot = events.find((e) => e.type === "screenshot");
ok(shot.mime === "image/svg+xml" && /synthetic, no browser ran/.test(Buffer.from(shot.data, "base64").toString()), "a twin screenshot says it is synthetic");
ok(arrived.at(-1) - arrived[0] >= 100, "events arrive over time, not at once (" + (arrived.at(-1) - arrived[0]) + " ms)");
ok(/^Twin answer \(synthetic\)/.test(r1.answer) && r1.stopped === "end" && r1.answer === events.filter((e) => e.type === "text").map((e) => e.text).join(""), "the answer, built from its pieces");
const r2 = await api.invoke(RT, { task: "Look around", url: "https://shop.example.org/", sessionId: r1.sessionId, maxSteps: 2 });
ok(r2.stopped === "max_steps" && r2.events.filter((e) => e.type === "step" || e.type === "screenshot").length === 2, "maxSteps stops the agent");
ok(/Session turn 2/.test(r2.events[0].text), "the same session id continues the session");

// JSON when only JSON is accepted
const plain = await sendAs(T, (await assume(T, "sws-aws-platform-change")).creds)({ service: "bedrock-agentcore", region: "us-east-1", method: "POST",
  url: "https://bedrock-agentcore.us-east-1.amazonaws.com/runtimes/" + encodeURIComponent(RT) + "/invocations", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ task: "x", url: "https://a.example.org/" }) });
ok(plain.headers.get("content-type") === "application/json" && plain.headers.get("x-amzn-bedrock-agentcore-runtime-session-id").length >= 33 && /^Twin answer/.test((await plain.json()).answer), "a JSON reply, and a session id AWS made");

// AWS's errors
await rejects(api.invoke(RT.replace("us-east-1", "eu-west-2"), { task: "x", url: "https://a.example.org/" }), (e) => e.code === "ResourceNotFoundException" && e.status === 404, "no runtime in eu-west-2");
await rejects(api.invoke(RT.replace("Tw1nW3bAg3", "Nope000000"), { task: "x", url: "https://a.example.org/" }), (e) => e.code === "ResourceNotFoundException", "no such runtime");
await rejects(api.invoke(RT, { task: "x", url: "https://a.example.org/", qualifier: "beta" }), (e) => e.code === "ResourceNotFoundException" && /endpoint/.test(e.message), "no such endpoint");
await rejects(api.invoke(RT, { task: "x", url: "https://localhost/" }), (e) => e.code === "RuntimeClientError" && e.status === 424 && /public host/.test(e.message), "the agent refuses a private address: 424");
await rejects(api.invoke(RT, { task: "x", url: "https://a.example.org/", sessionId: "short" }), (e) => e instanceof T.TypeError || e instanceof TypeError, "a short session id refused before sending");
await rejects(api.invoke("arn:aws:bedrock:us-east-1:1:runtime/x", { task: "x", url: "https://a.example.org/" }), (e) => /not an AgentCore runtime ARN/.test(e.message), "the ARN checked");
await rejects(api.invoke(RT, { task: "  ", url: "https://a.example.org/" }), (e) => /task/.test(e.message), "a task is needed");
const short = await sendAs(T, (await assume(T, "sws-aws-platform-change")).creds)({ service: "bedrock-agentcore", region: "us-east-1", method: "POST",
  url: "https://bedrock-agentcore.us-east-1.amazonaws.com/runtimes/" + encodeURIComponent(RT) + "/invocations", headers: { "content-type": "application/json", "x-amzn-bedrock-agentcore-runtime-session-id": "too-short" }, body: "{}" });
ok(short.status === 400 && short.headers.get("x-amzn-errortype") === "ValidationException", "the twin refuses a session id under 33 characters");
await rejects(T.AgentCoreApi(sendAs(T, (await assume(T, "sws-aws-platform-read")).creds)).invoke(RT, { task: "x", url: "https://a.example.org/" }), (e) => e.code === "AccessDeniedException" && e.status === 403, "the read role may not invoke");
const unsigned = await T.AwsTransport.fetch("https://bedrock-agentcore.us-east-1.amazonaws.com/runtimes/x/invocations", { method: "POST", headers: {}, body: "{}" });
ok(unsigned.status === 403, "unsigned refused");

// Agent events are checked: unknown types dropped, screenshots only as base64 images, an error event fails the call.
const fake = (lines) => T.AgentCoreApi(() => Promise.resolve(new Response(lines.join("\n"), { status: 200, headers: { "content-type": "text/event-stream" } })));
const f1 = await fake(['data: {"type":"screenshot","mime":"text/html","data":"PGgxPg=="}', 'data: {"type":"weird"}', "event: x", ': comment', 'data: plain words', 'data: {"type":"done","answer":"A","steps":0}']).invoke(RT, { task: "x", url: "https://a.example.org/" });
ok(f1.events.map((e) => e.type).join() === "text,done" && f1.answer === "A", "only known events, images only: " + f1.events.map((e) => e.type).join());
await rejects(fake(['data: {"type":"status","text":"a"}', 'data: {"type":"error","message":"the site would not load"}']).invoke(RT, { task: "x", url: "https://a.example.org/" }), (e) => e.code === "AgentError" && /would not load/.test(e.message), "an error event fails the call");

// ---- template v3.1, the proposed agents-run role, its session policy naming one runtime
T = twin("?twin");
await T.AwsTwin.ready();
const pol = JSON.stringify({ Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: "bedrock-agentcore:InvokeAgentRuntime", Resource: [RT, RT + "/runtime-endpoint/DEFAULT"] }] });
const a3 = await assume(T, "sws-aws-platform-agents-run", { Policy: pol });
ok(a3.status === 200 && /^ASIATWINV3/.test(a3.creds.accessKeyId), "agents-run assumed with a session policy");
const v3 = T.AgentCoreApi(sendAs(T, a3.creds));
ok(/^Twin answer/.test((await v3.invoke(RT, { task: "x", url: "https://a.example.org/" })).answer), "agents-run invokes the runtime its session policy names");
const narrow = JSON.stringify({ Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: "bedrock-agentcore:InvokeAgentRuntime", Resource: RT.replace("Tw1nW3bAg3", "Other00000") }] });
await rejects(T.AgentCoreApi(sendAs(T, (await assume(T, "sws-aws-platform-agents-run", { Policy: narrow })).creds)).invoke(RT, { task: "x", url: "https://a.example.org/" }), (e) => e.code === "AccessDeniedException" && /session policy/.test(e.message), "a session policy for another runtime refuses this one");
await rejects(T.AgentCoreApi(sendAs(T, (await assume(T, "sws-aws-platform-models-run")).creds)).invoke(RT, { task: "x", url: "https://a.example.org/" }), (e) => e.code === "AccessDeniedException", "models-run may not invoke an agent");

// Event history: nothing noted until cloudtrail.aws.a says how AgentCore is recorded
const trail = await T.CloudTrailApi(sendAs(T, (await assume(T, "sws-aws-platform-read-activity")).creds)).events("us-east-1", { max: 50 });
ok(!trail.items.some((e) => /agentcore/.test(e.source)), "no AgentCore events invented in the trail");

console.log(failures ? failures + " failed, " + passed + " passed" : "OK (agentcore api: " + passed + " checks)");
process.exit(failures ? 1 : 0);
