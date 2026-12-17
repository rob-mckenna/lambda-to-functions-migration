---
id: 9a9d852c-ae58-4b19-bbad-d675936ea85c
class: DECISION
loadGuidance: [ALWAYS]
title: "DP-4 BatchExchange Count metrics with Status dimension"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-17T04:41:54.496Z
metadata: {}
---

### 2026-12-16: DP-4 reconciler metrics
**By:** Rob McKenna (via Copilot)
**What:** bx-status-reconciler emits Count metrics (e.g., StuckBatches, DriftedBatches) in namespace `BatchExchange` with a single dimension `Status`. No FunctionName dimension. AWS: CloudWatch EMF; Azure: Application Insights custom metrics via OpenTelemetry with one custom dimension.
**Why:** Low cardinality, clean EMF→OpenTelemetry mapping, exact golden comparison, keeps the H12 lesson.
