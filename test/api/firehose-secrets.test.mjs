// FirehoseApi drops a destination's credentials at parse (security.aws.a c3b001f; boto3.aws.a note 27): the Splunk HEC
// token, an HTTP endpoint's attribute values and its Url's query string come back only as "set" or "not set".
import { readFileSync } from "node:fs"; import vm from "node:vm";
const ctx = { Promise, JSON, Error, TypeError, String, Date, Math }; ctx.globalThis = ctx; vm.createContext(ctx);
vm.runInContext(readFileSync(new URL("../../site/api/firehose-api.js", import.meta.url), "utf8"), ctx);
const SECRETS = ["hec-SECRET-token-123", "attr-SECRET-value-456", "key=SECRET789"];
const body = { DeliveryStreamDescription: { DeliveryStreamName: "s", DeliveryStreamARN: "arn:aws:firehose:eu-west-2:111122223333:deliverystream/s", Destinations: [
  { DestinationId: "d1", SplunkDestinationDescription: { HECEndpoint: "https://splunk.example.com:8088", HECEndpointType: "Raw", HECToken: SECRETS[0] } },
  { DestinationId: "d2", HttpEndpointDestinationDescription: { EndpointConfiguration: { Name: "ingest", Url: "https://ingest.example.com/v1?" + SECRETS[2] }, RequestConfiguration: { CommonAttributes: [{ AttributeName: "team", AttributeValue: SECRETS[1] }, { AttributeName: "empty", AttributeValue: "" }] } } },
  { DestinationId: "d3", HttpEndpointDestinationDescription: { EndpointConfiguration: { Url: "https://plain.example.com/in" } } }] } };
const send = async () => ({ ok: true, json: async () => JSON.parse(JSON.stringify(body)) });
const s = await ctx.FirehoseApi(send).stream("eu-west-2", "s"), out = JSON.stringify(s);
const fail = (m) => { console.error("FAIL", m); process.exit(1); };
for (const x of SECRETS) if (out.includes(x)) fail("a credential survived the parse: " + x);
const [sp, he, plain] = s.destinations;
if (sp.kind !== "splunk" || sp.secrets.hecToken !== "set" || sp.endpoint !== "https://splunk.example.com:8088") fail("splunk " + JSON.stringify(sp));
if (he.kind !== "http" || he.endpoint !== "https://ingest.example.com/v1" || he.secrets.urlQuery !== "set" || he.attributes[0].value !== "set" || he.attributes[1].value !== "not set") fail("http " + JSON.stringify(he));
if (plain.secrets.urlQuery !== "not set" || plain.endpoint !== "https://plain.example.com/in") fail("plain http " + JSON.stringify(plain));
console.log("OK (firehose: credentials dropped at parse, shown as set or not set)");
