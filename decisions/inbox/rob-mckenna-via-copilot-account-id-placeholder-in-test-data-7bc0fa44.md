---
id: 7bc0fa44-c464-4322-a888-f31e4981f548
class: DECISION
loadGuidance: [ALWAYS]
title: "ACCOUNT_ID placeholder in test data"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-17T02:19:41.807Z
metadata: {}
---

### 2026-12-16: ACCOUNT_ID placeholder in test data
**By:** Rob McKenna (via Copilot)
**What:** Recorded AWS values in test environment values and golden files replace the AWS account number with the literal text `ACCOUNT_ID`. Tests fail on any remaining 12-digit integer. Environment values stay opaque (ARN/URL-shaped) and never equal logical names.
**Why:** Never commit an account number; keep realistic shapes; keep hazard H10 testable.
