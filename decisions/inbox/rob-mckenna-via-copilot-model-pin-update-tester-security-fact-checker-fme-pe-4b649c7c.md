---
id: 4b649c7c-bd46-40f7-ab2d-6e4196bf0204
class: DECISION
loadGuidance: [ALWAYS]
title: "Model pin update - tester, security, fact-checker, FME, PE"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-17T20:35:11.334Z
metadata: {}
---

### 2026-12-17: Model pin update (deviation from §11.1)
**By:** Rob McKenna (via Copilot)
**What:** Update `.squad/config.json` agentModelOverrides:
- tester: gpt-5.3-codex → gpt-6.2-astra
- security-identity-reviewer: gpt-5.6-sol → gemini-4-carbon
- fact-checker: gpt-5.6-sol → gpt-6.2-sol
- functions-migration-engineer: claude-sonnet-5.5 → gpt-6.3-astra (at M2 start)
- platform-engineer: claude-sonnet-5.5 → gpt-6.3-astra (at M2 start)
- Unchanged: lead, lab-author (claude-opus-5.5), aws-source-builder, rai (claude-sonnet-5.5), scribe, ralph (claude-haiku-5.5).
**When:** Reviewer pins (tester, security, fact-checker) take effect after the PR #88/#89 review rounds complete, so each PR is reviewed by consistent models. FME and PE pins change at M2 kickoff.
**Why:** Based on the GitHub supported-models and model-comparison docs as of 2026-12-17: gpt-5.3-codex is the LTS fallback (oldest pin); Astra models target batched verification and independent confirmation (tester) and long-horizon terminal/IaC/migration work (FME, PE); Gemini 4 Carbon is described for security-focused work and adds model-family diversity from the Claude authors and the GPT coordinator; gpt-6.2-sol is the newer Sol for complex reasoning. Fable models were excluded (data-retention caveat, need admin enablement). The Squad catalogue in model-selection-reference.md (2026-10-14) is stale; the config pins override it.
