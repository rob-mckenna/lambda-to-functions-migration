---
id: b6c6af09-d9a4-44d5-b29e-8ce2d0ab474e
class: DECISION
loadGuidance: [ALWAYS]
title: "bx-status-publisher level: keep Simple with change-feed flag"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-16T22:38:09.186Z
metadata: {}
---

### 2026-12-16: bx-status-publisher stays Simple
**By:** Rob McKenna (via Copilot)
**What:** In the complexity rubric, bx-status-publisher keeps its §4.2 level of Simple. Its Cosmos DB change-feed trigger is rated tier 1–2 with a "change-feed semantics" flag (no deletes, no old image; all-versions mode is .NET-only). The soft-delete/TTL write is new work owned by bx-status-reconciler as a sweep, under the rule "new work is scored on the function that owns it". §4.2 of SQUAD_BOOTSTRAP.md is unchanged.
**Why:** Preserves the §4.2 estate split while making the change-feed gap explicit to participants.
