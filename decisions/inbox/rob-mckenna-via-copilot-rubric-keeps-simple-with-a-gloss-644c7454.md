---
id: 644c7454-4d59-479d-b11d-0359ef1fb19d
class: DECISION
loadGuidance: [ALWAYS]
title: "Rubric keeps Simple+ with a gloss"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-16T23:04:19.831Z
metadata: {}
---

### 2026-12-16: Keep the "Simple+" level label
**By:** Rob McKenna (via Copilot)
**What:** The complexity rubric keeps "Simple+" (as used for bx-status-release-router in §4.2) with a one-line gloss: a Simple function with exactly one tier-2 driver that requires a design choice. It is not a fourth full level with its own thresholds. Also confirmed: new work is scored on the function that owns it (Q2), so the soft-delete/TTL writer belongs to the reconciler sweep.
**Why:** Matches §4.2 verbatim without adding scoring complexity.
