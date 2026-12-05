// The Models tab (site/consoles.js) against the twin, as it will be once iam.aws.a's catalogue has the three proposed
// roles (docs/models/01-roles.md, 02-agentcore.md). This test adds them to the bundled catalogue as it is served
// (site/iam/catalogue.json is iam.aws.a's and is not edited): read-models lists, models-run streams a reply with
// ConverseStream (the text grows on the page before it ends), agents-run runs the twin's agent and its steps and
// screenshots appear as they stream in. Each run holds its change role for one plan step, under its session policy.
// Nothing leaves the page; phone width does not scroll sideways. Run: node test/models.e2e.cjs
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..", "site");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const ROLES = [
  { id: "read-models", area: "Models", kind: "area", risk: "look", name: "See models", status: "v3", role_name: "sws-aws-platform-read-models", duration_seconds: 3600, stored: "never", tabs: ["Models"] },
  { id: "models-run", area: "Models", kind: "use case", risk: "change-wide", name: "Run a model", status: "v3", role_name: "sws-aws-platform-models-run", duration_seconds: 900, stored: "never", tabs: ["Models"],
    session_policy_words: "limited to: model <model>",
    session_policy: { Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"], Resource: ["arn:aws:bedrock:*::foundation-model/<model>", "arn:aws:bedrock:*:*:inference-profile/<model>"] }] } },
  { id: "agents-run", area: "Models", kind: "use case", risk: "change-wide", name: "Run an agent", status: "v3", role_name: "sws-aws-platform-agents-run", duration_seconds: 900, stored: "never", tabs: ["Models"],
    session_policy_words: "limited to: agent runtime <runtime>",
    session_policy: { Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: "bedrock-agentcore:InvokeAgentRuntime", Resource: ["<runtime>", "<runtime>/runtime-endpoint/*"] }] } }
];
const srv = http.createServer((q, s) => {
  let p = path.join(root, decodeURIComponent(q.url.split("?")[0])); if (p.endsWith("/")) p += "index.html";
  if (!fs.existsSync(p)) { s.writeHead(404, { "content-type": "text/html" }); return s.end(fs.readFileSync(path.join(root, "404.html"))); } // as GitHub Pages
  let body = fs.readFileSync(p);
  if (p.endsWith("roles-data.js")) body = Buffer.concat([body, Buffer.from("\n;window.ROLES_CATALOGUE.roles.push.apply(window.ROLES_CATALOGUE.roles, " + JSON.stringify(ROLES) + ");\n")]);
  s.writeHead(200, { "content-type": types[path.extname(p)] || "application/octet-stream" }); s.end(body);
}).listen(0);
const fail = (m) => { throw new Error(m); };
(async () => {
  const br = await chromium.launch(); const pg = await br.newPage({ viewport: { width: 1200, height: 900 } });
  const errors = [], outside = [], sts = [];
  pg.on("pageerror", (e) => errors.push(e.message));
  pg.on("request", (r) => { const h = new URL(r.url()).hostname; if (h !== "localhost") outside.push(h); });
  await pg.goto(`http://localhost:${srv.address().port}/?twin`);
  await pg.waitForSelector("#step1-done:not([hidden])");
  // Watch the STS calls the page makes, in the page (the twin answers them there).
  await pg.evaluate(() => { const f = AwsTransport.fetch; window.__sts = []; AwsTransport.fetch = (u, i) => { if (/sts\.amazonaws\.com/.test(u)) window.__sts.push(Object.fromEntries(new URLSearchParams(i.body))); return f(u, i); }; });
  await pg.click("#tab-models");
  await pg.waitForFunction(() => /\bok\b/.test(document.querySelector("#console-models .status").className), null, { timeout: 20000 });
  const body = await pg.textContent("#console-models .console-body");
  if (!/Chat with a model/.test(body) || !/Models in us-east-1 \(4\)/.test(body) || !/Agents: browse a site/.test(body)) fail("models tab: " + body.slice(0, 300));

  // Chat, streamed: the reply's text is on the page before the call ends, then it is the whole reply.
  await pg.selectOption("#console-models select[aria-label=Model]", { label: "Twin Twin Echo Small (twin.echo-small-v1)" });
  await pg.fill("#console-models textarea[aria-label='Your message']", "hello from the end to end test");
  await pg.click("#console-models .chat-card button:has-text('Send')");
  const partial = await pg.waitForFunction(() => { const t = document.querySelectorAll("#console-models .chat-turn.assistant .chat-text"); const s = document.querySelector("#console-models .chat-card .status"); return t.length && t[0].textContent && !/\bok\b/.test(s.className) ? t[0].textContent : false; }, null, { timeout: 15000, polling: 5 });
  const mid = await partial.jsonValue();
  await pg.waitForFunction(() => /\bok\b/.test(document.querySelector("#console-models .chat-card .status").className), null, { timeout: 15000 });
  const reply = await pg.textContent("#console-models .chat-turn.assistant");
  if (!/^Twin reply/.test(mid) || !reply.includes(mid) || !/Streamed\. Stopped: end_turn/.test(reply)) fail("streamed chat: mid " + JSON.stringify(mid) + " / " + reply);

  // The agent: steps and screenshots stream in; the answer comes last.
  await pg.fill("#console-models textarea[aria-label='Task for the agent']", "Find their pricing");
  await pg.fill("#console-models input[aria-label='Address the agent starts at']", "https://shop.example.org/");
  await pg.click("#console-models button:has-text('Run the agent')");
  await pg.waitForFunction(() => document.querySelectorAll("#console-models .agent-steps li").length >= 2 && !/\bok\b/.test(document.querySelector("#console-models .agent-card .status").className), null, { timeout: 15000, polling: 5 });
  await pg.waitForFunction(() => /\bok\b/.test(document.querySelector("#console-models .agent-card .status").className), null, { timeout: 15000 });
  const run = await pg.textContent("#console-models .agent-card");
  const shots = await pg.$$eval("#console-models .agent-shot", (x) => x.map((i) => ({ ok: i.complete && i.naturalWidth > 0, src: i.src.slice(0, 26) })));
  if (!/navigate/.test(run) || !/click/.test(run) || !/shop\.example\.org\/pricing/.test(run) || !/Twin answer \(synthetic\)/.test(run) || !/Twin run\. Done\./.test(run)) fail("agent run: " + run.slice(0, 400));
  if (shots.length !== 2 || !shots.every((s) => s.ok && s.src === "data:image/svg+xml;base64,")) fail("screenshots: " + JSON.stringify(shots));

  // Each run held its change role for one plan step, under its own session policy.
  const calls = await pg.evaluate(() => window.__sts);
  const run1 = calls.find((c) => /models-run$/.test(c.RoleArn)), ag = calls.find((c) => /agents-run$/.test(c.RoleArn));
  if (!run1 || !/^plan-[0-9a-f]{6}-s1$/.test(run1.RoleSessionName) || run1.DurationSeconds !== "900" || !/foundation-model\/twin\.echo-small-v1/.test(run1.Policy)) fail("models-run session: " + JSON.stringify(run1));
  if (!ag || !/^plan-[0-9a-f]{6}-s1$/.test(ag.RoleSessionName) || !/runtime\/twin_web_agent-Tw1nW3bAg3/.test(ag.Policy)) fail("agents-run session: " + JSON.stringify(ag));

  // Phone width: no sideways scroll with screenshots on the page.
  await pg.setViewportSize({ width: 390, height: 844 });
  const wide = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (wide > 1) fail("phone width scrolls sideways by " + wide + " px");
  if (errors.length) fail("page errors: " + errors.join(" | "));
  if (outside.length) fail("the twin reached outside the page: " + [...new Set(outside)].join(", "));
  console.log("OK (models: list, a streamed chat reply, an agent run with steps and screenshots as they arrive, one plan step per run with its session policy; nothing left the page)");
  await br.close(); srv.close();
})().catch((e) => { console.error("FAIL", e.message); process.exit(1); });
