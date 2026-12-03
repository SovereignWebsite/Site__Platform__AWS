// The twin's template v3.1 roles (design 12 section 5: "the twin answers every role"). twin.js asks this file whether
// a role may be assumed and whether a signed call is allowed, so the page's roles are tested before Dinis applies v3.1.
// Each role's actions are its policy in iam.aws.a's platform.json (work/iam.aws.a e5a81d4); a session policy sent with
// AssumeRoleWithWebIdentity narrows it further, as STS would. The real bound is the role and its boundary in AWS;
// this is a model of them, for the twin only. Synthetic: no request leaves the page.
// Editions: ?roles=v3.1 (the default: v3.1 applied, v2.2's two roles gone), ?roles=v2.2 (before the apply), or
// ?roles=both (between the foundation stack and the platform update, when both exist).
(function (root) {
  "use strict";
  var ACTIONS = {
    "read-billing": ["budgets:ViewBudget", "ce:GetCostAndUsage", "ce:GetCostForecast", "ce:GetDimensionValues"],
    "read-s3-list": ["cloudformation:GetResource", "cloudformation:ListResources", "s3:GetAccelerateConfiguration", "s3:GetAccountPublicAccessBlock", "s3:GetAnalyticsConfiguration", "s3:GetBucket*", "s3:GetEncryptionConfiguration", "s3:GetIntelligentTieringConfiguration", "s3:GetInventoryConfiguration", "s3:GetLifecycleConfiguration", "s3:GetMetricsConfiguration", "s3:GetReplicationConfiguration", "s3:ListAllMyBuckets", "s3:ListBucket", "s3:ListTagsForResource"],
    "read-s3-objects": ["s3:GetObject"],
    "read-lambda": ["lambda:GetAccountSettings", "lambda:GetFunctionCodeSigningConfig", "lambda:GetFunctionConcurrency", "lambda:GetFunctionConfiguration", "lambda:GetFunctionEventInvokeConfig", "lambda:GetFunctionRecursionConfig", "lambda:GetFunctionUrlConfig", "lambda:GetPolicy", "lambda:GetProvisionedConcurrencyConfig", "lambda:GetRuntimeManagementConfig", "lambda:ListAliases", "lambda:ListEventSourceMappings", "lambda:ListFunctionUrlConfigs", "lambda:ListFunctions", "lambda:ListTags", "lambda:ListVersionsByFunction"],
    "read-cloudfront": ["cloudfront:DescribeFunction", "cloudfront:GetCachePolicy", "cloudfront:GetCloudFrontOriginAccessIdentity", "cloudfront:GetDistribution", "cloudfront:GetMonitoringSubscription", "cloudfront:GetOriginAccessControl", "cloudfront:GetOriginRequestPolicy", "cloudfront:GetResponseHeadersPolicy", "cloudfront:ListCachePolicies", "cloudfront:ListDistributions", "cloudfront:ListFunctions", "cloudfront:ListOriginAccessControls", "cloudfront:ListOriginRequestPolicies", "cloudfront:ListRealtimeLogConfigs", "cloudfront:ListResponseHeadersPolicies", "cloudfront:ListTagsForResource"],
    "read-dns": ["route53:GetDNSSEC", "route53:GetHostedZone", "route53:ListHostedZones", "route53:ListQueryLoggingConfigs", "route53:ListResourceRecordSets", "route53:ListTagsForResource"],
    "read-stacks": ["cloudformation:DescribeStackEvents", "cloudformation:DescribeStacks", "cloudformation:ListExports", "cloudformation:ListImports", "cloudformation:ListStackResources", "cloudformation:ListStacks"],
    "read-iam": ["iam:GetOpenIDConnectProvider", "iam:GetPolicy", "iam:GetPolicyVersion", "iam:GetRole", "iam:GetRolePolicy", "iam:ListAttachedRolePolicies", "iam:ListOpenIDConnectProviders", "iam:ListRolePolicies", "iam:ListRoles"],
    "read-activity": ["cloudtrail:LookupEvents"],
    "read-logs": ["logs:DescribeLogGroups", "logs:DescribeMetricFilters", "logs:DescribeSubscriptionFilters", "logs:FilterLogEvents", "logs:ListTagsForResource"],
    "read-acm": ["acm:DescribeCertificate", "acm:ListCertificates", "acm:ListTagsForCertificate"],
    "read-tags": ["tag:GetResources", "tag:GetTagKeys", "tag:GetTagValues"],
    "read-firehose": ["firehose:DescribeDeliveryStream", "firehose:ListDeliveryStreams"],
    "read-metrics": ["cloudwatch:DescribeAlarms", "cloudwatch:GetMetricData"],
    "dns-edit-records": ["route53:ChangeResourceRecordSets", "route53:GetChange", "route53:ListResourceRecordSets"],
    "dns-create-zone": ["route53:CreateHostedZone", "route53:GetChange"],
    "s3-set-cors": ["cloudformation:GetResource", "cloudformation:GetResourceRequestStatus", "cloudformation:UpdateResource", "s3:GetAccelerateConfiguration", "s3:GetAnalyticsConfiguration", "s3:GetBucket*", "s3:GetEncryptionConfiguration", "s3:GetIntelligentTieringConfiguration", "s3:GetInventoryConfiguration", "s3:GetLifecycleConfiguration", "s3:GetMetricsConfiguration", "s3:GetReplicationConfiguration", "s3:ListBucket", "s3:ListTagsForResource", "s3:PutBucketCORS"],
    // Proposed, not in iam.aws.a's platform.json yet (docs/models/01-roles.md, 02-agentcore.md): modelled so the Models
    // tab can be tried on the twin before the catalogue has them. The page holds them only once the catalogue does.
    // Kept last, so the index in a twin key (ASIATWINV3<nn>) of every role above does not move.
    "read-models": ["bedrock:GetFoundationModel", "bedrock:GetInferenceProfile", "bedrock:ListFoundationModels", "bedrock:ListInferenceProfiles"],
    "models-run": ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"],
    "agents-run": ["bedrock-agentcore:InvokeAgentRuntime"]
  };
  var PREFIX = "sws-aws-platform-", EDITION = "v3.1";
  try { var q = new URLSearchParams(root.location.search).get("roles"); if (q === "v2.2" || q === "both" || q === "v3.1") EDITION = q; } catch (e) { /* none */ }
  var SESSIONS = Object.create(null), N = 0;
  function idOf(roleName) { var id = String(roleName || "").indexOf(PREFIX) === 0 ? roleName.slice(PREFIX.length) : null; return id && Object.prototype.hasOwnProperty.call(ACTIONS, id) ? id : null; }
  function legacy(roleName) { return roleName === "sws-aws-platform-read" || roleName === "sws-aws-platform-change"; }
  // May this role be assumed in the twin's edition? "v3" for a v3.1 role, "legacy" for v2.2's, null if not.
  function kind(roleName) {
    if (legacy(roleName)) return EDITION === "v3.1" ? null : "legacy";
    return idOf(roleName) && EDITION !== "v2.2" ? "v3" : null;
  }
  // Credentials for a v3.1 role: ASIATWINV3<role index, 2 digits><n>. The twin keeps each one's session and policy in
  // memory; after a reload (look roles are sealed and come back) the index still names the role.
  function issue(roleName, session, policy, seconds) {
    var key = "ASIATWINV3" + ("0" + Object.keys(ACTIONS).indexOf(idOf(roleName))).slice(-2) + ("000" + (++N)).slice(-4);
    SESSIONS[key] = { id: idOf(roleName), role: roleName, session: session, policy: policy ? JSON.parse(policy) : null, until: Date.now() + seconds * 1000 };
    return key;
  }
  function hdr(init, name) { var h = init.headers || {}; for (var k in h) if (k.toLowerCase() === name) return h[k]; return null; }
  function who(init) {
    var m = /Credential=(ASIATWINV3(\d\d)\d+)\//.exec(hdr(init, "authorization") || ""); if (!m) return null;
    if (SESSIONS[m[1]]) return SESSIONS[m[1]];
    var id = Object.keys(ACTIONS)[+m[2]];
    return id ? { id: id, role: PREFIX + id, session: "sws-aws-platform", policy: null, until: Infinity, restored: true } : { unknown: m[1] };
  }

  // What a call is, in IAM's words: { action: "service:Action", resource: ARN or "*", context: { condition keys } }.
  var SVC = { cloudcontrolapi: "cloudformation", monitoring: "cloudwatch", tagging: "tag" };
  function describe(url, init, host, body) {
    var u = new URL(url), method = (init.method || "GET").toUpperCase(), svc = host.split(".")[0], target = hdr(init, "x-amz-target");
    if (/\.?s3\.[a-z0-9-]+\.amazonaws\.com$/.test(host)) {
      var vhost = /^(.+)\.s3\.[a-z0-9-]+\.amazonaws\.com$/.exec(host), parts = u.pathname.split("/").filter(Boolean).map(decodeURIComponent);
      var bucket = vhost ? vhost[1] : parts.shift(), key = (vhost ? parts : parts).join("/"), sub = u.search;
      if (!bucket) return { action: "s3:ListAllMyBuckets", resource: "*" };
      if (method === "PUT" && /[?&]cors/.test(sub)) return { action: "s3:PutBucketCORS", resource: "arn:aws:s3:::" + bucket };
      if ((method === "GET" || method === "HEAD") && key) return { action: "s3:GetObject", resource: "arn:aws:s3:::" + bucket + "/" + key };
      if (method === "GET" || method === "HEAD") return { action: /list-type|prefix|delimiter/.test(sub) || !sub ? "s3:ListBucket" : "s3:GetBucketLocation", resource: "arn:aws:s3:::" + bucket };
      return { action: "s3:PutObject", resource: "arn:aws:s3:::" + bucket + "/" + key };
    }
    if (host === "route53.amazonaws.com") {
      var p = u.pathname.replace(/^\/2013-04-01/, ""), m;
      if ((m = /^\/change\/([^/]+)$/.exec(p))) return { action: "route53:GetChange", resource: "arn:aws:route53:::change/" + m[1] };
      if (p === "/hostedzone" || p === "/hostedzone/") return { action: method === "POST" ? "route53:CreateHostedZone" : "route53:ListHostedZones", resource: "*" };
      if ((m = /^\/hostedzone\/([^/]+)\/rrset\/?$/.exec(p))) {
        var res = "arn:aws:route53:::hostedzone/" + m[1];
        if (method !== "POST") return { action: "route53:ListResourceRecordSets", resource: res };
        var names = [], types = [], acts = [];
        String(body).replace(/<Change>([\s\S]*?)<\/Change>/g, function (all, c) {
          var g = function (t) { var x = new RegExp("<" + t + ">([^<]*)</" + t + ">").exec(c); return x ? x[1] : ""; };
          acts.push(g("Action")); types.push(g("Type")); names.push(g("Name").toLowerCase().replace(/\.$/, "")); return "";
        });
        return { action: "route53:ChangeResourceRecordSets", resource: res, context: { "route53:ChangeResourceRecordSetsNormalizedRecordNames": names, "route53:ChangeResourceRecordSetsRecordTypes": types, "route53:ChangeResourceRecordSetsActions": acts } };
      }
      if ((m = /^\/hostedzone\/([^/]+)$/.exec(p))) return { action: "route53:GetHostedZone", resource: "arn:aws:route53:::hostedzone/" + m[1] };
      return { action: "route53:" + method, resource: "*" };
    }
    if (host === "cloudfront.amazonaws.com") {
      var cp = u.pathname.replace(/^\/\d{4}-\d{2}-\d{2}/, "");
      if (/^\/distribution\/?$/.test(cp)) return { action: "cloudfront:ListDistributions", resource: "*" };
      if (/^\/distribution\/[^/]+/.test(cp)) return { action: "cloudfront:GetDistribution", resource: "*" };
      if (/^\/function/.test(cp)) return { action: "cloudfront:ListFunctions", resource: "*" };
      return { action: "cloudfront:" + method, resource: "*" };
    }
    // Bedrock and AgentCore (REST JSON): the action and resource IAM evaluates, per the Service Authorization Reference.
    if (/^bedrock\./.test(host)) return { action: u.pathname === "/inference-profiles" ? "bedrock:ListInferenceProfiles" : u.pathname === "/foundation-models" ? "bedrock:ListFoundationModels" : "bedrock:" + method, resource: "*" };
    if (/^bedrock-runtime\./.test(host)) {
      var bm = /^\/model\/([^/]+)\/(converse|converse-stream)$/.exec(u.pathname), br = host.split(".")[1], acc = (root.AwsTwin && root.AwsTwin.account) || "*";
      if (!bm) return { action: "bedrock:" + method, resource: "*" };
      var mid = decodeURIComponent(bm[1]);
      return { action: bm[2] === "converse" ? "bedrock:InvokeModel" : "bedrock:InvokeModelWithResponseStream",
        resource: /^(eu|us|apac|global)\./.test(mid) ? "arn:aws:bedrock:" + br + ":" + acc + ":inference-profile/" + mid : "arn:aws:bedrock:" + br + "::foundation-model/" + mid };
    }
    if (/^bedrock-agentcore\./.test(host)) {
      var am = /^\/runtimes\/([^/]+)\/invocations\/?$/.exec(u.pathname);
      return { action: am ? "bedrock-agentcore:InvokeAgentRuntime" : "bedrock-agentcore:" + method, resource: am ? decodeURIComponent(am[1]) : "*" };
    }
    if (/^lambda\./.test(host)) return { action: /\/configuration\/?$/.test(u.pathname) ? "lambda:GetFunctionConfiguration" : method === "GET" ? "lambda:ListFunctions" : "lambda:" + method, resource: "*" };
    if (target) {
      var a = target.split(".").pop(), d = { action: (SVC[svc] || svc) + ":" + a, resource: "*" };
      if (svc === "logs" && a === "FilterLogEvents") { try { var j = JSON.parse(body || "{}"); var r = /^logs\.([a-z0-9-]+)\./.exec(host); d.resource = "arn:aws:logs:" + (r ? r[1] : "") + ":*:log-group:" + j.logGroupName + ":*"; d.loose = true; } catch (e) { /* none */ } }
      return d;
    }
    var qa = new URLSearchParams(body || "").get("Action");
    return { action: (SVC[svc] || svc) + ":" + (qa || method), resource: "*" };
  }
  function glob(pattern, value) { return new RegExp("^" + String(pattern).replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$").test(value); }
  function list(v) { return v === undefined ? [] : Array.isArray(v) ? v : [v]; }
  // A statement's conditions, for the keys the twin knows (Route 53's change keys); an unknown key fails closed.
  function conditionsHold(cond, ctx) {
    return Object.keys(cond || {}).every(function (op) {
      return Object.keys(cond[op]).every(function (k) {
        var want = list(cond[op][k]), have = ctx && ctx[k];
        if (op === "Null") return (have === undefined || !have.length) === (String(want[0]) === "true");
        if (!have) return false;
        if (op === "ForAllValues:StringEquals") return have.every(function (v) { return want.indexOf(v) >= 0; });
        if (op === "ForAnyValue:StringLike") return have.some(function (v) { return want.some(function (w) { return glob(w, v); }); });
        if (op === "StringEquals") return have.length === 1 && want.indexOf(have[0]) >= 0;
        return false;
      });
    });
  }
  function resourceMatch(st, d) {
    return list(st.Resource).some(function (r) {
      if (r === "*" || d.resource === "*") return true;
      // logs: the account in a session policy's ARN is the twin's own; the twin compares region and group only.
      if (d.loose) return glob(r.replace(/^(arn:aws:logs:[^:]*:)[^:]*:/, "$1*:"), d.resource);
      return glob(r, d.resource);
    });
  }
  function allows(doc, d) {
    var sts = list(doc && doc.Statement), hit = function (st) { return list(st.Action).some(function (a) { return glob(a, d.action); }) && resourceMatch(st, d) && conditionsHold(st.Condition, d.context); };
    if (sts.some(function (st) { return st.Effect === "Deny" && hit(st); })) return false;
    return sts.some(function (st) { return st.Effect === "Allow" && hit(st); });
  }
  // null: allowed (or not a v3.1 key). Otherwise why it is refused, in IAM's words.
  function check(url, init, host, body) {
    var s = who(init); if (!s) return null;
    // A key the twin did not issue, or for a role its edition does not have (v2.2): an invalid token, as AWS says it.
    if (s.unknown || !s.id || EDITION === "v2.2") return "INVALID:The security token included in the request is invalid.";
    if (Date.now() > s.until) return "INVALID:The security token included in the request is expired";
    var d = describe(url, init, host, body);
    if (d.action === "sts:GetCallerIdentity") return null;
    var arn = "arn:aws:sts::assumed-role/" + s.role + "/" + s.session;
    if (!ACTIONS[s.id].some(function (a) { return glob(a, d.action); })) return "User: " + arn + " is not authorized to perform: " + d.action + " (the twin's model of " + s.role + ")";
    // dns-edit-records' boundary denies any record named sovereignweb.site or under it (security.aws.a, iam 79a9bd3),
    // whatever the session policy says: modelled here so the after-apply check can be tried on the twin.
    var names = d.context && d.context["route53:ChangeResourceRecordSetsNormalizedRecordNames"];
    if (s.id === "dns-edit-records" && names && names.some(function (n) { return n === "sovereignweb.site" || /\.sovereignweb\.site$/.test(n); }))
      return "User: " + arn + " is not authorized to perform: " + d.action + " on resource: " + d.resource + " with an explicit deny in a permissions boundary";
    if (s.policy && !allows(s.policy, d)) return "User: " + arn + " is not authorized to perform: " + d.action + " on resource: " + d.resource + " because no session policy allows the " + d.action + " action";
    return null;
  }
  root.AwsTwinRoles = { edition: function () { return EDITION; }, kind: kind, issue: issue, who: who, check: check, describe: describe, allows: allows, ids: function () { return Object.keys(ACTIONS); },
    actions: function (id) { return (ACTIONS[id] || []).slice(); } };
})(typeof window !== "undefined" ? window : globalThis);
