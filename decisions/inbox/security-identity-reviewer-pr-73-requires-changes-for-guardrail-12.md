### 2026-12-15T19-44-55: PR #73 requires changes for guardrail 12
**By:** security-identity-reviewer
**What:** PR #73 requires changes for guardrail 12
**References:** PR #73, issue #4, SQUAD_BOOTSTRAP.md §2 guardrail 12
**Why:** Security review verdict is REQUEST CHANGES. The digest-pinned Terraform MCP image and nine registry tools are technically read-only and the container flags are safe, but committed `.mcp.json` hard-codes Docker Hub and the new documentation instructs maintainers to preserve that public registry name. This conflicts with non-negotiable guardrail 12. Registry-returned publisher content should also be documented as untrusted. Per reviewer protocol, the original author is locked out; a different agent must own the revision.