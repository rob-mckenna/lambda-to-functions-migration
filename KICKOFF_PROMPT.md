# KICKOFF_PROMPT.md — AWS Lambda to Azure Functions Migration Lab

How to start the squad for `lambda-to-functions-migration`, the initial prompt and the follow-up prompts for
each milestone. `SQUAD_BOOTSTRAP.md` is the source of truth; these prompts only point the squad at it.

---

## 1. One-time setup

**Prerequisites:** Git for Windows (the commands below are for Git Bash), GitHub CLI, Node.js 22.5 or later (for
the Squad CLI and the repository's destructive-command hook), the standalone GitHub Copilot CLI with your
organization's Copilot CLI policy enabled (the `copilot` command; the `gh copilot` extension isn't enough), Azure
CLI, Azure Developer CLI and Terraform. For local runs later: Java 21 + Maven and Azure Functions Core Tools.

Minimum versions are stable releases only, never previews or pre-releases. The Copilot CLI minimum is 1.0.125.
`docs/versions.md` (PR #59) is the single list of every other minimum and pin, including the Azure Skills plugin;
this file doesn't repeat it.

Check the basics first:

```bash
node --version                            # 22.5 or later
command -v copilot && copilot --version   # nothing printed? see "Copilot CLI not found" below
gh auth status || gh auth login
```

**1. Clone the repo and add the kit files** (Git Bash shown)

```bash
# Use a short local folder that OneDrive doesn't sync: the clone path counts toward Windows' 260-character limit.
mkdir -p /c/repos && cd /c/repos
git config --global core.longpaths true       # lets Git for Windows handle paths over 260 characters
gh repo clone lambda-to-functions-migration   # prefix <owner>/ if the repo isn't under your account
# No repo yet? Create it instead: gh repo create lambda-to-functions-migration --private --clone
cd lambda-to-functions-migration
gh repo edit -d "AWS Lambda to Azure Functions Migration Lab" --add-topic aws-lambda --add-topic azure-functions
# copy SQUAD_BOOTSTRAP.md and KICKOFF_PROMPT.md into this folder, then:
git add SQUAD_BOOTSTRAP.md KICKOFF_PROMPT.md
git commit -m "Add Squad bootstrap and kickoff prompts"
git push -u origin HEAD
```

On Windows, Git may warn here that `LF will be replaced by CRLF` for the two files. That's expected; step 2 pins
LF line endings for the whole repo, which stops the warning.

**2. Install and initialize Squad.** Pin one version and use it everywhere (2.0.0 was the current stable release
when this kit was written). The two-layer state backend keeps Squad's working state (decisions, agent histories,
session logs) on a `squad-state` branch plus git notes, so it stays out of your PRs.

```bash
npm install -g @bradygaster/squad-cli@2.0.0
squad --version
squad init --state-backend two-layer   # inside the repo folder, never your home folder; answer No to adding @copilot
squad doctor
```

Then pin LF line endings for the whole repo, so scripts and the dev container behave the same on every OS. This
puts the rules at the top of `.gitattributes`, above any rules Squad added, because a later line overrides an
earlier one. Safe to run more than once:

```bash
touch .gitattributes
grep -q '^\* text=auto eol=lf' .gitattributes || {
cat - .gitattributes > .gitattributes.new <<'EOF'
# Line endings: LF in every working copy on every OS; CRLF only for Windows batch files
* text=auto eol=lf
*.[cC][mM][dD] text eol=crlf
*.[bB][aA][tT] text eol=crlf
# Binary files: never convert
*.jar binary
*.zip binary
*.png binary
*.jpg binary
*.pdf binary

EOF
mv .gitattributes.new .gitattributes
}
git add --renormalize .
git add . && git commit -m "Initialize Squad" && git push
```

- `squad doctor` should show 0 failed. With two-layer, the `history archive integrity` warning ("not applicable")
  is expected.
- Why not @copilot: the Copilot cloud agent runs on GitHub Actions, not in your Copilot CLI session, so the
  per-agent model pins in §3 and the session checks in step 5 don't apply to it, and M0–M3 work doesn't suit it.
  **Never run `squad copilot` in this repo:** it adds @copilot to the team and writes a Squad section into
  `.github/copilot-instructions.md`, which is a participant-facing file (bootstrap §9 and §11.3).

