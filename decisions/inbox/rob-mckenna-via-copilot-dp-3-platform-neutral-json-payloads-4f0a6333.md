---
id: 4f0a6333-76f2-4f3d-9005-e9ac55b2e97a
class: DECISION
loadGuidance: [ALWAYS]
title: "DP-3 platform-neutral JSON payloads"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-17T02:58:05.294Z
metadata: {}
---

### 2026-12-16: DP-3 cross-function payload shapes
**By:** Rob McKenna (via Copilot)
**What:** The part message to bx-validate, the batch.status.changed event, the release manifest and the notify payload are platform-neutral JSON bodies that carry `schemaVersion` and `batchId`. The notify payload carries a deterministic idempotency key (derived from batchId and target). Platform envelopes (EventBridge detail wrapper, Service Bus / Event Grid metadata) are excluded from golden comparison. Not CloudEvents; not AWS-native shapes.
**Why:** Lets AWS and Azure golden files compare byte-equal, teaches a portable contract, and gives a versioning hook.
