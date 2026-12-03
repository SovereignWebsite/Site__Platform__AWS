// AgentCoreApi: an agent in Amazon Bedrock AgentCore Runtime, called from the page with one SigV4 request. Dinis Cruz,
// 3 Dec 2026: "leverage AWS agents ability to browse sites". The design is docs/models/02-agentcore.md.
//   InvokeAgentRuntime   POST https://bedrock-agentcore.<region>.amazonaws.com/runtimes/<runtime ARN, encoded>/invocations
//                        signed for the service "bedrock-agentcore"; needs bedrock-agentcore:InvokeAgentRuntime on the runtime
//                        https://docs.aws.amazon.com/bedrock-agentcore/latest/APIReference/API_InvokeAgentRuntime.html
// The envelope is AWS's (path, the session id header, errors as x-amzn-errortype). The body is the agent's own
// contract, ours, in 02-agentcore.md: input { task, url, maxSteps }; output server-sent events (text/event-stream),
// one JSON object per "data: " line, as AWS's runtime guide reads them:
//   { type: "status", text }                         what the agent is doing
//   { type: "step", n, action, url, title, note }    navigate | read | click | type | scroll
//   { type: "screenshot", n, url, mime, data }       base64 image, image/png, image/jpeg or (twin) image/svg+xml
//   { type: "text", text }                           a piece of the answer as it is written
//   { type: "done", answer, steps, stopped }         the end: "end" or "max_steps"
//   { type: "error", message }                       the agent gave up
// Never sees credentials; cannot tell AWS from the twin. Fetches no site itself: the agent's browser does, in AWS.
//
//   var api = AgentCoreApi(send);
//   api.invoke(runtimeArn, { task, url, maxSteps, sessionId, qualifier, onEvent(e) }) -> { sessionId, answer, events, stopped }
//   AgentCoreApi.newSessionId()   a fresh session id (AWS asks for 33 to 256 characters)
//   AgentCoreApi.parseArn(arn)    { region, account, id } or null
//
// Errors: an Error whose message is "Code: Message", with .code and .status; an agent "error" event is code "AgentError".
(function (root) {
  "use strict";
  var ARN_RE = /^arn:aws:bedrock-agentcore:([a-z]{2}(?:-[a-z]+)+-\d):(\d{12}):runtime\/([A-Za-z0-9_-]{1,100})$/;
  var MIMES = ["image/png", "image/jpeg", "image/svg+xml"];
  function fail(code, message, status) { var e = new Error(code + ": " + message); e.code = code; e.status = status; return e; }
  function parseArn(arn) { var m = ARN_RE.exec(String(arn || "")); return m ? { region: m[1], account: m[2], id: m[3], arn: m[0] } : null; }
  function newSessionId() {
    var b = new Uint8Array(16); (root.crypto || globalThis.crypto).getRandomValues(b);
    return "sws-" + Array.prototype.map.call(b, function (x) { return (x < 16 ? "0" : "") + x.toString(16); }).join(""); // 36 characters
  }
  // One event from the agent, checked: unknown types are dropped, screenshots only as base64 in the three image types.
  function clean(e) {
    if (!e || typeof e !== "object" || typeof e.type !== "string") return null;
    var s = function (v, n) { return typeof v === "string" ? v.slice(0, n || 2000) : ""; };
    switch (e.type) {
      case "status": return { type: "status", text: s(e.text) };
      case "step": return { type: "step", n: e.n | 0, action: s(e.action, 40), url: s(e.url, 2000), title: s(e.title, 300), note: s(e.note) };
      case "screenshot":
        if (MIMES.indexOf(e.mime) < 0 || typeof e.data !== "string" || !/^[A-Za-z0-9+/]+=*$/.test(e.data) || e.data.length > 8 * 1024 * 1024) return null;
        return { type: "screenshot", n: e.n | 0, url: s(e.url, 2000), mime: e.mime, data: e.data };
      case "text": return { type: "text", text: s(e.text, 20000) };
      case "done": return { type: "done", answer: s(e.answer, 100000), steps: e.steps | 0, stopped: e.stopped === "max_steps" ? "max_steps" : "end" };
      case "error": return { type: "error", message: s(e.message) };
      default: return null;
    }
  }
  function AgentCoreApi(send) {
    if (typeof send !== "function") throw new TypeError("AgentCoreApi needs a send function");
    function invoke(runtimeArn, o) {
      o = o || {};
      var a = parseArn(runtimeArn);
      if (!a) return Promise.reject(new TypeError("not an AgentCore runtime ARN: " + runtimeArn)); // it goes into a signed path
      if (typeof o.task !== "string" || !o.task.trim()) return Promise.reject(new TypeError("invoke needs a task"));
      if (typeof o.url !== "string" || !/^https:\/\//.test(o.url)) return Promise.reject(new TypeError("invoke needs an https address"));
      var sid = o.sessionId || newSessionId();
      if (sid.length < 33 || sid.length > 256) return Promise.reject(new TypeError("a runtime session id has 33 to 256 characters"));
      var input = { task: o.task.trim(), url: o.url };
      if (o.maxSteps) input.maxSteps = Math.max(1, Math.min(20, o.maxSteps | 0));
      var url = "https://bedrock-agentcore." + a.region + ".amazonaws.com/runtimes/" + encodeURIComponent(a.arn) + "/invocations" +
        (o.qualifier ? "?qualifier=" + encodeURIComponent(o.qualifier) : "");
      var headers = { "content-type": "application/json", accept: "text/event-stream, application/json", "x-amzn-bedrock-agentcore-runtime-session-id": sid };
      return send({ service: "bedrock-agentcore", region: a.region, method: "POST", url: url, headers: headers, body: JSON.stringify(input) }).then(function (r) {
        var got = r.headers.get("x-amzn-bedrock-agentcore-runtime-session-id") || sid, type = r.headers.get("content-type") || "";
        if (!r.ok) return r.text().then(function (t) {
          var j = {}; try { j = JSON.parse(t || "{}"); } catch (e) { j = {}; }
          var code = String(r.headers.get("x-amzn-errortype") || j.__type || "HTTP " + r.status).split(":")[0].split("#").pop();
          throw fail(code, j.message || j.Message || "no message", r.status);
        });
        var events = [], answer = "", stopped = null;
        function take(raw) {
          var e = clean(raw); if (!e) return;
          events.push(e);
          if (e.type === "text") answer += e.text;
          if (e.type === "done") { answer = e.answer || answer; stopped = e.stopped; }
          if (o.onEvent) o.onEvent(e);
          if (e.type === "error") throw fail("AgentError", e.message || "the agent stopped", 200);
        }
        var result = function () { return { sessionId: got, answer: answer, events: events, stopped: stopped }; };
        if (/application\/json/.test(type)) return r.json().then(function (j) {
          (j.steps || []).forEach(take); take({ type: "done", answer: j.answer, steps: (j.steps || []).length, stopped: j.stopped });
          return result();
        });
        if (!/text\/event-stream/.test(type)) throw fail("UnexpectedContentType", "the agent answered " + (type || "with no content type"), r.status);
        if (!r.body || !r.body.getReader) throw new TypeError("This browser cannot read a reply as it streams.");
        // Server-sent events, line by line: each "data: " line is one JSON event (AWS's runtime guide reads them so).
        var reader = r.body.getReader(), dec = new TextDecoder(), rest = "";
        function lines(text, last) {
          rest += text;
          var parts = rest.split(/\r?\n/); rest = last ? "" : parts.pop();
          parts.forEach(function (l) {
            if (l.indexOf("data:") !== 0) return; // blank lines, comments, "event:" and "id:" lines
            var d = l.slice(5).replace(/^ /, ""), j;
            try { j = JSON.parse(d); } catch (e) { j = { type: "text", text: d }; } // a plain-text line is answer text
            take(j);
          });
        }
        function pump() {
          return reader.read().then(function (x) {
            if (x.done) { lines(dec.decode(), true); return; }
            lines(dec.decode(x.value, { stream: true }), false); return pump();
          });
        }
        return pump().then(result, function (e) { try { reader.cancel(); } catch (x) { /* none */ } throw e; });
      });
    }
    return { invoke: invoke };
  }
  AgentCoreApi.newSessionId = newSessionId;
  AgentCoreApi.parseArn = parseArn;
  root.AgentCoreApi = AgentCoreApi;
})(typeof window !== "undefined" ? window : globalThis);
