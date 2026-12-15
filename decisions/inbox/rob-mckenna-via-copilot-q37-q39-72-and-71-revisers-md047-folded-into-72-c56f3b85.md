---
id: c56f3b85-754c-4517-a170-9a6b30f5da6c
class: DECISION
loadGuidance: [ALWAYS]
title: "Q37–Q39: #72 and #71 revisers; MD047 folded into #72"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-15T21:06:34.146Z
metadata: {}
---

### 2026-12-15T09:15:00-05:00: Q37–Q39 (#72 and #71 revisions)
**By:** Rob McKenna (via Copilot)
**What:**
- PR #72 (CI, issue #14): Security round 1 REQUEST CHANGES (HIGH: LAB_DENYLIST exposed to PR-controlled code; MEDIUM: opt-in variable left the denylist disabled indefinitely). Product owner chose "Fix all issues, plus the Lead's two fail-open fixes" (CI result must reject unexpected skips; dev-container change detection must fail on git errors).
- Q37 = A: the Security Tooling Engineer (one-off) revises #72. Platform Engineer locked out. Revision pushed as 9e39148: denylist scan moved to `.github/workflows/denylist-scan.yml` (trusted scanner from main, PR content as data), always `--require-denylist` (fails closed until the product owner adds the LAB_DENYLIST secret), `scripts/ci-result.mjs` aggregation.
- Q38 = A: the MD047 trailing-newline fix for `.devcontainer/extra-ca/README.md` is included in the #72 revision rather than a separate PR.
- PR #71 (hook P1 set, issue #20): Security round 1 REQUEST CHANGES (2 HIGH: Start-Process short/positional forms bypass, a regression; az rest DELETE only blocked for resource-group paths. 2 MEDIUM: Python executable variants; digest-pinned Docker Terraform images). Product owner chose "Fix all issues".
- Q39 = A: the Parsing Specialist (one-off) revises #71. Tester locked out.
**Why:** Reviewer lockout requires a different author; the chosen specialists already know the related code from PR #65.
