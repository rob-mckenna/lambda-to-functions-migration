---
id: 38bab2be-de55-4711-8b8e-5ced7e41611d
class: DECISION
loadGuidance: [ALWAYS]
title: "Deviation from §11.1: models for Fact Checker, Rai and Ralph"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-13T06:09:54.041Z
metadata: {}
---

### 2026-12-13T01:09-05:00: Deviation from SQUAD_BOOTSTRAP.md §11.1 — per-agent model pins
**By:** Rob McKenna (via Copilot)
**What:** Persistent per-agent model overrides in `.squad/config.json` (`agentModelOverrides`). §11.1 models: lead and lab-author → claude-opus-5.5; aws-source-builder, functions-migration-engineer, platform-engineer → claude-sonnet-5.5; security-identity-reviewer → gpt-5.6-sol; tester → gpt-5.3-codex; scribe → claude-haiku-5.5. Deviations (not in §11.1): fact-checker → gpt-5.6-sol (different family from the Lead for real devil's-advocate review); rai → claude-sonnet-5.5 (rule-based background checks); ralph → claude-haiku-5.5 (§11.1 says "Squad default", which in Squad 2.0 inherits the session model, e.g. Opus, for mechanical board moves).
**Why:** Without config pins every spawn inherits the session model. Lead to update §11.1 to reflect the built-in roster and these pins.
