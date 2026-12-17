---
id: 21e75065-caa9-4935-94e2-87da77dc46c7
class: DECISION
loadGuidance: [ALWAYS]
title: "Complexity rubric scoring rulings Q3-Q5"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-17T01:27:14.228Z
metadata: {}
---

### 2026-12-16: Complexity rubric scoring rulings (#33 Q3–Q5)
**By:** Rob McKenna (via Copilot)
**What:**
- Q3: bx-notify-sender data writes stay at tier 0 (plain update per spec); re-score when #28 is built if it uses a conditional update.
- Q4: bx-status-reconciler data tier stays at 3; tier 4 is reserved for work with no managed Azure equivalent. Level remains Complex via Calls 4.
- Q5: unlisted features default to "rate 3 and flag for manual review", provided the rubric first adds rows for common triggers (S3/SNS direct to Lambda, EventBridge rules, Kinesis, function URLs).
**Why:** Score what the specification says, keep tier-4 meaning narrow, and keep a conservative default for genuinely unusual features.
