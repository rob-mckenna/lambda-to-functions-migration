---
id: c30669c1-2827-4b60-bd5e-b5347b5ebf04
class: DECISION
loadGuidance: [ALWAYS]
title: "#68 merged; Q36 Terraform MCP stripped from participant edition"
author: "Rob McKenna (via Copilot)"
createdAt: 2026-12-15T19:38:51.410Z
metadata: {}
---

### 2026-12-15T07:55:00-05:00: #68 merged; Q36 decided
**By:** Rob McKenna (via Copilot)
**What:**
- PR #68 (dev container, issue #15) approved by Security round 4 with no findings, and squash-merged to main as b0fb015. Issue #15 closed. Known follow-up: `.devcontainer/extra-ca/README.md` lacks a trailing newline (MD047), so markdown lint fails once CI (#72) lands. To be fixed by an agent not locked out of #68 (eligible: Lead, Lab Author, Tester).
- Q36 = A: the optional Terraform MCP server added to `.mcp.json` in #73 (pinned Docker Hub image hashicorp/terraform-mcp-server:1.4.1) is squad tooling only and is STRIPPED from the participant edition. Requires one line in the bootstrap's participant-edition section and one step in the #18 build-participant-edition script (PR #75).
**Why:** Participants don't have Docker in their toolchain, and a hard-coded Docker Hub image conflicts with guardrail 12.
