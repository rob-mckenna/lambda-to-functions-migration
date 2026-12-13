# Tool and runtime versions

The versions this lab was written and checked against, how to check yours, and when each one was verified.
Use these versions, or newer ones, and record yours if you differ.

## How to read this page

- **Pin / minimum.** *Pinned* means use exactly this version. *Minimum* means this version or newer. Where a
  Microsoft source states a minimum, the source is linked. Where none does, the minimum is the version we verified.
- **Verified.** The version we ran or looked up, and the date (YYYY-MM-DD). "Run" means we ran the check command on
  a workstation. "Listed" means we read it from the official release page or package index. **To verify** means
  nobody has checked it yet, so don't rely on the value.
- Anything verified more than 30 days before a release is verified again before that release.

## Tools on your workstation

| Tool | Pin / minimum | Check | Verified | Source |
|---|---|---|---|---|
| Git | Minimum 2.56.1 (on Windows, enable long paths: `git config --global core.longpaths true`) | `git --version` | 2.56.1.windows.2, run, 2026-12-13 | [Git for Windows releases](https://github.com/git-for-windows/git/releases) |
| GitHub CLI | Minimum 2.106.1 | `gh --version` | 2.106.1, run, 2026-12-13 (latest listed: 2.107.0) | [GitHub CLI releases](https://github.com/cli/cli/releases) |
| Node.js | Pinned 24.x (the lab's Functions target; see [Language runtimes on Flex Consumption](#language-runtimes-on-flex-consumption)) | `node --version` | Latest 24.x listed: 24.24.0, 2026-12-13. Not run: the verifying workstation had 26.13.0, which isn't the lab target | [Node.js release index](https://nodejs.org/dist/index.json), [Azure Functions Node.js guide](https://learn.microsoft.com/azure/azure-functions/functions-reference-node) |
| npm | Comes with Node.js 24.x | `npm --version` | To verify against the Node.js 24.x install | [Node.js release index](https://nodejs.org/dist/index.json) |
| Java Development Kit (JDK) | Pinned 21 (Microsoft Build of OpenJDK) | `java -version` | To verify: not installed on the verifying workstation. `winget` listed Microsoft.OpenJDK.21 21.0.13 on 2026-12-13 | [Azure Functions Java guide](https://learn.microsoft.com/azure/azure-functions/functions-reference-java) |
| Apache Maven | 3.9.x | `mvn --version` | To verify: not installed on the verifying workstation. Latest 3.9.x on Maven Central: 3.9.16, listed 2026-12-13 | [Maven Central metadata](https://repo.maven.apache.org/maven2/org/apache/maven/apache-maven/maven-metadata.xml) |
| Azure Functions Core Tools | 4.x, minimum 4.0.5530 | `func --version` | 4.0.6518, run, 2026-12-13 (latest listed: 4.17.0) | [Node.js guide, HTTP streams requirement](https://learn.microsoft.com/azure/azure-functions/functions-reference-node), [Core Tools releases](https://github.com/Azure/azure-functions-core-tools/releases) |
| Azure CLI | Minimum 2.60.0 | `az version` | 2.94.1, run, 2026-12-13 (latest listed: 2.94.1) | [Azure Cloud Migrate skill prerequisites](https://learn.microsoft.com/azure/developer/azure-skills/skills/azure-cloud-migrate), [Azure CLI releases](https://github.com/Azure/azure-cli/releases) |
| Azure Developer CLI (`azd`) | Minimum 1.40.2 | `azd version` | 1.40.2, run, 2026-12-13 (latest listed: 1.40.2) | [Azure Developer CLI releases](https://github.com/Azure/azure-dev/releases) |
| Terraform | Pinned 1.17.3 (proposed; the final value goes in `required_version` when the landing-zone Terraform is added) | `terraform version` | 1.17.3 listed, 2026-12-13. To verify by running: the verifying workstation had 1.13.5, which is older than the pin | [Terraform releases](https://github.com/hashicorp/terraform/releases) |
| TFLint | Minimum 0.66.0 | `tflint --version` | 0.66.0, run, 2026-12-13 (latest listed: 0.66.0) | [TFLint releases](https://github.com/terraform-linters/tflint/releases) |
| Checkov | To verify | `checkov --version` | To verify: not installed on the verifying workstation | [Checkov releases](https://github.com/bridgecrewio/checkov/releases) |
| GitHub Copilot CLI | Minimum 1.0.126-3 (has the `copilot plugin` commands used below) | `copilot --version` | 1.0.126-3, run, 2026-12-13 (latest stable release listed: 1.0.125, so the verifying build is a newer pre-release) | [Copilot CLI releases](https://github.com/github/copilot-cli/releases), [About Copilot CLI plugins](https://docs.github.com/copilot/concepts/agents/copilot-cli/about-cli-plugins) |
| Visual Studio Code | Minimum 1.150.0 | `code --version` | 1.150.0, run, 2026-12-13 (latest listed: 1.150.0) | [VS Code releases](https://github.com/microsoft/vscode/releases) |

## Visual Studio Code extensions

| Extension (ID) | Pin / minimum | Check | Verified | Source |
|---|---|---|---|---|
| Azure MCP Server (`ms-azuretools.vscode-azure-mcp-server`) | Minimum 3.0.53 | `code --list-extensions --show-versions` | 3.0.53, run, 2026-12-13 | [Learn migration guide](https://learn.microsoft.com/azure/azure-functions/migration/migrate-aws-lambda-to-azure-functions) |
| GitHub Copilot for Azure (`ms-azuretools.vscode-azure-github-copilot`), installed with the extension above; holds the Azure skills in VS Code | Pinned 1.0.256 | `code --list-extensions --show-versions` | 1.0.256, run, 2026-12-13 | [Learn migration guide](https://learn.microsoft.com/azure/azure-functions/migration/migrate-aws-lambda-to-azure-functions) |
| Azure Functions (`ms-azuretools.vscode-azurefunctions`) | Minimum 1.23.0 | `code --list-extensions --show-versions` | 1.23.0, run, 2026-12-13 | [Azure Functions extension](https://marketplace.visualstudio.com/items?itemName=ms-azuretools.vscode-azurefunctions) |
| HashiCorp Terraform (`hashicorp.terraform`) | Minimum 2.40.1 | `code --list-extensions --show-versions` | 2.40.1, run, 2026-12-13 | [Terraform extension](https://marketplace.visualstudio.com/items?itemName=HashiCorp.terraform) |
| Extension Pack for Java (`vscjava.vscode-java-pack`) | To verify | `code --list-extensions --show-versions` | To verify: not installed on the verifying workstation | [Extension Pack for Java](https://marketplace.visualstudio.com/items?itemName=vscjava.vscode-java-pack) |

To install a specific extension version, use `code --install-extension <id>@<version>`. To stop VS Code from
updating it afterwards, set `extensions.autoUpdate` to `false` in your user settings.

## Language runtimes on Flex Consumption

The versions the function apps run on in Azure. Microsoft lists these as supported on Flex Consumption (checked
2026-12-13).

| Runtime | Supported on Flex Consumption | Lab target | Check | Source |
|---|---|---|---|---|
| Node.js | 22, 24, 26 (Preview) | 24 | `node --version` locally; `process.version` from a function in Azure | [Flex Consumption plan hosting](https://learn.microsoft.com/azure/azure-functions/flex-consumption-plan), [Node.js guide](https://learn.microsoft.com/azure/azure-functions/functions-reference-node) |
| Java | 8, 11, 17, 21, 25 | 21 | `java -version` locally; the `Java.version` property in `pom.xml` | [Flex Consumption plan hosting](https://learn.microsoft.com/azure/azure-functions/flex-consumption-plan), [Java guide](https://learn.microsoft.com/azure/azure-functions/functions-reference-java) |

The Java guide lists Microsoft Build of OpenJDK binaries for Java 8, 11, 17 and 21 only, while the Flex Consumption
page also lists Java 25. The lab stays on 21 until decision D10 says otherwise.

## Functions packages and libraries

| Component | Pin / minimum | Check | Verified | Source |
|---|---|---|---|---|
| Functions runtime | 4.x | `func --version` (Core Tools); app setting `FUNCTIONS_EXTENSION_VERSION` in Azure | 4.x per the Core Tools requirement above, 2026-12-13 | [Azure Functions runtime versions](https://learn.microsoft.com/azure/azure-functions/functions-versions) |
| Extension bundle (`Microsoft.Azure.Functions.ExtensionBundle`) | Range `[4.0.0, 5.0.0)` in `host.json`; 4.x is the active major version | `extensionBundle.version` in `host.json` | Range and support state read, 2026-12-13. Latest 4.x listed: 4.41.4 | [Extension bundles](https://learn.microsoft.com/azure/azure-functions/extension-bundles), [bundle releases](https://github.com/Azure/azure-functions-extension-bundles/releases) |
| `@azure/functions` (Node.js programming model v4) | `^4.0.0`; minimum 4.3.0 for HTTP streams | `npm ls @azure/functions` | Latest listed: 4.17.1, 2026-12-13 | [Node.js guide](https://learn.microsoft.com/azure/azure-functions/functions-reference-node), [npm](https://www.npmjs.com/package/@azure/functions) |
| `azure-functions-maven-plugin` | Minimum 1.38.0 (needed for SDK types) | `mvn help:effective-pom` or the `pom.xml` property | Latest listed on Maven Central: 1.42.0, 2026-12-13 | [Java guide](https://learn.microsoft.com/azure/azure-functions/functions-reference-java), [Maven Central](https://central.sonatype.com/artifact/com.microsoft.azure/azure-functions-maven-plugin) |
| `azure-functions-java-library` | To verify (pin chosen with the Java functions) | `mvn dependency:tree` | Latest listed on Maven Central: 3.3.0, 2026-12-13. Pin not yet chosen | [Maven Central](https://central.sonatype.com/artifact/com.microsoft.azure.functions/azure-functions-java-library) |
| Terraform providers | To verify (pinned in `required_providers` when the landing-zone Terraform is added) | `terraform providers` | To verify | [Terraform Registry](https://registry.terraform.io/) |
| Azure SDK packages (Node.js and Java) | To verify (pinned in lockfiles with the function code) | `npm ls`, `mvn dependency:tree` | To verify | [Azure SDK releases](https://azure.github.io/azure-sdk/releases/latest/index.html) |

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

### Why `plugin install` doesn't pin

The Microsoft Learn guide installs the plugin from the marketplace:

```text
/plugin marketplace add microsoft/azure-skills
/plugin install azure@azure-skills
```

In Copilot CLI 1.0.126-3, `copilot plugin install` has no version, tag or commit argument. A marketplace install
takes whatever the repository holds when you run it, so two participants installing a week apart can get different
skills. Direct installs (`owner/repo` or a git URL) are deprecated and don't take a version either.
`copilot plugin update` also moves you to the latest version. This build's documentation doesn't describe a way to
pin a marketplace entry to a tag or commit, so don't rely on one.

### Pin by loading a checked-out tag

Clone the tag and load that folder as a local plugin with `--plugin-dir`. The commit hash, not the tag name, is the
pin, because a tag can be moved.

1. Clone the tag into a short folder outside the lab repository:

   ```bash
   git clone --depth 1 --branch v1.2.149 https://github.com/microsoft/azure-skills.git ~/azure-skills-1.2.149
   git -C ~/azure-skills-1.2.149 rev-parse HEAD
   ```

   The second command must print `6ba8673946c3571c5b0dcf51fe0422cc26d2ada6`. If it prints anything else, delete the
   folder and stop.

2. Start from a clean Copilot profile, so no other copy of the plugin loads. Skills with the same names in your
   user profile (for example `azure-prepare` under `~/.copilot/skills`) can shadow the pinned ones, and a
   marketplace-installed copy of the plugin would load next to the pinned one. Either set `COPILOT_HOME` to a new
   empty folder before you start Copilot CLI (you sign in again there), or run
   `copilot plugin uninstall azure@azure-skills` and remove same-named skills from your profile.

3. Start Copilot CLI with the plugin folder:

   ```bash
   copilot --plugin-dir ~/azure-skills-1.2.149
   ```

   Use the same flag every time you start Copilot CLI for the lab, and again when you resume a session.
   Inside the session, run `/mcp reload` and then `/mcp status`. The Azure MCP server must be listed and running.

4. Hold the Copilot CLI version too. Set `COPILOT_AUTO_UPDATE=false` in your environment so Copilot CLI doesn't
   download a newer build between sessions.

### Check the installed version

| What | Command | Expected |
|---|---|---|
| Plugin loaded from the folder | `copilot --plugin-dir ~/azure-skills-1.2.149 plugin list` | `azure (v1.2.149)` under "External Plugins (via --plugin-dir)", and no other `azure` plugin |
| Commit | `git -C ~/azure-skills-1.2.149 rev-parse HEAD` | `6ba8673946c3571c5b0dcf51fe0422cc26d2ada6` |
| Plugin version in the files | `grep '"version"' ~/azure-skills-1.2.149/.plugin/plugin.json` | `"version": "1.2.149"` |
| Skill versions | `grep -m1 '^  version:' ~/azure-skills-1.2.149/skills/azure-prepare/SKILL.md` (repeat for the other three skills) | The skill versions in the table above |
| Azure MCP server | `/mcp status` in a session | `azure` listed and running |

If you installed the plugin from the marketplace instead (the Learn guide's steps), `copilot plugin list` shows
`azure@azure-skills` with its version, and the files are under `~/.copilot/installed-plugins/azure-skills/azure`.
That copy isn't pinned, so record its version from `copilot plugin list` in your notes and expect differences from
the lab text.

### Visual Studio Code

VS Code gets the Azure skills from the GitHub Copilot for Azure extension, which is versioned separately from the
plugin above. Pin it as shown in [Visual Studio Code extensions](#visual-studio-code-extensions). Which skill
versions that extension version contains is **to verify**.

## Sources

- [Migrate AWS Lambda workloads to Azure Functions](https://learn.microsoft.com/azure/azure-functions/migration/migrate-aws-lambda-to-azure-functions)
- [Azure Functions Flex Consumption plan hosting](https://learn.microsoft.com/azure/azure-functions/flex-consumption-plan)
- [About GitHub Copilot CLI plugins](https://docs.github.com/copilot/concepts/agents/copilot-cli/about-cli-plugins)
