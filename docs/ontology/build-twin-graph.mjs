#!/usr/bin/env node
// Builds docs/ontology/twin-graph.json from the twin itself, so the graph never drifts from the data.
// ontology.aws.a@SovereignWebsite.dinis, 23 Nov 2026. Schema and terms: 2026-11-23__01-resource-ontology.md.
//
// It loads site/twin.js as the page does and asks it questions over the same AWS wire formats the page uses
// (Cloud Control, S3 ListObjectsV2 and GetObject, IAM GetRole, CloudFormation DescribeStacks, ListStackResources, ListExports, ListImports, GetTemplate).
// Nothing leaves this process: the twin answers in memory. No AWS is called and no credential is used; the
// twin only checks that a request carries a twin access key (ASIATWIN...), which is not a secret.
//
//   node docs/ontology/build-twin-graph.mjs                write twin-graph.json (demo pack "baseline")
//   node docs/ontology/build-twin-graph.mjs --pack attack  write twin-graph.attack.json (any pack in twin.js)
//   node docs/ontology/build-twin-graph.mjs --all          every pack, one file each
//   node docs/ontology/build-twin-graph.mjs --check --all  exit 1 if any file differs from the twin
//   node docs/ontology/build-twin-graph.mjs --stdout       print instead of writing
//
// Every edge says how we know it (evidence): api, template, content, naming, comment, or curated.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, inflateRawSync } from "node:zlib";
import { createHash } from "node:crypto";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const SITE = join(ROOT, "site");
const argv = process.argv.slice(2);
const args = new Set(argv);
const PACK = argv.includes("--pack") ? argv[argv.indexOf("--pack") + 1] : "baseline";
const OUT = join(HERE, PACK === "baseline" ? "twin-graph.json" : "twin-graph." + PACK + ".json");
if (args.has("--all")) {
  // The twin picks its pack when it loads, so each pack runs in its own process.
  const packs = Object.keys(JSON.parse(execFileSync(process.execPath, [fileURLToPath(import.meta.url), "--list-packs"]).toString()));
  let failed = false;
  for (const p of packs) {
    try { process.stdout.write(execFileSync(process.execPath, [fileURLToPath(import.meta.url), "--pack", p, ...argv.filter((a) => a !== "--all")], { stdio: ["ignore", "pipe", "pipe"] }).toString()); }
    catch (e) { process.stderr.write(String(e.stderr || e.message)); failed = true; }
  }
  process.exit(failed ? 1 : 0);
}

// ---- load the twin as the browser would ----
const twinSrc = readFileSync(join(SITE, "twin.js"), "utf8");
globalThis.window = globalThis;
globalThis.location = new URL("https://twin.local/?pack=" + encodeURIComponent(PACK));
globalThis.document = { baseURI: "https://twin.local/" };
globalThis.fetch = (u) => {
  const url = new URL(u);
  if (url.host !== "twin.local") return Promise.reject(new Error("no network: " + url.host)); // the twin only fetches its own template
  return Promise.resolve(new Response(readFileSync(join(SITE, url.pathname.slice(1)))));
};
(0, eval)(twinSrc);
// Privacy (Dinis Cruz, 23 Nov 2026 ~11:15 UTC, recorded in docs/data design 01): keep only the network of an
// address (/24, /48), never the address or a keyed hash. data.aws.a's own truncation, so both agree.
(0, eval)(readFileSync(join(SITE, "data", "extract.js"), "utf8"));
const NET = (ip) => globalThis.LogExtract.network(ip);
const KIND = (ua) => globalThis.LogExtract.agentKind(ua);
const twin = globalThis.AwsTwin;
if (args.has("--list-packs")) { process.stdout.write(JSON.stringify(twin.packs)); process.exit(0); }
if (twin.pack() !== PACK) { console.error("no such demo pack in site/twin.js: " + PACK + " (have: " + Object.keys(twin.packs).join(", ") + ")"); process.exit(2); }
const ACCOUNT = twin.account;

const AUTH = { authorization: "AWS4-HMAC-SHA256 Credential=ASIATWINREAD/20261123/eu-west-2/svc/aws4_request" };
async function call(url, init = {}) {
  const r = await twin.handle(url, { ...init, headers: { ...AUTH, ...(init.headers || {}) } });
  return { status: r.status, bytes: new Uint8Array(await r.arrayBuffer()) };
}
const text = (b) => new TextDecoder().decode(b);
const form = (o) => new URLSearchParams(o).toString();
const tag = (xml, name) => [...xml.matchAll(new RegExp("<" + name + ">([\\s\\S]*?)</" + name + ">", "g"))].map((m) => m[1]);
const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

// ---- the graph ----
const nodes = new Map(), edges = new Map();
function node(id, type, altitude, label, extra = {}) {
  const n = nodes.get(id) || { id, type, label, altitude };
  Object.assign(n, extra);
  nodes.set(id, n);
  return id;
}
function edge(from, rel, to, evidence, source, extra = {}) {
  const k = from + "\u0000" + rel + "\u0000" + to;
  // The same link from two sources keeps the stronger evidence (an API answer beats a template, and so on).
  const RANK = ["api", "template", "content", "naming", "comment", "curated"];
  const old = edges.get(k);
  if (!old || RANK.indexOf(evidence) < RANK.indexOf(old.evidence)) edges.set(k, { from, rel, to, evidence, source, ...extra });
  return k;
}
const ids = {
  account: "urn:sws:account:" + ACCOUNT,
  region: (r) => "urn:sws:region:" + r,
  bucket: (b) => "arn:aws:s3:::" + b,
  object: (b, k) => "arn:aws:s3:::" + b + "/" + k,
  prefix: (b, p) => "arn:aws:s3:::" + b + "/" + p + "*",
  role: (n) => "arn:aws:iam::" + ACCOUNT + ":role/" + n,
  vault: (v) => "urn:sws:vault:" + v,
  site: "urn:sws:site:demo",
};
node(ids.account, "account", "A2", ACCOUNT, { note: "the example account AWS uses in its own documentation; synthetic" });
function region(r, evidence, source) { node(ids.region(r), "region", "A2", r); edge(ids.region(r), "in", ids.account, evidence, source); return ids.region(r); }