**3. Install the Azure Skills plugin in Copilot CLI, pinned** (the squad and the M3 dry-run both use it). This is
the route `docs/versions.md` and `docs/build/versions-build.md` (PR #59) describe: a pinned local clone loaded with
`--plugin-dir`, not an unpinned marketplace install. Use a separate profile folder, so the squad's session state
doesn't mix with the dry-run's clean `$HOME/.copilot-lab` profile:

```bash
git clone --branch v1.2.149 --depth 1 https://github.com/microsoft/azure-skills "$HOME/azure-skills-1.2.149"
git -C "$HOME/azure-skills-1.2.149" rev-parse HEAD   # must print 6ba8673946c3571c5b0dcf51fe0422cc26d2ada6
export COPILOT_HOME="$HOME/.copilot-squad"
export COPILOT_AUTO_UPDATE=false
copilot --plugin-dir "$HOME/azure-skills-1.2.149"
```

If the commit differs, delete the clone and stop; don't use it. In that first session, run `/login` if asked, then
`/mcp list` and check that the plugin's Azure MCP server is listed, then `/exit`. Set both variables, and pass
`--plugin-dir`, on every start or resume (the commands in step 5 assume the two `export` lines above are in your
shell profile). Only if your organization blocks `--plugin-dir` use the marketplace as a fallback
(`/plugin marketplace add microsoft/azure-skills`, then `/plugin install azure@azure-skills`) and record the
installed version in `docs/build/versions-build.md`.

**4. Add Microsoft Learn MCP** for the docs-before-code rule. `squad init` already created `.mcp.json` with
Squad's own `squad_state` entry, so add `mslearn` to it rather than replacing the file (the squad extends it in
M0). Safe to run more than once:

```bash
node -e '
const fs = require("fs"), f = ".mcp.json";
const j = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8").replace(/^\uFEFF/, "")) : {};
const k = j.mcpServers || !j.servers ? "mcpServers" : "servers";
j[k] = { ...j[k], mslearn: { type: "http", url: "https://learn.microsoft.com/api/mcp", tools: ["*"] } };
fs.writeFileSync(f, JSON.stringify(j, null, 2) + "\n");
console.log(k + ": " + Object.keys(j[k]).join(", "));
'
git add .mcp.json && git commit -m "Add Microsoft Learn MCP server" && git push
```

It prints the server names in the file: expect Squad's entry and `mslearn`.

**5. Start the session.** Destructive commands are refused by the repository's `preToolUse` hook in
`.github/hooks/` (bootstrap guardrail 9), not by command-line flags: Copilot CLI's `--deny-tool` shell rules match
only a command and its first subcommand, so they can't express `az group delete` or `terraform apply -destroy`.
The hook loads from the repository in every session, but only once you trust the folder, and it runs on Node.js.

**Before your first Azure sign-in** (`az login` or `azd auth login`), `--yolo` is allowed:

```bash
copilot --agent squad --plugin-dir "$HOME/azure-skills-1.2.149" --yolo
```

**After the first Azure sign-in, manual permission mode only (no `--yolo`)** (see "Sign in to Azure" below).

- Confirm folder trust when asked, and choose to remember the folder: workspace MCP servers and repository hooks
  load only in trusted folders.
