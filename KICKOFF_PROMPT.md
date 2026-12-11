# KICKOFF_PROMPT.md — AWS Lambda to Azure Functions Migration Lab

How to start the squad for `lambda-to-functions-migration`, the initial prompt and the follow-up prompts for
each milestone. `SQUAD_BOOTSTRAP.md` is the source of truth; these prompts only point the squad at it.

---

## 1. One-time setup

**Prerequisites:** Git, GitHub CLI, Node.js 22.5 or later (for the Squad CLI), GitHub Copilot CLI with your
organization's Copilot CLI policy enabled, Azure CLI, Azure Developer CLI and Terraform. For local runs later:
Java 21 + Maven and Azure Functions Core Tools.

**1. Create the repo and add the kit files** (PowerShell shown)

```powershell
gh auth login; gh auth status
# Windows: cd to a short local folder such as C:\src first, not a OneDrive-synced one;
# the clone location counts toward Windows' 260-character path limit.
git config --global core.longpaths true   # lets Git for Windows handle paths over 260 characters
gh repo create lambda-to-functions-migration --private --clone --description "AWS Lambda to Azure Functions Migration Lab"
cd lambda-to-functions-migration
gh repo edit --add-topic aws-lambda --add-topic azure-functions
# copy SQUAD_BOOTSTRAP.md and KICKOFF_PROMPT.md into this folder, then:
git add SQUAD_BOOTSTRAP.md KICKOFF_PROMPT.md
git commit -m "Add Squad bootstrap and kickoff prompts"
git push -u origin HEAD
```

**2. Install and initialize Squad.** 2.x is the current stable line; pin the version you validate and use the
same version everywhere.

```powershell
npm install -g @bradygaster/squad-cli@<pinned-version>
squad --version
squad init        # run it inside the repo folder, never in your home folder
squad doctor      # every check should pass before you start
git add .; git commit -m "Initialize Squad"; git push
```

