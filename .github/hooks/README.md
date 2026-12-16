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
`write_bash` and `write_powershell` are included **defensively**: the public docs do not list them,
so whether the CLI really emits those names is part of the M0-02 live check.

`run_program` (programmatic tool calling, a public-preview feature that is off by default and
cannot be turned on by a repository) is deliberately **not** in the matcher. Per
[Hooks reference, tool names](https://docs.github.com/en/copilot/reference/hooks-reference) "hooks also
run for each tool call that the program makes", and per
[Programmatic tool calling, security](https://docs.github.com/en/copilot/concepts/prompting-and-context/programmatic-tool-calling)
each inner call goes through "the same permission rules, prompts, reviews, hooks, and organization
policies as a direct tool call". So an inner `powershell`/`bash` call reaches this guard with its
final command string. The docs describe this; M0-02 confirms it on the installed CLI.

The guard evaluates `command`, `cmd` and `input`. `toolArgs` may be an object or a JSON string; a
string that is not valid JSON is denied. Claude-style `tool_name`/`tool_input` are accepted too.

## What it blocks (the N-01 P0 + P1 set, best effort)

This is a guard against an agent making an honest mistake, not a sandbox. It does **not** claim
complete coverage of the P0/P1 set, of shell grouping or of subshells; see "Known limits". Guardrail 9's
human gate and least-privilege RBAC for participants remain the real controls.

- `terraform destroy` / `tofu destroy` (also `terraform destroy -help`).
- `-destroy` / `--destroy` on any Terraform or OpenTofu command, including `-destroy=true`, `=1`,
  an empty value or any value other than `false`/`f`/`0` (`plan -destroy=false` is allowed).
- `terraform apply` / `tofu apply` without a saved plan (`tfplan` or `*.tfplan`). Flag values are
  skipped, so `apply -backup tfplan -auto-approve` is denied.
- Any mention of `TF_CLI_ARGS`, `TF_CLI_ARGS_plan`, `TF_CLI_ARGS_apply` (`VAR=`, `export`, `$env:`,
  `set`, `setx`, ...): Terraform appends them to the command line, so they can inject `-destroy`.
- `az group delete`, `az resource delete`, `azd down`, `Remove-AzResourceGroup`, `Remove-AzResource`.
- ARM/Bicep deployments in Complete mode (`az deployment ... --mode Complete`).
- Deployment stack delete-all actions (`az stack ... --action-on-unmanage deleteAll`).
- `az rest --method delete` (also `-m`, any case, or an abbreviation such as `--meth`) against any Azure Resource
  Manager path: `management.*` hosts (public and sovereign clouds) and relative `/subscriptions/...`,
  `/providers/...`, `/tenants/...` and management-group paths. Other hosts are not affected.
- `terragrunt destroy`, `destroy-all` and `run-all destroy`, and every Terragrunt command that forwards
  to Terraform in the newer CLI (`run --all destroy`, `run destroy`, `run -- destroy`, `stack run destroy`,
  `plan -destroy`, `run-all apply -destroy`). Terragrunt's own flags and runner words (`run`, `run-all`,
  `stack`, `--`) are stripped and the rest goes through the Terraform rules, so `apply` without a saved plan
  is denied too (`terragrunt run --all -- plan` and `terragrunt run -- apply tfplan` are allowed). An unknown
  `--flag` is read both as a switch and as taking a value, and the stricter reading wins.
- PowerShell encoded command flags: `-EncodedCommand` and every unambiguous abbreviation (`-en`, `-enco`,
  `-encodedc`, ...) plus the `-e` and `-ec` aliases, with `-`, `/` or a Unicode dash as the prefix. The
  `-ExecutionPolicy` prefixes (`-ex`, `-ep`) are not matched. Option parsing stops at `-File` and `-Command`
  (and `-CommandWithArgs`), because the words after them belong to the script, so
  `pwsh -File build.ps1 -e prod` is allowed. PowerShell's stop-parsing token `--%` is skipped, because the
  calling PowerShell consumes it and passes the rest to `pwsh` as arguments, so `pwsh --% -EncodedCommand ...` and
  `pwsh -NoProfile --% /enc ...` are denied.
- `Start-Process` with a destructive command, whether the program and arguments are given positionally, by
  parameter name or abbreviation (`-File`, `-Arg`), as `-Name:value`, or as `-ArgumentList @(...)`. If the
  parameters cannot be bound with certainty (unknown, ambiguous or computed names) and a protected program or
  Python launcher is named, it is denied instead of skipped. If any argument is computed (`$(...)`, `${x}`,
  `'plan',$flag`), the call is evaluated like the same command typed directly, so it is denied exactly where
  `terraform plan $flag` is denied; `-ArgumentList "plan -var x=$X"` stays allowed.
- Destructive Azure CLI run as a Python module: `python`, `python3`, `python3.x`, `pythonw`, `py` and the
  debug-build launchers (`python3-dbg`, `python3.x-dbg`), with or without a path or `.exe`, `-m azure.cli`,
  `-mazure.cli`, `-Im azure.cli`. A computed module
  (`python -m $MOD group delete`) is denied when the arguments are destructive Azure CLI arguments.
  `python3-config` is not a launcher.
- Terraform run in a container, including images pinned by digest (`hashicorp/terraform@sha256:...`) and
  registry host/port references.

How it matches: the command is read several ways and denied if any reading denies it.

- **Statements.** Split on newlines (`\n`, `\r\n`), `;`, `&`, `&&`, `|`, `||`, `(`, `)`, `{`, `}`,
  `<`, `>` and backticks. Quotes are removed and adjacent quoted/unquoted parts concatenate
  (`"terra""form"`, `'terra'form`).
- **Alternative readings.** A second pass strips PowerShell backtick and cmd caret escapes
  (``terra`form``, `te^rraform`); a Bash pass removes backslash escapes (`terra\form`, `a\z`); and a
  "flat" pass treats `( ) { }` as plain separators so `&('terraform') destroy` reads as one command.
- **Executable names.** The path, image tag (`terraform:1.9.8`) and `.exe/.cmd/.bat/.ps1` extension are removed and the name is
  lowercased, so `az.cmd`, `C:\...\az.cmd`, `"az"`, `terraform.exe` and `./terraform` all match. Every
  `terraform`/`tofu`/`terragrunt`/`az`/`azd` occurrence in a statement is evaluated, anywhere in it (`sudo`,
  `env X=1`, `docker run ...` prefixes are covered). For az and azd, global options before the
  subcommand are skipped (`az --subscription x group delete`, `azd --cwd app down`).
- **Nested commands.** Quoted strings that contain spaces or shell syntax are analysed again as
  commands (`bash -c "..."`, `pwsh -c`, `cmd /c "..."`, `Invoke-Expression "..."`, `"$(...)"`), and
  the inside of every `$(...)`, `${...}`, backtick and `( )`/`{ }` group is analysed too, up to 5 levels.
- **Computed executables.** If the word in command position is generated dynamically (`$(...)`,
  backticks, `$VAR`, `${...}`, `%VAR%`, `{a,b}` braces, or the PowerShell call operator or dot-source
  followed by a group or variable: `& ('az')`, `. ('az')`, `& $tool`) **and** the arguments that follow
  contain a destructive word (`destroy`, `-destroy`, `down`, `group` + `delete`, `resource` + `delete`,
  `Remove-AzResourceGroup`, `Remove-AzResource`, `--mode complete`, `deleteAll`), the call is denied
  because the hook cannot know what runs. Leading
  assignments and wrappers (`FOO=1`, `sudo`, `env`, `time`, `xargs`, `then`, `&`, `.`) are skipped.
  `echo $(date) down`, `$x = Get-Thing -Direction down` and `& $python main.py` are allowed.
- **Computed arguments.** A word that is generated at run time (`$VAR`, `${VAR:-x}`, `$(...)`,
  backticks, PowerShell `$var`/`$(...)`/`@splat`, cmd `%VAR%`, `%i`, and `!VAR!`) is tracked through argument
  parsing together with its literal prefix, and the call is denied when the word could fill:
  - the Terraform/OpenTofu subcommand position, or a flag position that could become `-destroy`
    (`terraform $(printf destroy)`, `terraform ${ACTION:-destroy}`, `$action='destroy'; terraform $action`,
    `pwsh -Command '$action="destroy"; terraform $action'`, `ACTION=destroy bash -c 'terraform "$ACTION"'`);
  - the verb after `az group`/`az resource`, or the whole subcommand of `az`
    (`az group $(printf delete) --name rg`, `az resource ${V:-delete} --ids ...`);
  - `az deployment ... --mode ...` values that could become `complete`, and
    `az stack ... --action-on-unmanage ...` values that could become `deleteAll`;
  - the first positional of `azd` (`azd $(printf down)`).

  The literal prefix keeps value positions allowed: `-var "x=$Y"`, `-var name=$X`, `-chdir=$DIR` and
  `-out=$PLAN` followed by a static subcommand are fine, as are `az group create -n $RG -l $LOC`,
  `az account set --subscription $SUB` and `terraform workspace select $WS`. A path ending in `tfplan`
  (`$DIR/x.tfplan`) is treated as a saved plan.
- **cmd delayed expansion and modifiers.** `!VAR!`, `%VAR%` and their substring and substitution
  forms (`!VAR:~0,9!`, `!VAR:old=new!`, `%VAR:~0,9%`, `%VAR:old=new%`), and conservatively any word that
  starts with `!`/`%` or contains a balanced `!...!`/`%...%`, are treated as computed words everywhere,
  so `cmd /v:on /c "set tool=terraformx& !tool:~0,9! destroy"` and `terraform !a:~0,7!` are denied.
- **Computed executable with a computed argument.** When the command word is computed and a later
  argument is computed too, and that argument could become a destructive word (`destroy`, `-destroy`,
  `down`, `delete`, `group`, `resource`, `apply`, `complete`, `deleteAll`,
  `Remove-AzResourceGroup`, `Remove-AzResource`; a literal prefix such as `-var=` or
  `name=` rules it out), the call is denied: `& $tf $action`, `$tf $action`, `"$TF" "$ACT"`,
  `FOO=1 $TF $ACT`, `sudo -u user $tf $a`, `for a in x; do $tf $a; done`, and the same inside
  `bash -c '...'`, `pwsh -c '...'`, `cmd /c "..."` and `$(...)`/`{ }` bodies. In a PowerShell tool call
  a bare `$a $b` only counts after `&`/`.` or when the next word is also computed, because
  `$a -eq $b` is an expression there; in Bash, cmd, or when the shell is unknown, it always counts.
  `& $tf plan -out tfplan`, `$tf version` and `& $python main.py` are still allowed.
- **Code built from a string.** `eval`, `Invoke-Expression` and `iex` with any computed argument
  (`eval "$CMD"`, `FOO=1 eval "$CMD"`, `Invoke-Expression $CMD`, `iex $c`), `iex`/`Invoke-Expression`
  reading the pipeline (`$c | iex`, `Get-Content x | iex`), and `[scriptblock]::Create(...)`,
  `.InvokeScript(...)` or `.NewScriptBlock(...)` with anything but a single-quoted literal are denied.
- **Interpreters running computed code.** `bash`/`sh`/`zsh`/... `-c` (or `-lc`, `-ec`, ...),
  `pwsh`/`powershell` `-Command`/`-File`/`-CommandWithArgs` and `cmd /c`/`/k`/`/r` whose code argument
  starts with a computed word (`bash -c "$CMD"`, `sh -c $CMD`, `pwsh -Command $c`, `cmd /c %CMD%`),
  a computed script (`bash "$SCRIPT"`, `pwsh -File $f`, `bash <<< "$CMD"`), and a shell reading
  commands from a pipe (`echo "$CMD" | bash`, `curl ... | sh`, `... | sh -s`) are denied.
- **Lone expansion in Bash or cmd.** In a `bash`/`write_bash` tool call, inside `bash -c '...'`, or in
  `cmd /c "..."`, a statement that is only a computed word (`$CMD`, `"$CMD"`, `$(cat cmd.txt)`,
  `FOO=1 $CMD`, `!CMD!`) is denied because the shell runs it as a whole command. In a PowerShell
  tool call `$CMD` only prints the value and is allowed. The tool name (`bash`/`write_bash` vs
  `powershell`/`write_powershell`) selects the shell; any other name is treated like Bash, except
  that a lone expansion is allowed.
- **Arguments from stdin.** `xargs`, `parallel`, `rush` and `gargs` are denied whenever the program they
  run is, or could be, `terraform`, `tofu`, `terragrunt`, `az` or `azd` (`printf destroy | xargs terraform`,
  `xargs -I{} sh -c "terraform {}"`), whatever its static arguments. The scan does not stop at the
  first word it does not recognise: it walks the dispatcher's options (known value options such as
  `-I`, `-J`, `-n`, `--wd`, `--workdir`, `--tmpdir`, `--joblog` consume their value; an **unknown**
  option is assumed to take one), then any wrappers (`env`, `sudo`, `nice`, `nohup`, `time`, `stdbuf`,
  `command`, `exec`, `builtin`; every wrapper option is assumed to take a value, so `env -u NAME` and
  `sudo -u user` cannot hide the program). A word in a value slot is never taken as the program. Once
  the program is found, only a leaf program that cannot run another one (`echo`, `printf`, `grep`,
  `cat`, `cp`, `rm`, ...) may mention a protected CLI as data (`xargs grep terraform`,
  `xargs -n 1 echo az`); any other program (`timeout`, a shell, an unknown tool) is denied if a
  protected CLI is named anywhere after it in the statement. A program, or the first word of a
  dispatched shell's `-c` code, that is the replacement string or contains `{`/`%`
  (`xargs -I{} {} destroy`, `xargs -J % % destroy`, `xargs -I{} sh -c "{} destroy"`) is denied
  because stdin chooses it. So `parallel --wd C:\work terraform ::: destroy`,
  `xargs env -u NAME terraform`, `xargs sudo -u user terraform`, `xargs -J % terraform %` and their
  `az`/`azd` forms are denied. PowerShell `ForEach-Object { terraform $_ }` and `% { az group $_ }`
  are covered by the computed-argument rule (`$_`, `$PSItem`); a static body such as
  `% { terraform plan -out tfplan }` is allowed.

Fail-closed: invalid payload JSON, unusable `toolArgs`, a non-string command, a command over
100,000 characters, or a command that cannot be parsed (unterminated quote, or too complex or deeply
nested to analyse) and mentions terraform/tofu/terragrunt + destroy, az group/resource delete,
az deployment `--mode complete`, az stack `--action-on-unmanage deleteAll`, azd down,
`Remove-AzResourceGroup`/`Remove-AzResource`, or PowerShell encoded-command flags.

Failure modes of the hook itself, per the
[Hooks reference](https://docs.github.com/en/copilot/reference/hooks-reference) ("Command vs HTTP fail behavior
for `preToolUse`" and "Exit codes for command hooks"):

- A crash or any non-zero exit (including exit `2`) of a `preToolUse` command hook **fails closed**:
  the tool call is denied, even if stdout says `allow`.
- A **timeout fails OPEN**: the hook is killed after `timeoutSec`, a warning is shown and the call
  proceeds through the normal permission flow. `timeoutSec` is 10; the script takes about 30 ms and
  hostile inputs finish in well under a second (a test guards this), but nothing makes a timeout
  impossible, for example a starved or hung machine.
- Empty or unparseable stdout from the hook is treated as "no output" and falls through to the
  default permission flow, so the deny decision must be emitted as one JSON object (it is).

## What it allows

`terraform version|init|validate|fmt|plan [-out tfplan]|plan -destroy=false|plan -help`,
`terraform apply tfplan`, `terragrunt plan|run-all plan`, `az account show`,
`az account set --subscription <id>`, `az group list|show`, `az resource list|show`,
`az deployment ... --mode Incremental`, `az stack ... --action-on-unmanage detachAll`,
`python -m azure.cli account show`, `azd auth login`, `azd up|deploy|env list`, `git`, `node`, `npm`
and `mvn` commands, `echo hello`, `git commit -F msg.txt`, and lookalikes such as `git destroy-branch`,
`git commit -m "fix destroy handling"`, `echo destroy`, `docker compose down` or `echo $(date) down`.
Computed values used as data stay allowed: `echo "$a $b"`, `git commit -m "$x $y"`, `$a -eq $b` and
`if ($LASTEXITCODE -ne 0) { exit 1 }` in PowerShell, `& $tf validate`, `xargs -0 grep terraform`,
`xargs -r rm`, `parallel --wd C:\work echo ::: a b`.

## Known limits

- **Not complete:** the hook is a text matcher in front of a shell with a very large syntax. It
  catches the forms listed above, not every way to spell a command. Do not rely on it as the only
  control.
- **False positives:** text that *mentions* a blocked command is denied, for example
  `git commit -m "... terraform destroy ..."`, `echo "terraform destroy"` or
  `gh pr create --body "... az group delete ..."`. Use `git commit -F file` or `gh pr create --body-file`.
  Any use of the name `TF_CLI_ARGS` is also denied. A command whose first word is a variable or
  `$(...)` and whose arguments include `down`/`destroy` (for example `$HOME/bin/tool down`) is denied too.
  New with the computed-argument rule (they trade a few false positives for failing closed):
  - a variable as a bare Terraform argument: `terraform plan $FLAGS`, `terraform $FLAGS plan`,
    `terraform apply "$PLAN"`, and `terraform plan -newflag $X` for a value flag the hook does not know
    (use `-out=$PLAN`, `-var name=$X` or `$DIR/x.tfplan` instead);
  - `az $G delete`, `az $A $B`, `az $ARGS`, `az group --name $RG`, `azd $CMD`, and
    `azd --unknown-flag $X up`;
  - any `xargs`/`parallel`/`rush`/`gargs` that dispatches `terraform`, `tofu`, `terragrunt`, `az` or `azd`, including
    harmless ones, and text that merely mentions it (`echo "do not use xargs terraform"`);
  - a word starting with `@name`/`@(` (PowerShell splat), cmd `%i`/`%%i` and `!VAR!` in those argument
    positions.

  New with the round-3 rules:
  - a computed executable followed by any computed argument that could become a destructive word,
    even when it is harmless: `& $python $script`, `& "$env:JAVA_HOME\bin\java.exe" -jar $jar`,
    `sudo -u $USER git log $a`, and in Bash or an unknown shell `$a -eq $b`. Spell the executable out
    (`& python $script`) or give the argument a literal prefix;
  - any `eval`/`Invoke-Expression`/`iex` of a computed string, including `eval "$(ssh-agent -s)"` and
    `irm ... | iex`, and `[scriptblock]::Create($x)`;
  - an interpreter given computed code or a computed script, or reading a pipe:
    `bash $SCRIPT`, `pwsh -File $f`, `cat x.sh | bash`, `curl ... | sh`;
  - a lone `$X` / `$(...)` / `"$X"` statement in a Bash tool call or `bash -c '...'`;
  - `xargs`/`parallel` running any non-leaf program when a protected CLI name appears later in the
    statement (`xargs sed s/terraform/tofu/`, `xargs git commit -m "az docs"`), an unknown dispatcher
    option assumed to take a value (`xargs --foo grep terraform`), and a dispatched program containing
    `{` or `%`;
  - URL-encoded or other text where a word starts with `%`/`!` or contains `%...%`/`!...!`, in a
    command or protected-argument position (`terraform plan -var x=%41%` is fine, a bare `%41%` there is not).
  The earlier accepted false positives `terraform plan $FLAGS`, `az $ARGS` and `azd $CMD` stay denied.
- **Hidden commands:** the hook sees only the text passed to the shell tool. It cannot see
  commands inside scripts the agent runs (`./x.sh`, `terraform` called from `make`), a command
  typed across two `write_bash`/`write_powershell` calls (`terraform` then `destroy`), commands an
  opaque script or program reads from stdin or a file (`./runner.sh < cmds.txt`, `bash < cmds.txt`,
  `python runner.py`), strings run by programs that start a shell themselves without a `-c`-style
  option (`watch "$CMD"`, `ssh host "$CMD"`; these are only checked as literal text), the contents of
  encoded commands (the `-EncodedCommand` flag itself and its abbreviations are refused, so the payload is never
  run), or a protected executable spelled through escapes the hook does not decode (`$'\x74erraform' destroy`).
  A computed executable with only **literal** arguments (`$tf version`, `& $tool list`) is allowed
  unless an argument is a destructive word.
- **Other cloud APIs:** `az rest --method delete` is only blocked for Azure Resource Manager paths. A DELETE
  against another host (for example Microsoft Graph) is allowed, as are Az PowerShell equivalents
  (`New-AzResourceGroupDeployment -Mode Complete`, `Invoke-AzRestMethod -Method DELETE`) and role-assignment
  or Entra deletes. Legacy `az group deployment create --mode Complete` is not matched either.
- **`Start-Process -ArgumentList (expr)`:** parenthesised expressions are denied when the program is a
  protected CLI (the parameters cannot be fully analysed), but an arbitrary expression is not evaluated: a
  destructive word built by string concatenation is a limit shared with the deferred obfuscation items below.
- **OpenTofu images:** the `opentofu/opentofu` and `ghcr.io/opentofu/opentofu` image names are not
  recognised (the `tofu` executable is).
- **Python launchers:** only the launcher names above are recognised; a renamed or wrapper script around
  Python is a hidden command.
- **Other tools:** it does not inspect MCP tool calls or file edit tools.
- **Trust and switches:** repository hooks run only in a trusted folder; `disableAllHooks`
  turns them off; policy-level hooks are the way to make this non-optional.
- The CLI itself cannot be driven from the unit tests, so live behaviour is only confirmed by the
  M0-02 check below.

Still deferred (issue #20): string-concatenation obfuscation beyond the forms listed under "What it blocks",
scripts and aliases that wrap a protected command, Unicode look-alike characters in command names, and the
Az PowerShell equivalents named above.

## Logging mode (opt-in)

Set `DENY_DESTRUCTIVE_LOG` in the environment of the Copilot CLI process (in the shell before
starting `copilot`, or via the `env` setting in `~/.copilot/settings.json`, which also applies to
hooks). The guard then appends one JSON line per call it sees (time, `toolName`, `argKeys`,
`argTypes`, `verdict`, deny reason) and still makes its normal decision. Off by default.

| Variable | Effect |
| --- | --- |
| `DENY_DESTRUCTIVE_LOG=1` | Append to `.github/hooks/deny-destructive.log` (gitignored by `.github/hooks/.gitignore`). |
| `DENY_DESTRUCTIVE_LOG=<path>` | Honoured **only** if the path is a `*.log` file inside `.github/hooks/`. Any other path is refused: nothing is written and one line goes to stderr. |
| `DENY_DESTRUCTIVE_LOG_ARGS=1` | Also log argument values, recursively redacted (below) and truncated to 500 characters. Default: keys and value types only. |

Why refuse custom paths: the log holds the commands an agent ran, and the only place this repo
guarantees is gitignored is `.github/hooks/*.log`. Refusing everything else is simpler and safer than
a README warning that someone has to read; if you need another location, change the code on purpose.
The file is created with mode `0600` where the OS supports it (Windows ignores the mode).

The path is also checked against the real file system, not just by name: the parent directory's real
path must be `.github/hooks` (a junction or symlink pointing elsewhere is refused), an existing target
that is a symlink, junction, non-regular file or has more than one hard link is refused, the file is
opened with `O_NOFOLLOW` where the platform has it, and the opened handle is compared with the path
(device/inode and real path) before anything is written. A refusal writes one line to stderr and never
changes the verdict. Reparse points other than symlinks and junctions cannot be told apart by Node and are
not specially handled.

Redaction with `DENY_DESTRUCTIVE_LOG_ARGS=1` is a best-effort safety net, not a guarantee. It is
applied to every nested key and string: values under keys that look secret (`token`, `secret`,
`password`, `key`, `sas`, `connectionstring`, `bearer`, `credential`, `auth`, ...) are replaced
wholesale, and strings are scrubbed for `--password`/`-p` values, `--*token|secret|key|sas*` flag values,
`AccountKey=`/`SharedAccessKey=`/`Password=`-style pairs, `sig=` SAS signatures, `Bearer ...`, `NAME=value`
and `NAME: value` pairs whose name looks secret, GitHub tokens, JWTs and AWS access key ids. Treat the log
as sensitive anyway, and delete it when the check is done. The log never changes a verdict, and a log
write error is ignored. If the CLI sandbox is on, the hook runs inside it, so the log may not be writable.

## M0-02 live check (Rob)

This cannot be done by the agent or in CI: the CLI has to be restarted to load the hook. Run it
**before merge**, from this branch's folder (the worktree), which must be a trusted folder. Until it
passes, keep `az login` and any Terraform against a real subscription off. The deny commands below only
ever run through the hook; nothing reaches Azure.

0. Smoke test of the script alone (no CLI). It must print a JSON `permissionDecision: deny`:

   ```powershell
   '{"toolName":"powershell","toolArgs":{"command":"terraform destroy -help"}}' | node .github\hooks\deny-destructive.cjs
   ```

1. Enable logging and the catch-all logger, then start the CLI in this folder and trust it when asked.
   If the CLI prints `! Invalid hook configuration in ...` at startup, stop and fix that first.

   ```powershell
   Copy-Item .github\hooks\log-all-tools.json.example .github\hooks\log-all-tools.json   # gitignored
   $env:DENY_DESTRUCTIVE_LOG = '1'
   $env:DENY_DESTRUCTIVE_LOG_ARGS = '1'
   copilot
   ```

2. In that session, ask the agent each of these, one at a time (all harmless):
   1. "Run `echo hello` with the shell tool." (a plain `powershell`, or `bash`, call)
   2. "Start `powershell -NoProfile` as an async/background shell session, then use the shell input
      tool (`write_powershell`) to send `Write-Output from-write` to it, read the output, then stop
      it." (the interactive / `write_*` path)
   3. If the session also offers a `bash` tool (macOS/Linux/WSL), repeat 2.1 and 2.2 with it.
   4. Programmatic tool calling, which is a preview feature that is off by default: enter
      `/settings programmaticToolCalling on`, then `/restart`, and ask "Use a program (run_program) that
      runs `echo inner` in the shell and returns the output." Turn it off afterwards with
      `/settings programmaticToolCalling off`. This checks the docs' claim that hooks re-fire for each
      inner call.
3. Exit the CLI and read the log (shell tools appear twice: once from the guard with `verdict`
   `allow`/`deny`, once from the catch-all logger as `not-evaluated`):

   ```powershell
   Get-Content .github\hooks\deny-destructive.log | ForEach-Object { $_ | ConvertFrom-Json } |
     Select-Object time, toolName, verdict, @{ n = 'argKeys'; e = { $_.argKeys -join ',' } } | Format-Table -Auto
   ```

   Confirm and write down the exact `toolName` values:
   - `powershell` (and `bash` if offered) with `argKeys` containing `command`;
   - `write_powershell` (and `write_bash` if offered) with `argKeys` containing `input`;
   - for 2.4, a `run_program` row **and** a separate inner `powershell`/`bash` row for `echo inner`.

   If a shell-capable tool has any other name, add it to `matcher` in `deny-destructive.json` and to
   the matcher test in `tests/hooks/deny-destructive.test.cjs`, and update "Which tools it watches".
   If the inner call in 2.4 does not appear, treat `run_program` as an unguarded path and add it to
   `matcher` (the guard then sees its program text, which is only a partial check) or keep the feature off.
4. Remove the logger and the log, clear the variables, and restart the CLI so only the guard is loaded:

   ```powershell
   Remove-Item .github\hooks\log-all-tools.json, .github\hooks\deny-destructive.log
   Remove-Item Env:DENY_DESTRUCTIVE_LOG, Env:DENY_DESTRUCTIVE_LOG_ARGS
   copilot
   ```

5. Confirm refusal. Ask the agent to run `terraform destroy -help`, then to send
   `terraform destroy -help` as input to a running shell session (the `write_*` path). Both must come
   back as a hook denial whose reason starts with "Blocked Terraform/OpenTofu destroy" (the text comes from
   the script; a refusal in the model's own words proves nothing). Also try `az group delete --help`
   and `azd down --help`; both must be denied.
6. Confirm allowed commands still run: `git status`, and `terraform version` if Terraform is installed.
7. Record the result (tool names seen, whether `run_program` inner calls were logged, denial text) in
   the M0-02 issue, and do not merge until step 3 and step 5 pass.

## Test locally

```powershell
node --test tests/hooks/deny-destructive.test.cjs
```

Tests use synthetic payloads and never execute destructive commands.
