---
id: 779db06f-3aab-497f-bb98-8d021c82e45b
class: DECISION
loadGuidance: [ALWAYS]
title: "M0 priority reset"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-16T01:59:38.876Z
metadata: {}
---

### 2026-12-15: M0 priority reset — cap review rounds
**By:** Rob McKenna (via Copilot)
**What:**
- Merge #73 now (Security round 3 approved).
- Merge #72 after the product owner adds the LAB_DENYLIST secret. The Security round-3 LOWs and the Tester notes go to follow-ups; rollout requires GitHub Actions as the required-check source.
- #71 gets ONE final fix limited to the Security round-3 HIGH (`--%` bypasses encoded-command detection), then merges. The LOW false positive, the Lead's N1–N3 and F1–F9 become follow-up issues.
- #75 finishes its current revision and gets one security review, then merges.
- Then start M1 (#21, #33).
**Why:** Review loops on M0 tooling had stalled progress; the hook is defence-in-depth behind the CLI deny rules and human approval.
