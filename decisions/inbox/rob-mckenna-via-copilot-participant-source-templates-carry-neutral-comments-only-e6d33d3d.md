---
id: e6d33d3d-a6f4-46e9-bb25-f9a485e5ed22
class: DECISION
loadGuidance: [ALWAYS]
title: "Participant source templates carry neutral comments only"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-17T08:00:20.241Z
metadata: {}
---

### 2026-12-17: Participant AWS source carries no answer-key comments
**By:** Rob McKenna (via Copilot)
**What:** aws/template.yaml and other participant-visible AWS source files carry only neutral operational comments, with no hazard IDs (H01–H13), decision IDs (DP-n, N-nn), SQUAD_BOOTSTRAP § references, or hints such as "participants upgrade…" or "becomes the RBAC mapping…". The hazard mapping and deliberate gaps (no stream failure destination, unencrypted SNS topic) are recorded in the test and facilitator material instead: the tests/scenarios.md hazard matrix and the template-assertion test.
**Why:** Answer-key comments would spoil the lab exercise and steer the Azure migration skill. Applies to PR #84 (item E) and to #24–#29.
