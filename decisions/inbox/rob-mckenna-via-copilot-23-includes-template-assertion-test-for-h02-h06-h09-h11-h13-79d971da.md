---
id: 79d971da-2076-441c-acf4-6dbddd92e98b
class: DECISION
loadGuidance: [ALWAYS]
title: "#23 includes template-assertion test for H02/H06/H09/H11/H13"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-17T06:46:46.325Z
metadata: {}
---

### 2026-12-17: #23 includes a template-assertion test
**By:** Rob McKenna (via Copilot)
**What:** M1-03 (#23) acceptance criteria are amended. Besides passing `sam validate --lint` / cfn-lint, the PR adds an offline Node test that parses `aws/template.yaml` and asserts the template-level hazards H02, H06, H09, H11 and H13. Resolves item 7 of #83.
**Why:** Catches hazard regressions in the source estate before the functions are built; cheap and runs offline in CI.