// ---- S3: buckets (Cloud Control), objects (ListObjectsV2) ----
const CC = "https://cloudcontrolapi.eu-west-2.amazonaws.com/";
const cc = async (target, body) => JSON.parse(text((await call(CC, { method: "POST", headers: { "x-amz-target": "CloudApiService." + target }, body: JSON.stringify(body) })).bytes));
const buckets = (await cc("ListResources", { TypeName: "AWS::S3::Bucket" })).ResourceDescriptions.map((d) => d.Identifier).sort();
const GROUP = 50; // a folder with more keys than this is one node, so the graph stays readable
const objectsOf = {};
for (const b of buckets) {
  const props = JSON.parse((await cc("GetResource", { TypeName: "AWS::S3::Bucket", Identifier: b })).ResourceDescription.Properties);
  const r = /\.s3\.([a-z0-9-]+)\.amazonaws\.com$/.exec(props.RegionalDomainName)[1];
  node(ids.bucket(b), "bucket", "A2", b, { cfn_type: "AWS::S3::Bucket", browser_readable: !!props.CorsConfiguration });
  if (!props.CorsConfiguration) {
    // No CORS rule: a browser cannot read it until one is added. The page offers that fix; do the same here,
    // in the twin's memory only, so the graph can see inside the bucket.
    const rule = { CorsRules: [{ AllowedOrigins: ["https://twin.local"], AllowedMethods: ["GET", "HEAD"], AllowedHeaders: ["*"] }] };
    await cc("UpdateResource", { TypeName: "AWS::S3::Bucket", Identifier: b, PatchDocument: JSON.stringify([{ op: "add", path: "/CorsConfiguration", value: rule }]) });
  }
  edge(ids.bucket(b), "in", region(r, "api", "Cloud Control GetResource"), "api", "Cloud Control GetResource (RegionalDomainName)");
  const keys = [];
  let token = null;
  do {
    const base = b.includes(".") ? "https://s3.eu-west-2.amazonaws.com/" + b + "/" : "https://" + b + ".s3.eu-west-2.amazonaws.com/";
    const xml = text((await call(base + "?list-type=2" + (token ? "&continuation-token=" + token : ""))).bytes);
    tag(xml, "Contents").forEach((c) => keys.push({ key: unesc(tag(c, "Key")[0]), size: +tag(c, "Size")[0], modified: tag(c, "LastModified")[0] }));
    token = tag(xml, "IsTruncated")[0] === "true" ? tag(xml, "NextContinuationToken")[0] : null;
  } while (token);
  objectsOf[b] = keys;
  const byFolder = {};
  keys.forEach((o) => { const f = o.key.includes("/") ? o.key.slice(0, o.key.lastIndexOf("/") + 1) : ""; (byFolder[f] = byFolder[f] || []).push(o); });
  for (const [f, list] of Object.entries(byFolder)) {
    if (f && list.length > GROUP) {
      node(ids.prefix(b, f), "prefix", "A1", f + " (" + list.length + " objects)", { objects: list.length, bytes: list.reduce((s, o) => s + o.size, 0) });
      edge(ids.bucket(b), "holds", ids.prefix(b, f), "api", "S3 ListObjectsV2");
    } else list.forEach((o) => {
      node(ids.object(b, o.key), "object", "A1", o.key, { bytes: o.size, modified: o.modified });
      edge(ids.bucket(b), "holds", ids.object(b, o.key), "api", "S3 ListObjectsV2");
    });
  }
}
async function get(b, k) {
  const base = b.includes(".") ? "https://s3.eu-west-2.amazonaws.com/" + b + "/" : "https://" + b + ".s3.eu-west-2.amazonaws.com/";
  return (await call(base + k.split("/").map(encodeURIComponent).join("/"))).bytes;
}
const B = twin.buckets;

// ---- what the files say (content) ----
// config/site.yaml names its log destination
const yaml = text(await get(B.site, "config/site.yaml"));
const logsTo = /^logs:\s*s3:\/\/([^/\s]+)/m.exec(yaml);
if (logsTo) edge(ids.object(B.site, "config/site.yaml"), "refers_to", ids.bucket(logsTo[1]), "content", "config/site.yaml (logs: s3://...)");
// data/vaults.json lists the vaults
const vaults = JSON.parse(text(await get(B.site, "data/vaults.json"))).vaults;
node(ids.site, "site", "A3", "Demo site", { title: /<title>([^<]*)<\/title>/.exec(text(await get(B.site, "index.html")))?.[1] });
for (const v of vaults) {
  node(ids.vault(v.id), "vault", "A3", v.id, { files: v.files });
  edge(ids.object(B.site, "data/vaults.json"), "refers_to", ids.vault(v.id), "content", "data/vaults.json");
  edge(ids.vault(v.id), "in", region(v.region, "content", "data/vaults.json (region)"), "content", "data/vaults.json (region)");
  edge(ids.vault(v.id), "part_of", ids.site, "content", "data/vaults.json in the site's bucket");
}

// CloudFront logs: the key names the distribution; the lines name the paths and visitors
const DIST = (name) => "urn:sws:cloudfront-distribution:" + name; // a name only, from a log file's key
const DIST_ARN = (id) => "arn:aws:cloudfront::" + ACCOUNT + ":distribution/" + id; // CloudFront is global: no region in the ARN
const vaultPath = /^\/vault\/([^/]+)\/files/;
const visitors = new Set();
const perVault = {}; // vault -> requests for its paths
const countries = {}; // country -> requests (a field the stream's processor adds to each line)
const byIp = {}; // address -> { requests, refused, agents, files, vaults, first, last, paths }
let requests = 0;
const hostsIn = new Map(); // log object key -> host headers its records carry (for records without a distribution id)
for (const o of objectsOf[B.logs]) {
  const m = /\/([a-z0-9-]+)-\d{4}-\d\d-\d\d-\d\d-\d\d-\d\d\.gz$/.exec(o.key);
  const lines = text(gunzipSync(await get(B.logs, o.key))).trim().split("\n").map((l) => JSON.parse(l));
  requests += lines.length;
  lines.forEach((l) => {
    visitors.add(l.c_ip); // only counted; the address itself is never written
    const net = NET(l.c_ip);
    const a = (byIp[net] = byIp[net] || { requests: 0, refused: 0, agents: new Set(), files: new Set(), vaults: new Set(), paths: new Set(), first: l.timestamp, last: l.timestamp });
    a.requests++; if (l.sc_status >= 400 && l.sc_status < 500) a.refused++; // 4xx only: a 5xx is the site failing, not the client refused
    a.agents.add(KIND(l.cs_user_agent)); a.files.add(o.key); a.paths.add(l.cs_uri_stem);
    const v = /^\/vault\/([^/?]+)/.exec(l.cs_uri_stem)?.[1]; if (v) a.vaults.add(v);
    // Prefer the vault_id the processor wrote into the line; fall back to the path for lines without it.
    const vid = "vault_id" in l ? l.vault_id : v; if (vid) perVault[vid] = (perVault[vid] || 0) + 1;
    if (l.country) countries[l.country] = (countries[l.country] || 0) + 1;
    if (l.timestamp < a.first) a.first = l.timestamp; if (l.timestamp > a.last) a.last = l.timestamp;
  });
  const times = lines.map((l) => l.timestamp).sort();
  Object.assign(nodes.get(ids.object(B.logs, o.key)), { requests: lines.length, first: times[0], last: times[times.length - 1], ocsf_class: "HTTP Activity" });
  // Firehose names its files by stream, not distribution, and the records carry no distribution id: each record's
  // host header is joined to a distribution's domain or alias once CloudFront has answered (below).
  hostsIn.set(o.key, [...new Set(lines.map((l) => l.x_host_header ?? l["x-host-header"]).filter(Boolean))].sort());
  if (m) {
    node(DIST(m[1]), "distribution", "A2", m[1], { cfn_type: "AWS::CloudFront::Distribution", inferred: true, note: "no CloudFront API in the twin; named by its log files" });
    edge(ids.object(B.logs, o.key), "records", DIST(m[1]), "naming", "log object key names " + m[1]);
  }
  const seen = new Set(lines.map((l) => vaultPath.exec(l.cs_uri_stem)?.[1]).filter((v) => v && nodes.has(ids.vault(v))));
  [...seen].sort().forEach((v) => edge(ids.object(B.logs, o.key), "refers_to", ids.vault(v), "content", "log lines (cs_uri_stem /vault/" + v + "/files)"));
}
Object.assign(nodes.get(ids.bucket(B.logs)), { requests, visitors: visitors.size },
  Object.keys(countries).length ? { countries: Object.fromEntries(Object.entries(countries).sort()) } : {});
