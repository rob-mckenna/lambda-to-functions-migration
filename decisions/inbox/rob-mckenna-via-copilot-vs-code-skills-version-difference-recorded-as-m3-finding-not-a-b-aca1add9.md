---
id: aca1add9-037c-48b9-b023-46214ab715ff
class: DECISION
loadGuidance: [ALWAYS]
title: "VS Code skills version difference recorded as M3 finding, not a blocker"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-13T21:06:33.693Z
metadata: {}
---

### 2026-12-13T02:06:18-05:00: Product-owner decision — VS Code skills version (Q5)
**By:** Rob McKenna (via Copilot)
**What:** Option A. The VS Code path gets Azure skills from the GitHub Copilot for Azure extension (1.0.256), not the pinned Azure Skills plugin v1.2.149 used in Copilot CLI. This does not hold M3. The M3 dry-run kit must capture the extension version and per-client skill output; differences are logged in docs/facilitator/skill-gap-log.md and become ADRs.
**Why:** The extension may not support pinning; finding the impact in M3 is cheaper than blocking on it.
