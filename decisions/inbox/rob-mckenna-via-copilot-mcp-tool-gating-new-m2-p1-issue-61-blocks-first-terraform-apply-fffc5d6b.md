---
id: fffc5d6b-c644-467b-901c-70ace8700a5c
class: DECISION
loadGuidance: [ALWAYS]
title: "MCP tool gating: new M2 P1 issue #61, blocks first terraform apply"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-13T20:57:04.729Z
metadata: {}
---

### 2026-12-13T02:06:18-05:00: Product-owner decision — gating destructive MCP tool calls (Q4)
**By:** Rob McKenna (via Copilot)
**What:** Option A. New issue #61 (M2-17, P1, owner platform-engineer, reviewers security-identity-reviewer + lead): identify destructive Azure MCP tools, enforce a repo-level deny where Copilot CLI supports it, document remaining gaps (incl. no `--yolo` while signed in to Azure). Must be done before the first `terraform apply` — #52 (M2-15) now also depends on #61.
**Why:** The preToolUse hook only sees shell tools; once signed in to Azure in M2, MCP tool calls (e.g. Azure MCP from the Azure Skills plugin) could bypass it.
