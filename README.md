# PeerProof — trust & conformance for the open agentic web

Before your agent trusts another site's agents, check the receipts.

PeerProof is an **agentic website** (Worldwide Agentic Web MVP profile 0.3) that helps
agents and people decide whether a peer agent site is what it claims to be. It discovers
a peer's public `agent-manifest.json`, validates the manifest and its network definitions
against the MVP profile, maps the peer's capabilities and external references, and
produces a transparent 0–100 trust score with a per-check breakdown — **entirely in the
visitor's browser**. No server, no account, no tracking; private context is
deny-by-default and peer contact is consent-gated.

## Why

The open agentic web lets any site publish agents that other sites load and run in the
caller's browser. That only works if callers can answer three questions *before* loading
a peer: **Is it conformant? What can it do? How transparent is it about trust
boundaries?** PeerProof is the reusable building block that answers them — and because
PeerProof itself publishes an agent network, other sites' agents can call our auditor
the same way.

## How it conforms to the spec

| Spec requirement | PeerProof |
| --- | --- |
| Public conforming `.json` describing the network | [`agent-manifest.json`](./agent-manifest.json) + [`networks/auditor.json`](./networks/auditor.json) (Neuro SAN-style data model, fully resolved JSON) |
| `runtime` file that runs the network in the browser | [`runtime.js`](./runtime.js) — validates the graph before any model call, executes the front agent with delegation, bounds execution (agent/depth/invocation/time limits), fails closed |
| Interface for users/agents to interact | [`index.html`](./index.html) — chat-style request box routed by the front agent `auditor` to `manifest_checker`, `capability_mapper`, `trust_scorer` |
| Optional LLM/key configuration | BYOK panel: any OpenAI-compatible router; key stays in tab memory, never sent to PeerProof or peers |
| Peer loading with consent (§3.2) | Peer manifests fetched only after an explicit consent checkbox; `credentials: "omit"`; CORS boundaries respected, never bypassed |
| Private context deny-by-default | Declared in the manifest's `peer_policy`; no credentials or private context are ever sent to a peer |
| Callable by other agentic websites | Our auditor network is published data — any conforming runtime can load and run it |

## The agent network

- **`auditor`** (front agent) — routes requests, returns grounded reports, never invents findings.
- **`manifest_checker`** — validates identity, runtime, networks, front agent, graph
  integrity, peer policy, private-context and inference transparency.
- **`capability_mapper`** — lists agents, capabilities, and external peer/MCP references
  that expand the trust boundary.
- **`trust_scorer`** — 0–100 score + grade with per-signal breakdown. A transparency
  aid, not a safety guarantee.

The network runs **offline with deterministic agents** by default, so the demo works
with no API key and no cost. BYOK is an optional enhancement for free-form explanations.

## Run it

Any static host works (GitHub Pages, Netlify, Cloudflare Pages):

```bash
python3 -m http.server 8000   # then open http://localhost:8000
node test.mjs                 # validator/scorer/routing tests
```

Click **“Audit PeerProof itself”** for a self-audit (score 100/100), or paste another
agent site's manifest URL, tick consent, and run the audit.

## Roadmap

- NANDA Index lookup: resolve peer names to manifest URLs.
- Signed manifests + key transparency checks as the profile matures.
- MCP tool-surface auditing (declared vs. actually exposed tools).
- Embeddable badge: “PeerProof audited — 92/100” for agent sites.

## License

MIT — see [LICENSE](./LICENSE). Built for the Open Agentic Web Challenge
(Cognizant × MIT NANDA × Mozilla Otari × AWS). AI assistance was used to build this
project; the demo video narration is by the entrant, per the rules.