for (const [v, n] of Object.entries(perVault)) if (nodes.has(ids.vault(v))) Object.assign(nodes.get(ids.vault(v)), { requests: n, share_of_requests: +(n / requests).toFixed(3) });
// A network stands out as an actor when most of what it asks for is refused (4xx): a rule on the data, no list
// of known bad addresses. Normal visitors stay a count on the bucket, not a node each. Counted per network
// (/24, /48), as privacy requires; the agent is kept as its kind (browser, script, scanner), not the raw string.
for (const [net, a] of Object.entries(byIp).sort()) {
  if (!net || a.requests < 10 || a.refused / a.requests < 0.8) continue;
  const aid = "urn:sws:actor-net:" + net;
  node(aid, "actor", "A4", net + " (refused " + a.refused + " of " + a.requests + ")", {
    ocsf_class: "HTTP Activity", src_net: net, requests: a.requests, refused: a.refused, first: a.first, last: a.last,
    agent_kinds: [...a.agents].sort(), distinct_paths: a.paths.size, rule: "per network: at least 10 requests, at least 80% refused (4xx)" });
  [...a.files].sort().forEach((f) => edge(aid, "seen_in", ids.object(B.logs, f), "content", "log lines (network " + net + ")"));
  [...a.vaults].sort().filter((v) => nodes.has(ids.vault(v))).forEach((v) => edge(aid, "targeted", ids.vault(v), "content", "log lines (network " + net + ", paths under /vault/" + v + ")"));
}
for (const d of [...nodes.values()].filter((n) => n.type === "distribution"))
  if (/Served from S3 through CloudFront/.test(text(await get(B.site, "index.html")))) edge(d.id, "serves_from", ids.bucket(B.site), "content", "index.html ('Served from S3 through CloudFront')");

// ---- Lambda and Firehose (read APIs) ----
const runsAs = new Map(); // role name -> what names it, for the IAM step below
const LAMBDA = "https://lambda.eu-west-2.amazonaws.com/2015-03-31/functions/";
const functions = JSON.parse(text((await call(LAMBDA)).bytes)).Functions || [];
for (const f of functions) {
  const r = /^arn:aws:lambda:([a-z0-9-]+):/.exec(f.FunctionArn)[1];
  node(f.FunctionArn, "function", "A2", f.FunctionName, { cfn_type: "AWS::Lambda::Function", runtime: f.Runtime, handler: f.Handler, memory: f.MemorySize, timeout: f.Timeout, code_bytes: f.CodeSize, code_sha256: f.CodeSha256, modified: f.LastModified, description: f.Description });
  edge(f.FunctionArn, "in", region(r, "api", "Lambda ListFunctions (FunctionArn)"), "api", "Lambda ListFunctions (FunctionArn)");
  if (f.Role) { const rn = f.Role.split(":role/")[1]; node(ids.role(rn), "role", "A4", rn, { cfn_type: "AWS::IAM::Role" }); edge(f.FunctionArn, "runs_as", ids.role(rn), "api", "Lambda ListFunctions (Role)"); runsAs.set(rn, "Lambda ListFunctions (" + f.FunctionName + ")"); }
}
const FH = "https://firehose.eu-west-2.amazonaws.com/";
const fh = async (target, body) => JSON.parse(text((await call(FH, { method: "POST", headers: { "x-amz-target": "Firehose_20150804." + target }, body: JSON.stringify(body) })).bytes));
for (const name of (await fh("ListDeliveryStreams", {})).DeliveryStreamNames || []) {
  const d = (await fh("DescribeDeliveryStream", { DeliveryStreamName: name })).DeliveryStreamDescription;
  const r = /^arn:aws:firehose:([a-z0-9-]+):/.exec(d.DeliveryStreamARN)[1];
  node(d.DeliveryStreamARN, "stream", "A2", name, { cfn_type: "AWS::KinesisFirehose::DeliveryStream", status: d.DeliveryStreamStatus, stream_type: d.DeliveryStreamType });
  edge(d.DeliveryStreamARN, "in", region(r, "api", "Firehose DescribeDeliveryStream (ARN)"), "api", "Firehose DescribeDeliveryStream (ARN)");
  for (const dest of d.Destinations || []) {
    const s3d = dest.ExtendedS3DestinationDescription || dest.S3DestinationDescription; if (!s3d) continue;
    const bucket = s3d.BucketARN.replace("arn:aws:s3:::", "");
    Object.assign(nodes.get(d.DeliveryStreamARN), { s3_prefix: s3d.Prefix, compression: s3d.CompressionFormat, buffer_seconds: s3d.BufferingHints?.IntervalInSeconds });
    edge(d.DeliveryStreamARN, "writes_to", ids.bucket(bucket), "api", "Firehose DescribeDeliveryStream (BucketARN)");
    if (s3d.RoleARN) { const rn = s3d.RoleARN.split(":role/")[1]; node(ids.role(rn), "role", "A4", rn, { cfn_type: "AWS::IAM::Role" }); edge(d.DeliveryStreamARN, "runs_as", ids.role(rn), "api", "Firehose DescribeDeliveryStream (RoleARN)"); runsAs.set(rn, "Firehose DescribeDeliveryStream (" + name + ")"); }
    for (const pr of s3d.ProcessingConfiguration?.Enabled ? s3d.ProcessingConfiguration.Processors || [] : []) {
      const arn = (pr.Parameters || []).find((x) => x.ParameterName === "LambdaArn")?.ParameterValue?.replace(/:\$LATEST$/, "");
      if (arn) edge(d.DeliveryStreamARN, "transforms_with", arn, "api", "Firehose DescribeDeliveryStream (ProcessingConfiguration)");
    }
    // The distribution's log files sit under this stream's prefix in this bucket: the stream carries its logs.
    if (nodes.has(ids.bucket(bucket))) for (const dist of [...nodes.values()].filter((n) => n.type === "distribution"))
      if ((objectsOf[bucket] || []).some((o) => o.key.startsWith(s3d.Prefix || "") && o.key.includes("/" + dist.label + "-")))
        edge(dist.id, "logs_to", d.DeliveryStreamARN, "naming", "log files named after " + dist.label + " sit under the stream's prefix " + (s3d.Prefix || "(none)"));
  }
}

