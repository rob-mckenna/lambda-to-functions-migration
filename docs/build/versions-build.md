# Build-time tool versions

Tools used only to build and maintain this lab, not to run it. This file is a build-time document: the participant
edition (`SQUAD_BOOTSTRAP.md` §10) excludes everything under `docs/build/`, and `docs/versions.md` lists the
participant toolchain and doesn't mention anything here. Guardrail 11 (pinned, recorded versions) covers both files.

Tools that participants also use (Copilot CLI, Azure Skills plugin, Azure CLI, Terraform and the rest) are recorded
once, in [`docs/versions.md`](../versions.md).

**Verified** is the version we ran or looked up, with the date (YYYY-MM-DD). **To verify** means nobody has checked
it yet.

| Tool | Pin | Check | Verified | Source |
|---|---|---|---|---|
| Squad CLI (`@bradygaster/squad-cli`) | Pinned 2.0.0, the same on every machine that works on the repository (`KICKOFF_PROMPT.md` §1 step 2) | `squad --version` | 2.0.0, run, 2026-12-13. npm `latest` is also 2.0.0, 2026-12-13 | [npm package](https://www.npmjs.com/package/@bradygaster/squad-cli) |
| Squad state MCP server (`squad_state` entry in `.mcp.json`) | Pinned to the installed Squad CLI version: `x-squad.version` 2.0.0, and the `npx` fallback names `@bradygaster/squad-cli@2.0.0`. Never `insider` or `latest` (§14 rule 6) | Read `.mcp.json`; `squad doctor` ([MCP servers](mcp-servers.md#verify)) | 2.0.0 read, 2026-12-13. `squad doctor` bridge check: 2.0.0, 15 tools, 2026-12-15 | [npm package](https://www.npmjs.com/package/@bradygaster/squad-cli) |
| Node.js for the Squad CLI and `.github/hooks/` guard scripts (#57) | Minimum 22.5 (`KICKOFF_PROMPT.md` §1) | `node --version` | 26.13.0, run, 2026-12-13, which satisfies the minimum | [Node.js release index](https://nodejs.org/dist/index.json) |
| Microsoft Learn MCP server (`mslearn` entry in `.mcp.json`) | Remote HTTP service, `https://learn.microsoft.com/api/mcp`; it has no client version to pin | Read `.mcp.json`; the server's tools list in a session ([MCP servers](mcp-servers.md#verify)) | Entry read, 2026-12-13. `initialize` answered by "Microsoft Learn MCP Server" 1.0.0, 2026-12-15 | [Microsoft Learn MCP](https://learn.microsoft.com/training/support/mcp) |
| Terraform MCP server (optional, P2; local-only, not committed to `.mcp.json`) | Pinned 1.4.1 by its multi-platform index digest `sha256:11dd418bba6003dd5777e9d0979b68de59929a155b355f338f407947e00e9d80`, sourced from the maintainer's approved container registry (guardrail 12), registry toolset only, no token (§14) ([MCP servers](mcp-servers.md#terraform-server-optional-local-only)) | `copilot mcp get terraform` in a session where the entry was added; `/mcp get terraform` lists nine registry tools ([MCP servers](mcp-servers.md#verify)) | 1.4.1, run, 2026-12-15: server reported version 1.4.1 and nine registry tools; digest matched `docker buildx imagetools inspect`. Latest release is v1.4.1 (2026-10-23), 2026-12-15. Not part of the committed configuration | [HashiCorp Terraform MCP server](https://github.com/hashicorp/terraform-mcp-server/releases/tag/v1.4.1) |
| GitHub Actions used in `.github/workflows/ci.yml` and `.github/workflows/denylist-scan.yml` | Each pinned by full commit SHA with the release tag in a comment: `actions/checkout` v7.0.1, `actions/setup-node` v7.2.0, `actions/setup-java` v6.3.0, `actions/github-script` v9.0.0, `hashicorp/setup-terraform` v4.0.1, `docker/setup-buildx-action` v4.4.1, `docker/build-push-action` v7.4.0. CI runs on `ubuntu-24.04` with Node.js 24.24.0, JDK 21 (Microsoft Build of OpenJDK, `distribution: microsoft`) and Terraform 1.17.3; the runner's own Maven is used | Read `.github/workflows/ci.yml` and `.github/workflows/denylist-scan.yml` | Tags and commit SHAs listed with `gh api`, 2026-12-15. The tool pins are confirmed by the first green CI run | [GitHub Actions security hardening](https://docs.github.com/actions/security-for-github-actions/security-guides/security-hardening-for-github-actions#using-third-party-actions) |
| markdownlint CLI (`markdownlint-cli2`) | Pinned 0.24.2 in `scripts/docs-tools/package.json` and its committed `package-lock.json`; installed with `npm ci --prefix scripts/docs-tools`. Third-party build-time tooling, so guardrail 12 (built-ins only) doesn't apply to it | `node scripts/docs-check.mjs markdown` (it fails with exit 2 if the installed version differs from the pin) | markdownlint-cli2 v0.24.2 (markdownlint v0.42.2), run on 17 files with 0 issues, 2026-12-14. npm `latest` is also 0.24.2 (modified 2026-11-29), 2026-12-14 | [markdownlint-cli2](https://www.npmjs.com/package/markdownlint-cli2) |
| Markdown link check (`scripts/docs-check.mjs`) | The in-repo script plus `scripts/link-check.config.json`. It uses the runner's system `curl`, which is not pinned; the script sets the options (retries, timeouts, no auth headers) and needs curl 7.71.0 or later for `--retry-all-errors`. npm package pages are verified with `npm view`, because npmjs.com answers 403 to curl | `node scripts/docs-check.mjs links:relative` and `node scripts/docs-check.mjs links:external` | `links:relative` passed on 17 files; `links:external` checked 63 URLs: 63 ok, 0 failed, 0 skipped. Run with curl 8.23.0, Node 26.13.0 and npm 11.20.0, 2026-12-14 | [curl `--retry-all-errors`](https://curl.se/docs/manpage.html#--retry-all-errors) |

## Azure Skills plugin pin in build sessions

Build sessions use the same plugin pin as participants (tag `v1.2.149`, commit
`6ba8673946c3571c5b0dcf51fe0422cc26d2ada6`), so what maintainers see matches what a participant gets. The commands
are in [`docs/versions.md`](../versions.md#how-the-azure-skills-plugin-is-pinned), and `KICKOFF_PROMPT.md` step 3
uses the same `--plugin-dir` route in a separate `COPILOT_HOME` (`.copilot-squad`).

The Squad session and the M3 dry-run are different sessions. The dry-run uses a clean `COPILOT_HOME` with only the
pinned plugin, so Squad's agents, skills and `.mcp.json` entries can't reach it.

## Q5 and M3 dry-run checks

- Q5=A (product-owner decision): in VS Code, Azure skills come from the GitHub Copilot for Azure extension
  (`ms-azuretools.vscode-azure-github-copilot` 1.0.256), not from the pinned Azure Skills plugin v1.2.149 used by
  Copilot CLI sessions.
- Any VS Code/CLI behavior difference is an M3 finding, recorded in `docs/facilitator/skill-gap-log.md`, not a merge
  blocker.
- M3-02 dry-run check (signed-in session, manual permission mode only, guardrail 9): run `/mcp list` and confirm the
  Azure MCP server is `connected`.

## `--from-github` evaluation follow-up (Lead decision)

Checked 2026-12-13: `copilot plugin install --help` documents `--from-github` with descriptor and bundle digests, but
the Azure Skills `v1.2.149` release does not publish a copyable digest-pinned install command. The only published
one-click install link is marketplace-based.

Decision and ownership:

- Keep `--plugin-dir` as the primary pinned route for now.
- Follow-up owner: `functions-migration-engineer` in M3-02 (re-check there and in M8 re-verification).
- If Azure Skills publishes a digest-pinned command, promote `--from-github` to primary and keep `--plugin-dir` as
  fallback.

## Notes

- Guardrail 11 requires the Squad version to be recorded with a verified date. It lives here, and not in
  `docs/versions.md`, because the participant-edition release check fails on any mention of the word "squad" (§10)
  (decision N-10).
- Don't run `squad copilot` in this repository: it writes a Squad block into `.github/copilot-instructions.md`,
  which participants receive.
- Re-verify every row at least 30 days before release (guardrail 10, milestone M8).
