---
id: e9325810-4110-49d9-8af1-615db4433690
class: DECISION
loadGuidance: [ALWAYS]
title: "Validator early finalization kept as documented legacy hazard"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-17T20:55:25.408Z
metadata: {}
---

### 2026-12-17: Validator early finalization on duplicates stays as a documented legacy hazard
**By:** Rob McKenna (via Copilot)
**What:** `bx-record-validator` keeps its non-idempotent part counting. A duplicate delivery of a non-final part can finalize a batch early (src/index.js ~114), and a batch that should be REJECTED can be marked VALIDATED. No code change. It is recorded as a known weakness for the facilitator guide (Lab Author, M4). `tests/scenarios.md` `duplicate-delivery` gains a `bx-record-validator` case so #30 captures the behaviour in golden files.
**Why:** A realistic, classic SQS at-least-once bug with teaching value: participants learn to recognise it and make counting idempotent. Recommended by the Functions Migration Engineer and raised by the Lead (PR #88 reviews issuecomment-7819814717 and issuecomment-7820207116). The reconciler won't catch it, even with the RECEIVED extension (decision 42344c37).
