---
id: 34e805e5-24a9-4019-abec-187a14964292
class: DECISION
loadGuidance: [ALWAYS]
title: "DP-5 notify-sender throws on both paths"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-17T04:54:27.449Z
metadata: {}
---

### 2026-12-16: DP-5 notify-sender partner failure signal
**By:** Rob McKenna (via Copilot)
**What:** bx-notify-sender throws on a failed partner call on both paths. Async path: platform retries and failure destination apply (Lambda async retries + on-failure destination; Azure queue delivery count + dead-letter). Sync path (reconciler): the reconciler sees the error and the batch stays stuck for the next hourly run. The shared deterministic idempotency key makes retries safe. No in-function retry loop and no error-payload result.
**Why:** One failure contract; teaches mapping of platform retry/dead-letter semantics; avoids function-timeout risk.