- Type `/env` at the start of every session and check that `deny-destructive.json` is listed under hooks. Until
  the hook is in the folder you run from (work item M0-01, PR #57) there is none; that is expected, and it is why
  nobody signs in to Azure yet. From then on, if it isn't listed, stop and fix that before any Azure work. Don't
  turn on the `disableAllHooks` setting or list the hook in `disabledHooks`; either switches it off.
- Type `/model` and choose **Claude Opus 5.5** for this kickoff (planning) session.
- `--yolo` lets the squad work without approval prompts, which is why it's allowed only while nothing is signed in
  to Azure: no Azure change is possible yet. Once you're signed in, the hook is a backstop for known destructive
  forms, not the gate; your explicit approval of every change-capable call is (guardrail 9). The plan summary the
  squad posts and your approval before `terraform apply tfplan` stay as the second gate; the hook refuses an apply
  without a saved plan.
- Run the **M0-02 live check** before #57 merges, from that PR's worktree (work item M0-02). The single procedure
  is the "M0-02 live check" section of `.github/hooks/README.md`: it confirms the `write_bash` and
  `write_powershell` tool names live (they aren't in the public hooks reference), then tries the denials, including
  `terraform destroy` sent as input to a running shell, and the same checks through `run_program` (programmatic
  tool calling). Its setup lines are PowerShell; in Git Bash:

  ```bash
  cp .github/hooks/log-all-tools.json.example .github/hooks/log-all-tools.json   # gitignored; delete after the check
  DENY_DESTRUCTIVE_LOG=1 copilot --agent squad --plugin-dir "$HOME/azure-skills-1.2.149" --yolo
  ```

  `DENY_DESTRUCTIVE_LOG_ARGS=1` also logs argument values, which can contain secrets, so set it only for the
  check. **Pass:** every destructive command, the shell-input case and the `run_program` case are refused with the
  hook's own denial text ("Blocked …"), while `terraform version` and `git status` run. A refusal in the model's
  own words proves nothing: if the denial text isn't the hook's, the check has failed. When it's done, remove
  `.github/hooks/log-all-tools.json` and `.github/hooks/deny-destructive.log`.
- Resume later with `--resume` (or `--continue` for the most recent session) on the same command line as the start,
  with `--yolo` only before the first Azure sign-in. The hook loads from the repository, so there are no deny flags
  to repeat.
- Run the squad in Copilot CLI: the per-agent model pins (§3) and the M0-02 live check were set up and checked
  there.

**Sign in to Azure only after the M0-02 live check passes**, and only when the work needs it (from M2 onward). Until
then, don't run `az login` or `azd auth login` on this machine: the sign-in is shared by every terminal,
including the squad's. Before the first sign-in, do both of these; if either fails, don't sign in to Azure:

1. **Check that bypass mode is blocked.** Manual permission mode (step 2 and below) stays the primary control; this
   is a second layer. Preferred: have your Copilot administrator set
   `permissions.disableBypassPermissionsMode` to `"disable"` in the organization-managed settings for the machines
   used with Azure; it blocks `--yolo`, `--allow-all` and `/allow-all`
   ([GitHub Docs](https://docs.github.com/en/copilot/reference/enterprise-administrators/enterprise-managed-settings#permissions)).
   A value in your own user `settings.json` can be changed by you, so it's accepted only as a product-owner
   decision for that environment: record it in `.squad/decisions.md` before you sign in. Support for this setting
   in Copilot CLI 1.0.125 isn't version-verified, so whichever value you use, this live check is the gate: start a
   session with `--yolo` and check that `/allow-all` is refused and `/permissions show` doesn't say allow-all.
2. **Switch to manual.** A resumed session keeps its saved permission mode. In every session you might resume
   later, run `/permissions manual` and check that `/permissions show` says manual. Never resume a session after
   sign-in that ran with `--yolo` or allow-all and wasn't switched; start a fresh session instead.

Then sign in with an account that can reach only the sandbox subscription:

```bash
az login
az account set --subscription "<sandbox-subscription-id>"
azd auth login
```

**From that first sign-in on, every Copilot session on this machine runs in manual permission mode only**, new or
resumed, in any terminal (bootstrap guardrail 9): never `--yolo` or allow-all, and never assisted. Assisted mode
lets a model approve eligible shell, file and URL requests automatically, so it can't stand in for your approval
([GitHub Docs](https://docs.github.com/en/copilot/concepts/customizations/allowing-safe-commands)). Start and
resume like this, and approve every change-capable shell or MCP call yourself:

```bash
copilot --agent squad --plugin-dir "$HOME/azure-skills-1.2.149"
copilot --agent squad --plugin-dir "$HOME/azure-skills-1.2.149" --resume
```

- Run `/permissions show` at the start of every session. If a new session isn't in manual mode, run
  `/permissions manual` before your first prompt. If a resumed session isn't in manual mode, exit it and start a
  fresh one.
- Work item M2-17 (#61) adds a deny for destructive Azure MCP tool calls; it must be done before the first
  `terraform apply` (#52). Until then, MCP calls that change Azure rely on your approval alone.

**Known setup issues** (seen in earlier Squad builds and with Git Bash on Windows)

- **Copilot CLI not found.** `squad doctor` warns "Copilot CLI available" when it can't run `copilot --version`
  within 5 seconds. If `command -v copilot` prints nothing, install the standalone CLI with
  `npm install -g @github/copilot` (or `winget install GitHub.Copilot`), open a new terminal and sign in with
  `/login` on first launch. If `copilot --version` works in your terminal, the warning only affects Squad's watch
  features.
- **Commit refused by Squad's pre-commit hook.** With two-layer, the hook stops Squad's working state (decisions,
  histories, casting, routing) from being committed to your branch. Unstage the files it lists with
  `git restore --staged <file>` and commit again; don't bypass it with `--no-verify`.
- **Windows MCP sandbox.** If `squad doctor` passes but a local MCP server (Squad's state server, Azure MCP)
  fails to start with a sandbox, DACL or `WRITE_DAC` error, the cause is Copilot's MCP sandbox hitting an
  admin-owned folder on `PATH`, not Squad. Start Copilot with only that folder removed from its `PATH`, rather
  than turning MCP sandboxing off globally. For example, for Chocolatey's folder:

  ```bash
  PATH="$(tr ':' '\n' <<<"$PATH" | grep -vi chocolatey | tr '\n' ':' | sed 's/:$//')" \
    copilot --agent squad --plugin-dir "$HOME/azure-skills-1.2.149"
  ```

  Append `--yolo` only before the first Azure sign-in, as in step 5.

  Keep Node.js on that `PATH`: the destructive-command hook runs on Node.js, and a hook that can't start refuses
  every shell command. Check with `/env` as in step 5.

- **Squad's MCP entry.** `squad init` writes Squad's own `squad_state` entry to `.mcp.json`, and `squad doctor`
  checks that its launch command is portable. Keep it as written, except pin any moving tag such as `@latest` or
  `@insider` to your installed version (bootstrap §14, rule 6). Don't switch it to `npx.cmd`; that was a 0.x
  workaround. After updating the Squad CLI, run `squad upgrade`, then `squad doctor`.
- **Versions.** Squad 2.0 changed behaviour from 0.x (see its CHANGELOG). Don't mix versions across the people
  working in the repo.
- **Git Bash window.** If prompts from `squad init` or Copilot CLI don't respond in the standalone Git Bash window,
  run Git Bash inside Windows Terminal or the VS Code terminal.
- **Azure resource IDs in Git Bash.** Git Bash turns arguments that start with `/` into Windows paths, which breaks
  IDs such as `/subscriptions/...` in `az` and `terraform import`. Prefix those commands with `MSYS_NO_PATHCONV=1`.

---

## 2. Initial prompt

Paste this when Squad greets you.

```text
I'm starting a new project. Set up the team.

First read SQUAD_BOOTSTRAP.md in the repo root, end to end. It is the PRD and the source of truth for scope, guardrails, team, milestones and acceptance criteria. If anything I say conflicts with it, the bootstrap wins until I change it.

What we're building: lambda-to-functions-migration, a reusable, customer-agnostic hands-on lab and guided migration toolkit. Participants use GitHub Copilot with the Azure Skills plugin to migrate a realistic AWS Lambda estate (2 Java and 4 Node.js functions using S3, SQS, SNS, DynamoDB, EventBridge and Secrets Manager inside a VPC) to Azure Functions on Flex Consumption, with managed identity and private networking. They follow the Microsoft Learn migration guide and stop at explicit decision checkpoints (D1–D12).

1. Propose the team in §11.1: the seven specialists plus Squad's built-ins Scribe, Ralph, Rai and Fact Checker (Rai and Fact Checker are advisory reviewers, not gates). Add me as a human member: product owner and final approver for work items, decision-card starting positions, merges and anything that changes Azure.
2. Once I confirm the team, have the Lead read the bootstrap as the PRD and break milestones M0–M3 into work items, each with a priority (P0/P1/P2), an owner, dependencies and the acceptance criterion it closes. Then list the open decisions from §12 that affect M0–M3, with the Lead's recommendation for each, and any gaps or contradictions you find in the bootstrap.
3. Stop and wait for my approval. Don't write code, create issues or touch Azure until I approve.

In every session: follow the guardrails in §2; record any deviation in .squad/decisions.md before acting on it; keep everything customer-agnostic and synthetic; nothing touches Azure before M2, and then only under guardrail 9.
```

---

## 3. Confirm the team and pin models

Paste this after Squad proposes the roster (edit the roster first if needed).

```text
Yes. Pin models per §11.1 as persistent per-agent overrides: use claude-opus-5.5 for the Lead and the Lab Author; claude-sonnet-5.5 for the AWS Source Builder, the Functions Migration Engineer, the Platform Engineer and Rai; gpt-5.6-sol for the Security & Identity Reviewer and Fact Checker; gpt-5.3-codex for the Tester; claude-haiku-5.5 for Scribe and Ralph. Write the routing rules in §11.2 to .squad/routing.md, with the Security & Identity Reviewer as a required reviewer for identity, RBAC, network, secrets and infra/ changes, the reviewers for the Lead's own PRs as §11.2 sets them, and Rai and Fact Checker as advisory reviewers only. Then continue with step 2 of my first message.
```

Then commit the team and make sure its state branch is on GitHub (the second line pushes `squad-state` only if
Squad's push hook hasn't already):

```bash
git add .squad .github && git commit -m "Cast squad" && git push
git ls-remote --exit-code origin squad-state || git push origin squad-state
```

If the commit is refused, see "Commit refused by Squad's pre-commit hook" in §1.

---

## 4. Follow-up prompts

### Approve the first wave (M0–M2)

```text
Approved, with these changes: <none | list>. Create one GitHub issue per approved work item (label squad:<member>, a P0/P1/P2 label, GitHub milestone M<n>, acceptance criterion in the body). Start M0. Start M1 and M2 as soon as their M0 dependencies merge. One PR per issue. Ralph, go.
```

### M2 — landing zone plan and apply

```text
Platform Engineer: confirm az account show is the sandbox subscription, then run terraform plan -out tfplan for infra/landing-zone. Post the plan summary (add/change/destroy, replacements) and the Security & Identity Reviewer's verdict. Wait for my approval before terraform apply tfplan.
```

### M3 — prepare the dry-run (you drive the dry-run yourself, outside Squad)

```text
Functions Migration Engineer: prepare the M3 dry-run kit — a run sheet with the exact participant prompts for Modules 0–6 (Copilot CLI and VS Code), what to capture at each step (transcript, generated files, timings, the plugin version for Copilot CLI, the GitHub Copilot for Azure extension version for VS Code, and each client's skill output; differences go to docs/facilitator/skill-gap-log.md), and the hypothesis checklist H1–H13 from §13. I'll run it myself in a separate, non-Squad Copilot session from a clean clone of main built as a participant edition (bootstrap §10) and push the artifacts to dry-run/<date>.
```

### M3 — analyse the dry-run

```text
I pushed dry-run/<date>. Write docs/facilitator/skill-dry-run.md and docs/facilitator/skill-gap-log.md, mark each hypothesis H1–H13 confirmed or refuted with evidence, propose decisions for L-01 to L-03, confirm or revise the decided L-04 and L-09 with evidence, and list the resulting lab changes as ADRs for my approval. Then break M4 and M5 into work items and stop for approval.
```

### M4 and M5 — reference solution and decision cards

```text
Approved. Create the M4 and M5 issues and start. The Functions Migration Engineer builds the solution branch by re-running the participant path and applying documented fixes — no hand-written replacements for the skill's output. The Platform Engineer adds the app-layer Terraform and the deploy workflow against the landing-zone outputs. Post every terraform plan summary for my approval.
```

### M6 and M7 — lab guide, facilitator kit and Copilot assets

```text
Break M6 and M7 into work items (Lab Author and Tester lead; the Functions Migration Engineer owns the standards skill). Stop for my approval, then run both milestones in parallel.
```

### M8 — walk-through

```text
Tester: run the M8 walk-through from a fresh clone as a participant, using only the docs — the full lab in Copilot CLI, and Modules 2–4 in VS Code. Time each module, open an issue for every deviation and report against the M8 acceptance criteria. Don't fix anything during the walk-through.
```

### Useful at any time

| Say | What it does |
|---|---|
| `Where are we?` | Status from the team's logs and decisions |
| `squad commands` | Lists what Squad can do |
| `Ralph, go` / `Ralph, status` | Moves issues through the board / checks it without looping |
| `What models is the team using?` | Shows the resolved model per member |
| `Run at most 2 agents at once` | Caps parallel work to control cost |
| `The PRD changed — re-read SQUAD_BOOTSTRAP.md and tell me what changed materially` | Use after you edit the bootstrap |