// Lambda dependency zips: the central directory names the package; METADATA names it; config.json its region
function unzip(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = buf.length - 22; while (eocd >= 0 && dv.getUint32(eocd, true) !== 0x06054b50) eocd--;
  const count = dv.getUint16(eocd + 10, true); let p = dv.getUint32(eocd + 16, true); const out = {};
  for (let i = 0; i < count; i++) {
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
    const name = text(buf.subarray(p + 46, p + 46 + nlen));
    const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true), data = buf.subarray(start, start + csize);
    out[name] = text(method === 8 ? inflateRawSync(data) : data);
    p += 46 + nlen + xlen + clen;
  }
  return out;
}
for (const o of objectsOf[B.deps].filter((o) => o.key.endsWith(".zip"))) {
  const buf = await get(B.deps, o.key);
  const files = unzip(buf);
  Object.assign(nodes.get(ids.object(B.deps, o.key)), { entries: Object.keys(files).length });
  // A function whose CodeSha256 is this zip's SHA-256 runs this code: AWS's own identity for a deployment package.
  const sha = createHash("sha256").update(buf).digest("base64");
  const f = functions.find((x) => x.CodeSha256 === sha);
  if (f) { edge(ids.object(B.deps, o.key), "packages", f.FunctionArn, "api", "Lambda CodeSha256 equals the zip's SHA-256"); continue; }
  const meta = Object.entries(files).find(([n]) => n.endsWith(".dist-info/METADATA"));
  const name = meta && /^Name:\s*(.+)$/m.exec(meta[1])[1].trim();
  const byName = name && functions.find((x) => x.FunctionName === name);
  if (byName) edge(ids.object(B.deps, o.key), "packages", byName.FunctionArn, "naming", "zip name and dist-info METADATA (Name: " + name + "); CodeSha256 differs");
}

// ---- stacks: what each made (ListStackResources), what each imports (ListExports, ListImports), and the hub's template ----
// CloudFormation answers per region, for the stacks of the endpoint's region, as AWS does. The page's hub stack
// lives in us-east-1; every region the graph already knows is asked as well.
const cfnAt = (r) => "https://cloudformation." + r + ".amazonaws.com/";
const cfn = async (r, o) => text((await call(cfnAt(r), { method: "POST", body: form(o) })).bytes);
const GOOGLE = "urn:sws:idp:accounts.google.com";
const ZONE = (z) => "arn:aws:route53:::hostedzone/" + z;
// A record set is its zone, its name and its type (design 03): one name can hold NS and SOA, A and AAAA, or sit in two zones.
const RECORD = (zone, name, type, set) => "urn:sws:route53-record:" + zone + "/" + name + "/" + type + (set ? "/" + set : "");
// Names normalised as design 03 refinement 3: lower case, no trailing dot, octal escapes (\\052 for *) decoded.
const R53NAME = (n) => n.replace(/\\(\d{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8))).toLowerCase().replace(/\.$/, "");
const stackRecords = []; // { stack, logical_id, name } from ListStackResources, which gives a record set its name only
const cfnRegions = [...new Set(["us-east-1", ...[...nodes.values()].filter((n) => n.type === "region").map((n) => n.label)])].sort();
const stacks = [];
for (const r of cfnRegions) {
  // DescribeStacks pages on NextToken, as AWS does; a deleted stack (DELETE_COMPLETE) made nothing that still stands, so it is left out.
  const members = [];
  for (let tok = ""; ; ) {
    const page = await cfn(r, tok ? { Action: "DescribeStacks", NextToken: tok } : { Action: "DescribeStacks" });
    members.push(...tag(page, "member").filter((m) => tag(m, "StackId").length));
    tok = unesc(/<NextToken>([^<]*)<\/NextToken>/.exec(page)?.[1] || ""); if (!tok) break;
  }
  for (const m of members.filter((m) => tag(m, "StackStatus")[0] !== "DELETE_COMPLETE")) {
    const st = { region: r, id: tag(m, "StackId")[0], name: tag(m, "StackName")[0], status: tag(m, "StackStatus")[0] };
    stacks.push(st);
    node(st.id, "stack", "A2", st.name, { cfn_type: "AWS::CloudFormation::Stack", status: st.status });
    edge(st.id, "in", region(r, "api", "CloudFormation DescribeStacks (endpoint region)"), "api", "CloudFormation DescribeStacks (endpoint region)");
  }
}
// The node a stack's physical resource id names, by resource type. Types with no node yet are left out and counted.
function physical(st, type, phys) {
  if (type === "AWS::S3::Bucket") return node(ids.bucket(phys), "bucket", "A2", phys);
  if (type === "AWS::IAM::Role") return node(ids.role(phys), "role", "A4", phys, { cfn_type: type });
  if (type === "AWS::Lambda::Function") {
    const f = functions.find((x) => x.FunctionName === phys);
    return node(f ? f.FunctionArn : "arn:aws:lambda:" + st.region + ":" + ACCOUNT + ":function:" + phys, "function", "A2", phys);
  }
  if (type === "AWS::CloudFront::Distribution") return node(DIST_ARN(phys), "distribution", "A2", phys, { cfn_type: type });
  if (type === "AWS::Route53::HostedZone") return node(ZONE(phys), "zone", "A2", phys, { cfn_type: type });
  if (type === "AWS::Route53::RecordSet") return "record:" + phys; // joined to Route 53's answer below
  return null;
}
for (const st of stacks) {
  for (const m of tag(await cfn(st.region, { Action: "ListStackResources", StackName: st.id }), "member")) {
    const lid = tag(m, "LogicalResourceId")[0], type = tag(m, "ResourceType")[0];
    const rid = physical(st, type, unesc(tag(m, "PhysicalResourceId")[0] || ""));
    if (!rid) continue;
    if (rid.startsWith("record:")) { stackRecords.push({ stack: st.id, logical_id: lid, name: R53NAME(rid.slice(7)) }); continue; }
    Object.assign(nodes.get(rid), { logical_id: lid });
    edge(rid, "made_by", st.id, "api", "CloudFormation ListStackResources (" + lid + ", " + type + ")");
  }
}
for (const r of cfnRegions) {
  for (const m of tag(await cfn(r, { Action: "ListExports" }), "member")) {
    const from = tag(m, "ExportingStackId")[0], name = tag(m, "Name")[0];
    for (const n of tag(await cfn(r, { Action: "ListImports", ExportName: name }), "member")) {
      const by = stacks.find((x) => x.region === r && x.name === unesc(n));
      if (by && nodes.has(from)) edge(by.id, "refers_to", from, "api", "CloudFormation ListImports (export " + name + ")");
    }
  }
}
// GetTemplate: only the hub's template is served. Its roles' trust and managed policies come from it (template).
const hub = stacks.find((x) => x.name === "sws-aws-platform");
if (hub) {
  const tmpl = unesc(tag(await cfn(hub.region, { Action: "GetTemplate", StackName: hub.id }), "TemplateBody")[0] || "");
  const res = tmpl.split(/\n(?=  [A-Za-z0-9]+:\n)/).filter((blk) => /\n    Type: AWS::IAM::Role/.test(blk));
  for (const blk of res) {
    const rn = /RoleName:\s*(\S+)/.exec(blk)?.[1]; if (!rn) continue;
    const rid = node(ids.role(rn), "role", "A4", rn, { cfn_type: "AWS::IAM::Role", logical_id: /^\s*([A-Za-z0-9]+):/.exec(blk)[1] });
    edge(rid, "made_by", hub.id, "template", "the stack's template (GetTemplate), " + nodes.get(rid).logical_id);
    edge(rid, "in", ids.account, "template", "the stack's template (GetTemplate)");
    if (/Federated:\s*accounts\.google\.com/.test(blk)) {
      node(GOOGLE, "identity_provider", "A4", "accounts.google.com", { note: "web identity federation; no IAM resource" });
      edge(rid, "trusts", GOOGLE, "template", "the stack's template (Principal Federated accounts.google.com)");
    }
    const mp = /ManagedPolicyArns:\n((?:\s+- \S+\n?)+)/.exec(blk);
    (mp ? mp[1].match(/arn:aws:iam::aws:policy\/\S+/g) : []).forEach((arn) => {
      node(arn, "policy", "A2", arn.split("/").pop(), { cfn_type: "AWS::IAM::ManagedPolicy", aws_managed: true });
      edge(rid, "has_policy", arn, "template", "the stack's template (ManagedPolicyArns)");
    });
  }
}

