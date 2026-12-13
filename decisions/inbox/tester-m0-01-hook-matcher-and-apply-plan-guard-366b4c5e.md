---
id: 366b4c5e-cb01-4bc1-a8ab-299d73207343
class: DECISION
loadGuidance: [ALWAYS]
title: "M0-01 hook matcher and apply-plan guard"
author: "Tester"
createdAt: 2026-12-13T07:14:40.700Z
metadata: {}
---

For issue #1, I implemented the preToolUse repository hook matcher as `bash|powershell` based on Copilot CLI hook docs and enforced `terraform/tofu apply` to require a saved plan token (`tfplan` or `*.tfplan`). The script fails closed on payload/command parse errors by returning a deny decision, per product-owner N-01.
