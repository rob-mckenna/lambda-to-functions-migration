---
id: 12cae8bb-774f-4c11-8cb5-4de299e6ab70
class: DECISION
loadGuidance: [ALWAYS]
title: "PR #73 round 2 Fix all; PR #75 Fix all"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-16T01:20:23.570Z
metadata: {}
---

### 2026-12-15: PR #73 round-2 security findings, and PR #75
**By:** Rob McKenna (via Copilot)
**What:**
- PR #73: Fix all for Security round 2 (comment 7752969421). (1) Remove the hard-coded public Terraform Registry URL from docs/build/mcp-servers.md lines 77-78 and give approved-mirror guidance only (guardrail 12). (2) Approved bootstrap edit: SQUAD_BOOTSTRAP.md §14 (line ~941) must stop naming .mcp.json as the source of the Terraform MCP server and describe it as an optional, opt-in, user-level/local-only configuration, consistent with Q41.
- PR #75: Fix all for the six security findings on scripts/build-participant-edition.
**Why:** Product owner choice after security review.
