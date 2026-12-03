// BedrockApi: Amazon Bedrock from the page, over the same send as the other APIs. Dinis Cruz, 3 Dec 2026: "I would like
// to be able to invoke AWS LLMs from the browser". Two hosts, both REST JSON, both signed for the service "bedrock":
//   control plane  bedrock.<region>.amazonaws.com          ListFoundationModels, ListInferenceProfiles (reads)
//   runtime        bedrock-runtime.<region>.amazonaws.com  Converse (runs a model: it costs money, per token)
// Never sees credentials; cannot tell AWS from the twin.
//
//   var api = BedrockApi(send);
//   api.models(region)                      -> { items: [model] }            ListFoundationModels (one call, no paging)
//   api.profiles(region, { next, max })     -> { items: [profile], next }    ListInferenceProfiles, one page
//   api.converse(region, modelId, { messages, system, maxTokens, temperature }) -> reply
//   model   = { id, arn, name, provider, input: [..], output: [..], streaming, onDemand, viaProfile, lifecycle }
//   profile = { id, arn, name, status, type, description, models: [modelArn] }
//   messages = [{ role: "user" | "assistant", text }]   (plain text turns; the page keeps them, AWS keeps nothing)
//   reply   = { text, stopReason, usage: { input, output, total }, latencyMs, message }  (message: AWS's, to append)
//
// Errors: an Error whose message is "Code: Message", with .code and .status (code from x-amzn-errortype or the body);
// a CORS TypeError passes through unchanged.
(function (root) {
  "use strict";
  var REGION_RE = /^[a-z]{2}(-[a-z]+)+-\d$/;
  function fail(code, message, status) { var e = new Error(code + ": " + message); e.code = code; e.status = status; return e; }
  function model(m) {
    var kinds = m.inferenceTypesSupported || [];
    return { id: m.modelId, arn: m.modelArn, name: m.modelName || m.modelId, provider: m.providerName || "", input: m.inputModalities || [], output: m.outputModalities || [],
      streaming: !!m.responseStreamingSupported, onDemand: kinds.indexOf("ON_DEMAND") >= 0, viaProfile: kinds.indexOf("INFERENCE_PROFILE") >= 0,
      lifecycle: (m.modelLifecycle && m.modelLifecycle.status) || null };
  }
  function profile(p) {
    return { id: p.inferenceProfileId, arn: p.inferenceProfileArn, name: p.inferenceProfileName || p.inferenceProfileId, status: p.status || null, type: p.type || null,
      description: p.description || "", models: (p.models || []).map(function (x) { return x.modelArn; }) };
  }
  function BedrockApi(send) {
    if (typeof send !== "function") throw new TypeError("BedrockApi needs a send function");
    function call(region, host, method, path, body) {
      if (!REGION_RE.test(String(region))) return Promise.reject(new TypeError("not an AWS region: " + region)); // it goes into a signed host name
      var url = "https://" + host + "." + region + ".amazonaws.com" + path;
      return send({ service: "bedrock", region: region, method: method, url: url, headers: body ? { "content-type": "application/json" } : {}, body: body || "" }).then(function (r) {
        return r.text().then(function (t) {
          var j = {}; try { j = JSON.parse(t || "{}"); } catch (e) { j = {}; }
          if (r.ok) return j;
          var code = String(r.headers.get("x-amzn-errortype") || j.__type || j.Type || "HTTP " + r.status).split(":")[0].split("#").pop();
          throw fail(code, j.message || j.Message || "no message", r.status);
        });
      });
    }
    function models(region) {
      return call(region, "bedrock", "GET", "/foundation-models").then(function (j) { return { items: (j.modelSummaries || []).map(model) }; });
    }
    function profiles(region, o) {
      o = o || {};
      var q = [];
      if (o.max) q.push("maxResults=" + Math.min(Math.max(1, o.max | 0), 1000));
      if (o.next) q.push("nextToken=" + encodeURIComponent(o.next));
      return call(region, "bedrock", "GET", "/inference-profiles" + (q.length ? "?" + q.join("&") : "")).then(function (j) {
        return { items: (j.inferenceProfileSummaries || []).map(profile), next: j.nextToken || null };
      });
    }
    function converse(region, modelId, o) {
      o = o || {};
      if (!modelId) return Promise.reject(new TypeError("converse needs a model or inference profile id"));
      var msgs = (o.messages || []).map(function (m) { return m.message || { role: m.role, content: [{ text: String(m.text) }] }; });
      if (!msgs.length) return Promise.reject(new TypeError("converse needs at least one message"));
      var q = { messages: msgs };
      if (o.system) q.system = [{ text: String(o.system) }];
      var ic = {};
      if (o.maxTokens) ic.maxTokens = o.maxTokens | 0;
      if (typeof o.temperature === "number") ic.temperature = o.temperature;
      if (Object.keys(ic).length) q.inferenceConfig = ic;
      var t0 = Date.now();
      return call(region, "bedrock-runtime", "POST", "/model/" + encodeURIComponent(modelId) + "/converse", JSON.stringify(q)).then(function (j) {
        var msg = (j.output && j.output.message) || { role: "assistant", content: [] };
        var u = j.usage || {};
        return { text: (msg.content || []).filter(function (c) { return typeof c.text === "string"; }).map(function (c) { return c.text; }).join("\n"),
          stopReason: j.stopReason || null, usage: { input: u.inputTokens || 0, output: u.outputTokens || 0, total: u.totalTokens || 0 },
          latencyMs: (j.metrics && j.metrics.latencyMs) || (Date.now() - t0), message: msg };
      });
    }
    return { models: models, profiles: profiles, converse: converse };
  }
  root.BedrockApi = BedrockApi;
})(typeof window !== "undefined" ? window : globalThis);
