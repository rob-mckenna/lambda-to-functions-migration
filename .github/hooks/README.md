# Destructive-command guard hook

This repository hook blocks high-risk shell commands before they run in Copilot CLI sessions.

## What it blocks (P0)

- `terraform destroy`
- `tofu destroy`
- `-destroy` / `--destroy` on any `terraform` or `tofu` command (for example `plan -destroy`, `apply --destroy`)
- `terraform apply` / `tofu apply` without a saved plan argument (`tfplan` or `*.tfplan`)
- `az group delete`
- `azd down`
- `Remove-AzResourceGroup`

The checks are case-insensitive and scan the full command string, including wrapped and chained commands.

## What it allows

- `terraform version`
- `terraform plan`
- `terraform plan -out tfplan`
- `terraform plan -help`
- `terraform apply tfplan`
- `az group list`
- `az group show`

## Limits

- Repository hooks run only in a **trusted folder**.
- If a user sets `disableAllHooks`, this hook is disabled.
- If this hook times out, Copilot CLI lets the tool call run (timeout is set to 10 seconds, far above script runtime).
- This hook only sees shell tool calls matched by `bash|powershell`.
- It does **not** inspect MCP tool calls.
- It does **not** see commands executed inside scripts that were invoked by an allowed top-level command.

## Test locally

Run:

```powershell
node --test tests/hooks/deny-destructive.test.cjs
```

Tests use synthetic hook payload JSON and never execute destructive commands.
