# SQUAD_BOOTSTRAP.md — AWS Lambda to Azure Functions Migration Lab

> **Read this file completely before proposing a plan.** It is the product requirements document (PRD) and
> the source of truth for scope, guardrails, team, milestones and acceptance criteria. Record any deviation
> in `.squad/decisions.md`, with a rationale, **before** acting on it. If a prompt conflicts with this file,
> this file wins until the human product owner changes it.

---

## 0. At a glance

| | |
|---|---|
| **Repository** | `lambda-to-functions-migration` |
| **Display title** | AWS Lambda to Azure Functions Migration Lab (README title and repo description). Repo topics: `aws-lambda`, `azure-functions` |
| **Product** | A reusable, customer-agnostic hands-on lab and guided migration toolkit |
| **Participants learn to** | Migrate AWS Lambda workloads (Node.js and Java; S3, SQS, SNS, DynamoDB, EventBridge, Secrets Manager; VPC-attached) to Azure Functions on the Flex Consumption plan, with managed identity and private networking |
| **Migration engine** | GitHub Copilot with the Azure Skills plugin: `azure-cloud-migrate` (assess, then migrate) → `azure-prepare` → `azure-validate` → `azure-deploy`, following the Microsoft Learn guide *Migrate AWS Lambda workloads to Azure Functions* |
| **What the lab adds around the engine** | A realistic source estate, decision checkpoints (D1–D12), a coach agent, a team standards skill, a private sandbox landing zone, parity tests, progress checks and a playbook for scaling to a 50+ function estate |
| **Format** | 30 min pre-work + three sessions (8 h 15 min) + an optional bring-your-own-Lambda session |
| **Data** | Synthetic only. Fictional company **Contoso**, workflow **Batch Exchange** (prefix `bx`) |

**Primary sources** (verify before relying on them; they change):

- Microsoft Learn — Migrate AWS Lambda workloads to Azure Functions:
  <https://learn.microsoft.com/en-us/azure/azure-functions/migration/migrate-aws-lambda-to-azure-functions>
- Azure Skills plugin: <https://github.com/microsoft/azure-skills> (`skills/azure-cloud-migrate`, `skills/azure-prepare`)
- Flex Consumption plan: <https://learn.microsoft.com/en-us/azure/azure-functions/flex-consumption-plan>
- Azure Functions networking options: <https://learn.microsoft.com/en-us/azure/azure-functions/functions-networking-options>
- Squad documentation: <https://github.github.com/squad/>

---

## 1. Mission

Take an application or platform team from *"we have dozens of Lambdas and must move them"* to *"we migrated a
representative slice into a private, keyless Azure Functions environment, we know which decisions we made and
why, and we have a repeatable, Copilot-driven way to migrate the rest."*

Outcomes:

1. **Skill-driven migration, not hand-porting.** Participants run the official Azure Skills workflow against the
   source estate. The lab wraps the skill with standards, decision checkpoints and validation; it never replaces
   the skill with custom migration scripts.
2. **Explicit, recorded decisions.** At every fork (hosting, grouping, messaging, events, data, identity,
   invocation, IaC and deployment, runtimes, network, observability) participants read a decision card, choose
   and record an architecture decision record (ADR). The coach agent challenges choices that break the target
   constraints.
3. **Enterprise-realistic conditions.** Private networking, managed identity, least-privilege RBAC, no secrets
   for Azure-to-Azure access, restricted package feeds, a platform-owned landing zone and delegated (not
   unlimited) role-assignment rights — the conditions under which real migrations stall.
4. **A path to the whole estate.** Inventory, complexity scoring, wave planning, "golden function" exemplars and
   Copilot cloud agent issue forms that turn one lab into a migration factory.

Lab principle (from the Learn guide): **migrate like-for-like first, optimize later.**

**The guided migration tool** is four parts working together:

| Part | What it does |
|---|---|
| `migration-coach` custom agent | Interactive guide in Copilot CLI and VS Code: where the participant is, what to run next, and the decision questions |
| `labcheck` CLI | Progress, next step, pending decisions and automated verification for each module |
| Decision cards + ADR kit | Options, trade-offs and the reference starting position for each decision |
| `functions-migration-standards` skill | The organization's rules that Copilot applies while migrating (identity, messaging, data, network, observability, tests) |

**Audience:** developers, platform engineers and security reviewers who own an estate of tens of Lambdas —
typically mostly Node.js with some Java, mostly simple, using S3, SQS, SNS and DynamoDB, VPC-attached, deployed
with Terraform and GitHub Actions, with a central platform team that owns the Azure landing zone.

---

## 2. Non-negotiables (guardrails)

1. **Customer-agnostic.** No customer, partner, project or people names; no internal system names, URLs, tenant
   or subscription IDs, ticket numbers or screenshots from a real environment — in code, docs, commits, issues,
   branch names, decisions or test data. The product owner keeps a private denylist in the `LAB_DENYLIST`
   GitHub Actions secret; `scripts/check-agnostic` runs in CI and fails on any denylist hit and on generic
   patterns (email addresses, GUIDs outside documented placeholders, `*.sharepoint.com`, internal host names).
   On this repository it skips `.squad/**` and Squad's own skills and templates; it scans the participant edition
   (§10) in full. The only allowlisted matches are the pattern definitions in this file and in the script,
   `example.com`, the all-zeros GUID, the Copilot noreply commit trailer, `Copilot-Session` UUID commit trailers
   and the copyright line in `LICENSE` (N-06). Built-in Azure role and policy definition IDs listed, with name and
   Microsoft Learn source, in `scripts/check-agnostic.allowlist.json` are also allowed (Q15).
   Never write a denylist term into the repo, not even in a test. Customer-specific work (Module 8, real
   inventories, real ADRs) happens in the customer's own fork or repository, never upstream.
2. **Public sources only.** Cite Microsoft Learn, GitHub Docs, AWS documentation and public repositories. No
   internal-only material.
3. **Synthetic data only.** A deterministic generator with a fixed seed. Obviously fake identifiers
   (`ACCT-000123`, `PARTNER-07`). No values that look like real personal, health or payment data (no SSN-,
   card- or medical-record-like patterns).
4. **The skill is the engine.** The participant path uses `azure-cloud-migrate` → `azure-prepare` →
   `azure-validate` → `azure-deploy`. Where the skill's output conflicts with a decision card or the standards
   skill, the lab teaches the fix as a visible step and logs it in `docs/facilitator/skill-gap-log.md`. Never
   pre-shape the source code so the skill looks better than it is.
5. **`aws/` is frozen after M1** (tag `aws-source-v1`). A change needs a maintainer ADR (`docs/architecture/adr/`,
   N-02), product-owner approval, a green characterization run and regenerated checkpoints.
6. **`main` contains no Azure Functions code.** The reference solution lives on the `solution` branch and the
   catch-up states on `checkpoint/module-<n>` branches; otherwise the skill's assessment would see the answer.
7. **Keyless and private target state.** Managed identity for every Azure-to-Azure call; storage
   `allowSharedKeyAccess = false`; local (key) auth disabled on Service Bus, Cosmos DB and Application Insights;
   Key Vault in RBAC mode (enforced on participant resource groups by a mandatory Deny policy, §6); no connection
   strings containing secrets, SAS tokens or function keys for service-to-service calls; public network access
   disabled on every data plane; function apps reachable
   inbound only through private endpoints. Service Bus public network access is Disabled; trusted-services bypass
   is enabled solely for Event Grid managed-identity delivery; all participant and app access uses private
   endpoints (§5.4). The only secret in the design is the external partner API key, held in Key Vault.
8. **Least privilege, documented.** Every role assignment in the reference is listed in
   `docs/architecture/rbac-matrix.md` (principal, role, scope, reason). Workload identities never get Owner,
   Contributor or subscription-scope data roles.