// ---- CloudTrail: the files hold records; records name who acted and on what ----
const TRAIL = (n) => "urn:sws:cloudtrail-trail:" + n;
const tm = /^aws-cloudtrail-logs-\d{12}-(.+)$/.exec(B.trail);
if (tm) {
  node(TRAIL(tm[1]), "trail", "A2", tm[1], { cfn_type: "AWS::CloudTrail::Trail", inferred: true, note: "no CloudTrail API in the twin; named by its bucket" });
  edge(TRAIL(tm[1]), "logs_to", ids.bucket(B.trail), "naming", "bucket name aws-cloudtrail-logs-<account>-" + tm[1]);
}
const roleNames = new Set([...nodes.values()].filter((n) => n.type === "role").map((n) => n.label));
const events = [];
for (const o of objectsOf[B.trail]) {
  const rr = /\/CloudTrail\/([a-z0-9-]+)\//.exec(o.key);
  if (rr) edge(ids.object(B.trail, o.key), "in", region(rr[1], "content", "CloudTrail key path"), "content", "CloudTrail key path (AWSLogs/<account>/CloudTrail/<region>/)");
  for (const r of JSON.parse(text(gunzipSync(await get(B.trail, o.key)))).Records) {
    const eid = "urn:sws:cloudtrail-event:" + r.eventID;
    const target = r.requestParameters?.key ? r.requestParameters.key : r.requestParameters?.roleName || "";
    node(eid, "event", "A1", r.eventSource.split(".")[0] + " " + r.eventName + (target ? " " + target : ""), { ocsf_class: "API Activity", time: r.eventTime, src_net: NET(r.sourceIPAddress) || undefined, read_only: r.readOnly });
    edge(ids.object(B.trail, o.key), "records", eid, "content", "CloudTrail Records");
    const issuer = r.userIdentity?.sessionContext?.sessionIssuer;
    if (issuer?.type === "Role") { roleNames.add(issuer.userName); edge(eid, "acted_as", ids.role(issuer.userName), "content", "CloudTrail userIdentity.sessionContext.sessionIssuer"); }
    const fed = r.userIdentity?.sessionContext?.webIdFederationData?.federatedProvider;
    if (fed === "accounts.google.com") edge(eid, "signed_in_via", GOOGLE, "content", "CloudTrail webIdFederationData.federatedProvider");
    const p = r.requestParameters || {};
    if (p.bucketName && p.key) edge(eid, "acted_on", ids.object(p.bucketName, p.key), "content", "CloudTrail requestParameters (bucketName, key)");
    if (p.roleName) { roleNames.add(p.roleName); edge(eid, "acted_on", ids.role(p.roleName), "content", "CloudTrail requestParameters.roleName"); }
    // The caller's address is an actor too (design 03 refinement 6): it acted on what the event acted on, so an
    // address links to everything it touched, in CloudTrail as in the CloudFront logs.
    const net = NET(r.sourceIPAddress); // a service name (s3.amazonaws.com) has no network and makes no actor
    if (net) {
      const aid = node("urn:sws:actor-net:" + net, "actor", "A4", net, { src_net: net });
      if (p.bucketName && p.key) edge(aid, "acted_on", ids.object(p.bucketName, p.key), "content", "CloudTrail sourceIPAddress (network " + net + ")");
      if (p.roleName) edge(aid, "acted_on", ids.role(p.roleName), "content", "CloudTrail sourceIPAddress (network " + net + ")");
    }
    events.push(eid);
  }
}

