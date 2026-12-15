---
id: 0de7995f-deb9-4f8b-a378-cc4b476893fd
class: DECISION
loadGuidance: [ALWAYS]
title: "#73 Fix all, Q40, Q41"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-15T22:04:24.706Z
metadata: {}
---

### 2026-12-15T16:55:46-05:00: PR #73 (issue #4) revision decisions
**By:** Rob McKenna (via Copilot)
**What:**
- Security review of #73 (comment 7747601883) REQUEST CHANGES: MEDIUM, Terraform MCP image hard-coded to Docker Hub in .mcp.json (guardrail 12); LOW, docs lack an untrusted-registry-content warning. Product owner chose "Fix all".
- Q40 = A: the Platform Engineer revises #73 (the Lead, as author, is locked out).
- Q41 = A: remove the Terraform MCP entry from the committed .mcp.json; document it in docs/build/mcp-servers.md as an optional, opt-in, local-only snippet with an <approved-registry> placeholder plus the pinned digest. Consistent with Q36 (stripped from the participant edition).
- The Lead review of #71 was dispatched; Security round 2 on #71 (head 1ba70a4) was dispatched.
**Why:** Guardrail 12 forbids hard-coding public registries; bootstrap §14 lists the Terraform MCP server as optional.