9. **Azure changes: sandbox only, Terraform only, human-gated.** Agents may run `terraform init`, `fmt`,
   `validate`, `plan`, `apply`, `tflint`, `checkov` and read-only `az` commands. Before any command that changes
   Azure or Entra ID:
   - confirm `az account show` returns the sandbox subscription named in `infra/landing-zone/terraform.tfvars`;
   - apply only a saved plan (`terraform plan -out tfplan`, then `terraform apply tfplan`) after posting the plan
     summary (add / change / destroy counts and any replacements) in the session;
   - **stop and ask the human** if the plan destroys or replaces anything, touches anything outside the lab
     resource groups, or changes names, SKUs or network posture.

   No ad hoc `az`, portal or MCP changes (no drift). **Human only:** `terraform destroy`, `az group delete` (and
   equivalents such as `azd down` and `Remove-AzResourceGroup`), deleting role assignments outside Terraform,
   creating Entra app registrations, tenant-wide settings and anything outside the sandbox subscription.

   **Enforcement (build time).** A repository `preToolUse` hook in `.github/hooks/` (N-01) checks every shell
   command an agent runs in Copilot CLI (`bash`, `powershell`) and every input sent to a running shell session
   (`write_bash`, `write_powershell`: tool names that the public hooks reference doesn't list, to be confirmed
   in the M0-02 live check). Inner shell calls made through `run_program` (programmatic tool calling, a preview
   feature that is off by default) are documented to re-fire the hook, and the live check confirms that too. It
   refuses:
   - `terraform destroy` and `tofu destroy`;
   - `-destroy` or `--destroy` on any `terraform` or `tofu` subcommand, including `plan -destroy`;
   - `terraform apply` or `tofu apply` without a saved plan file named `tfplan` or `*.tfplan`
     (`plan -out plan.out` followed by `apply plan.out` is refused);
   - any use of `TF_CLI_ARGS`, `TF_CLI_ARGS_plan` or `TF_CLI_ARGS_apply`, because Terraform appends them to the
     command line and they can inject `-destroy`;
   - `az group delete`, `azd down` and `Remove-AzResourceGroup`, including with global options before the
     subcommand, a path or `.exe`/`.cmd` suffix on the executable, and inside `bash -c`, `pwsh -c`, `cmd /c` or
     `Invoke-Expression` strings.

   It fails closed on input it can't trust: a payload it can't read is refused, as is an unparseable command
   (for example an unterminated quote) that mentions a blocked command, and a hook crash or non-zero exit
   refuses the call. Only a host timeout lets a call run (it fails open). It is a seatbelt, not a sandbox:
   - it runs only in a trusted folder, and the `disableAllHooks` setting (or listing it in `disabledHooks`)
     turns it off; only a policy-level hook can make it non-optional;
   - **any text that mentions a blocked command is refused**, not just a command that would run it, so a
     commit message or PR body that quotes one fails. Write them from a file (`git commit -F <file>`,
     `gh pr create --body-file <file>`, `gh pr comment --body-file <file>`);
   - it sees only the text passed to the shell tool. It doesn't see commands inside a script that text runs,
     variable indirection, encoded commands or a command split across two shell inputs, and it doesn't inspect
     MCP tool calls (Azure MCP included), file-edit tools or the portal. This guardrail and the permission rule
     below govern those; M2-17 (#61) adds a deny for destructive Azure MCP tool calls before the first
     `terraform apply`;
   - further patterns (for example `az resource delete`, `az rest --method delete`, Complete-mode deployments,
     deployment-stack `deleteAll` and the other bypass forms found in the #57 reviews) are P1, tracked in #20.

   Full behaviour and limits: `.github/hooks/README.md`.

   Copilot CLI's `--deny-tool` flag can't do this job: shell rules match a command plus only its first
   subcommand, and only for tools the CLI recognizes, so `shell(az group delete)` never matches, and
   `shell(terraform destroy)` did not stop `terraform destroy -help` in a test on Copilot CLI 1.0.126.

   Nobody signs in to Azure on the machine that runs the squad (the sign-in is shared by every terminal,
   including the squad's) until the product owner has completed the M0-02 live check in `.github/hooks/README.md`
   (KICKOFF_PROMPT.md §1, step 5). The check runs before #57 merges, from that PR's worktree. It passes only on
   the hook's own denial text ("Blocked …"), never on a refusal in the model's own words, and it covers shell
   input and `run_program`. The hook is build-time tooling and is removed from the participant edition (§10).

   **Permission mode.** `--yolo` (bypass permissions) is allowed only **before** the first Azure sign-in
   (`az login`, `azd auth login`) on the machine. Once signed in, every session, whether new or resumed and in any
   terminal, runs in **manual** permission mode only, never `--yolo` or allow-all and never assisted, and a human
   explicitly approves every change-capable shell or MCP call. The hook doesn't see MCP calls, scripts, encoded
   commands or file edits, so with prompts bypassed nothing else would stand between an agent and Azure. Assisted
   mode is excluded because its model automatically approves eligible shell, file and URL requests that it judges
   safe, so it can't give that fresh human approval
   ([GitHub Docs](https://docs.github.com/en/copilot/concepts/customizations/allowing-safe-commands)). A resumed
   session keeps its saved permission mode, so before the first sign-in every session that may be resumed later
   is switched with `/permissions manual` and checked with `/permissions show`; a session that ran with `--yolo`
   or allow-all and wasn't switched is never resumed after sign-in (start a fresh session instead). Manual
   permission mode remains the primary control. As a second layer, the organization-managed Copilot setting
   `permissions.disableBypassPermissionsMode = "disable"` is preferred on machines used with Azure; it blocks
   `--yolo`, `--allow-all` and `/allow-all`
   ([GitHub Docs](https://docs.github.com/en/copilot/reference/enterprise-administrators/enterprise-managed-settings#permissions)).
   A value in the user's own `settings.json`, which the user can change, is accepted only as a product-owner
   decision for that environment, recorded in `.squad/decisions.md` before sign-in. Either way, support for the
   setting in Copilot CLI 1.0.125 isn't version-verified, so a live check before the first sign-in is the gate
   (KICKOFF_PROMPT.md §1, step 5): if the check fails, nobody signs in to Azure on that machine. M2-17 (#61), the
   deny for destructive Azure MCP tool calls, must be done before the first `terraform apply` (#52).
10. **Docs before code.** Verify every SDK call, binding setting, Terraform resource, API version and runtime
    version with the Microsoft Learn MCP server or the Terraform registry before using it, and put the source
    URL in the PR. Anything verified more than 30 days before release is re-verified in M8.
11. **Pinned, recorded versions.** `docs/versions.md` records the participant toolchain, with the date verified:
    Copilot CLI, the Azure Skills plugin (and the `azure-cloud-migrate` and `azure-prepare` versions from their
    `SKILL.md` metadata), Azure CLI, Azure Developer CLI, Azure Functions Core Tools, Terraform and providers,
    Node.js, Java, Maven, the Functions extension bundle and every SDK. Build-time tools used only to build the
    lab (Squad and anything like it) are recorded the same way in `docs/build/versions-build.md`, which the
    participant edition excludes (N-10). Lockfiles are committed.
12. **Restricted package feeds are first-class.** No committed file forces installs to a public registry.
    Committed npm lockfiles name `registry.npmjs.org` only as a neutral reference, which npm's default
    `replace-registry-host=npmjs` redirects to the configured registry (issue #93). Registries, private feeds and
    credentials are set only in local, uncommitted config. Ship `.npmrc.example` (placeholder hosts only) and
    `maven-settings.example.xml`. Lab tooling (`labcheck`, the data generator, the inventory tool) uses
    Node.js built-ins only — no third-party packages.
13. **Both Copilot clients.** Every participant step works in Copilot CLI and in VS Code agent mode; where they
    differ, the lab shows both.
14. **Human approval gates.** The human product owner merges every PR, approves each decision card's starting
    position and approves anything that changes Azure.
15. **No secrets in the repo.** `.gitignore` covers Terraform state, `*.tfvars` (except `*.tfvars.example`),
    `local.settings.json` and `.env`. Enable secret scanning and push protection on the repository.

---

## 3. Repository layout and branches

```text
lambda-to-functions-migration/
├── README.md                          # what this is, who it is for, quick starts (participant, facilitator)
├── LICENSE                            # MIT (L-10)
├── SQUAD_BOOTSTRAP.md                 # this file (build time; excluded from the participant edition)
├── KICKOFF_PROMPT.md                  # squad prompts (build time; excluded from the participant edition)
├── aws/                               # the source estate — frozen after M1 (tag aws-source-v1)
│   ├── template.yaml                  # AWS SAM: six functions, buckets, queues, topic, tables, secret, schedule
│   ├── functions/<function-name>/     # one folder per Lambda (see §4.2)
│   ├── events/                        # sample events per function
│   ├── terraform/                     # equivalent definition (P1, built in M1; never deployed; L-09)
│   └── README.md                      # estate map (Mermaid), how to run the tests offline
├── data/                              # deterministic synthetic batch files + generator (Node.js built-ins)
├── tests/
│   ├── scenarios.md                   # scenario catalogue shared by AWS characterization and Azure parity tests
│   └── golden/                        # normalized expected effects per scenario (captured from the AWS code)
├── samples/estate-60/                 # generated 60-function sample estate for inventory and wave planning
├── docs/
│   ├── lab/                           # participant modules 0–8, prompt cookbook (CLI + VS Code), KQL pack
│   ├── decisions/cards/               # D1–D12 decision cards
│   ├── decisions/adr-template.md      # participants write their ADRs next to it (§7)
│   ├── facilitator/                   # guide, environment runbook, troubleshooting, cost, dry-run log,
│   │                                  #   skill-gap log, reference inventory (N-02)
│   ├── architecture/                  # AWS current state, Azure target, RBAC matrix, network diagram (Mermaid)
│   ├── architecture/adr/              # maintainer ADRs, NNNN-<slug>.md (N-02; not the participants' ADRs)
│   ├── build/                         # build-time notes, e.g. versions-build.md (N-10; excluded from the
│   │                                  #   participant edition)
│   ├── versions.md                    # participant toolchain only (guardrail 11)
│   └── customize.md                   # how an organization adapts the lab
├── infra/landing-zone/                # Terraform: facilitator-run private sandbox landing zone (§6)
├── tools/
│   ├── labcheck/                      # status / next / verify / decide (Node.js built-ins only)
│   ├── inventory/                     # estate inventory + complexity scoring (Node.js built-ins only)
│   └── e2e/                           # end-to-end smoke test against a deployed participant environment
├── scripts/                           # check-agnostic, build-participant-edition and helper scripts
├── .github/
│   ├── copilot-instructions.md        # participant-facing repository instructions (written after the M1 freeze)
│   ├── agents/migration-coach.agent.md
│   ├── skills/functions-migration-standards/   # SKILL.md + references/
│   ├── prompts/                       # reusable prompt files (VS Code)
│   ├── ISSUE_TEMPLATE/lambda-migration.yml
│   ├── hooks/                         # destructive-command guard for squad sessions (guardrail 9; build time;
│   │                                  #   excluded from the participant edition)
│   └── workflows/                     # CI for this repo (the reference deploy workflow lives on `solution`)
├── .devcontainer/devcontainer.json
├── .mcp.json                          # shared MCP servers (§14)
├── .npmrc.example
├── maven-settings.example.xml
├── .editorconfig                      # LF line endings for editors; CRLF only for *.cmd and *.bat
├── .gitattributes                     # LF line endings for Git; CRLF only for *.cmd and *.bat; binaries untouched
└── .gitignore
```

| Branch | Contents |
|---|---|
| `main` | Participant starting point: AWS estate, lab docs, Copilot assets, landing zone, tools. **No Azure Functions code.** |
| `solution` | Reference end state: the skill's `*-azure/` output after the lab's documented fixes, app-layer Terraform, deploy workflow, parity tests |
| `checkpoint/module-2` … `checkpoint/module-5` | Catch-up states cut from real skill runs (assessment, ADRs, migrated code, adapted IaC) |
| `dry-run/<yyyy-mm-dd>` | Raw M3 dry-run artifacts (never merged into `main`) |
| `squad/<issue>-<slug>` | Squad work branches (Squad's GitHub Issues convention) |
| `squad-state` | Squad's team state for the two-layer backend (decisions, agent histories, logs), alongside Squad's git notes under `refs/notes/squad*`. Squad's git hooks keep both in sync; never checked out, merged or edited by hand |

Only `main`, `solution` and the checkpoint branches go into the participant edition (§10); the other branches and
all git notes stay in this repo.

The skill writes all output to `<workspace-folder-name>-azure/` at the workspace root and never modifies the
source. That folder name depends on what participants call their clone, so the lab docs and `labcheck` find the
single `*-azure/` folder at the repo root instead of hard-coding it. With the default clone name the folder is
`lambda-to-functions-migration-azure/`, so migrated-code paths carry the repo name twice. On Windows, the clone
location matters more than the name for the 260-character path limit: a deep or OneDrive-synced parent folder
can use about as many characters as the repo and output folders combined. So the Module 0 pre-work tells Windows
participants to clone into a short local folder (for example `C:\src`), not a OneDrive-synced one, and to
enable Git long paths (`git config --global core.longpaths true`).

---

## 4. Source estate (AWS) — `aws/`

### 4.1 Workflow

Partners drop pipe-delimited batch files (header, detail and trailer records; detail record types `NEW`,
`CHANGE`, `CLOSE`). The pipeline splits, validates, stores, publishes status, releases, notifies the partner and
reconciles hourly.

```mermaid
flowchart LR
  P[Partner file drop] -->|PUT incoming/| L[(S3 bx-landing)]
  L -->|ObjectCreated| QI[[SQS bx-intake]]
  QI --> F1[bx-intake-splitter<br/>Java]
  F1 -->|part files| S[(S3 bx-staged)]
  F1 -->|batch item| TB[(DynamoDB bx-batches)]
  F1 -->|one message per part| QV[[SQS bx-validate]]
  QV --> F2[bx-record-validator<br/>Node.js CommonJS]
  F2 --> TR[(DynamoDB bx-records)]
  F2 -->|counters and final status| TB
  TB -->|Streams| F3[bx-status-publisher<br/>Node.js ESM]
  F3 --> SNS{{SNS bx-batch-status}}
  SNS -->|status = VALIDATED| QR[[SQS bx-release]]
  SNS -->|all statuses| QA[[SQS bx-audit]]
  QR --> F4[bx-release-router<br/>Node.js TypeScript]
  F4 --> RB[(S3 bx-releases)]
  F4 -->|async invoke| F5[bx-notify-sender<br/>Node.js ESM]
  F5 --> SM[(Secrets Manager)]
  F5 -->|NAT egress| API[Partner API]
  F5 --> TB
  EB[EventBridge Scheduler<br/>hourly] --> F6[bx-status-reconciler<br/>Java]
  F6 -->|GSI status-index| TB
  F6 -->|sync invoke| F5
```

### 4.2 Functions

| # | Function | Runtime (AWS) | Trigger | What it does | Complexity |
|---|---|---|---|---|---|
| 1 | `bx-intake-splitter` | Java 17, Maven, AWS SDK for Java 2.x | SQS `bx-intake` (S3 `ObjectCreated` notifications for `bx-landing/incoming/`) | Streams the file; validates header and trailer counts; creates the batch item idempotently (object key + version ID); writes one part file per record type to `bx-staged/<batchId>/`; sends one message per part to `bx-validate` | Simple |
| 2 | `bx-record-validator` | Node.js 20, CommonJS, AWS SDK v3 | SQS `bx-validate` (batch size 10, partial batch response, DLQ after 3 receives) | Validates records; `BatchWriteItem` to `bx-records` with unprocessed-item retry; increments batch counters; whichever invocation completes the last part sets `VALIDATED` or `REJECTED` with a conditional update | Simple |
| 3 | `bx-status-publisher` | Node.js 22, ESM, AWS SDK v3 | DynamoDB Streams on `bx-batches` (event filter: `MODIFY` and `REMOVE` only) | Skips records whose status didn't change; publishes `batch.status.changed` to SNS with a `status` message attribute; publishes `PURGED` when TTL removes a batch | Simple |
| 4 | `bx-release-router` | Node.js 22, TypeScript (esbuild), AWS SDK v3 | SQS `bx-release` (SNS subscription, filter `status = VALIDATED`, raw delivery off) | Unwraps the SNS envelope; writes a release manifest to `bx-releases/`; sets `RELEASED` with a version check; async-invokes `bx-notify-sender` | Simple+ |
| 5 | `bx-notify-sender` | Node.js 20, ESM, AWS SDK v3 | Async invoke from #4 (2 retries, on-failure destination `bx-notify-dlq`); sync invoke from #6 | Reads the partner API key from Secrets Manager (cached); POSTs to the partner API with a timeout, retry with jitter and an idempotency key; records the receipt and `NOTIFIED`; the sync path returns `{ receiptId }` | Medium |
| 6 | `bx-status-reconciler` | Java 17, Maven, AWS SDK for Java 2.x, Powertools | EventBridge Scheduler, `rate(1 hour)` | Pages through GSI `status-index`; recomputes counts from `bx-records`; corrects drift with version-checked updates; emits EMF metrics; sync-invokes `bx-notify-sender` for batches stuck longer than `STUCK_BATCH_HOURS` and stores the receipt | Complex |

**Batch status lifecycle:** `RECEIVED` → `VALIDATED` or `REJECTED` → `RELEASED` → `NOTIFIED`; `PURGED` when the
batch item expires (TTL).

The mix is deliberately harder than a typical estate (where roughly 90% of functions are simple) so that every
common pattern appears at least once. Module 7 works at estate-scale proportions.

### 4.3 Resources (SAM)

| Kind | Resources | Notes |
|---|---|---|
| S3 | `bx-landing` (versioned; notification on `incoming/` → `bx-intake`), `bx-staged`, `bx-releases` | |
| SQS | `bx-intake`, `bx-validate`, `bx-release`, `bx-audit` (DLQs where consumed); `bx-notify-dlq` (on-failure destination) | `bx-validate`: maxReceiveCount 3; visibility timeout at least 6× the function timeout |
| SNS | `bx-batch-status`; subscriptions `bx-release` (filter `status = VALIDATED`) and `bx-audit` (no filter); raw message delivery **off** | |
| DynamoDB | `bx-batches` (PK `batchId`; stream NEW_AND_OLD_IMAGES; TTL `expiresAt`; GSI `status-index` = `status` + `updatedAt`), `bx-records` (PK `batchId`, SK `recordId`) | |
| Secrets Manager | `bx/partner-api` | Placeholder value only |
| Scheduler | `rate(1 hour)` → `bx-status-reconciler` | |
| Invoke config | `bx-notify-sender`: MaximumRetryAttempts 2, OnFailure → `bx-notify-dlq` | |
| IAM | One least-privilege execution role per function (SAM policy templates or explicit statements) | Becomes the RBAC mapping in the assessment |
| Network | All functions VPC-attached through parameters (`VpcSubnetIds`, `VpcSecurityGroupIds`); S3/DynamoDB gateway endpoints and SQS/SNS/Secrets Manager/Lambda interface endpoints are platform-owned and documented in `aws/README.md`; partner egress through NAT | Mirrors the Azure target (VNet integration, private endpoints, NAT) |
| Observability | X-Ray active tracing (Globals); Powertools logging in the Node.js functions; Powertools logging + metrics (EMF) in `bx-status-reconciler` | |

### 4.4 Deliberate migration hazards

Each one must exist in the code, be covered by a characterization scenario and be called out in the
facilitator guide:

1. SNS envelope inside the SQS body (raw delivery off) — the router double-parses.
2. SQS partial batch response (`batchItemFailures`) and a DLQ after three receives.
3. DynamoDB Streams `REMOVE` events (TTL expiry) handled as `PURGED`.
4. Conditional writes: `attribute_not_exists` (idempotent create) and a `version` check (optimistic concurrency).
5. GSI query by status with pagination (`LastEvaluatedKey`).
6. Async invoke with retries and an on-failure destination.
7. Sync invoke (`RequestResponse`) whose result the caller stores.
8. Secrets Manager read with an in-memory cache.
9. Outbound call from a VPC through NAT to an allow-listed partner endpoint, with a timeout, retry with jitter
   and an idempotency key.
10. Configuration through environment variables holding ARNs, queue URLs and table names.
11. Powertools structured logging, EMF metrics and X-Ray tracing.
12. Streaming a large object and writing several outputs.
13. Mixed module styles and runtimes (CommonJS, ESM, TypeScript; `nodejs20.x`, `nodejs22.x`, `java17`).

### 4.5 Characterization tests and golden outputs

- Node.js: the built-in test runner with mocked AWS SDK v3 clients and an HTTP stub for the partner API.
  Java: JUnit 5 and Mockito.
- Every scenario in `tests/scenarios.md` (happy path, malformed trailer, duplicate delivery, poison record,
  partner timeout, stuck batch, TTL purge, concurrent last-part completion) produces **normalized effects** —
  objects written, messages sent, events published, items written, HTTP calls, metrics — saved to
  `tests/golden/<scenario>.json` against a documented schema.
- The same scenarios and golden files drive the Azure parity tests (blob write ↔ S3 put, Service Bus send ↔
  SQS/SNS, Cosmos DB write ↔ DynamoDB write).
- No AWS account is needed. Optional: `sam validate --lint`, `sam local invoke`, LocalStack.

---

## 5. Azure target (reference solution, `solution` branch)

These are the **starting positions** the decision cards recommend. Participants may choose differently; the
reference implements these.

```mermaid
flowchart LR
  P[Partner file drop] --> L[(Blob landing)]
  L -->|BlobCreated| EG[Event Grid system topic]
  EG -->|managed-identity delivery| QI[[Service Bus queue intake]]
  QI --> F1[intake-splitter<br/>func-bx-java]
  F1 --> S[(Blob staged)]
  F1 --> CB[(Cosmos DB batches)]
  F1 --> QV[[Service Bus queue validate]]
  QV --> F2[record-validator<br/>func-bx-node]
  F2 --> CR[(Cosmos DB records)]
  F2 --> CB
  CB -->|change feed + leases| F3[status-publisher<br/>func-bx-node]
  F3 --> T{{Service Bus topic batch-status}}
  T -->|subscription release| F4[release-router<br/>func-bx-node]
  T -->|subscription audit| A[(audit)]
  F4 --> RB[(Blob releases)]
  F4 --> QN[[Service Bus queue notify]]
  QN --> F5[notify-sender<br/>func-bx-notify]
  F5 -.->|Key Vault reference| KV[(Key Vault)]
  F5 -->|NAT egress| API[Partner simulator]
  F5 --> CB
  TM[Timer trigger<br/>hourly] --> F6[status-reconciler<br/>func-bx-java]
  F6 --> CB
  F6 -->|alerts via notify queue| QN
```

### 5.1 Mapping

| AWS (lab estate) | Azure (reference starting position) | Card |
|---|---|---|
| Lambda, Node.js 20/22 (CommonJS, ESM, TypeScript) | Azure Functions on Flex Consumption, Node.js 24, v4 programming model | D1, D10 |
| Lambda, Java 17 | Flex Consumption, Java 21 (or newer per D10), annotation model with the Maven plugin | D1, D10 |
| Six Lambdas | Three function apps (§5.2) | D2 |
| S3 buckets | Data storage account with `landing`, `staged` and `releases` containers; a separate storage account for the Functions host and deployment packages | D5, D7 |
| S3 → SQS notification | Event Grid system topic (`BlobCreated`, subject filter on the `landing` container's `incoming/` prefix) → Service Bus queue `intake` with managed-identity delivery → Service Bus trigger | D5 |
| SQS + DLQ + partial batch response | Service Bus Premium queues, `maxDeliveryCount`, built-in dead-letter queue, per-message settlement | D3 |
| SNS + filtered SQS subscriptions | Service Bus topic `batch-status`; subscriptions `release` (filter on `status = 'VALIDATED'`) and `audit` | D4 |
| DynamoDB tables | Cosmos DB for NoSQL containers `batches` and `records` (partition key `/batchId`); local auth disabled; data-plane RBAC | D6 |
| DynamoDB Streams, including `REMOVE` | Cosmos DB trigger (change feed) with a pre-created `leases` container; deletes modelled as soft delete + TTL | D6 |
| GSI query + pagination | Cosmos DB query with a composite index on `status`, `updatedAt` and continuation tokens | D6 |
| Conditional writes | ETag optimistic concurrency and conditional create | D6 |
| EventBridge schedule | Timer trigger (six-field NCRONTAB) | — |
| Async invoke + on-failure destination | Service Bus queue `notify` + dead-letter queue | D8 |
| Sync invoke | Redesign to async (default) or HTTPS with an Entra token from the caller's managed identity (advanced) | D8 |
| Secrets Manager | Key Vault (RBAC); Key Vault reference resolved with the app's user-assigned identity | D7 |
| IAM execution role per function | User-assigned managed identity per app; least-privilege data-plane roles | D7 |
| VPC, endpoints, NAT | VNet integration, private endpoints + private DNS, NAT gateway | D11 |
| CloudWatch Logs, EMF, X-Ray, Powertools | Application Insights (Entra auth) + OpenTelemetry; optional OTLP export | D12 |
| SAM; GitHub Actions with AWS OIDC | Terraform (`azurerm`, `azapi`); GitHub Actions with Azure OIDC from an in-network runner | D9 |

### 5.2 Function apps (D2)

| App | Language | Functions | Why |
|---|---|---|---|
| `func-bx-java` | Java | intake-splitter, status-reconciler | All functions in one app share a language |
| `func-bx-node` | Node.js | record-validator, status-publisher, release-router | Same workflow and scale profile |
| `func-bx-notify` | Node.js | notify-sender | Different egress, secret access and partner rate limit: its own identity and maximum instance count (there is no per-function reserved concurrency) |

### 5.3 Identity (D7)

- One user-assigned managed identity per function app, created before the app, so role assignments exist before
  the first deployment and survive app re-creation. In the sandbox the landing zone creates them (§6) so that it
  can pre-assign the roles on shared entities.
- `AzureWebJobsStorage` and the Flex deployment storage use the app's identity; both storage accounts have shared
  key access disabled.
- Every trigger and binding connection is identity-based (`<CONNECTION>__fullyQualifiedNamespace` for Service
  Bus, `<CONNECTION>__accountEndpoint` for Cosmos DB, `<CONNECTION>__blobServiceUri` for Blob), with
  `__credential = managedidentity` and `__clientId = <identity client ID>`.
- SDK clients receive the client ID explicitly (`AZURE_CLIENT_ID` app setting → managed identity credential).
  Never rely on a system-assigned identity or on credential-chain guessing for a function app. The Event Grid
  system topic (below) is the one documented exception.
- Data-plane roles at the narrowest scope: Service Bus Data Receiver / Sender on the specific queue, topic or
  subscription; Storage Blob Data Reader / Contributor on the specific container; Storage Blob Data Owner on the
  app's host storage account (Learn's minimum for the `AzureWebJobsStorage` identity connection), plus Storage
  Table Data Contributor on the same account so the host can persist its diagnostic events
  ([Learn](https://learn.microsoft.com/azure/azure-functions/manage-connections?pivots=functions-auth-identity&tabs=host#define-connections));
  Cosmos DB's own data-plane roles (Cosmos DB Built-in Data Reader / Data Contributor, which are Cosmos DB SQL
  role definitions, not Azure RBAC roles) scoped to the database; Key Vault Secrets User on the vault or secret;
  Monitoring Metrics Publisher on Application Insights for Entra-authenticated telemetry. Verify exact role
  names on Learn.
- The Event Grid system topic delivers to Service Bus with its own **system-assigned** managed identity, which
  needs Azure Service Bus Data Sender on the participant's `intake` queue. The namespace has firewall and virtual
  network rules, and Learn states that with those rules Event Grid can deliver only with the system-assigned
  identity (and only with **Allow trusted Microsoft services to bypass this firewall** enabled); a user-assigned
  identity can't be used, whether that setting is enabled or not
  ([Learn](https://learn.microsoft.com/azure/event-grid/deliver-events-using-managed-identity#firewall-and-virtual-network-rules)).
  The principal exists only after the topic is created, so this is a **staged role assignment owned by the
  platform** (§6), not one of the pre-assigned roles of the user-assigned app identities.
- A separate deployment identity with a GitHub OIDC federated credential scoped to the deploy environment; it can
  deploy the three apps and nothing else.
- People have no standing data-plane access. Participant troubleshooting and read access (for example peeking a
  dead-letter queue, or reading Cosmos DB data with local auth disabled) is a separate, time-boxed grant that the
  facilitator controls (§6); participants can't grant it to themselves.
- The Entra tenant, not the subscription, is the identity boundary: a cross-subscription role assignment is
  created at the target scope by whoever owns that scope.
- Every app ships `role-requests.yaml` (principal, role, scope, justification): the production pattern when
  application teams cannot assign roles themselves.

### 5.4 Network (D11)

- Function apps: public network access disabled; inbound private endpoints; outbound virtual network integration
  on delegated subnets (verify the delegation and subnet sizing for Flex Consumption on Learn); all outbound
  traffic routed through the VNet.
- Storage (each sub-resource the Functions host needs — verify), Service Bus Premium, Cosmos DB and Key Vault:
  private endpoints, public network access disabled, private DNS zones linked to the VNet.
- Order for function-app storage: create the account with public network access Disabled in the initial request,
  and have its blob and other host sub-resource private endpoints, private DNS, role assignments and the app's VNet
  integration ready before the app starts or is deployed
  ([Learn](https://learn.microsoft.com/azure/azure-functions/configure-networking-how-to#restrict-your-storage-account-to-a-virtual-network)).
- Event Grid push delivery cannot reach a private endpoint, so blob events go Event Grid → Service Bus, delivered
  by the system topic's system-assigned identity (D5). Service Bus public network access is Disabled;
  trusted-services bypass is enabled solely for Event Grid managed-identity delivery; all participant and app
  access uses private endpoints. The Event Grid leg stays on the Microsoft backbone but doesn't traverse the
  private endpoint. The bypass setting is namespace-wide, so no other trusted Microsoft service is given a Service
  Bus data role
  ([Learn](https://learn.microsoft.com/azure/service-bus-messaging/private-link-service#trusted-microsoft-services)).
- A NAT gateway on the integration subnets gives a stable egress IP; the partner simulator allow-lists it.
- Application Insights: local auth disabled, Entra-authenticated ingestion. Azure Monitor Private Link Scope is
  documented as an option, together with its DNS blast radius.
- Deployment and testing need line of sight: deploy from a runner inside the VNet (self-hosted, or GitHub-hosted
  larger runners with Azure private networking); participants test from a jumpbox reached through Azure Bastion.

### 5.5 Observability (D12)

- One Application Insights resource per participant on a shared Log Analytics workspace;
  `APPLICATIONINSIGHTS_AUTHENTICATION_STRING` uses the app's identity client ID.
- OpenTelemetry enabled for the host and the workers (verify the current settings for Node.js and Java).
- `batchId` on every log, span and metric as the correlation key; document where trace context does and doesn't
  flow across the Event Grid and Service Bus hops.
- Metric parity with the EMF metrics (`RecordsValidated`, `RecordsRejected`, `DriftCorrected`, `NotificationsSent`).
- A KQL pack in `docs/lab/kql/`. Optional, vendor-neutral OTLP export to a third-party APM.

### 5.6 IaC and deployment (D9)

- Reference app layer in Terraform (`azurerm`, plus `azapi` where `azurerm` lacks a Flex Consumption setting —
  verify) that **consumes the landing zone's outputs** instead of creating its own network, DNS, namespace or
  account.
- Participant path: `azure-prepare` generates IaC (choose Terraform) and a deployment plan to approve; Module 5
  adapts the IaC to the existing landing zone and compares it with the reference.
- GitHub Actions deploy workflow with OIDC on an in-network runner, Flex Consumption deployment (verify the
  current action and settings), then the e2e smoke test.
- Event Grid subscriptions are created in IaC, never with ad hoc CLI commands.

---

## 6. Sandbox landing zone — `infra/landing-zone/` (facilitator-run)

Terraform the facilitator applies once per sandbox subscription, modelled on a landing zone owned by a platform
team.

**Shared** (`rg-bx-shared`): VNet with subnets for private endpoints, participant integration subnets, the
jumpbox, `AzureBastionSubnet` and an optional self-hosted runner; private DNS zones for every private endpoint
type used; NAT gateway with a public IP; Log Analytics workspace; Service Bus Premium namespace; Cosmos DB for
NoSQL account (local auth disabled, public access disabled); Azure Bastion and a Linux jumpbox with the lab
toolchain installed from configurable feeds; the **partner simulator** (hosted on Azure Container Apps or Azure
App Service in the VNet, not on Azure Functions, so no Functions code appears on `main`, guardrail 6 and N-05;
public HTTPS, allow-listed to the NAT egress IP, API-key protected, records notifications and exposes a query
endpoint for the e2e test); policy assignments that mimic enterprise guardrails (no public network access, no
shared key, local auth disabled): the three mandatory policies on participant resource groups (two for storage,
one for Key Vault) are always `deny` (below), and the rest follow `policy_mode = audit | deny`.

**Per participant** (from a `participants` list): resource group `rg-bx-<alias>`; integration subnet(s);
Service Bus entities in the shared namespace, prefixed with the alias (queues `intake`, `validate`, `notify`;
topic `batch-status` with subscriptions `release` and `audit`); Cosmos DB database `<alias>` in the shared
account, with `batches`, `records` and a pre-created `leases` container (partition key `/id`); three user-assigned
managed identities in `rg-bx-<alias>` (names per the naming ADR), one per function app (`func-bx-java`,
`func-bx-node`, `func-bx-notify`, §5.2). The Event Grid system topic isn't one of them: the app layer creates it,
and it delivers with its own system-assigned identity (§5.3, and the staged assignment below).

**Roles on the shared entities.** Participants have no role-assignment rights in `rg-bx-shared`, so the
landing zone assigns each participant's data-plane roles on that participant's own entities, using the
three identities above as principals:

| Identity | Azure Service Bus roles (Azure RBAC, at queue, topic or subscription scope) | Cosmos DB role (Cosmos DB data-plane RBAC, database `<alias>`) |
|---|---|---|
| `func-bx-java` | Data Receiver on `intake`; Data Sender on `validate` and `notify` | Cosmos DB Built-in Data Contributor |
| `func-bx-node` | Data Receiver on `validate` and on subscription `release`; Data Sender on topic `batch-status` and on `notify` | Cosmos DB Built-in Data Contributor |
| `func-bx-notify` | Data Receiver on `notify` | Cosmos DB Built-in Data Contributor |

(Role names are the Learn names, Azure Service Bus Data Sender and Azure Service Bus Data Receiver. The Cosmos DB
role is a Cosmos DB SQL role definition assigned through Cosmos DB's own role-assignment API, a separate system
from Azure RBAC; the identities get no Azure RBAC role on the account.) Because these are exactly the grants a
platform team makes for an application team in production, Module 5 treats them as the `role-requests.yaml`
pattern (§5.3): the landing zone plays the platform team. The identities live in the participant's resource
group, so a participant can delete one, which breaks only that participant's own sandbox; re-applying the landing
zone restores the identity, its roles and the principal IDs in the condition below.

**Staged role assignment for Event Grid delivery (platform-owned).** The system topic delivers with its own
system-assigned identity (§5.3), whose principal exists only after the app layer has created the topic, so the
landing zone can't pre-assign its role. A second, platform-run stage of the landing zone (run by the facilitator
under guardrail 9, after the topic exists) takes each participant's topic principal ID as an input and assigns
Azure Service Bus Data Sender on that participant's `intake` queue, and nothing else. Events aren't delivered
until it has run, and it runs again if the participant re-creates the topic, because the principal changes.
Participants can't make this assignment themselves (the condition below). The environment runbook covers the run
order. Work item M2-18 (#63) tracks this stage.

**Participant rights in `rg-bx-<alias>` only:** Contributor (acceptable only together with the three mandatory
Deny policies below), plus Role Based Access Control Administrator
(`f58310d9-a9f6-439a-9e8d-f62e7b41a168`) with an ABAC condition on both `Microsoft.Authorization/roleAssignments/write`
and `Microsoft.Authorization/roleAssignments/delete`
([Learn: delegate role assignment management with conditions](https://learn.microsoft.com/azure/role-based-access-control/delegate-role-assignments-portal),
[examples](https://learn.microsoft.com/azure/role-based-access-control/delegate-role-assignments-examples#example-constrain-roles-and-specific-groups)).
An assignment is allowed, or a removal is allowed, only when **both** hold: the role definition is one of the
six below, and the principal is one of the participant's three function-app identity principal IDs. The condition
tests `@Request[...]` for the write and `@Resource[...]` for the delete, with `ForAnyOfAnyValues:GuidEquals` on
`RoleDefinitionId` (exactly the six role definition IDs in the table) and on `PrincipalId`, as in Learn's example.
The landing zone builds it from the identities' principal IDs.

| Allowed role (built-in) | Role definition ID | Use |
|---|---|---|
| Storage Blob Data Owner | `b7e6dc6d-f1e8-4753-8033-0f276bb0955b` | App identity on its host storage account (`AzureWebJobsStorage`) |
| Storage Table Data Contributor | `0a9a7e1f-b9d0-4cc4-a60d-0319b160aaa3` | App identity on its host storage account (Functions host diagnostic events) |
| Storage Blob Data Contributor | `ba92f5b4-2d11-453d-a403-e96b0029c9fe` | App identity on its containers and the deployment storage |
| Storage Blob Data Reader | `2a2b9908-6ea1-4ae2-8e65-a410df84e7d1` | App identity on containers it only reads |
| Key Vault Secrets User | `4633458b-17de-408a-b874-0445c86b69e6` | App identity on the vault or secret |
| Monitoring Metrics Publisher | `3913510d-42f4-4e42-8a64-420c390055eb` | App identity on Application Insights |

No other role is assignable (no Owner, User Access Administrator, Contributor or Service Bus role), and no other
principal can receive these six: not the participant, another participant, a group or any other service
principal. Participants make those assignments themselves for their apps, for example the app layer's storage and
Key Vault roles. Only if the tenant blocks conditional role delegation does the fallback apply: the landing zone
pre-assigns those resource-group roles in Terraform as well. That fallback is separate from the shared-entity
roles above, which the landing zone always pre-assigns.

**Mandatory Deny policies on participant resource groups.** The landing zone assigns three built-in Azure Policy
definitions to every `rg-bx-<alias>` with the **Deny** effect, whatever `policy_mode` says
([Learn: built-in policy definitions for Storage](https://learn.microsoft.com/azure/storage/common/policy-reference),
[for Key Vault](https://learn.microsoft.com/azure/key-vault/policy-reference)):

| Built-in policy definition | Definition ID | Denies |
|---|---|---|
| Storage accounts should prevent shared key access | `8c6a50c6-9ffd-4ae7-986f-5fa6111f9a54` | A storage account created or updated with Shared Key access allowed |
| Storage accounts should disable public network access | `b2982f36-99f2-4db5-8eff-283140c09693` | A storage account created or updated with public network access not Disabled |
| Azure Key Vault should use RBAC permission model | `12d4fa5e-1f9f-4c21-97a9-b99b3c6611b5` | A key vault created or updated to use vault access policies instead of the Azure RBAC permission model |

The storage policies are needed because Contributor includes `Microsoft.Storage/storageAccounts/listkeys/action`
and can change `allowSharedKeyAccess`, so without a Deny a participant could re-enable Shared Key, read a key and
reach storage data without any of the six roles above
([Learn](https://learn.microsoft.com/azure/storage/common/authorization-resource-provider),
[Learn](https://learn.microsoft.com/azure/storage/common/shared-key-authorization-prevent)). The Key Vault policy
is needed because Contributor holds `Microsoft.KeyVault/vaults/write`, which can flip `enableRbacAuthorization` and
put the vault on access policies, outside the six-role allowlist
([Learn](https://learn.microsoft.com/azure/key-vault/general/rbac-guide#enable-azure-rbac-permissions-on-key-vault)).
Policy assignments and policy exemptions belong to the platform team: participants can't create exemptions or
change or remove the assignments (Contributor excludes `Microsoft.Authorization/*/Write` and
`Microsoft.Authorization/*/Delete`, and the RBAC Administrator grant covers role assignments only).

**Participant troubleshooting and read access (§5.3) is a separate grant**, not part of the participant's
role-assignment rights, and participants can't give it to themselves. The facilitator makes it, time-boxed, for
the session that needs it: for example Azure Service Bus Data Receiver on the participant's own entities (to peek
a dead-letter queue), Cosmos DB Built-in Data Reader on the participant's database and Storage Blob Data Reader on
the participant's containers. The Platform Engineer proposes the expiry mechanism in M2 and the Security &
Identity Reviewer approves it.

**Terraform state (N-04).** An `azurerm` backend in a separate bootstrap storage account that the landing-zone
Terraform doesn't manage: `use_azuread_auth = true`, shared key access disabled, versioning and soft delete on, and a
`CanNotDelete` lock. Storage Blob Data Contributor for the product owner and the deploy identity. The product
owner creates it once with a bootstrap script under guardrail 9. Local state is the documented fallback only.

**Outputs** (stable names, consumed by the docs, `labcheck` and the reference): VNet and subnet IDs, DNS zone
IDs, Service Bus namespace ID and FQDN, Cosmos DB account ID and endpoint, Log Analytics workspace ID, NAT
egress IP, partner simulator URL, jumpbox access instructions; per participant, the resource group name and the
resource ID, client ID and principal ID of each of the three app identities (the app layer attaches the identities
and sets the client-ID settings from them, §5.3; the principal IDs feed the role-assignment condition above).

**Done when:** `fmt`, `validate`, `tflint` and `checkov` are clean (or suppressions are justified); plan and
apply succeed in the sandbox under guardrail 9 with two test participants, and M2-17 (#61, the deny for
destructive Azure MCP tool calls) is done before that first apply; the staged Event Grid role assignment
(M2-18, #63) works for both test participants and a participant can't assign any role outside the allowed list or to any
other principal; a participant can't create or update a storage account in `rg-bx-<alias>` with Shared Key access
or public network access enabled, can't create or update a key vault there that uses access policies instead of
RBAC, and can't remove those policy assignments or exempt resources from them; the Security & Identity Reviewer
approves; `infra/landing-zone/README.md` covers prerequisites, quotas
(including the Flex Consumption regional memory quota for the cohort size, computed per scale group, summed over
the apps, as in L-08), cost drivers, onboarding a participant and human-only teardown.

---

## 7. Decision cards — `docs/decisions/cards/`

| Card | Question | Reference starting position | Module |
|---|---|---|---|
| D1 Hosting | Which plan and instance settings? | Flex Consumption; 2,048 MB instances; no always-ready instances in the lab; a maximum instance count to protect downstream services (5 per scale group in the lab, L-08; no per-function reserved concurrency) | 3 |
| D2 Grouping | How do functions map to apps? | One app per workflow per language; split out a function whose scale limit, identity or secret boundary, or egress differs (`func-bx-notify`) | 3 |
| D3 Queues | SQS → Storage queues or Service Bus? | Service Bus Premium (private endpoints, dead-lettering, sessions, duplicate detection); per-message settlement replaces the partial batch response | 3 |
| D4 Pub/sub | SNS → Event Grid or Service Bus topics? | Service Bus topic with filtered subscriptions; subscriptions replace the SNS → SQS fan-out queues | 3 |
| D5 Object events | How do S3-style notifications arrive? | Event Grid system topic → Service Bus queue (managed-identity delivery) → Service Bus trigger; not the Event Grid–source blob trigger, whose push delivery can't reach a private endpoint | 3 |
| D6 Data | How does DynamoDB map to Cosmos DB? | API for NoSQL; partition key `/batchId`; composite index for status queries; ETag concurrency; pre-created lease container; soft delete + TTL for deletes; data migration is out of lab scope | 3 |
| D7 Identity | Which identities and roles, and who assigns them? | §5.3 | 3 |
| D8 Invocation | What replaces Lambda `Invoke`? | Async → Service Bus queue; sync → redesign to async where possible, otherwise HTTPS behind a private endpoint with an Entra token from the caller's managed identity (advanced) | 3 |
| D9 IaC and deployment | Skill-generated IaC or platform modules? How does a deployment reach a private app? | Skill-generated Terraform adapted to the landing zone for the sandbox; platform modules for production; OIDC deployment from an in-network runner | 5 |
| D10 Runtimes and SDKs | Which versions? Bindings or SDK? | Node.js 24; Java 21 unless a newer LTS is GA on Flex Consumption and approved by the organization; bindings first, SDK where a binding can't express the behaviour (ETag, streaming, batching) | 4 |
| D11 Network | How do inbound, outbound, triggers, DNS and egress work privately? | §5.4 | 5 |
| D12 Observability | How do we reach parity with CloudWatch, EMF and X-Ray? | §5.5 | 6 |

**Card template** (no more than two pages each, with a verified-on date at the top):

1. The question, and why it matters in migrations
2. Where it shows up in the lab estate (functions, files)
3. Options — table: option, when it fits, trade-offs, private-network fit, cost notes
4. Starting position and rationale (matches the `solution` branch)
5. When to choose differently
6. What the Azure Skill does by default (M3 dry-run evidence, with the plugin version)
7. Verified gotchas, each with a Learn link
8. How to verify (`labcheck verify` checks and manual checks)
9. ADR prompts — the questions a participant answers in `docs/decisions/adr-<nn>-<slug>.md`

---

## 8. Lab experience — `docs/lab/`

### 8.1 Modules

| # | Module | Minutes | Participants… | Azure Skills step | Cards | `labcheck verify` gate |
|---|---|---|---|---|---|---|
| 0 | Pre-work | 30 | Install and check tools; clone the repo into a short local folder (on Windows, not a OneDrive-synced one, with Git long paths on); sign in to GitHub, Azure CLI and Azure Developer CLI; install the Azure Skills plugin and confirm the Azure MCP server is running; run the AWS characterization tests | Plugin install | — | Toolchain versions; plugin and MCP present; AWS tests green |
| 1 | Discover | 45 | Tour the estate with the coach; build the inventory and apply the complexity rubric | — | — | Inventory complete; every function scored |
| 2 | Assess | 45 | Run the assessment; review all 13 report sections against a checklist; log open questions | `azure-cloud-migrate` (assess) | — | Report present with 13 sections; open questions logged |
| 3 | Decide | 75 | Work D1–D8 with the coach; write the ADRs | — | D1–D8 | Eight ADRs complete |
| 4 | Migrate code | 150 | Migrate the Node.js functions, then the Java ones; apply the standards skill; run the parity tests locally | `azure-cloud-migrate` (migrate) | D10 | Parity tests pass; identity and configuration standards met |
| 5 | Infrastructure and deploy | 75 | Generate IaC and approve the deployment plan; adapt the IaC to the landing zone; validate; deploy from the in-network runner or jumpbox; produce role requests | `azure-prepare`, `azure-validate`, `azure-deploy` | D9, D11 | Resources keyless and private; apps running |
| 6 | Validate | 60 | Run the e2e smoke test; trace a batch in Application Insights; run failure drills (poison message → dead-letter, missing role → 403, DNS misconfiguration) | `azure-diagnostics` (optional) | D12 | E2E passed; drills recorded |
| 7 | Scale to the estate | 45 | Inventory the 60-function sample estate; pick archetypes and golden functions; draft waves; open one issue and let Copilot cloud agent migrate a simple function (the facilitator pre-runs one as a fallback) | — | — | Wave plan present; one agent PR with green parity tests |
| 8 | Bring your own Lambda (optional) | 120–180 | One simple and one medium function from their own estate, in their own environment | All | As needed | — |

### 8.2 Sessions

| Session | Modules | Duration |
|---|---|---|
| Pre-work | 0 | 30 min |
| 1 | 1–3 | 2 h 45 min |
| 2 | 4 | 2 h 30 min |
| 3 | 5–7 | 3 h |
| Optional | 8 | 2–3 h |

### 8.3 Participant workflow

- Clone the repository, or create one from the template with **Include all branches** selected so `solution`
  and the checkpoints come too. Branch `work/<alias>` and commit at the end of every module.
- Behind schedule? `git switch -c work/<alias>-catchup checkpoint/module-<n>`.
- Every module page has: goal, time box, prerequisites, numbered steps with the exact prompt for Copilot CLI and
  for VS Code, the decision checkpoint (card links), the expected result, a `labcheck verify <n>` gate and an
  "If it goes wrong" section.

### 8.4 `labcheck`

`node tools/labcheck status` (module progress, pending decisions), `next` (the next step and the prompt to run),
`verify <module>` (pass or fail with reasons) and `decide <card>` (P1: walks a card and writes the ADR
skeleton). Example checks: the assessment report exists with all 13 sections; ADRs D1–D8 are complete; no app
setting contains `AccountKey=`, `SharedAccessKey=` or a SAS token; `AZURE_CLIENT_ID` and `__clientId` are set for
every identity-based connection; shared key access and public network access are disabled; the e2e smoke test
passed. Human-readable output by default; `--json` for a facilitator roll-up.

---

## 9. Participant Copilot assets

| Asset | Requirements |
|---|---|
| `.github/copilot-instructions.md` | Lab context and rules: synthetic data only; `aws/` is a frozen reference (lab maintainers change it only through an ADR); decide before you migrate (link the cards); identity, network and observability standards in brief; where outputs go |
| `.github/agents/migration-coach.agent.md` | Finds the participant's module with `labcheck status`; explains the next step and the exact prompt; at decision points asks the card's questions one at a time, pushes back on choices that break guardrail 7, then drafts the ADR for the participant to edit; cites Learn; never runs Azure-changing commands and never edits `aws/` |
| `.github/skills/functions-migration-standards/` | `SKILL.md` + references: identity-based connection settings per binding (Node.js and Java); Service Bus settlement and dead-lettering; Cosmos DB leases, ETag and soft delete; Event Grid → Service Bus ingestion; OpenTelemetry and `batchId`; networking; parity testing; how to promote the first migrated function of each archetype to a **golden function** exemplar. Organization-specific values are marked `ORG-CUSTOMIZE` |
| `.github/prompts/*.prompt.md` + `docs/lab/prompts.md` | Assess the estate, work a decision card, migrate one function, adapt IaC to the landing zone, generate role requests, validate parity, triage a failure — VS Code prompt files with Copilot CLI equivalents |
| `.github/ISSUE_TEMPLATE/lambda-migration.yml` | One issue per Lambda for Copilot cloud agent: function, runtime, triggers, services, complexity, archetype, golden function to follow, ADR links, acceptance criteria (parity tests, `labcheck` standards), out of scope |
| `docs/lab/scale-playbook.md` | Inventory → archetypes → golden functions → waves → issues → cloud agent PRs → review checklist → pipeline deployment. States that the cloud agent runs on GitHub Actions without access to private Azure resources and needs package-registry access; deployment stays in the pipeline |
| `tools/inventory/` + `samples/estate-60/` | Scans SAM, CloudFormation or Terraform (and an optional `aws lambda list-functions` export) plus code; outputs the inventory, archetype and complexity score (rubric in `docs/lab/complexity-rubric.md`) and a draft wave plan. The generated sample estate defaults to 60 functions, about 90% Node.js and 90% simple, and is configurable |

---

## 10. Milestones and acceptance criteria

Order: **M0 → (M1 ∥ M2) → M3 → (M4 ∥ M5 draft) → (M6 ∥ M7) → M8**

| # | Milestone | Owners | Done when |
|---|---|---|---|
| M0 | Scaffold, standards and CI | Lead, Tester, Platform Engineer, AWS Source Builder (`data/` and the test stubs, N-03) | Layout per §3; README skeleton; destructive-command hook in `.github/hooks/` with tests, checked by the product owner in a live session (guardrail 9); CI green (Node.js and Java test stubs, markdown lint, link check, `check-agnostic`, Terraform fmt/validate); `.gitignore`, `.gitattributes` and `.editorconfig` (LF line endings; CRLF only for `*.cmd` and `*.bat`), `.npmrc.example`, `maven-settings.example.xml`; devcontainer builds; `docs/versions.md` populated; data generator deterministic (same seed → same hash); naming ADR (Azure abbreviations, prefixes) in `docs/architecture/adr/` |
| M1 | AWS source estate | AWS Source Builder | Six functions per §4.2 with every hazard in §4.4; SAM template passes `sam validate --lint` (or `cfn-lint`); `aws/terraform/` passes `terraform validate` (L-09); every scenario's characterization tests pass offline; golden files committed with their schema; `aws/README.md` with the diagram; reference inventory (`docs/facilitator/reference-inventory.md`, N-02) scored with the rubric; Lead approves realism; product owner approves → tag `aws-source-v1` |
| M2 | Sandbox landing zone | Platform Engineer, Security & Identity Reviewer | §6 "Done when" |
| M3 | Skill dry-run and gap analysis | Product owner (drives), Functions Migration Engineer (analyses) | Participant path run twice from clean clones of `main` built as a participant edition (below), in a separate, non-Squad Copilot session — whole-repo and per-function workspace variants, in Copilot CLI with the pinned Azure Skills plugin v1.2.149 and in VS Code with the GitHub Copilot for Azure extension (1.0.256), which supplies the Azure skills there and isn't the pinned plugin (Q5); the dry-run records the extension version and each client's skill output, and differences go to `docs/facilitator/skill-gap-log.md` as M3 findings, not blockers; artifacts on `dry-run/<date>`; `docs/facilitator/skill-dry-run.md` (steps, prompts, timings, run-to-run variance); `skill-gap-log.md` confirms or refutes every hypothesis in §13 with evidence; L-01 to L-03 decided and L-04 and L-09 confirmed (§12); resulting lab changes logged as maintainer ADRs in `docs/architecture/adr/` |
| M4 | Reference solution and checkpoints | Functions Migration Engineer, Platform Engineer | `solution` branch: all six functions migrated (Node.js 24 v4 model; Java per D10), app-layer Terraform consuming the landing-zone outputs, OIDC deploy workflow on an in-network runner, `role-requests.yaml` per app, RBAC matrix; parity tests green; deployed to the sandbox; e2e smoke test passes; `labcheck verify 4`, `5` and `6` pass on it; checkpoint branches cut from real skill runs plus documented fixes; Security & Identity Reviewer approves |
| M5 | Decision cards and ADR kit | Lab Author, Lead | D1–D12 per the §7 template with verified links and dates; "skill default" sections grounded in M3 evidence; starting positions match `solution`; ADR template; Lead and Security & Identity Reviewer approve; product owner approves the starting positions |
| M6 | Lab guide and facilitator kit | Lab Author | Modules 0–8 per §8; prompt cookbook; KQL pack; facilitator guide (agenda, talk track, timings, demo fallbacks); environment runbook (landing zone, onboarding, quotas, cost, teardown, and an organization-readiness checklist: Copilot CLI policy, plugins and marketplaces, MCP allowlist, cloud agent, models, package-registry access); troubleshooting with at least 15 failure modes (symptom → cause → fix), including a mandatory Deny policy (§6) rejecting skill-generated storage or Key Vault IaC (H13); `docs/customize.md` |
| M7 | Participant Copilot assets and scale kit | Lab Author, Functions Migration Engineer, Tester | §9 complete; coach agent exercised on Modules 1–6 in both clients; a before/after diff proves the standards skill changes the skill's output; `labcheck status`, `next` and `verify` (+ `decide`, P1); inventory tool and 60-function sample estate; issue form exercised with Copilot cloud agent on one simple function (PR with green parity tests) |
| M8 | Walk-through, pilot readiness and release | Tester (walks), everyone (fixes) | Tester completes the lab as a participant from a fresh clone of the participant edition (below), using only the docs (full run in Copilot CLI; Modules 2–4 in VS Code); each module within ±20% of its time box, or the plan is updated; every documented prompt executed with the pinned versions; all `labcheck` gates pass; links re-verified; participant edition passes its release check (below) and is published; release notes; tag `v1.0.0` |

Every PR includes: a summary, the sources verified (links), test results, screenshots or recordings for lab-doc
changes, security notes and decision-log updates.

**Participant edition.** What participants receive. It ships as a GitHub template repository under the MIT
license (L-10). A script, `scripts/build-participant-edition`, builds it from this repo and must be ready before
M3, because the M3 dry-run and the M8 walk-through use its output; a human publishes it.

- **Fresh history:** a new repository whose commits the script creates, so nothing in this repo's history is
  reachable from it.
- **Refs:** only `main`, `solution`, `checkpoint/module-2` … `checkpoint/module-5` and release tags. No
  `squad-state`, `squad/*` or `dry-run/*` branches and no git notes (`refs/notes/*`).
- **Removed from every branch:** `SQUAD_BOOTSTRAP.md`, `KICKOFF_PROMPT.md`, the destructive-command hook
  (`.github/hooks/`), `.copilot/`, `docs/build/` and everything Squad added: `.squad/`,
  `.github/agents/squad.agent.md`, Squad's workflows (`.github/workflows/squad-*.yml` and
  `sync-squad-labels.yml`), Squad's skills (under `.github/skills/` or `.copilot/skills/`; the lab's only skill is
  `.github/skills/functions-migration-standards/`), the `squad_state` entry in `.mcp.json`, Squad's
  `chat.newSession.defaultMode` setting in `.vscode/settings.json` (delete the file if nothing else remains) and
  Squad's lines in `.gitignore` and `.gitattributes` (the line-ending rules stay). CI in the participant edition
  must pass without the hook and without the `LAB_DENYLIST` secret.
- **Participant-facing files never mention Squad** (N-10). Anything only maintainers need goes in a removed path,
  such as `docs/build/`.
- **Release check:** `git ls-remote` on the new repository lists only those refs; on every published branch
  `<b>`, `git ls-tree -r --name-only <b> | grep -i squad` and `git grep -il squad <b>` print nothing and
  `scripts/check-agnostic` passes.

---

## 11. Team, models and routing

### 11.1 Roster

| Role | Owns | Required reviewer for | Model (Copilot CLI) |
|---|---|---|---|
| Lead / Migration Architect | Decomposition, architecture, cross-cutting standards, maintainer ADRs (`docs/architecture/adr/`), decision-card starting positions (with the product owner), final technical review | Every PR (the Lead's own PRs: see §11.2) | Claude Opus 5.5 |
| AWS Source Builder | `aws/` (including `aws/terraform/`), `data/`, `tests/scenarios.md`, `tests/golden/`, `samples/estate-60/`, the M0 test stubs | — | Claude Sonnet 5.5 |
| Functions Migration Engineer | M3 analysis (`skill-dry-run.md`, `skill-gap-log.md`), `solution` code, checkpoints, Azure-side parity tests, standards skill content | Source-estate realism (M1) | Claude Sonnet 5.5 |
| Platform Engineer | `infra/`, app-layer Terraform, GitHub Actions workflow YAML, runner and jumpbox, RBAC delegation | — | Claude Sonnet 5.5 |
| Security & Identity Reviewer | Guardrails 1–3, 7–9 and 15; RBAC matrix; network posture | Identity, RBAC, network, secrets and `infra/` changes; every plan before apply | Gemini 4 Carbon (a different model family from the Lead, for a real second opinion) |
| Lab Author | `docs/lab/`, `docs/facilitator/`, decision cards (with the Lead), coach agent, prompt files, `docs/customize.md` | Docs | Claude Opus 5.5 |
| Tester / Lab Validator | `tools/labcheck/`, `tools/e2e/`, parity harness, CI gate scripts, the destructive-command hook (`.github/hooks/`), M8 walk-through | Tests; workflow YAML | GPT-6.2 Astra |
| Scribe (built in) | Decisions and session logs | — | Claude Haiku 5.5 |
| Ralph (built in) | Moves issues through the board | — | Claude Haiku 5.5 † |
| Rai (built in) | Responsible-AI review; runs in the background | — (advisory only) | Claude Sonnet 5.5 † |
| Fact Checker (built in) | Verifies factual and tool-behaviour claims; devil's-advocate review | — (advisory only) | GPT-6.2 Sol † (a different model family from the Lead) |
| 👤 Product owner (human) | Approves work items, starting positions, merges and Azure changes; drives the M3 dry-run; the only one who runs `terraform destroy` | Final say | — |

The team is the seven specialists above, Squad's four built-ins (Scribe, Ralph, Rai and Fact Checker) and the
human product owner. Squad 2.0 scaffolds Rai and Fact Checker as always-on built-ins and the product owner chose
to keep them (recorded deviation). Both are advisory: neither replaces a required reviewer, and neither is a merge
gate.

Models are pinned per agent in `.squad/config.json` (`agentModelOverrides`); without a pin, an agent inherits the
session's model. † These pins are a recorded deviation approved by the product owner: Fact Checker uses a
different family from the Lead for a real devil's-advocate review, and Rai and Ralph get cheaper models for
rule-based and mechanical work instead of inheriting the session's model. Model availability depends on the
Copilot plan and organization policy; Squad falls back automatically when a model isn't enabled. Use only models
the organization approves, and check data-retention terms (GitHub documents that some models are not covered by
zero data retention by default).

### 11.2 Routing

The first matching row picks the one accountable owner; rows marked "+" apply in addition to whichever row matched
first and add a required reviewer, not a second owner.

| Pattern | Owner |
|---|---|
| `docs/facilitator/skill-dry-run.md`, `docs/facilitator/skill-gap-log.md` | Functions Migration Engineer (Lab Author reviews) |
| `.github/skills/functions-migration-standards/**` | Functions Migration Engineer |
| `.github/skills/**` (everything else) | Lead |
| `aws/**`, `data/**`, `tests/golden/**`, `tests/scenarios.md`, `samples/**` | AWS Source Builder (includes `aws/terraform/` and the M0 test stubs) |
| `*-azure/**` (on `solution` and checkpoints), `tests/parity/**` | Functions Migration Engineer |
| `infra/**`, `.github/workflows/**`, `.devcontainer/**` | Platform Engineer (the Tester reviews workflow YAML) |
| `docs/lab/**`, `docs/facilitator/**`, `docs/decisions/**`, `docs/customize.md`, `.github/agents/migration-coach.agent.md`, `.github/prompts/**`, `.github/copilot-instructions.md` | Lab Author |
| `tools/**`, `scripts/**`, `.github/hooks/**`, other `tests/**` | Tester / Lab Validator |
| `docs/architecture/adr/**` | Lead |
| Identity, RBAC, network, secrets, `infra/**` | + Security & Identity Reviewer (required) |
| Anything unmatched (including this file and `KICKOFF_PROMPT.md`) | Lead triages |

The Lead's own PRs are reviewed by the path's natural specialist (for example the Security & Identity Reviewer
for guardrail text, the Platform Engineer for naming), and the product owner approves them; Fact Checker's
review is advisory only (N-12). The routing exceptions above (N-03) are mirrored in `.squad/routing.md`.

### 11.3 How we work in Squad

- The Lead decomposes this PRD into work items with a priority (P0/P1/P2), owner, dependencies and the
  acceptance criterion each one closes. After human approval, each work item becomes a GitHub issue labelled
  `squad:<member>` with a priority label and the GitHub milestone `M<n>`.
- Branches follow `squad/<issue>-<slug>`; PRs say `Closes #<issue>`; the human merges.
- Reviewer protocol: the Lead reviews everything (the Lead's own PRs: §11.2); the Security & Identity Reviewer
  is required for identity, RBAC, network, secrets and `infra/`; the Tester for test changes and workflow YAML.
  Rai and Fact Checker are advisory. A rejected author is locked out of that item (Squad's default) — let it
  work.
- Never run `squad copilot` in this repo. It adds the Copilot cloud agent (@copilot) to the team and writes a
  Squad section into `.github/copilot-instructions.md`, a participant-facing file (§9). Copilot cloud agent
  appears only where the lab teaches it (Module 7 and the scale playbook).
- Ceremonies: a design review before M3, M4 and M6; a retrospective after M3 and M8; a decision review whenever a
  card's starting position changes.
- Default parallelism is fine; ask for sequential work when cost matters.

---

## 12. Decisions for the Lead (open and decided)

Decided rows record the product owner's choice (2026-12-13); the "Decide by" milestone then confirms it with
evidence where noted. The others stay open.

| ID | Decision | Starting recommendation | Decide by | Status |
|---|---|---|---|---|
| L-01 | Skill workspace granularity: whole repo or one function per workspace (the output folder lands at the workspace root) | Whole repo for the assessment; one prompt per function for migration — confirm in M3 | M3 | Open |
| L-02 | Run-to-run variance and checkpoint strategy | Freeze checkpoints from one real run; teach variance explicitly | M3 | Open |
| L-03 | IaC flavour offered to participants | Terraform; Bicep as an appendix only if the dry-run shows Terraform friction | M3 | Open |
| L-04 | Participant connectivity to private resources | Bastion + jumpbox; in-network runner for deployments; temporary IP allow-listing for demos only, off by default | M2 (confirm in M3) | **Decided:** Azure Bastion plus a shared Linux jumpbox with Entra ID SSH sign-in, about one jumpbox per 10 participants; reserve a subnet for future self-hosted runners |
| L-05 | Shared or per-participant data services | Shared Service Bus Premium namespace and Cosmos DB account, with per-participant entities and databases | M2 | **Decided:** shared Service Bus Premium namespace and shared Cosmos DB account; per-participant entities prefixed with the participant alias (§6). Because participants have no role-assignment rights in the shared resource group, the landing zone pre-assigns each participant's data-plane roles on their own entities (see L-06) |
| L-06 | Participant role-assignment rights | Condition-constrained RBAC Administrator at their own scopes; the production pattern is taught through `role-requests.yaml` | M2 | **Decided (Q1):** Role Based Access Control Administrator on each participant's resource group **only**, with an ABAC condition on role-assignment write and delete that allows exactly six named built-in roles (§6 lists names and GUIDs) and only the participant's three function-app identity principals. Roles on shared entities are pre-assigned by the landing zone: Azure Service Bus Data Sender / Receiver on the participant's own queues, topic and subscriptions, and the Cosmos DB data-plane role on the participant's database, for the participant's three app identities (§6; exposed as landing-zone outputs). The Event Grid system topic delivers with its own system-assigned identity (the firewalled namespace rules out a user-assigned one); its Azure Service Bus Data Sender on `intake` is a staged, platform-owned assignment (§6). Participant troubleshooting and read access is a separate, time-boxed grant controlled by the facilitator. The fallback (roles pre-assigned in Terraform) applies only if the tenant blocks conditional delegation, and covers the participant-resource-group roles, not the shared-entity roles, which are always pre-assigned |
| L-07 | Sync-invoke path (needs an Entra app registration) | Default: redesign to async; HTTPS + Entra as an advanced exercise when the tenant allows app registrations | M4 | Open |
| L-08 | Region and quotas | A region with Flex Consumption, Service Bus Premium and Cosmos DB, and enough Flex memory quota for the cohort | M2 | **Decided:** `westus3`; Flex Consumption `maximumInstanceCount` = 5 on every app. Flex applies the maximum to on-demand instances in each per-function scale group, not to the app as a whole ([Learn](https://learn.microsoft.com/azure/azure-functions/event-driven-scaling?tabs=flex-consumption-plan#limit-scale-out)): HTTP triggers share one group, Blob (Event Grid) triggers one, Durable triggers one, and every other trigger gets its own. An app can therefore run up to 5 × its scale groups; the reference has six groups across the three apps (no HTTP, Blob or Durable triggers, so one per function). The Platform Engineer checks regional support in M2 and computes the quota check (work item M2-11) from that worst case: 5 instances per scale group × the scale groups per app, summed over the apps (6 for the reference, so 30 on-demand instances per participant) × participants, at 2,048 MB each, against the regional Flex Consumption memory quota. If it exceeds the quota, the Platform Engineer proposes a mitigation for the product owner's approval |
| L-09 | AWS-side definitions | SAM primary; a Terraform equivalent only if M3 shows the skill treats Terraform-defined Lambdas differently | M3 (confirm) | **Decided:** SAM primary, plus an `aws/terraform/` equivalent built in M1 before the freeze (P1). Synthetic, never deployed, `terraform validate` only |
| L-10 | Distribution and license | Template repository for the participant edition; license chosen by the product owner | M8 | **Decided:** MIT; keep the existing copyright line in `LICENSE` (allowlisted in check-agnostic). The participant edition ships as a GitHub template repository |

**Product-owner decisions that change this file** (the full list is in the team's decision log):

| ID | Decision | Where it applies |
|---|---|---|
| N-01 | Destructive-command hook: the deny set and fail-closed behaviour in guardrail 9 | Guardrail 9; §3; §10 |
| N-02 | Maintainer ADRs go in `docs/architecture/adr/NNNN-<slug>.md` (Lead). `docs/decisions/` holds the decision cards, the ADR template and participant ADRs. The reference inventory is `docs/facilitator/reference-inventory.md` (Lab Author) | Guardrail 5; §3; §10 (M0, M1, M3) |
| N-03 | Routing exceptions (dry-run files, `data/` and test stubs, CI gate scripts versus workflow YAML, the standards skill, `.github/hooks/**` and other `tests/**`) | §11.1; §11.2 |
| N-04 | Terraform state: `azurerm` backend in a separate bootstrap storage account (Entra auth, shared keys off, versioning, soft delete, `CanNotDelete` lock), created once by the product owner under guardrail 9; local state only as a fallback | §6; guardrail 9 |
| N-05 | The partner simulator runs on Azure Container Apps or App Service in the VNet, not on Azure Functions | §6; guardrail 6 |
| N-06 | check-agnostic skips `.squad/**` and Squad's skills and templates on this repository and scans the participant edition in full; allowlist as listed in guardrail 1, plus the built-in Azure role and policy definition IDs listed in `scripts/check-agnostic.allowlist.json` (Q15) | Guardrail 1 |
| N-10 | Build-time tools (Squad and the like) are recorded in `docs/build/versions-build.md`, excluded from the participant edition; `docs/versions.md` lists only the participant toolchain; participant-facing files never mention Squad | Guardrail 11; §3; §10 |
| N-12 | The Lead's own PRs are reviewed by the path's natural specialist plus the product owner; Fact Checker is advisory only | §11.2; §11.3 |

---

## 13. Expected skill gaps — hypotheses to confirm or refute in M3

Derived from the skill's published references and Microsoft Learn. Treat each one as a hypothesis until the
dry-run proves it.

| # | Hypothesis | If confirmed, the lab… |
|---|---|---|
| H1 | S3 events map to the Event Grid–source blob trigger, which needs Event Grid to push to the function endpoint | Teaches D5: Event Grid → Service Bus → Service Bus trigger, because push delivery can't reach a private endpoint |
| H2 | SQS maps to a Storage queue trigger, with Service Bus reserved for "advanced scenarios" | Uses D3 to choose Service Bus Premium (private endpoints, dead-lettering) |
| H3 | SNS maps to an Event Grid trigger (push) | Uses D4 to choose Service Bus topics and filtered subscriptions |
| H4 | The Cosmos DB trigger is generated to create its own lease container, which fails with Entra identities | Pre-creates `leases`; standards-skill rule; troubleshooting entry |
| H5 | Generated code or settings omit the user-assigned identity's client ID | Standards-skill rule + `labcheck` check |
| H6 | `REMOVE`/TTL semantics are lost, because the change feed doesn't surface deletes | D6 soft delete + TTL; parity scenario "TTL purge" |
| H7 | SNS-envelope parsing survives the migration | The parity test fails visibly; standards-skill rule |
| H8 | The partial batch response isn't translated to per-message settlement | D3; parity scenario "poison record" |
| H9 | `azure-prepare` creates new network, messaging and data resources instead of using the landing zone | Module 5 adaptation step and reference diff |
| H10 | The sync invoke becomes an unauthenticated HTTP call | D8; security review; `labcheck` check |
| H11 | Event Grid subscription guidance is Bicep/ARM-based | Terraform equivalent in the reference; standards-skill rule |
| H12 | A whole-repo run proposes one app that mixes Java and Node.js | D2 (one language per app) |
| H13 | Skill-generated IaC complies with the mandatory Deny policies (no Shared Key, storage public network access Disabled, Key Vault RBAC permission model; §6). The dry run applies the generated IaC to a test participant's `rg-bx-<alias>` under guardrail 9: a clean apply confirms it; a `RequestDisallowedByPolicy` error naming one of the three assignments refutes it | Needs no change if confirmed. If refuted: a standards-skill rule, a Module 5 fix step (teach the fix, guardrail 4) and an M6 troubleshooting entry |

---

## 14. MCP servers and tooling for the squad

| Server | Source | Use |
|---|---|---|
| GitHub | Built into Copilot CLI | Issues, PRs, reviews |
| Microsoft Learn (`mslearn`) | `.mcp.json` at the repo root, remote HTTP `https://learn.microsoft.com/api/mcp` | Docs-before-code checks and code samples |
| Azure MCP Server | Installed with the Azure Skills plugin (don't duplicate it in `.mcp.json`) | Inspect and troubleshoot the sandbox; used by the skills |
| Terraform (optional) | Opt-in, user-level or local entry, not committed to `.mcp.json`: HashiCorp Terraform MCP server (container or binary) from an approved registry (guardrail 12); see `docs/build/mcp-servers.md` | Provider and resource documentation, current versions |

Rules:

1. Docs before code (guardrail 10).
2. Azure MCP is for inspection and troubleshooting in the sandbox subscription only; changes go through
   Terraform (guardrail 9). Never delete anything through MCP.
3. No secrets in `.mcp.json`; no tokens for private Terraform registries.
4. Synthetic data only in every tool call.
5. If a server is unavailable (policy, network), continue without it, say so in the PR and verify in the browser.
6. Workspace MCP servers load only after folder trust is confirmed. If `squad init` adds a Squad MCP entry, pin it
   to the installed Squad version — never a moving tag such as `insider` or `latest`.

---

## 15. Working agreements

- Small PRs; tests first for the parity harness, `labcheck` and anything involving concurrency or idempotency.
- A behaviour change updates the lab doc and the decision card in the same PR.
- Blocked by Azure policy or permissions? Record the blocker in `.squad/decisions.md` and continue offline.
- Every participant step must fit its module's time box; if it doesn't, move scope to a stretch exercise rather
  than rushing the step.
- Write for developers, platform engineers and security reviewers: define acronyms once, no marketing language,
  no "should just work".
- Diagrams as Mermaid source with alt text.
- LF line endings in every text file on every OS; only `*.cmd` and `*.bat` use CRLF. `.gitattributes` (added at
  setup, KICKOFF_PROMPT.md §1) and `.editorconfig` (M0) enforce this; don't override them.

---

## 16. Customization points (for adopters) — `docs/customize.md`

Region; naming prefix; address space; participant list; approved registries (npm, Maven, container images, OS
packages); Copilot policies (CLI, plugins and marketplaces, MCP allowlist or registry, cloud agent, models);
runner model; Entra permissions for app registrations; policy mode for the optional policies (`audit` or `deny`;
the three mandatory participant policies, for storage Shared Key, storage public network access and the Key Vault
RBAC permission model, are always `deny`, §6); APM export target; the standards skill (`ORG-CUSTOMIZE`
markers); the `LAB_DENYLIST` secret; the sample estate's size and mix.

---

## 17. Out of scope (stretch candidates)

Data migration from DynamoDB (document the options only), production cutover and traffic shifting, deploying the
AWS estate (optional), multi-region disaster recovery, cost optimization beyond lab estimates, other targets
(Container Apps, App Service), Python or C# Lambdas, Step Functions → Durable Functions, API Gateway → API
Management. Each stretch idea becomes a `stretch` issue, not part of the core modules.
