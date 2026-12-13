---
id: fedbbf4e-1290-4b90-b09c-becd0553cb9a
class: DECISION
loadGuidance: [ALWAYS]
title: "L-08: keep max 5 instances; verify per-scale-group semantics and recompute quota per scale group in M2-11"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-13T20:33:41.780Z
metadata: {}
---

### 2026-12-13T02:06:18-05:00: Product-owner decision — L-08 instance limit and quota math (Q2)
**By:** Rob McKenna (via Copilot)
**What:** Option A. Keep the maximum of 5 instances. The Platform Engineer verifies on Microsoft Learn whether the Flex Consumption maximum instance count applies per per-function scale group (Lab Author reports Learn confirms it does). M2-11 recomputes the core-quota math as 5 × scale groups per app × apps × participants against the ~250-core regional quota in westus3; if it exceeds quota, the Platform Engineer proposes a mitigation for Rob's approval. Bootstrap wording (L-08, §12) states the limit is per scale group.
**Why:** Per-app math (5 × apps) undercounts if the limit is per scale group, risking quota exhaustion during a live session.
**Affects:** SQUAD_BOOTSTRAP.md L-08 / §12 (PR #58), M2-11.
