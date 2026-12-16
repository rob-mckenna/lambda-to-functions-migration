---
id: 9e298a04-358a-4a3c-9fca-133d57276a31
class: DECISION
loadGuidance: [ALWAYS]
title: "Q47 and participant-edition follow-up policy"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-16T17:48:28.891Z
metadata: {}
---

### 2026-12-16: Product owner decisions (Q47 and participant-edition follow-ups)
**By:** Rob McKenna (via Copilot)
**What:**
- Q47 = A: the Functions Migration Engineer owns the final destructive-command hook revision, which is limited to the PowerShell `--%` stop-parsing bypass. Lower-severity hook findings become follow-up issues rather than further review rounds.
- Participant-edition builder: findings below HIGH after the final security review are tracked as follow-up issues, not more review rounds. UTF-16 marker detection is tracked in #77. Making main pass the whole-output "squad" check is tracked in #78 and must be finished before the M3 dry-run.
**Why:** This applies the product owner's M0 review-loop cap: one final fix for each HIGH, then merge and track the rest.