// ---- IAM: every role named anywhere above, asked for by name (the twin has no ListRoles) ----
const IAM = "https://iam.amazonaws.com/";
const GH = "token.actions.githubusercontent.com";
for (const rn of [...roleNames].sort()) {
  const r = await call(IAM, { method: "POST", body: form({ Action: "GetRole", RoleName: rn }) });
  const rid = ids.role(rn);
  if (r.status === 404) {
    // Named somewhere but not in IAM: the platform roles live only in the template until the stack is applied.
    const by = runsAs.get(rn) || (nodes.get(rid)?.logical_id ? "the stack's template" : "the data");
    node(rid, "role", "A4", rn, { dangling: true, note: "named by " + by + "; IAM GetRole says NoSuchEntity" });
    continue;
  }
  node(rid, "role", "A4", rn, { cfn_type: "AWS::IAM::Role" });
  edge(rid, "in", ids.account, "api", "IAM GetRole");
  // Attached managed policies, where IAM answers ListAttachedRolePolicies (an api edge beats the template's).
  const ap = await call(IAM, { method: "POST", body: form({ Action: "ListAttachedRolePolicies", RoleName: rn }) });
  if (ap.status === 200) for (const arn of tag(text(ap.bytes), "PolicyArn")) {
    node(arn, "policy", "A2", arn.split("/").pop(), { cfn_type: "AWS::IAM::ManagedPolicy", aws_managed: arn.startsWith("arn:aws:iam::aws:") });
    edge(rid, "has_policy", arn, "api", "IAM ListAttachedRolePolicies");
  }
  const doc = JSON.parse(decodeURIComponent(tag(text(r.bytes), "AssumeRolePolicyDocument")[0]));
  for (const st of doc.Statement) {
    const fed = st.Principal?.Federated;
    if (fed === "accounts.google.com") {
      node(GOOGLE, "identity_provider", "A4", "accounts.google.com", { note: "web identity federation; no IAM resource" });
      edge(rid, "trusts", GOOGLE, "api", "IAM GetRole (trust policy Principal Federated accounts.google.com)");
    }
    if (fed && fed.endsWith("oidc-provider/" + GH)) {
      node(fed, "identity_provider", "A4", GH, { cfn_type: "AWS::IAM::OIDCProvider" });
      edge(rid, "trusts", fed, "api", "IAM GetRole (trust policy Principal)");
      const subs = [].concat(st.Condition?.StringEquals?.[GH + ":sub"] || st.Condition?.StringLike?.[GH + ":sub"] || []);
      for (const sub of subs) {
        // repo:<owner>@<id>/<repo>@<id>:environment:<env>  (GitHub's immutable-id form)
        const m = /^repo:([^@/]+)(?:@\d+)?\/([^@:]+)(?:@\d+)?:(.+)$/.exec(sub);
        if (!m) continue;
        const pid = "urn:sws:github-subject:" + m[1] + "/" + m[2] + ":" + m[3];
        node(pid, "external_principal", "A4", m[2] + " (" + m[3].replace(":", " ") + ")", { subject: sub });
        edge(rid, "allows_subject", pid, "api", "IAM GetRole (trust policy condition " + GH + ":sub)");
      }
    }
  }
}

// ---- CloudFront (one global endpoint): what each distribution serves from, the functions it invokes, where it logs ----
// Design 06 (architect.aws.a) section 3. An origin whose domain is not a bucket's makes no edge: its domain stays an attribute.
const CF = "https://cloudfront.amazonaws.com/2020-05-31/";
for (const dsum of tag(text((await call(CF + "distribution")).bytes), "DistributionSummary")) {
  const did = tag(dsum, "Id")[0];
  const d = text((await call(CF + "distribution/" + did)).bytes);
  const arn = tag(d, "ARN")[0];
  const origins = tag(d, "Origin").map((o) => ({ id: tag(o, "Id")[0], domain: tag(o, "DomainName")[0] }));
  node(arn, "distribution", "A2", did, { cfn_type: "AWS::CloudFront::Distribution", domain: tag(d, "DomainName")[0], aliases: tag(d, "CNAME"), status: tag(d, "Status")[0], origins: origins.map((o) => o.domain) });
  for (const o of origins) {
    const b = /^(.+)\.s3\.(?:[a-z0-9-]+\.)?amazonaws\.com$/.exec(o.domain)?.[1];
    if (b && nodes.has(ids.bucket(b))) edge(arn, "serves_from", ids.bucket(b), "api", "CloudFront GetDistribution (origin " + o.id + ")");
  }
  const behaviours = [["*", tag(d, "DefaultCacheBehavior")[0] || ""], ...tag(d, "CacheBehavior").map((b) => [tag(b, "PathPattern")[0], b])];
  for (const [path, b] of behaviours) for (const fa of tag(b, "FunctionAssociation")) {
    const fn = tag(fa, "FunctionARN")[0], event = tag(fa, "EventType")[0];
    node(fn, "function", "A2", fn.split("/").pop(), { cfn_type: "AWS::CloudFront::Function" });
    edge(arn, "invokes", fn, "api", "CloudFront GetDistribution (FunctionAssociations)", { event, path });
  }
  const lg = tag(d, "Logging")[0] || "";
  const lb = tag(lg, "Enabled")[0] === "true" && /^(.+?)\.s3\.(?:[a-z0-9-]+\.)?amazonaws\.com$/.exec(tag(lg, "Bucket")[0] || "")?.[1];
  if (lb) edge(arn, "logs_to", ids.bucket(lb), "api", "CloudFront GetDistribution (Logging)");
}

// A record's host header (x-host-header) names its distribution by the distribution's domain or an alias (design 06).
// A stream whose prefix holds such files carries that distribution's logs.
const logStreams = [...nodes.values()].filter((n) => n.type === "stream" && edges.has(n.id + "\u0000writes_to\u0000" + ids.bucket(B.logs)));
for (const [key, hosts] of hostsIn) for (const d of [...nodes.values()].filter((n) => n.type === "distribution" && n.domain)) {
  const hit = hosts.find((h) => h === d.domain || (d.aliases || []).includes(h));
  if (!hit) continue;
  edge(ids.object(B.logs, key), "records", d.id, "content", "log lines (host header " + hit + " is the distribution's " + (hit === d.domain ? "domain" : "alias") + ")");
  for (const st of logStreams) if (key.startsWith(st.s3_prefix || ""))
    edge(d.id, "logs_to", st.id, "content", "log lines under the stream's prefix " + (st.s3_prefix || "(none)") + " name the distribution's host");
}

// ---- Route 53 (one global endpoint): zones, the records in them, and what each record points at ----
const R53 = "https://route53.amazonaws.com/2013-04-01/hostedzone";
const R53_OK = (r) => r.status === 200;
const zr = await call(R53);
if (R53_OK(zr)) {
  for (const z of tag(text(zr.bytes), "HostedZone")) {
    const zid = tag(z, "Id")[0].split("/").pop(), zname = tag(z, "Name")[0].replace(/\.$/, "");
    const zn = node(ZONE(zid), "zone", "A2", zid, { cfn_type: "AWS::Route53::HostedZone" });
    Object.assign(nodes.get(zn), { zone_name: zname });
    edge(zn, "in", ids.account, "api", "Route 53 ListHostedZones");
    const sets = [];
    for (let q = ""; ; ) {
      const page = text((await call(R53 + "/" + zid + "/rrset" + q)).bytes);
      sets.push(...tag(page, "ResourceRecordSet"));
      if (tag(page, "IsTruncated")[0] !== "true") break;
      q = "?name=" + encodeURIComponent(unesc(tag(page, "NextRecordName")[0])) + "&type=" + tag(page, "NextRecordType")[0];
    }
    for (const r of sets) {
      const name = R53NAME(unesc(tag(r, "Name")[0])), set = tag(r, "SetIdentifier")[0] && unesc(tag(r, "SetIdentifier")[0]), type = tag(r, "Type")[0];
      const rid = node(RECORD(zid, name, type, set), "record", "A2", name + " " + type + (set ? " (" + set + ")" : ""), { cfn_type: "AWS::Route53::RecordSet", name, record_type: type, zone_id: zid, ...(set ? { set_identifier: set } : {}) });
      edge(rid, "in", zn, "api", "Route 53 ListResourceRecordSets");
      const alias = tag(r, "DNSName")[0] && unesc(tag(r, "DNSName")[0]).replace(/\.$/, "").toLowerCase();
      if (alias) for (const d of [...nodes.values()].filter((x) => x.type === "distribution" && x.domain === alias))
        edge(rid, "refers_to", d.id, "api", "Route 53 alias target " + alias + " is the distribution's domain");
      for (const v of tag(r, "Value").map((x) => unesc(x).replace(/\.$/, "").toLowerCase())) {
        const b = /^(.+)\.s3-website[.-][a-z0-9-]+\.amazonaws\.com$/.exec(v)?.[1];
        if (!b) continue;
        if (!nodes.has(ids.bucket(b))) node(ids.bucket(b), "bucket", "A2", b, { dangling: true, note: "named by a DNS record; not in the account" });
        edge(rid, "refers_to", ids.bucket(b), "naming", "Route 53 record value " + v + " is the S3 website endpoint of bucket " + b);
      }
    }
  }
}

