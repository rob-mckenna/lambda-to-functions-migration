# MCP servers

The Model Context Protocol (MCP) servers that build sessions use, what each one is for and how to check it. This is a
build-time document: the participant edition (`SQUAD_BOOTSTRAP.md` §10) excludes everything under `docs/build/`.
`SQUAD_BOOTSTRAP.md` §14 sets the rules; this page records how the repository meets them. Pins and verification dates
are also in [`versions-build.md`](versions-build.md) and, for the Azure Skills plugin, in
[`docs/versions.md`](../versions.md).

## Where the configuration lives

| File | Read by | Status |
|---|---|---|
| `.mcp.json` at the repository root | Copilot CLI (workspace servers) and the VS Code Copilot harness | The single shared MCP configuration. Top-level `mcpServers` object |
| `.vscode/mcp.json` | Only the deprecated VS Code Local harness | Not used. See [VS Code](#vs-code) |
| `.copilot/mcp-config.json` in the repository | Nothing | Removed (#4). Copilot CLI reads user-level servers from `$COPILOT_HOME/mcp-config.json` (default `~/.copilot/mcp-config.json`), not from a `.copilot/` folder in the repository. The file held an unpinned placeholder that expected a token in the environment |

Copilot CLI loads workspace servers only after the folder is trusted (§14 rule 6). When two sources define the same
server name, workspace definitions override user ones and plugin definitions override workspace ones, so don't name a
repository server `azure`.

## Servers

| Server | Defined in | Use | Pin | Participant edition |
|---|---|---|---|---|
| `squad_state` | `.mcp.json` | Squad's two-layer state bridge (decisions, memory, team state) | `x-squad.version` 2.0.0. The primary command, `squad state-mcp`, runs the installed Squad CLI (pinned 2.0.0); the `npx` fallback names `@bradygaster/squad-cli@2.0.0`. Never `insider` or `latest` (§14 rule 6) | Removed by `scripts/build-participant-edition` (§10) |
| `mslearn` | `.mcp.json` | Docs before code (guardrail 10): search and fetch Microsoft Learn articles and code samples | Remote Streamable HTTP service at `https://learn.microsoft.com/api/mcp`. No authentication and no client version to pin | Kept |
| `terraform` (optional, P2) | `.mcp.json` | Terraform registry: provider and module documentation and current versions | Docker image `hashicorp/terraform-mcp-server:1.4.1`, pinned by its multi-platform index digest `sha256:11dd418b…e9d80`; `--toolsets=registry` | Product-owner decision, see [Participant edition](#participant-edition) |
| `azure` | The Azure Skills plugin (tag `v1.2.149`), not this repository | Inspect and troubleshoot the sandbox; used by the skills | `@azure/mcp@4.0.0-beta.12`, pinned by the plugin's own `.mcp.json` | Comes with the plugin |
| `github-mcp-server` | Built into Copilot CLI | Issues, pull requests and reviews | The Copilot CLI version | Built in |

### Terraform server settings

- **Registry tools only.** `--toolsets=registry` exposes nine read-only tools for the public Terraform registry:
  `search_provider_docs`, `get_provider_details`, `get_latest_provider_version`, `get_provider_capabilities`,
  `search_modules`, `get_module_details`, `get_latest_module_version`, `search_policies` and
  `get_policy_details`. The HCP Terraform and Terraform Enterprise toolsets, which include tools that create and
  delete workspaces and runs, aren't loaded.
- **No token.** The entry sets no `TFE_TOKEN` or `TFE_ADDRESS` (§14 rule 3: no secrets, no tokens for private
  registries).
- **Docker required.** The server runs as `docker run -i --rm`, so Docker must be installed and running. If it isn't,
  the server fails to start and the rest of the session is unaffected: continue without it, say so in the PR and check
  the [Terraform registry](https://registry.terraform.io/) in the browser (§14 rule 5).
- **Restricted networks.** The image comes from Docker Hub (`docker.io/hashicorp/terraform-mcp-server`). Where Docker
  Hub is blocked, configure a registry mirror in the Docker daemon; the digest pin still applies. Don't commit a
  different registry host to `.mcp.json`.

### VS Code

VS Code's Copilot harness reads the workspace-root `.mcp.json` (`mcpServers` format) directly. `.vscode/mcp.json` uses
the `servers` format of the deprecated Local harness, which the Copilot harness doesn't read, and Copilot CLI ignores it
too. A second file would duplicate every entry and drift, so the repository doesn't have one (G-21). The Local harness
is due to be removed in February 2027; until then, anyone still on it gets no workspace servers from this repository.
In VS Code the Azure MCP server comes from the Azure MCP Server extension, not from the plugin (`docs/versions.md`).

## Verify

From the repository root, in a trusted folder, run `copilot mcp list` in a terminal. Expect `mslearn (http)`,
`terraform (local)` and `squad_state (local)` under **Workspace servers**, and `azure (local)` under **Plugin
servers** when the session is started with the pinned plugin. `copilot mcp get <name>` shows the command each one
runs. Then check each server in a session:

| Server | Check | Pass |
|---|---|---|
| `squad_state` | `squad doctor` | `squad_state bridge — 2.0.0; 15 tools` and `portable squad_state launch` both pass. The first start can take longer than the doctor's 30-second limit; run it again before you investigate |
| `mslearn` | `/mcp get mslearn`, then ask for the Learn article on the Azure Functions Flex Consumption plan | Tools `microsoft_docs_search`, `microsoft_docs_fetch` and `microsoft_code_sample_search`; the answer cites a `learn.microsoft.com` URL from a tool call |
| `terraform` | `/mcp get terraform`, then ask for the latest `hashicorp/azurerm` provider version | The nine registry tools listed above, and no HCP Terraform tools; the answer comes from a `get_latest_provider_version` call |
| `azure` | `/mcp list` after you sign in to the sandbox (guardrail 9: manual permission mode) | `azure` is `connected` |

A plausible answer without a tool call doesn't count as a pass.

## Update a pin

- **Terraform MCP server.** Pick a release from the
  [releases page](https://github.com/hashicorp/terraform-mcp-server/releases), read its changelog, then get the index
  digest with `docker buildx imagetools inspect hashicorp/terraform-mcp-server:<version>` (the `Digest:` line). Put
  both the tag and the digest in `.mcp.json`, run the checks above and update the row in `versions-build.md`.
- **Squad.** `squad upgrade` rewrites the `squad_state` entry. Check that `x-squad.version` and the `npx` fallback
  name the installed version, then run `squad doctor`.
- **Azure MCP server.** Its version moves only with the Azure Skills plugin pin (`docs/versions.md`).

## Participant edition

`.mcp.json` ships to participants without the `squad_state` entry (§10, N-10), so participant-facing files never
mention Squad. `scripts/build-participant-edition` (#18) removes that entry. Whether the `terraform` entry ships too is
open: §14 lists it as squad tooling, and in the participant edition it would add a Docker prerequisite and a
hard-coded Docker Hub image (guardrail 12). If it ships, it belongs in `docs/versions.md`; if not, the build script
removes it as well.

## Sources

Checked 2026-12-15.

- [Adding MCP servers for GitHub Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers):
  workspace `.mcp.json`, folder trust, `.vscode/mcp.json` not read
- [VS Code MCP configuration reference](https://code.visualstudio.com/docs/agents/reference/mcp-configuration):
  workspace-root `.mcp.json` for the Copilot harness, `.vscode/mcp.json` for the deprecated Local harness
- [Microsoft Learn MCP Server overview](https://learn.microsoft.com/training/support/mcp): endpoint, no authentication
- [What is the Azure MCP Server?](https://learn.microsoft.com/azure/developer/azure-mcp-server/overview)
- [Azure Skills plugin `.mcp.json` at `v1.2.149`](https://github.com/microsoft/azure-skills/blob/v1.2.149/.mcp.json)
- [Terraform MCP server README at `v1.4.1`](https://github.com/hashicorp/terraform-mcp-server/blob/v1.4.1/README.md):
  Docker usage, toolsets, `TFE_TOKEN`
- [Terraform MCP server image tags](https://hub.docker.com/r/hashicorp/terraform-mcp-server/tags)
