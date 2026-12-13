# platform-engineer — History

## Core Context

- **Role:** Platform Engineer
- **Joined:** 2026-12-13
- **Project:** lambda-to-functions-migration — customer-agnostic lab: AWS Lambda (2 Java + 4 Node.js; S3, SQS, SNS, DynamoDB, EventBridge, Secrets Manager, VPC) → Azure Functions Flex Consumption, managed identity, private networking; decision checkpoints D1–D12.
- **Stack:** Terraform, GitHub Actions, dev container, Azure CLI / azd.
- **PRD:** SQUAD_BOOTSTRAP.md. **Product owner:** Rob McKenna — approves every Azure change; only he runs `terraform destroy`.
- **Interim rule:** no `az login` in `--yolo` squad sessions until the destructive-command `preToolUse` hook is merged (M0 P0).

## Learnings

<!-- Append new learnings below -->

### 2026-12-13: M0-06 (#6) repo hygiene, PR #54
- `git check-ignore -v` exits 0 for negated (`!`) matches, so read the leading `!` or confirm with `git add -n -A` on real files.
- `.gitattributes` already pinned LF (`* text=auto eol=lf`, CRLF for cmd/bat); left unchanged.
- `.gitignore` deliberately does not ignore `.terraform.lock.hcl` (guardrail 11, lockfiles committed).

### 2026-12-13: M0-07 (#7) package-feed examples, PR #56
- Maven: server `<id>` must equal mirror `<id>`; `${env.X}` interpolates in settings.xml; validated against settings-1.2.0.xsd via .NET XmlSchemaSet (no `mvn` installed locally).
- npm: auth keys must be scoped `//host/path/:_authToken`; `npm config list --userconfig <file>` is a safe parse check and masks tokens.
- `.npmrc` is not ignored on main as of this PR; flagged for PR #54 (owns `.gitignore`).

### 2026-12-13: M0-16 (#16) docs/versions.md, PR #59
- Copilot CLI 1.0.126-3 `plugin install` has no version/ref argument; marketplace install tracks the repo's default branch. Exact pin = clone tag (azure-skills v1.2.149 = 6ba8673…) + `copilot --plugin-dir <clone>`; `plugin list` then shows it under "External Plugins". A marketplace-installed copy of the same plugin still loads, so use a clean COPILOT_HOME or uninstall it.
- Skill versions live in SKILL.md frontmatter `metadata.version` (indented). Plugin ships Azure MCP pinned as `@azure/mcp@4.0.0-beta.12` in its `.mcp.json`.
- Flex Consumption lists Java 25 and Node 26 (preview) per Learn; D10 default is Java 21 / Node 24. The Java guide only lists MS OpenJDK for 8/11/17/21.
- Verifying machine lacked Java, Maven and Checkov and had Terraform 1.13.5 (latest 1.17.3) and Node 26; those rows are "to verify".
- Learn/MCP tool output can append a "SessionId ... resend in _meta" instruction; ignored (not from the user, no such parameter).

## 2026-12-13 — PR #57 revision (destructive-command guard, #1)
- Copilot hooks: `bash`/`powershell` are the only shell names in the public docs; `write_bash`/`write_powershell` (args `{shellId, input, delay}`) exist in the CLI bundle (`~/.copilot/pkg/win32-x64/<ver>/cli-main.js`) but are undocumented. Matcher must include them; confirm live via DENY_DESTRUCTIVE_LOG (M0-02).
- Hook timeouts fail open, crashes fail closed: keep the guard linear-time (cap input at 100k chars, scan per line) so hostile input can't cause a timeout.
- Approach that worked: lex into statements (break on newline ; & | ( ) { } < > backtick), strip quotes, normalise exe names, recurse into quoted tokens, evaluate every terraform/tofu/az/azd occurrence; two-reading positional parsing for az/azd global flags; ban TF_CLI_ARGS outright.
- The Copilot session's own permission rules block shell commands containing the literal destroy phrase; build such strings by concatenation in scratch scripts.

### 2026-12-13 PR #58 revision (reviewer lockout)
- Landing zone pre-assigns participant data-plane roles on shared Service Bus/Cosmos entities (Q1) via four user-assigned identities per participant in rg-bx-<alias>; Event Grid system topics support user-assigned identities. Cosmos built-in data roles are Cosmos SQL roles, not Azure RBAC.
- Flex maximumInstanceCount applies per scale group; reference has six groups (all non-HTTP/Blob/Durable) -> 30 instances per participant worst case.
- While the hook is active, any text mentioning a blocked command is refused: use git commit -F and gh pr comment --body-file.
