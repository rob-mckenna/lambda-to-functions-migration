---
id: 488fe29a-5c2b-4cc2-8d0e-32e01f243eba
class: DECISION
loadGuidance: [ALWAYS]
title: "DP-1 malformed trailer: success plus REJECTED in two writes"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-17T02:32:47.580Z
metadata: {}
---

### 2026-12-16: DP-1 malformed trailer outcome
**By:** Rob McKenna (via Copilot)
**What:** When bx-intake-splitter receives a file whose trailer doesn't match, it returns success (no retry, no dead-letter), stages nothing, and records the batch in two writes: create the batch item at RECEIVED, then update it to REJECTED with a reason. Applies on both AWS and Azure.
**Why:** A malformed file is a deterministic fault; retries waste attempts. Two-step writes keep the normal status lifecycle so status events and the reconciler see the same transitions.
