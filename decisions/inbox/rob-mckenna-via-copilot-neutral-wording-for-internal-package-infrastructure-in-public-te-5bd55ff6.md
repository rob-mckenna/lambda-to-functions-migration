---
id: 5bd55ff6-1693-4e71-9e39-e9f0181eefd6
class: DECISION
loadGuidance: [ALWAYS]
title: "Neutral wording for internal package infrastructure in public text"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-18T03:43:36.069Z
metadata: {}
---

### 2026-12-17: Use neutral wording for internal package infrastructure in all public text
**By:** Rob McKenna (via Copilot)
**What:** Public text — issues, PR bodies, comments, shipped files, test fixtures and decision notes — never names internal package-infrastructure hostnames. Use "the organization package proxy configured in local npm config", and use neutral example hosts (for example `feed.internal.example`) in test fixtures. Supplements decision e56e2c3f: the approved proxy for Microsoft environments is unchanged, but its hostname lives only in maintainers' local, uncommitted npm config. The #93 issue body was scrubbed accordingly.
**Why:** The PR #94 security review (finding 3, HIGH) flagged the hostname as an internal disclosure in a public, customer-agnostic repo.
