---
id: a1bf84fc-7e27-4733-b4f5-e9c3eaa5d9e3
class: DECISION
loadGuidance: [ALWAYS]
title: "#72 Q42-Q43, #71 Q44, Fix all choices"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-15T22:37:36.442Z
metadata: {}
---

### 2026-12-15T16:55:46-05:00: PR #72 and #71 revision decisions
**By:** Rob McKenna (via Copilot)
**What:**
- #72 Security round 2 (comment 7750649654): one MEDIUM. pull_request_target is blocked by default in public repos since 2026-12-02 (verified against GitHub's changelog; the repo is public with zero Actions event policies), so the pre-merge denylist scan never runs. Product owner chose "Fix all".
- Q42 = A: redesign around workflow_run. The trusted default-branch workflow scans the PR head as data and posts a "Denylist scan" commit status on the head SHA. No repo setting change. Post-merge order: the product owner adds the LAB_DENYLIST secret, merge, a throwaway PR shows the status, then the product owner marks it required.
- Q43 = A: a one-off GitHub Actions Security Specialist revises #72 (Platform Engineer and Security Tooling Engineer are locked out).
- #71 round 2: Security (comment 7752026224) REQUEST CHANGES, MEDIUM python3-dbg launchers. Lead review (comment 7751609471) REQUEST CHANGES: HIGH Start-Process -ArgumentList $(...) regression vs main; MEDIUM Terragrunt new syntax; MEDIUM -EncodedCommand abbreviations; four LOW. Product owner chose "Fix all".
- Q44 = A: the Platform Engineer revises #71 (Tester and Parsing Specialist are locked out).
- #73 revised by the Platform Engineer (head e69b592); Security round 2 dispatched.
**Why:** Strict reviewer lockout; GitHub's new pull_request_target default for public repos.
