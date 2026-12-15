---
id: 0ddf5558-6862-4976-be1b-e90753ac06e5
class: DECISION
loadGuidance: [ALWAYS]
title: "Q30–Q32: ADR #66 state names, storage reserved-word check, reviser"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-15T06:32:48.685Z
metadata: {}
---

### 2026-12-14T23:20-05:00: Decisions Q30–Q32 (ADR #66)
**By:** Rob McKenna (via Copilot)

- **Q30:** Terraform state names: resource group `rg-<prefix>-tfstate`, storage account `st<prefix>tf<suffix>`, container `tfstate`. `tfstate` is reserved as an alias name, like `shared`, so no participant resource group clashes with the state resource group.
- **Q31:** For storage account names, the reserved-word substring check runs on the joined `<prefix><alias>`. The ADR's validation tests include prefix `win` + alias `dows01`, which must be rejected.
- **Q32:** The Lab Author asked for changes on #66: the test-vector GUID trips check-agnostic, and the status line contains a person's name, against guardrail 1. The Lead (author) is locked out, and the **Platform Engineer** revises. The status line must read "Accepted by the product owner", with no personal names.
