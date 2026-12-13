---
id: a5a2d562-886a-4c7a-b1fc-1a338a3f1362
class: DECISION
loadGuidance: [ALWAYS]
title: "Minimum versions must be stable releases (Copilot CLI min 1.0.125)"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-13T21:10:32.060Z
metadata: {}
---

### 2026-12-13T02:06:18-05:00: Product-owner decision — minimum tool versions are stable releases (Q6)
**By:** Rob McKenna (via Copilot)
**What:** Option A. Every minimum version the lab states (Copilot CLI, plugins, runtimes, tools) must be a stable release, never a pre-release. Raise a minimum only when a new stable release ships something the lab needs, and record the reason in docs/versions.md. Current Copilot CLI minimum: 1.0.125.
**Why:** Participants install stable channels; a pre-release minimum (1.0.126-3 in the first #59 draft) breaks reproducibility.
