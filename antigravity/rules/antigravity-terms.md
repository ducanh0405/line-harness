---
trigger: always_on
description: Google Antigravity terms of service and account safety
---

# Antigravity Account Safety

Checked 2026-12-08 against https://antigravity.google/terms (clauses 4 to 6) and https://antigravity.google/docs/faq. The terms page shows no effective date. If the last check is more than 30 days old, tell the user before you act on these rules.

Prohibited by the terms. Refuse these, even when asked:
- Using Antigravity entitlements or OAuth tokens inside third-party software outside the official runtime (the FAQ names Claude Code, OpenClaw, OpenCode).
- Reading, copying, or exporting sign-in tokens from `~/.gemini` or the OS credential store for another tool.
- Modifying or bypassing the Antigravity runtime.
- Using the harness as a raw model proxy or inference backend for an external agent loop.
- Sharing, pooling, or reselling one entitlement across users.

Permitted by the terms:
- The unmodified runtime through supported interfaces, including headless `agy -p` and being called as a tool or subagent from another harness.
- Customization through rules, skills, hooks, plugins, custom agents, and MCP servers.
- A third-party agent that needs Gemini models uses a Google AI Studio or Vertex AI API key, not an Antigravity login.

Caution rules (our choice, stricter than the terms):
- One person, one account. No account rotation or quota switching. Do not port `codex-acc` or `claude-swap` to Antigravity.
- With `agy -p`, send one whole task packet and let Antigravity run its own loop. Do not relay model turns one by one: that is close to a model proxy.
- No unattended retry loops or many parallel sessions.

Data:
- Google may use interactions to improve its products, and people may review them. The user can opt out in Settings.
- Never put secrets, patient data, customer data, or other confidential material into a prompt or a file you read.
- The user is responsible for every action the agent takes.

Consequence: a violation may suspend Antigravity access, with an appeal path. The terms say the broader Google account is not affected.

Also applies: https://policies.google.com/terms/generative-ai/use-policy. Google announced an update to it on 2027-01-05; check again after that date.
