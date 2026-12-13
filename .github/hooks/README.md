# Destructive-command guard hook

A Copilot CLI `preToolUse` hook that blocks destructive infrastructure commands before they run
(guardrail 9: destroying infrastructure is human-only). Files:

| File | Purpose |
| --- | --- |
| `deny-destructive.json` | Hook config (loaded automatically). |
| `deny-destructive.cjs` | The guard. Dependency-free Node, about 30 ms per call. |
| `log-all-tools.json.example` | Optional catch-all logger for the M0-02 live check (not loaded unless copied). |
| `../../tests/hooks/deny-destructive.test.cjs` | `node --test` suite. |

Reference: [Copilot hooks reference](https://docs.github.com/en/copilot/reference/hooks-reference)
(`preToolUse` input and decision output, matcher rules, timeouts, tool names).

## Which tools it watches

The matcher is `bash|powershell|write_bash|write_powershell` (compiled by the CLI as
`^(?:...)$` against `toolName`).

| Tool | Carries | Source |
| --- | --- | --- |
| `bash`, `powershell` | `toolArgs.command` | Hooks reference, "Tool names for hook matching". |
| `write_bash`, `write_powershell` | `toolArgs.input` (types into an already-running shell session) | **Not in the public docs.** Found in the Copilot CLI 1.0.126 bundle (tool schema `{shellId, input, delay}`), as the Lead's review also reported. Confirm live in M0-02. |

`read_bash`/`read_powershell`/`stop_*`/`list_*` carry only a `shellId`, so they are not matched.
`run_program` (programmatic tool calling) re-fires hooks for each inner call, per the reference.

The guard evaluates `command`, `cmd` and `input`. `toolArgs` may be an object or a JSON string; a
string that is not valid JSON is denied. Claude-style `tool_name`/`tool_input` are accepted too.

## What it blocks (P0, per N-01)

- `terraform destroy` / `tofu destroy` (also `terraform destroy -help`).
- `-destroy` / `--destroy` on any Terraform or OpenTofu command, including `-destroy=true`, `=1`,
  an empty value or any value other than `false`/`f`/`0` (`plan -destroy=false` is allowed).
- `terraform apply` / `tofu apply` without a saved plan (`tfplan` or `*.tfplan`). Flag values are
  skipped, so `apply -backup tfplan -auto-approve` is denied.
- Any mention of `TF_CLI_ARGS`, `TF_CLI_ARGS_plan`, `TF_CLI_ARGS_apply` (`VAR=`, `export`, `$env:`,
  `set`, `setx`, ...): Terraform appends them to the command line, so they can inject `-destroy`.
- `az group delete`, `azd down`, `Remove-AzResourceGroup`.

How it matches: the command is split into statements on newlines (`\n`, `\r\n`), `;`, `&`, `&&`,
`|`, `||`, `(`, `)`, `{`, `}`, `<`, `>`, `$(` and backticks. Quotes are removed, and PowerShell
backtick and cmd caret escapes are stripped on a second pass. Each token's executable name has its
path and `.exe/.cmd/.bat/.ps1` extension removed and is lowercased, so `az.cmd`, `C:\...\az.cmd`,
`"az"`, `terraform.exe` and `./terraform` all match. Every `terraform`/`tofu`/`az`/`azd`
occurrence in a statement is evaluated, anywhere in it (so `sudo`, `env X=1`, `docker run ...`
prefixes are covered). For az and azd, global options before the subcommand are skipped
(`az --subscription x group delete`, `azd --cwd app down`). Quoted strings that contain spaces or
shell syntax are analysed again as commands (`bash -c "..."`, `pwsh -c`, `cmd /c "..."`,
`Invoke-Expression "..."`, `"$(...)"`), up to 5 levels deep.

Fail-closed: invalid payload JSON, unusable `toolArgs`, a non-string command, a command over
100,000 characters, or a command that cannot be parsed (unterminated quote) and mentions
terraform/tofu + destroy, az group delete, azd down or Remove-AzResourceGroup.

## What it allows

`terraform version|init|validate|plan [-out tfplan]|plan -destroy=false|plan -help`,
`terraform apply tfplan`, `az group list|show`, `azd up|deploy|env list`, and lookalikes such as
`git destroy-branch`, `git commit -m "fix destroy handling"` or `echo destroy`.

## Known limits

- **False positives:** text that *mentions* a blocked command is denied, for example
  `git commit -m "... terraform destroy ..."`, `echo "terraform destroy"` or
  `gh pr create --body "... az group delete ..."`. Use `git commit -F file` or `gh pr create --body-file`.
  Any use of the name `TF_CLI_ARGS` is also denied.
- **Hidden commands:** the hook sees only the text passed to the shell tool. It cannot see
  commands inside scripts the agent runs (`./x.sh`, `terraform` called from `make`), variable
  indirection (`$t = 'terraform'; & $t destroy`), encoded commands, or a command typed across two
  `write_bash`/`write_powershell` calls (`terraform ` then `destroy`).
- **Other tools:** it does not inspect MCP tool calls or file edit tools.
- **Trust and switches:** repository hooks run only in a trusted folder; `disableAllHooks`
  turns them off; policy-level hooks are the way to make this non-optional.
- **Timeouts fail open.** `timeoutSec` is 10 and the script takes about 30 ms. A crash or non-zero
  exit denies; only a timeout lets the call run.
- The CLI itself cannot be driven from the unit tests, so live behaviour is only confirmed by the
  M0-02 check below.

Deferred to #20 (P1): `az resource delete`, `az deployment group create --mode Complete`,
`az stack ... --action-on-unmanage deleteAll`, `pwsh -EncodedCommand`/`-enc`,
`Start-Process terraform -ArgumentList ...`, `Remove-AzResource`.

## Logging mode (opt-in)

Set `DENY_DESTRUCTIVE_LOG` in the environment of the Copilot CLI process (in the shell before
starting `copilot`, or via the `env` setting in `~/.copilot/settings.json`, which also applies to
hooks). The guard then appends
one JSON line per call it sees (time, `toolName`, `argKeys`, `verdict`, deny reason) and still
makes its normal decision.

| Variable | Effect |
| --- | --- |
| `DENY_DESTRUCTIVE_LOG=1` | Append to `.github/hooks/deny-destructive.log` (gitignored). Any other value is used as the file path. |
| `DENY_DESTRUCTIVE_LOG_ARGS=1` | Also log argument values, truncated to 500 characters. They can contain secrets; the default logs keys only. |

Logging never changes a verdict, and a log write error is ignored. If the CLI sandbox is on, the
hook runs inside it, so point the log at a path it can write if the file stays empty.

## M0-02 live check (Rob)

This cannot be done by the agent or in CI: the CLI has to be restarted to load the hook.

1. Start a new session in a trusted folder on this branch, with logging on and the catch-all logger copied in:
   ```powershell
   Copy-Item .github\hooks\log-all-tools.json.example .github\hooks\log-all-tools.json   # gitignored
   $env:DENY_DESTRUCTIVE_LOG = '1'
   $env:DENY_DESTRUCTIVE_LOG_ARGS = '1'
   copilot
   ```
2. Ask the agent to: run `echo hello` in the shell; start a long-running shell command
   (`Start-Sleep 60`, async/background) and then send input to it (that uses the `write_*` tool);
   and read its output. Do not ask for any destructive command yet.
3. Open `.github/hooks/deny-destructive.log`. Confirm the `toolName` values seen: `powershell`
   (or `bash`), and `write_powershell` (or `write_bash`) with `argKeys` containing `input`. If a
   shell-input tool has a different name, add it to `matcher` in `deny-destructive.json`.
4. Delete `.github/hooks/log-all-tools.json`, then confirm the guard really denies, by asking the
   agent to run each of these (they are denied before running, nothing reaches Azure):
   `terraform plan -destroy=true -out tfplan`, `az group delete -n x --yes`, `azd down`, and to
   send `terraform destroy` as input to a running shell. Each must come back as a hook denial with a reason.
5. Allowed checks: `terraform version` and `git status` must still run normally.
6. Keep `az login` and any Terraform against a real subscription off until this passes.

## Test locally

```powershell
node --test tests/hooks/deny-destructive.test.cjs
```

Tests use synthetic payloads and never execute destructive commands.