// A stack's record set, known by name only (design 03 refinement 3, architect.aws.a's join rule): made_by goes to every
// record set of that name in a zone the same stack made; failing that, in the only zone holding that name; otherwise no
// record is chosen and the stack's resource stays its own node (urn:sws:cfn-resource, as dev.2.aws.a's CfnApi). One match is the stack's record (api); several (A and AAAA, two set ids) may each be it, so each is claimed (naming).
for (const sr of stackRecords) {
  // A zone's apex NS and SOA come with the zone, so no stack record set is ever them (cloudformation.aws.a).
  const apex = (n) => (n.record_type === "NS" || n.record_type === "SOA") && nodes.get(ZONE(n.zone_id))?.zone_name === n.name;
  const named = [...nodes.values()].filter((n) => n.type === "record" && n.name === sr.name && !apex(n));
  const zoneOf = (n) => [...edges.values()].find((e) => e.from === n.id && e.rel === "in")?.to;
  const own = named.filter((n) => edges.has(zoneOf(n) + "\u0000made_by\u0000" + sr.stack));
  const zones = [...new Set(named.map(zoneOf))];
  const hits = own.length ? own : zones.length === 1 ? named : [];
  if (!hits.length) {
    const rid = node("urn:sws:cfn-resource:" + sr.stack + "/" + sr.logical_id, "record", "A2", sr.name, { cfn_type: "AWS::Route53::RecordSet", name: sr.name, note: "the stack names it; no Route 53 record set could be chosen" });
    edge(rid, "made_by", sr.stack, "api", "CloudFormation ListStackResources (" + sr.logical_id + ", AWS::Route53::RecordSet)");
  }
  for (const h of hits) edge(h.id, "made_by", sr.stack, hits.length === 1 ? "api" : "naming", hits.length === 1
    ? "CloudFormation ListStackResources (" + sr.logical_id + ", AWS::Route53::RecordSet) and Route 53: one record set named " + sr.name
    : "CloudFormation ListStackResources (" + sr.logical_id + ") names " + sr.name + " only; " + hits.length + " record sets have that name");
}

// ---- one node per distribution: a name from log files that is a distribution's id is that distribution ----
// (design 06 with architect.aws.a.) The naming node's edges move to the ARN node and keep their own evidence;
// a name that matches no distribution id stays its own node.
for (const n of [...nodes.values()].filter((n) => n.type === "distribution" && n.id.startsWith("urn:"))) {
  const to = DIST_ARN(n.label);
  if (!nodes.has(to)) continue;
  for (const [k, e] of [...edges]) {
    if (e.from !== n.id && e.to !== n.id) continue;
    edges.delete(k);
    edge(e.from === n.id ? to : e.from, e.rel, e.to === n.id ? to : e.to, e.evidence, e.source);
  }
  const { id, type, label, altitude, ...rest } = n;
  for (const [a, v] of Object.entries(rest)) if (!(a in nodes.get(to))) nodes.get(to)[a] = v;
  nodes.delete(n.id);
}

// ---- curated: what no file says on its own, asserted by the ontologist and marked so ----
const VRF = "urn:sws:business-function:visitor-reads-vault-files";
node(VRF, "business_function", "A5", "A visitor reads a vault's files");
edge(ids.site, "part_of", VRF, "curated", "ontology rule: the demo site serves the function (higher altitudes are made of lower ones)");
for (const n of [...nodes.values()].filter((n) => n.type === "vault")) edge(VRF, "refers_to", n.id, "curated", "ontology rule: the function is about each vault");
const streamsToLogs = [...edges.values()].filter((e) => e.rel === "writes_to" && e.to === ids.bucket(B.logs)).map((e) => e.from);
for (const id of [ids.bucket(B.site), ids.bucket(B.logs), ...streamsToLogs, ...[...nodes.values()].filter((n) => n.type === "distribution").map((n) => n.id)])
  if (nodes.has(id)) edge(id, "part_of", ids.site, "curated", "ontology rule: the demo site's serving and logging path");

