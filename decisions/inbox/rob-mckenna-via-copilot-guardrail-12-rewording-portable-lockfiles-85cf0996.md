---
id: 85cf0996-baca-4dfe-b91c-21250652ba5e
class: DECISION
loadGuidance: [ALWAYS]
title: "Guardrail 12 rewording (portable lockfiles)"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-18T05:32:32.776Z
metadata: {}
---

### 2026-12-17: Reword SQUAD_BOOTSTRAP.md guardrail 12 for portable lockfiles
**By:** Rob McKenna (via Copilot)
**What:** Adopt the Lead's rewording of guardrail 12: "No committed file forces installs to a public registry. Committed npm lockfiles name `registry.npmjs.org` only as a neutral reference, which npm's default `replace-registry-host=npmjs` redirects to the configured registry (e56e2c3f). Registries, private feeds and credentials are set only in local, uncommitted config. Ship `.npmrc.example` (placeholder hosts only) and `maven-settings.example.xml`…", keeping the rest of the existing guardrail text. The Lab Author makes this a small PRD PR after PR #94 merges.
**Why:** The old wording ("Nothing hard-codes a public registry") contradicted decision e56e2c3f for committed lockfiles, though not its intent; PR #94's network evidence shows npm redirects those URLs to the configured registry.
