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
//   api.converseStream(region, modelId, { ...the same, onText(soFar, piece) }) -> reply, once the stream ends
//       ConverseStream on /model/<id>/converse-stream: the reply arrives in AWS's event stream encoding
//       (site/api/eventstream.js), one contentBlockDelta per piece of text, as the model writes it. Needs
//       bedrock:InvokeModelWithResponseStream (not InvokeModel). Needs AwsEventStream and a Response body stream.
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
    function request(modelId, o) {
      if (!modelId) throw new TypeError("converse needs a model or inference profile id");
      var msgs = (o.messages || []).map(function (m) { return m.message || { role: m.role, content: [{ text: String(m.text) }] }; });
      if (!msgs.length) throw new TypeError("converse needs at least one message");
      var q = { messages: msgs };
      if (o.system) q.system = [{ text: String(o.system) }];
      var ic = {};
      if (o.maxTokens) ic.maxTokens = o.maxTokens | 0;
      if (typeof o.temperature === "number") ic.temperature = o.temperature;
      if (Object.keys(ic).length) q.inferenceConfig = ic;
      return JSON.stringify(q);
    }
    function converse(region, modelId, o) {
      o = o || {};
      var body; try { body = request(modelId, o); } catch (e) { return Promise.reject(e); }
      var t0 = Date.now();
      return call(region, "bedrock-runtime", "POST", "/model/" + encodeURIComponent(modelId) + "/converse", body).then(function (j) {
        var msg = (j.output && j.output.message) || { role: "assistant", content: [] };
        var u = j.usage || {};
        return { text: (msg.content || []).filter(function (c) { return typeof c.text === "string"; }).map(function (c) { return c.text; }).join("\n"),
          stopReason: j.stopReason || null, usage: { input: u.inputTokens || 0, output: u.outputTokens || 0, total: u.totalTokens || 0 },
          latencyMs: (j.metrics && j.metrics.latencyMs) || (Date.now() - t0), message: msg };
      });
    }
    // ConverseStream. Events, as AWS's API reference names them (API_runtime_ConverseStream.html): messageStart { role },
    // contentBlockStart, contentBlockDelta { contentBlockIndex, delta: { text } }, contentBlockStop, messageStop
    // { stopReason }, metadata { usage, metrics }; and exceptions mid-stream (:message-type "exception",
    // :exception-type the name), after which the reply is incomplete and the call fails.
    function converseStream(region, modelId, o) {
      o = o || {};
      var body; try { body = request(modelId, o); } catch (e) { return Promise.reject(e); }
      if (!REGION_RE.test(String(region))) return Promise.reject(new TypeError("not an AWS region: " + region));
      var ES = root.AwsEventStream; if (!ES) return Promise.reject(new TypeError("converseStream needs site/api/eventstream.js"));
      var url = "https://bedrock-runtime." + region + ".amazonaws.com/model/" + encodeURIComponent(modelId) + "/converse-stream", t0 = Date.now();
      return send({ service: "bedrock", region: region, method: "POST", url: url, headers: { "content-type": "application/json" }, body: body }).then(function (r) {
        if (!r.ok) return r.text().then(function (t) {
          var j = {}; try { j = JSON.parse(t || "{}"); } catch (e) { j = {}; }
          var code = String(r.headers.get("x-amzn-errortype") || j.__type || "HTTP " + r.status).split(":")[0].split("#").pop();
          throw fail(code, j.message || j.Message || "no message", r.status);
        });
        if (!r.body || !r.body.getReader) throw new TypeError("This browser cannot read a reply as it streams.");
        var dec = ES.decoder(), reader = r.body.getReader(), blocks = [], stop = null, usage = {}, metrics = {}, role = "assistant";
        function take(m) {
          if (m.type === "exception" || m.type === "error") {
            var j = {}; try { j = m.json(); } catch (e) { j = {}; }
            var name = m.exception || m.headers[":error-code"] || "StreamException";
            throw fail(name.charAt(0).toUpperCase() + name.slice(1), j.message || j.Message || m.headers[":error-message"] || "the stream stopped", 0);
          }
          var e; try { e = m.json(); } catch (x) { throw fail("EventStreamError", "an event that is not JSON", 0); }
          if (m.event === "messageStart") role = e.role || role;
          else if (m.event === "contentBlockDelta" && e.delta && typeof e.delta.text === "string") {
            var i = e.contentBlockIndex | 0; blocks[i] = (blocks[i] || "") + e.delta.text;
            if (o.onText) o.onText(blocks.filter(function (x) { return typeof x === "string"; }).join("\n"), e.delta.text);
          } else if (m.event === "messageStop") stop = e.stopReason || null;
          else if (m.event === "metadata") { usage = e.usage || {}; metrics = e.metrics || {}; }
        }
        function pump() {
          return reader.read().then(function (x) {
            if (x.done) { dec.end(); return; }
            dec.push(x.value).forEach(take); return pump();
          });
        }
        return pump().then(function () {
          var texts = blocks.filter(function (x) { return typeof x === "string"; });
          var msg = { role: role, content: texts.map(function (t) { return { text: t }; }) };
          return { text: texts.join("\n"), stopReason: stop, usage: { input: usage.inputTokens || 0, output: usage.outputTokens || 0, total: usage.totalTokens || 0 },
            latencyMs: metrics.latencyMs || (Date.now() - t0), message: msg, streamed: true };
        }, function (e) { try { reader.cancel(); } catch (x) { /* none */ } throw e; });
      });
    }
    return { models: models, profiles: profiles, converse: converse, converseStream: converseStream };
  }
  root.BedrockApi = BedrockApi;
})(typeof window !== "undefined" ? window : globalThis);
