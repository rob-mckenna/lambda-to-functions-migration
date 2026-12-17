---
id: b4b37312-1281-4d08-a660-2a36b68e8bc7
class: DECISION
loadGuidance: [ALWAYS]
title: "DP-2 reconciler queries RELEASED (stuck) and RECEIVED (drift)"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-17T02:55:37.116Z
metadata: {}
---

### 2026-12-16: DP-2 reconciler query scope
**By:** Rob McKenna (via Copilot)
**What:** bx-status-reconciler runs two paginated status-index queries: RELEASED batches older than STUCK_BATCH_HOURS are "stuck" (age test in the key condition, not a filter), and RECEIVED batches are checked for counter drift against bx-records. Same contract on Azure.
**Why:** Each status has one clear job; catches drift before release; golden file shows exactly two queries.
