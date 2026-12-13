---
id: 460a631e-4ecf-489f-b32b-d0c824f05d87
class: DECISION
loadGuidance: [ALWAYS]
title: "#20 scope extended with bypass forms from PR #57 reviews"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-13T20:54:31.418Z
metadata: {}
---

### 2026-12-13T02:06:18-05:00: Product-owner decision — #20 hook-deny scope (Q3)
**By:** Rob McKenna (via Copilot)
**What:** Option A. Issue #20 (P1 hook deny extras) also covers: `az rest --method delete` (P1), PowerShell `-EncodedCommand`/`-enc`, `Start-Process` array form, `Remove-AzResource`/`Remove-AzResourceGroup` variants, `terraform apply -backup` edge cases, Terraform inside Docker, `terragrunt destroy`, `python -m azure.cli`. Starts after #57 merges.
**Why:** Bypass forms found in PR #57 reviews (Lead and Security & Identity Reviewer); all require Azure sign-in, so P1 after the P0 hook rather than blocking it.
