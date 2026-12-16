---
id: 4e83fbc2-9148-430f-a58b-c579e23a4290
class: DECISION
loadGuidance: [ALWAYS]
title: "Q48: split CI from the denylist scan"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-16T18:53:54.941Z
metadata: {}
---

### 2026-12-16: Q48 = C, split the CI work item from the denylist scan
**By:** Rob McKenna (via Copilot)
**What:** M0-14 (#14) ships `ci.yml` and the `CI result` aggregator without the secret-dependent denylist scan. `denylist-scan.yml` and `denylist-trigger.yml` move unchanged to a separate branch that closes #76. That branch lands only after the product owner adds the `LAB_DENYLIST` secret. Until then, the only required check on `main` is `CI result`. In CI, `check-agnostic` keeps running without the denylist; the denylist rule is enforced once #76 lands. The Functions Migration Engineer does the split (the Platform Engineer, Security Tooling Engineer and GitHub Actions Security Specialist are locked out of #72). The split gets one narrow Security & Identity review.
**Why:** CI green is an M0 acceptance criterion and blocks M1. The secret is deferred to the backlog. Splitting meets the criterion without waiving it.
