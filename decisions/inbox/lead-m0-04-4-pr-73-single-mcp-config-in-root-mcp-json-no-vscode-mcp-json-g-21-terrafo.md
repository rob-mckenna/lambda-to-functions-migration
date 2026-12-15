### 2026-12-15T17-26-52: M0-04 (#4, PR #73): single MCP config in root .mcp.json; no .vscode/mcp.json (G-21); Terraform MCP pinned 1.4.1 by digest, registry toolset only
**By:** lead
**What:** M0-04 (#4, PR #73): single MCP config in root .mcp.json; no .vscode/mcp.json (G-21); Terraform MCP pinned 1.4.1 by digest, registry toolset only
**References:** #4, #73, #18, SQUAD_BOOTSTRAP.md §14, SQUAD_BOOTSTRAP.md §10
**Why:** Decisions applied in PR #73:
1. G-21: no .vscode/mcp.json. VS Code's Copilot harness reads the workspace-root .mcp.json (mcpServers); .vscode/mcp.json is the deprecated Local harness format (removal Feb 2027), not read by Copilot CLI either. Trade-off: Local-harness users get no workspace servers. Source: https://code.visualstudio.com/docs/agents/reference/mcp-configuration
2. Terraform MCP (P2) added as `docker run -i --rm hashicorp/terraform-mcp-server:1.4.1@sha256:11dd418bba6003dd5777e9d0979b68de59929a155b355f338f407947e00e9d80 stdio --toolsets=registry`: tag+index digest pin, 9 read-only registry tools, no TFE_TOKEN/TFE_ADDRESS (§14 rules 3, 6). Docker required; if absent, continue without it (§14 rule 5).
3. .copilot/mcp-config.json deleted (PO decision on #4).
4. squad_state and mslearn unchanged.
Open for product owner: whether the terraform entry ships in the participant edition. Lead recommends stripping it (§14 lists it as squad tooling; Docker prerequisite and hard-coded Docker Hub image conflict with guardrail 12) — needs a §10 bootstrap line and #18's strip step.
Docs: docs/build/mcp-servers.md.