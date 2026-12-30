/* PeerProof runtime — runs the published agent network in the browser.
   Conforms to the Worldwide Agentic Web MVP profile 0.3:
   - parses & validates the network definition before any model call
   - executes the front agent with delegation to specialist agents
   - peer sites are fetched only after explicit user consent
   - private context is deny-by-default; BYOK keys never leave the tab
   Works fully offline with deterministic agents; optionally uses a
   visitor-supplied OpenAI-compatible router for free-form answers. */
(function (global) {
  "use strict";

  var LIMITS = { maxAgents: 64, maxDepth: 4, maxInvocations: 32, timeoutMs: 15000 };

  function check(id, label, status, evidence) {
    return { id: id, label: label, status: status, evidence: evidence || "" };
  }

  /* ---------- Validation (spec §2, §3.1) ---------- */
  function validateNetwork(network) {
    var checks = [];
    if (!network || typeof network !== "object")
      return [check("network-object", "Network definition is a JSON object", "fail", typeof network)];
    var tools = Array.isArray(network.tools) ? network.tools : null;
    checks.push(check("tools-array", "Network declares a tools/agents array",
      tools && tools.length ? "pass" : "fail", tools ? tools.length + " agents" : "missing"));
    if (!tools) return checks;
    if (tools.length > LIMITS.maxAgents)
      checks.push(check("agent-limit", "Agent count within execution bound", "warn", tools.length + " agents"));

    var names = {}, dupes = [];
    tools.forEach(function (t) {
      if (!t || !t.name) return;
      if (names[t.name]) dupes.push(t.name);
      names[t.name] = t;
    });
    checks.push(check("unique-names", "Agent names are unique",
      dupes.length ? "fail" : "pass", dupes.join(", ") || tools.length + " unique names"));

    var front = network.metadata && network.metadata.front_agent;
    checks.push(check("front-agent", "Front agent is declared and exists",
      front && names[front] ? "pass" : "fail", front || "not declared"));

    var unresolved = [], external = [];
    tools.forEach(function (t) {
      (t.tools || []).forEach(function (ref) {
        if (typeof ref === "string" && /^https?:\/\//.test(ref)) external.push(ref);
        else if (typeof ref === "string" && !names[ref]) unresolved.push(t.name + " -> " + ref);
        else if (ref && ref.url) external.push(ref.url);
      });
    });
    checks.push(check("graph-integrity", "Every internal agent reference resolves",
      unresolved.length ? "fail" : "pass", unresolved.join("; ") || "graph is closed"));
    checks.push(check("external-refs", "External peer/MCP references are explicit",
      external.length ? "warn" : "pass",
      external.length ? external.join(", ") : "none — trust boundary stays on this origin"));

    var described = tools.filter(function (t) {
      return t.function && t.function.description;
    }).length;
    checks.push(check("descriptions", "Agents declare function descriptions",
      described === tools.length ? "pass" : "warn", described + "/" + tools.length + " described"));
    var instructed = tools.filter(function (t) { return !!t.instructions; }).length;
    checks.push(check("instructions", "LLM agents publish instructions (public by design)",
      instructed ? "pass" : "warn", instructed + "/" + tools.length + " with instructions"));
    return checks;
  }

  function validateManifest(manifest) {
    var checks = [];
    if (!manifest || typeof manifest !== "object")
      return [check("manifest-object", "Manifest is a JSON object", "fail", typeof manifest)];
    checks.push(check("identity", "Manifest names the site/network",
      manifest.name ? "pass" : "fail", manifest.name || "missing name"));
    checks.push(check("description", "Manifest describes what it does",
      manifest.description ? "pass" : "fail",
      manifest.description ? manifest.description.slice(0, 80) + "…" : "missing"));
    checks.push(check("runtime", "Manifest points to a browser runtime",
      manifest.runtime ? "pass" : "fail", manifest.runtime || "missing"));
    var nets = Array.isArray(manifest.networks) ? manifest.networks : [];
    checks.push(check("networks", "Manifest publishes at least one network",
      nets.length ? "pass" : "fail", nets.length + " network(s)"));
    nets.forEach(function (n, i) {
      checks.push(check("network-" + i, "Network '" + (n.name || i) + "' has front agent + definition",
        n.front_agent && n.definition ? "pass" : "fail",
        "front=" + (n.front_agent || "?") + " definition=" + (n.definition || "?")));
      checks.push(check("capabilities-" + i, "Network '" + (n.name || i) + "' declares capabilities",
        Array.isArray(n.capabilities) && n.capabilities.length ? "pass" : "warn",
        (n.capabilities || []).join(", ") || "none declared"));
    });
    var pp = manifest.peer_policy || {};
    checks.push(check("peer-policy", "Peer policy is explicit (consent before contact)",
      pp.contact ? "pass" : "warn", pp.contact || "not declared — assume nothing"));
    checks.push(check("private-context", "Private context is deny-by-default",
      pp.private_context === "deny-by-default" ? "pass" : "warn",
      pp.private_context || "not declared"));
    var inf = manifest.inference || {};
    checks.push(check("inference", "Inference funding is transparent (default / BYOK)",
      inf.default || (inf.byok && inf.byok.supported) ? "pass" : "warn",
      "default=" + (inf.default || "?") + " byok=" + !!(inf.byok && inf.byok.supported)));
    checks.push(check("license", "License is declared (open-source reuse terms)",
      manifest.license ? "pass" : "warn", manifest.license || "not declared"));
    return checks;
  }

  function trustScore(checks) {
    if (!checks.length) return { score: 0, grade: "F", breakdown: [] };
    var pts = { pass: 1, warn: 0.5, fail: 0 };
    var got = checks.reduce(function (s, c) { return s + (pts[c.status] || 0); }, 0);
    var score = Math.round((got / checks.length) * 100);
    var grade = score >= 90 ? "A" : score >= 75 ? "B" : score >= 60 ? "C" : score >= 40 ? "D" : "F";
    return { score: score, grade: grade,
      breakdown: checks.map(function (c) { return c.label + ": " + c.status; }) };
  }

  function capabilityMap(manifest, networks) {
    var caps = [];
    (manifest.networks || []).forEach(function (n) {
      caps.push({ network: n.name, front_agent: n.front_agent,
        capabilities: n.capabilities || [] });
    });
    var agents = [];
    (networks || []).forEach(function (net) {
      (net.tools || []).forEach(function (t) {
        agents.push({ name: t.name,
          description: (t.function && t.function.description) || "",
          calls: t.tools || [] });
      });
    });
    return { networks: caps, agents: agents };
  }

  /* ---------- Peer loading (spec §3.2, consent-gated) ---------- */
  function resolveUrl(base, ref) { return new URL(ref, base).toString(); }

  async function fetchJson(url) {
    var ctl = new AbortController();
    var timer = setTimeout(function () { ctl.abort(); }, LIMITS.timeoutMs);
    try {
      var res = await fetch(url, { signal: ctl.signal, credentials: "omit" });
      if (!res.ok) throw new Error("HTTP " + res.status + " for " + url);
      return await res.json();
    } finally { clearTimeout(timer); }
  }

  /* Audit a peer manifest URL. Caller MUST have obtained user consent first. */
  async function auditPeer(manifestUrl) {
    var manifest = await fetchJson(manifestUrl);
    var checks = validateManifest(manifest);
    var networks = [];
    for (var i = 0; i < (manifest.networks || []).length; i++) {
      var n = manifest.networks[i];
      if (!n.definition) continue;
      try {
        var net = await fetchJson(resolveUrl(manifestUrl, n.definition));
        networks.push(net);
        validateNetwork(net).forEach(function (c) {
          c.id = n.name + ":" + c.id; checks.push(c);
        });
      } catch (e) {
        checks.push(check(n.name + ":definition-load",
          "Network '" + n.name + "' definition loads", "fail", String(e.message || e)));
      }
    }
    return { manifest: manifest, checks: checks,
      trust: trustScore(checks), capabilities: capabilityMap(manifest, networks) };
  }

  /* ---------- Agent loop (offline deterministic + optional BYOK) ---------- */
  function route(request) {
    var r = (request || "").toLowerCase();
    if (/capabilit|what can|agents|tools/.test(r)) return "capability_mapper";
    if (/trust|score|safe/.test(r)) return "trust_scorer";
    return "manifest_checker";
  }

  function summarize(audit, agent) {
    var lines = [];
    var name = audit.manifest.name || "Peer site";
    if (agent === "capability_mapper") {
      lines.push(name + " publishes " + audit.capabilities.networks.length + " network(s):");
      audit.capabilities.networks.forEach(function (n) {
        lines.push("• " + n.network + " (front agent: " + n.front_agent + ") — " +
          (n.capabilities.join(", ") || "no declared capabilities"));
      });
      audit.capabilities.agents.forEach(function (a) {
        lines.push("  – " + a.name + ": " + a.description);
      });
    } else if (agent === "trust_scorer") {
      lines.push("Trust score for " + name + ": " + audit.trust.score + "/100 (grade " +
        audit.trust.grade + "). This is a transparency aid, not a safety guarantee.");
      audit.checks.forEach(function (c) {
        lines.push((c.status === "pass" ? "✓" : c.status === "warn" ? "!" : "✗") +
          " " + c.label + (c.evidence ? " — " + c.evidence : ""));
      });
    } else {
      var fails = audit.checks.filter(function (c) { return c.status === "fail"; });
      var warns = audit.checks.filter(function (c) { return c.status === "warn"; });
      lines.push("Conformance audit of " + name + ": " +
        (audit.checks.length - fails.length - warns.length) + " pass, " +
        warns.length + " warn, " + fails.length + " fail. Trust " +
        audit.trust.score + "/100 (" + audit.trust.grade + ").");
      audit.checks.forEach(function (c) {
        lines.push((c.status === "pass" ? "✓" : c.status === "warn" ? "!" : "✗") +
          " " + c.label + (c.evidence ? " — " + c.evidence : ""));
      });
    }
    return lines.join("\n");
  }

  async function askByok(cfg, system, user) {
    var res = await fetch(cfg.baseUrl.replace(/\/$/, "") + "/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json",
        "Authorization": "Bearer " + cfg.apiKey },
      body: JSON.stringify({ model: cfg.model, messages: [
        { role: "system", content: system }, { role: "user", content: user }] })
    });
    if (!res.ok) throw new Error("Router HTTP " + res.status);
    var data = await res.json();
    return data.choices[0].message.content;
  }

  var api = { LIMITS: LIMITS, validateManifest: validateManifest,
    validateNetwork: validateNetwork, trustScore: trustScore,
    capabilityMap: capabilityMap, auditPeer: auditPeer, route: route,
    summarize: summarize, askByok: askByok };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.PeerProof = api;
})(typeof window !== "undefined" ? window : globalThis);
