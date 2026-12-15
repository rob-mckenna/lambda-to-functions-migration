# Tool and runtime versions

The versions this lab was written and checked against, how to check yours, and when each one was verified.
Use these versions, or newer ones, and record yours if you differ.

## How to read this page

- **Pin / minimum.** *Pinned* means use exactly this version. *Pinned 24.x* means any 24.x release. *Minimum* means
  this version or newer. Where a Microsoft source states a minimum, the source is linked. Where none does, the
  minimum is the version we verified.
- **Minimum versions policy.** Minimums use stable releases only. Raise a minimum only when a stable release
  ships something this lab needs, and record that reason in this file.
- **Verified.** The version we ran or looked up, and the date (YYYY-MM-DD). "Run" means we ran the check command on
  a workstation. "Listed" means we read it from the official release page or package index. **To verify** means
  nobody has checked it yet, so don't rely on the value.
- Anything verified more than 30 days before a release is verified again before that release.

## Tools on your workstation

| Tool | Pin / minimum | Check | Verified | Source |
|---|---|---|---|---|
| Git | Minimum 2.56.1 (on Windows, enable long paths: `git config --global core.longpaths true`) | `git --version` | 2.56.1.windows.2, run, 2026-12-13 | [Git for Windows releases](https://github.com/git-for-windows/git/releases) |
| GitHub CLI | Minimum 2.106.1 | `gh --version` | 2.106.1, run, 2026-12-13 (latest listed: 2.107.0) | [GitHub CLI releases](https://github.com/cli/cli/releases) |
| Node.js | Pinned 24.x (the lab's Functions target; see [Language runtimes on Flex Consumption](#language-runtimes-on-flex-consumption)). The AWS source functions still declare `nodejs20.x` and `nodejs22.x`; those are migration inputs, not participant toolchain pins. If you already have another major version, install 24 alongside it with a version manager (nvm, nvm-windows, fnm or Volta) and switch to it for this lab. | `node --version` | Latest 24.x listed: 24.24.0, 2026-12-13. Not run: the verifying workstation had 26.13.0, which isn't the lab target | [Node.js release index](https://nodejs.org/dist/index.json), [Azure Functions Node.js guide](https://learn.microsoft.com/azure/azure-functions/functions-reference-node) |
| npm | Comes with Node.js 24.x | `npm --version` | **To verify** against the Node.js 24.x install | [Node.js release index](https://nodejs.org/dist/index.json) |
| Java Development Kit (JDK) | Pinned 21 (Microsoft Build of OpenJDK) | `java -version` | **To verify**: not installed on the verifying workstation. `winget` listed Microsoft.OpenJDK.21 21.0.13 on 2026-12-13 | [Azure Functions Java guide](https://learn.microsoft.com/azure/azure-functions/functions-reference-java) |
| Apache Maven | Minimum 3.9.0 (3.9.x line) | `mvn --version` | **To verify**: not installed on the verifying workstation. Latest 3.9.x on Maven Central: 3.9.16, listed 2026-12-13 | [Maven Central metadata](https://repo.maven.apache.org/maven2/org/apache/maven/apache-maven/maven-metadata.xml) |
| Azure Functions Core Tools | 4.x, minimum 4.0.5530 | `func --version` | 4.0.6518, run, 2026-12-13 (latest listed: 4.17.0) | [Node.js guide, HTTP streams requirement](https://learn.microsoft.com/azure/azure-functions/functions-reference-node), [Core Tools releases](https://github.com/Azure/azure-functions-core-tools/releases) |
| Azure CLI | Minimum 2.60.0 | `az version` | 2.94.1, run, 2026-12-13 (latest listed: 2.94.1) | [Azure Cloud Migrate skill prerequisites](https://learn.microsoft.com/azure/developer/azure-skills/skills/azure-cloud-migrate), [Azure CLI releases](https://github.com/Azure/azure-cli/releases) |
| Azure Developer CLI (`azd`) | Minimum 1.40.2 | `azd version` | 1.40.2, run, 2026-12-13 (latest listed: 1.40.2) | [Azure Developer CLI releases](https://github.com/Azure/azure-dev/releases) |
| Terraform | Pinned 1.17.3 for the toolchain (proposed). `required_version` in `infra/landing-zone/versions.tf` is the compatibility range `>= 1.13.0, < 2.0.0`, so a facilitator's older install still works | `terraform version` | 1.13.5, run, 2026-12-14: `fmt -check`, `init -backend=false` and `validate` pass on `infra/landing-zone`. 1.17.3 listed, 2026-12-13. **To verify** 1.17.3 by running: the verifying workstation had 1.13.5, which is older than the pin | [Terraform releases](https://github.com/hashicorp/terraform/releases) |
| TFLint | Minimum 0.66.0 | `tflint --version` | 0.66.0, run, 2026-12-13 (latest listed: 0.66.0) | [TFLint releases](https://github.com/terraform-linters/tflint/releases) |
| Checkov | **To verify** | `checkov --version` | **To verify**: not installed on the verifying workstation | [Checkov releases](https://github.com/bridgecrewio/checkov/releases) |
| GitHub Copilot CLI | Minimum 1.0.125 (latest stable release as of 2026-12-13) | `copilot --version` | 1.0.125, run, 2026-12-13 (`--plugin-dir`, `plugin list`, `mcp list`, `plugin install --from-github` help). 1.0.126-3, run, 2026-12-13 (pre-release) | [Copilot CLI releases](https://github.com/github/copilot-cli/releases), [CLI plugin reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-plugin-reference) |
| Visual Studio Code | Minimum 1.150.0 | `code --version` | 1.150.0, run, 2026-12-13 (latest listed: 1.150.0) | [VS Code releases](https://github.com/microsoft/vscode/releases) |

## Visual Studio Code extensions

| Extension (ID) | Pin / minimum | Check | Verified | Source |
|---|---|---|---|---|
| Azure MCP Server (`ms-azuretools.vscode-azure-mcp-server`) | Minimum 3.0.53 | `code --list-extensions --show-versions` | 3.0.53, run, 2026-12-13 | [Learn migration guide](https://learn.microsoft.com/azure/azure-functions/migration/migrate-aws-lambda-to-azure-functions) |
| GitHub Copilot for Azure (`ms-azuretools.vscode-azure-github-copilot`), installed with the extension above; holds the Azure skills in VS Code | Pinned 1.0.256 | `code --list-extensions --show-versions` | 1.0.256, run, 2026-12-13 | [Learn migration guide](https://learn.microsoft.com/azure/azure-functions/migration/migrate-aws-lambda-to-azure-functions) |
| Azure Functions (`ms-azuretools.vscode-azurefunctions`) | Minimum 1.23.0 | `code --list-extensions --show-versions` | 1.23.0, run, 2026-12-13 | [Azure Functions extension](https://marketplace.visualstudio.com/items?itemName=ms-azuretools.vscode-azurefunctions) |
| HashiCorp Terraform (`hashicorp.terraform`) | Minimum 2.40.1 | `code --list-extensions --show-versions` | 2.40.1, run, 2026-12-13 | [Terraform extension](https://marketplace.visualstudio.com/items?itemName=HashiCorp.terraform) |
| Extension Pack for Java (`vscjava.vscode-java-pack`) | **To verify** | `code --list-extensions --show-versions` | **To verify**: not installed on the verifying workstation | [Extension Pack for Java](https://marketplace.visualstudio.com/items?itemName=vscjava.vscode-java-pack) |

To install a specific extension version, use `code --install-extension <id>@<version>`. Setting
`extensions.autoUpdate` to `false` in user settings stops extension updates globally (not just one extension). If
you only need to pin one extension, use the extension's own "Auto Update" toggle in VS Code.

## Language runtimes on Flex Consumption

The versions the function apps run on in Azure. Microsoft lists these as supported on Flex Consumption (checked
2026-12-13).

| Runtime | Supported on Flex Consumption | Lab target | Check | Source |
|---|---|---|---|---|
| Node.js | 22, 24, 26 (Preview) | 24 | `node --version` locally; `process.version` from a function in Azure | [Flex Consumption plan hosting](https://learn.microsoft.com/azure/azure-functions/flex-consumption-plan), [Node.js guide](https://learn.microsoft.com/azure/azure-functions/functions-reference-node) |
| Java | 8, 11, 17, 21, 25 | 21 | `java -version` locally; the `java.version` property in `pom.xml` | [Flex Consumption plan hosting](https://learn.microsoft.com/azure/azure-functions/flex-consumption-plan), [Java guide](https://learn.microsoft.com/azure/azure-functions/functions-reference-java) |

The Java guide lists Microsoft Build of OpenJDK binaries for Java 8, 11, 17 and 21 only, while the Flex Consumption
page also lists Java 25. The lab stays on 21 until decision D10 says otherwise.

## Functions packages and libraries

| Component | Pin / minimum | Check | Verified | Source |
|---|---|---|---|---|
| Functions runtime | 4.x | `func --version` (Core Tools); app setting `FUNCTIONS_EXTENSION_VERSION` in Azure | 4.x per the Core Tools requirement above, 2026-12-13 | [Azure Functions runtime versions](https://learn.microsoft.com/azure/azure-functions/functions-versions) |
| Extension bundle (`Microsoft.Azure.Functions.ExtensionBundle`) | Range `[4.0.0, 5.0.0)` in `host.json`; 4.x is the active major version | `extensionBundle.version` in `host.json` | Range and support state read, 2026-12-13. Latest 4.x listed: 4.41.4 | [Extension bundles](https://learn.microsoft.com/azure/azure-functions/extension-bundles), [bundle releases](https://github.com/Azure/azure-functions-extension-bundles/releases) |
| `@azure/functions` (Node.js programming model v4) | `^4.0.0`; minimum 4.3.0 for HTTP streams | `npm ls @azure/functions` | Latest listed: 4.17.1, 2026-12-13 | [Node.js guide](https://learn.microsoft.com/azure/azure-functions/functions-reference-node), [npm](https://www.npmjs.com/package/@azure/functions) |
| `azure-functions-maven-plugin` | Minimum 1.38.0 (needed for SDK types) | `mvn help:effective-pom` or the `pom.xml` property | Latest listed on Maven Central: 1.42.0, 2026-12-13 | [Java guide](https://learn.microsoft.com/azure/azure-functions/functions-reference-java), [Maven Central](https://central.sonatype.com/artifact/com.microsoft.azure/azure-functions-maven-plugin) |
| `azure-functions-java-library` | **To verify** (pin chosen with the Java functions) | `mvn dependency:tree` | Latest listed on Maven Central: 3.3.0, 2026-12-13. Pin not yet chosen | [Maven Central](https://central.sonatype.com/artifact/com.microsoft.azure.functions/azure-functions-java-library) |
| Terraform providers | `hashicorp/azurerm` `~> 5.16`, locked 5.16.0. `azure/azapi` `~> 2.14`, locked 2.14.0 (constraints in `infra/landing-zone/versions.tf`) | `terraform providers` | Locked versions read from `infra/landing-zone/.terraform.lock.hcl`, 2026-12-14 | [azurerm](https://registry.terraform.io/providers/hashicorp/azurerm/latest), [azapi](https://registry.terraform.io/providers/Azure/azapi/latest) |
| Azure SDK packages (Node.js and Java) | **To verify** (pinned in lockfiles with the function code) | `npm ls`, `mvn dependency:tree` | **To verify** | [Azure SDK releases](https://azure.github.io/azure-sdk/releases/latest/index.html) |

Lockfiles (`package-lock.json`, `.terraform.lock.hcl`) are committed, so a fresh clone installs the same versions.

## How the Azure Skills plugin is pinned

The migration skills (`azure-cloud-migrate`, `azure-prepare`, `azure-validate` and `azure-deploy`) and the Azure
MCP server ship in the Azure Skills plugin. The lab uses this version, checked 2026-12-13:

| Item | Version | Where it comes from |
|---|---|---|
| Azure Skills plugin (`azure`) | 1.2.149, tag `v1.2.149`, commit `6ba8673946c3571c5b0dcf51fe0422cc26d2ada6` | [microsoft/azure-skills](https://github.com/microsoft/azure-skills/releases/tag/v1.2.149) |
| `azure-cloud-migrate` skill | 1.3.3 | `metadata.version` in its `SKILL.md` |
| `azure-prepare` skill | 1.3.11 | `metadata.version` in its `SKILL.md` |
| `azure-validate` skill | 1.2.5 | `metadata.version` in its `SKILL.md` |
| `azure-deploy` skill | 1.2.2 | `metadata.version` in its `SKILL.md` |
| Azure MCP server | `@azure/mcp@4.0.0-beta.12`, pinned by the plugin's `.mcp.json` | Plugin tag above |

In this lab, participants use the pinned `--plugin-dir` route below. Use the marketplace route only if your
organization blocks `--plugin-dir`, and record the plugin version you got.

### Pinned route used in this lab (`--plugin-dir`)

Supported shell examples below: bash/zsh (macOS, Linux, Git Bash), PowerShell (PowerShell 7 and Windows PowerShell
5.1) and cmd.

1. Clone the tag into a short folder outside the lab repository:

   **bash/zsh**

   ```bash
   git clone --depth 1 --branch v1.2.149 https://github.com/microsoft/azure-skills.git "$HOME/azure-skills-1.2.149"
   git -C "$HOME/azure-skills-1.2.149" rev-parse HEAD
   ```

   **PowerShell**

   ```powershell
   git clone --depth 1 --branch v1.2.149 https://github.com/microsoft/azure-skills.git "$HOME/azure-skills-1.2.149"
   git -C "$HOME/azure-skills-1.2.149" rev-parse HEAD
   ```

   **cmd**

   ```cmd
   git clone --depth 1 --branch v1.2.149 https://github.com/microsoft/azure-skills.git "%USERPROFILE%\azure-skills-1.2.149"
   git -C "%USERPROFILE%\azure-skills-1.2.149" rev-parse HEAD
   ```

   The commit must be `6ba8673946c3571c5b0dcf51fe0422cc26d2ada6`. If it differs, delete the folder, stop, and tell your
   facilitator.

2. Use a clean Copilot profile and set it every time you start or resume Copilot CLI for this lab.

   **bash/zsh**

   ```bash
   export COPILOT_HOME="$HOME/.copilot-lab"
   export COPILOT_AUTO_UPDATE=false
   ```

   **PowerShell**

   ```powershell
   $env:COPILOT_HOME = "$HOME/.copilot-lab"
   $env:COPILOT_AUTO_UPDATE = "false"
   ```

   **cmd**

   ```cmd
   set "COPILOT_HOME=%USERPROFILE%\.copilot-lab"
   set "COPILOT_AUTO_UPDATE=false"
   ```

   Run these commands in each new terminal before `copilot` or `copilot --resume`. A new `COPILOT_HOME` means first
   use requires sign-in and trusting the lab folder again, and `--resume` only finds sessions created with that same
   `COPILOT_HOME`. The clean profile also keeps user-level skills in `~/.agents/skills/` out of this lab session.
   Keep `COPILOT_AUTO_UPDATE=false` (or set `"autoUpdate": false` in that profile's `settings.json`) to stop CLI and
   marketplace plugin auto-updates. `copilot --no-auto-update` only disables CLI self-update for that launch.

3. Start or resume Copilot CLI with the pinned plugin path every time:

   **bash/zsh**

   ```bash
   copilot --plugin-dir "$HOME/azure-skills-1.2.149"
   ```

   **PowerShell**

   ```powershell
   copilot --plugin-dir "$HOME/azure-skills-1.2.149"
   ```

   **cmd**

   ```cmd
   copilot --plugin-dir "%USERPROFILE%\azure-skills-1.2.149"
   ```

   Resume examples (same `COPILOT_HOME`, same `--plugin-dir`):

   **bash/zsh**

   ```bash
   copilot --plugin-dir "$HOME/azure-skills-1.2.149" --resume
   ```

   **PowerShell**

   ```powershell
   copilot --plugin-dir "$HOME/azure-skills-1.2.149" --resume
   ```

   **cmd**

   ```cmd
   copilot --plugin-dir "%USERPROFILE%\azure-skills-1.2.149" --resume
   ```

   Inside the session, run `/mcp reload` then `/mcp list` (or `/mcp get azure`). After you sign in, verify `azure`
   appears as `connected`.

4. If `github.com` is blocked in your network, clone the same commit from your organization's mirror and check the
   hash the same way.

### Marketplace fallback (only if policy blocks `--plugin-dir`)

Use the marketplace route only when your organization blocks `--plugin-dir`. Record the plugin version and source in
your lab notes.

Interactive session commands:

```copilot
/plugin marketplace add microsoft/azure-skills
/plugin install azure@azure-skills
```

Equivalent shell commands:

```shell
copilot plugin marketplace add microsoft/azure-skills
copilot plugin install azure@azure-skills
```

If you need to reload MCP servers, run `/mcp reload` inside the Copilot CLI session. Then run:

```shell
copilot mcp list
```

Installed files are under:

- bash/zsh: `$COPILOT_HOME/installed-plugins/azure-skills/azure` (or `~/.copilot/...` if `COPILOT_HOME` is unset)
- PowerShell: `$env:COPILOT_HOME\installed-plugins\azure-skills\azure` (or `$HOME\.copilot\...` if unset)
- cmd: `%COPILOT_HOME%\installed-plugins\azure-skills\azure` (or `%USERPROFILE%\.copilot\...` if unset)

### Check the pinned version

| What | bash/zsh | PowerShell | cmd | Expected |
|---|---|---|---|---|
| Plugin loaded from folder | `copilot --plugin-dir "$HOME/azure-skills-1.2.149" plugin list` | `copilot --plugin-dir "$HOME/azure-skills-1.2.149" plugin list` | `copilot --plugin-dir "%USERPROFILE%\azure-skills-1.2.149" plugin list` | Exactly one `azure` plugin under "External Plugins (via --plugin-dir)" |
| Commit | `git -C "$HOME/azure-skills-1.2.149" rev-parse HEAD` | `git -C "$HOME/azure-skills-1.2.149" rev-parse HEAD` | `git -C "%USERPROFILE%\azure-skills-1.2.149" rev-parse HEAD` | `6ba8673946c3571c5b0dcf51fe0422cc26d2ada6` |
| Plugin version in files | `grep '"version"' "$HOME/azure-skills-1.2.149/.plugin/plugin.json"` | `Select-String '"version"' "$HOME/azure-skills-1.2.149/.plugin/plugin.json"` | `findstr /c:"\"version\"" "%USERPROFILE%\azure-skills-1.2.149\.plugin\plugin.json"` | `"version": "1.2.149"` |
| Skill versions | `grep -m1 '^  version:' "$HOME/azure-skills-1.2.149/skills/azure-prepare/SKILL.md"` (repeat for the other three skills) | `Select-String -Pattern '^  version:' -Path "$HOME/azure-skills-1.2.149/skills/azure-prepare/SKILL.md" \| Select-Object -First 1` (repeat for the other three skills) | `findstr /b /c:"  version:" "%USERPROFILE%\azure-skills-1.2.149\skills\azure-prepare\SKILL.md"` (repeat for the other three skills) | The skill versions in the table above |
| Azure MCP server in session | `/mcp list` | `/mcp list` | `/mcp list` | `azure` listed as `connected` (after you sign in) |

If you install from marketplace instead (for policy reasons), `copilot plugin list` shows `azure@azure-skills`. That
route is not pinned to a commit, so record the reported version in your lab notes.

### Visual Studio Code

VS Code gets the Azure skills from the GitHub Copilot for Azure extension (1.0.256), not from plugin 1.2.149, so its
skill versions can differ from Copilot CLI. The lab accepts this. If VS Code behavior differs from module
instructions, follow the module and tell your facilitator.

## Sources

- [Migrate AWS Lambda workloads to Azure Functions](https://learn.microsoft.com/azure/azure-functions/migration/migrate-aws-lambda-to-azure-functions)
- [Azure Functions Flex Consumption plan hosting](https://learn.microsoft.com/azure/azure-functions/flex-consumption-plan)
- [GitHub Copilot CLI plugin reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-plugin-reference)
- [Changing settings with the `/settings` command](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/change-settings)
