---
id: a418ac80-6f80-453e-9333-b827e74ff3ba
class: DECISION
loadGuidance: [ALWAYS]
title: "Q16: PR #64 closes #12; CI fmt/validate delivered by #14"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-14T16:35:36.638Z
metadata: {}
---

### Q16: #12 scope — CI fmt/validate moves to #14
**By:** Rob McKenna (product owner, via Copilot) — option A (Lead recommendation)
**What:** PR #64 keeps "Closes #12". The Terraform fmt/validate CI job in #12's acceptance criterion is delivered by #14 (which depends on #12). #12's acceptance criterion is amended to local `terraform fmt -check`, `init -backend=false`, `validate` and tflint passing, with CI enforcement tracked in #14 (CI must also run `init -backend=false -lockfile=readonly`).
**Why:** Avoids a dependency cycle (#14 depends on #12) and unblocks M2 work waiting on #12.
**Rejected:** B ("Part of #12", #12 open until #14 merges).