**3. Install the Azure Skills plugin in Copilot CLI** (the squad and the M3 dry-run both use it; these are the
Learn guide's steps):

```text
copilot
/plugin marketplace add microsoft/azure-skills
/plugin install azure@azure-skills
/mcp reload
/mcp status
/exit
```

**4. Add Microsoft Learn MCP** for the docs-before-code rule. Create `.mcp.json` in the repo root (the squad
extends it in M0):

```json
{
  "mcpServers": {
    "mslearn": { "type": "http", "url": "https://learn.microsoft.com/api/mcp", "tools": ["*"] }
  }
}
```

**5. Start the session** with the destructive commands blocked. Signing in to Azure is only needed from M2
onward.

```powershell
az login
az account set --subscription "<sandbox-subscription-id>"
azd auth login
copilot --agent squad `
  --deny-tool='shell(terraform destroy)' --deny-tool='shell(az group delete)'
```

- Confirm folder trust when asked; workspace MCP servers load only in trusted folders.
- Type `/model` and choose **Claude Opus 5.5** for this kickoff (planning) session.
- Approve Azure-changing commands at the prompt. Deny rules win over every allow rule, including `--yolo`; avoid
  `--yolo` in a terminal signed in to Azure.
- Test once: ask an agent to run `terraform destroy -help`. It must be refused.
- Resume later with `copilot --agent squad --resume` plus the same flags (flags aren't saved with the session).
- Run the squad in Copilot CLI: per-agent models and the deny rules above are CLI features.

**Known setup issues** (seen in earlier Squad builds)

- **Windows MCP sandbox.** If `squad doctor` passes but a local MCP server (Squad's state server, Azure MCP)
  fails to start with a sandbox, DACL or `WRITE_DAC` error, the cause is Copilot's MCP sandbox hitting an
  admin-owned folder on `PATH`, not Squad. Launch Copilot from a small script that removes only that folder from
  the child process's `PATH`, rather than turning MCP sandboxing off globally.
- **Version drift.** Pin any Squad MCP entry in `.mcp.json` to your installed Squad version (no `insider` or
  `latest` tags) and use `npx.cmd` on Windows. A mismatch between the CLI and the MCP entry makes the state
  server flaky.
- **Breaking changes.** Squad 2.0 changed behaviour from 0.x (see its CHANGELOG). Don't mix versions across the
  people working in the repo.

---

## 2. Initial prompt

Paste this when Squad greets you.

```text
I'm starting a new project. Set up the team.

First read SQUAD_BOOTSTRAP.md in the repo root, end to end. It is the PRD and the source of truth for scope, guardrails, team, milestones and acceptance criteria. If anything I say conflicts with it, the bootstrap wins until I change it.

What we're building: lambda-to-functions-migration, a reusable, customer-agnostic hands-on lab and guided migration toolkit. Participants use GitHub Copilot with the Azure Skills plugin to migrate a realistic AWS Lambda estate (2 Java and 4 Node.js functions using S3, SQS, SNS, DynamoDB, EventBridge and Secrets Manager inside a VPC) to Azure Functions on Flex Consumption, with managed identity and private networking. They follow the Microsoft Learn migration guide and stop at explicit decision checkpoints (D1–D12).

1. Propose the team in §11.1: seven specialists plus Scribe and Ralph. Add me as a human member: product owner and final approver for work items, decision-card starting positions, merges and anything that changes Azure.
2. Once I confirm the team, have the Lead read the bootstrap as the PRD and break milestones M0–M3 into work items, each with a priority (P0/P1/P2), an owner, dependencies and the acceptance criterion it closes. Then list the open decisions from §12 that affect M0–M3, with the Lead's recommendation for each, and any gaps or contradictions you find in the bootstrap.
3. Stop and wait for my approval. Don't write code, create issues or touch Azure until I approve.

In every session: follow the guardrails in §2; record any deviation in .squad/decisions.md before acting on it; keep everything customer-agnostic and synthetic; nothing touches Azure before M2, and then only under guardrail 9.
```

---

## 3. Confirm the team and pin models

Paste this after Squad proposes the roster (edit the roster first if needed).

```text
Yes. Pin models per §11.1 as persistent per-agent overrides: use claude-opus-5.5 for the Lead and the Lab Author; claude-sonnet-5.5 for the AWS Source Builder, the Functions Migration Engineer and the Platform Engineer; gpt-5.6-sol for the Security & Identity Reviewer; gpt-5.3-codex for the Tester; claude-haiku-5.5 for Scribe. Write the routing rules in §11.2 to .squad/routing.md, with the Security & Identity Reviewer as a required reviewer for identity, RBAC, network, secrets and infra/ changes. Then continue with step 2 of my first message.
```

Then commit the team: `git add .squad .github; git commit -m "Cast squad"; git push`.

---

## 4. Follow-up prompts

**Approve the first wave (M0–M2)**

```text
Approved, with these changes: <none | list>. Create one GitHub issue per approved work item (label squad:<member>, a P0/P1/P2 label, GitHub milestone M<n>, acceptance criterion in the body). Start M0. Start M1 and M2 as soon as their M0 dependencies merge. One PR per issue. Ralph, go.
```

**M2 — landing zone plan and apply**

```text
Platform Engineer: confirm az account show is the sandbox subscription, then run terraform plan -out tfplan for infra/landing-zone. Post the plan summary (add/change/destroy, replacements) and the Security & Identity Reviewer's verdict. Wait for my approval before terraform apply tfplan.
```

**M3 — prepare the dry-run** (you drive the dry-run yourself, outside Squad)

```text
Functions Migration Engineer: prepare the M3 dry-run kit — a run sheet with the exact participant prompts for Modules 0–6 (Copilot CLI and VS Code), what to capture at each step (transcript, generated files, timings, plugin and skill versions), and the hypothesis checklist H1–H12 from §13. I'll run it myself in a separate, non-Squad Copilot session from a clean clone and push the artifacts to dry-run/<date>.
```

**M3 — analyse the dry-run**

```text
I pushed dry-run/<date>. Write docs/facilitator/skill-dry-run.md and docs/facilitator/skill-gap-log.md, mark each hypothesis H1–H12 confirmed or refuted with evidence, propose decisions for L-01 to L-04 and L-09, and list the resulting lab changes as ADRs for my approval. Then break M4 and M5 into work items and stop for approval.
```

**M4 and M5 — reference solution and decision cards**

```text
Approved. Create the M4 and M5 issues and start. The Functions Migration Engineer builds the solution branch by re-running the participant path and applying documented fixes — no hand-written replacements for the skill's output. The Platform Engineer adds the app-layer Terraform and the deploy workflow against the landing-zone outputs. Post every terraform plan summary for my approval.
```

**M6 and M7 — lab guide, facilitator kit and Copilot assets**

```text
Break M6 and M7 into work items (Lab Author and Tester lead; the Functions Migration Engineer owns the standards skill). Stop for my approval, then run both milestones in parallel.
```

**M8 — walk-through**

```text
Tester: run the M8 walk-through from a fresh clone as a participant, using only the docs — the full lab in Copilot CLI, and Modules 2–4 in VS Code. Time each module, open an issue for every deviation and report against the M8 acceptance criteria. Don't fix anything during the walk-through.
```

**Useful at any time**

| Say | What it does |
|---|---|
| `Where are we?` | Status from the team's logs and decisions |
| `squad commands` | Lists what Squad can do |
| `Ralph, go` / `Ralph, status` | Moves issues through the board / checks it without looping |
| `What models is the team using?` | Shows the resolved model per member |
| `Run at most 2 agents at once` | Caps parallel work to control cost |
| `The PRD changed — re-read SQUAD_BOOTSTRAP.md and tell me what changed materially` | Use after you edit the bootstrap |