// ---- write ----
const nodeList = [...nodes.values()].sort((a, b) => (a.type + a.id < b.type + b.id ? -1 : 1));
const edgeList = [...edges.values()].sort((a, b) => (a.from + a.rel + a.to < b.from + b.rel + b.to ? -1 : 1));
for (const e of edgeList) for (const end of [e.from, e.to]) if (!nodes.has(end)) {
  // An edge to something not seen: keep it, and say so on a stub node.
  node(end, "unknown", "A2", end, { dangling: true, note: "named by an edge; not found in the twin" }); nodeList.push(nodes.get(end));
}
// Trust (R-020, design 03): what AWS answered is verified, what a file claims is claimed. A node is verified if
// any verified edge names it. The backend is the mode the graph was read in; this builder reads only the twin.
const TRUST = { api: "verified", template: "verified", content: "claimed", naming: "claimed", comment: "claimed", curated: "curated" };
const BACKEND = "twin";
for (const [i, e] of edgeList.entries()) edgeList[i] = { from: e.from, rel: e.rel, to: e.to, evidence: e.evidence, trust: TRUST[e.evidence], source: e.source, ...(e.event ? { event: e.event } : {}), ...(e.path ? { path: e.path } : {}) };
const verifiedIds = new Set(edgeList.filter((e) => e.trust === "verified").flatMap((e) => [e.from, e.to]));
// Not verified: curated only when every edge naming the node is curated (a person's word, nothing else);
// a curated edge touching a node known from files does not vouch for its existence, so that node stays claimed.
const claimedIds = new Set(edgeList.filter((e) => e.trust === "claimed").flatMap((e) => [e.from, e.to]));
for (const n of nodeList) { n.trust = verifiedIds.has(n.id) ? "verified" : claimedIds.has(n.id) ? "claimed" : "curated"; n.backend = BACKEND; }
const counts = { nodes: nodeList.length, edges: edgeList.length, by_evidence: {} };
edgeList.forEach((e) => { counts.by_evidence[e.evidence] = (counts.by_evidence[e.evidence] || 0) + 1; });
const graph = {
  about: "The twin's synthetic account " + ACCOUNT + " as a graph, demo pack '" + twin.pack() + "'. Generated by docs/ontology/build-twin-graph.mjs from site/twin.js and the stack's template as the twin serves it; do not edit by hand. All data synthetic. Schema and terms: 2026-11-23__01-resource-ontology.md.",
  backend: BACKEND,
  evidence_levels: ["api", "template", "content", "naming", "comment", "curated"],
  counts, nodes: nodeList, edges: edgeList,
};
// Check the graph against twin-graph.schema.json (its enums, required fields and id form) and the rules a
// schema cannot state: unique ids, every edge end a node, counts that add up. A failure stops the write.
function validate(g) {
  const S = JSON.parse(readFileSync(join(HERE, "twin-graph.schema.json"), "utf8")).$defs, errs = [];
  const idRe = new RegExp(S.node.properties.id.pattern), seen = new Set();
  for (const n of g.nodes) {
    for (const k of S.node.required) if (!(k in n)) errs.push("node " + n.id + ": missing " + k);
    if (!idRe.test(n.id)) errs.push("node " + n.id + ": id is neither an ARN nor urn:sws:");
    if (seen.has(n.id)) errs.push("node " + n.id + ": duplicate id"); seen.add(n.id);
    if (!S.node_type.enum.includes(n.type)) errs.push("node " + n.id + ": unknown type " + n.type);
    if (!S.altitude.enum.includes(n.altitude)) errs.push("node " + n.id + ": unknown altitude " + n.altitude);
    if (!S.trust.enum.includes(n.trust)) errs.push("node " + n.id + ": unknown trust " + n.trust);
    if (n.backend !== g.backend) errs.push("node " + n.id + ": backend " + n.backend + " differs from the graph's " + g.backend);
  }
  for (const e of g.edges) {
    for (const k of S.edge.required) if (!(k in e)) errs.push("edge " + e.from + " " + e.rel + ": missing " + k);
    for (const k of Object.keys(e)) if (!(k in S.edge.properties)) errs.push("edge " + e.from + " " + e.rel + ": unexpected field " + k);
    if (!S.relation.enum.includes(e.rel)) errs.push("edge " + e.from + ": unknown relation " + e.rel);
    if (!S.evidence.enum.includes(e.evidence)) errs.push("edge " + e.from + " " + e.rel + ": unknown evidence " + e.evidence);
    if (!S.trust.enum.includes(e.trust)) errs.push("edge " + e.from + " " + e.rel + ": unknown trust " + e.trust);
    for (const end of [e.from, e.to]) if (!seen.has(end)) errs.push("edge " + e.from + " " + e.rel + " " + e.to + ": no node " + end);
  }
  if (!S.backend.enum.includes(g.backend)) errs.push("graph: unknown backend " + g.backend);
  if (g.counts.nodes !== g.nodes.length || g.counts.edges !== g.edges.length) errs.push("counts do not match");
  return errs;
}
// Public by design (security.aws.a, design 15 rule 4): the twin's files hold only AWS's documentation account and
// RFC 5737 documentation networks, never another account, a real address or an email.
function publicOnly(text) {
  const bad = [];
  for (const m of text.matchAll(/(?<![0-9-])[0-9]{12}(?![0-9])/g)) if (m[0] !== ACCOUNT) bad.push("account " + m[0]);
  for (const m of text.matchAll(/(?<![0-9.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![0-9])/g))
    if (!/^(192\.0\.2|198\.51\.100|203\.0\.113)\./.test(m[0]) || m[4] !== "0") bad.push("address " + m[0]);
  for (const m of text.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) bad.push("email " + m[0]);
  return [...new Set(bad)];
}
const problems = validate(graph);
const leaks = publicOnly(JSON.stringify(graph));
// The walk (walk.json) must stay a real path in the baseline graph: every node there, each step joined to the one before.
if (PACK === "baseline") {
  const steps = JSON.parse(readFileSync(join(HERE, "walk.json"), "utf8")).steps, have = new Set(graph.nodes.map((n) => n.id));
  const joined = (a, b) => graph.edges.some((e) => (e.from === a && e.to === b) || (e.from === b && e.to === a));
  const broken = steps.filter((s) => !have.has(s.id)).map((s) => "missing " + s.id)
    .concat(steps.slice(1).filter((s, i) => { const from = s.via || steps[i].id; return have.has(s.id) && !(steps.slice(0, i + 1).some((p) => p.id === from) && joined(from, s.id)); }).map((s) => "no edge into " + s.id));
  if (broken.length) { console.error("walk.json no longer walks the baseline graph: " + broken.join("; ")); process.exit(1); }
}
if (leaks.length) { console.error(OUT.slice(HERE.length + 1) + " is not public-only: " + leaks.join(", ")); process.exit(1); }
if (problems.length) { console.error(OUT.slice(HERE.length + 1) + " fails twin-graph.schema.json:\n  " + problems.join("\n  ")); process.exit(1); }
const out = JSON.stringify(graph, null, 1) + "\n";
if (args.has("--stdout")) process.stdout.write(out);
else if (args.has("--check")) {
  // The site's public copy (site/ontology/data/) must match too, with the schema and word files beside it.
  for (const [file, want] of [[OUT, out], ...siteCopies()]) {
    let cur = ""; try { cur = readFileSync(file, "utf8"); } catch { /* missing */ }
    if (cur !== want) { console.error(file.slice(ROOT.length + 1) + " is out of date with the twin: run node docs/ontology/build-twin-graph.mjs --all"); process.exit(1); }
  }
  console.log(OUT.slice(HERE.length + 1) + " matches the twin (" + counts.nodes + " nodes, " + counts.edges + " edges), and so does its site copy");
} else {
  writeFileSync(OUT, out);
  for (const [file, data] of siteCopies()) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, data); }
  console.log("wrote " + OUT.slice(ROOT.length + 1) + " and its site copy: " + counts.nodes + " nodes, " + counts.edges + " edges " + JSON.stringify(counts.by_evidence));
}
// What the site serves from site/ontology/data/: this pack's graph, and the files every page reads with it.
function siteCopies() {
  const dir = join(SITE, "ontology", "data");
  return [[join(dir, OUT.slice(HERE.length + 1)), out],
    ...["twin-graph.schema.json", "relation-readings.json", "type-labels.json", "walk.json"].map((f) => [join(dir, f), readFileSync(join(HERE, f), "utf8")])];
}
