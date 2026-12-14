# AWS Lambda to Azure Functions Migration Lab

A reusable, customer-agnostic hands-on lab and guided migration toolkit. You migrate a synthetic AWS Lambda estate
(Node.js and Java; S3, SQS, SNS, DynamoDB, EventBridge and Secrets Manager; VPC-attached) to Azure Functions on
the Flex Consumption plan, with managed identity and private networking.

The migration engine is GitHub Copilot with the
[Azure Skills plugin](https://github.com/microsoft/azure-skills), following the Microsoft Learn guide
[Migrate AWS Lambda workloads to Azure Functions](https://learn.microsoft.com/azure/azure-functions/migration/migrate-aws-lambda-to-azure-functions).
Around that engine the lab adds a realistic source estate, decision checkpoints, a coach agent, team standards,
a private sandbox landing zone, parity tests, progress checks and a playbook for scaling to a large estate.

> **Status:** skeleton. This repository is being built. Sections marked *placeholder* are filled in as the lab
> content lands.

## Who it is for

Developers, platform engineers and security reviewers who own an estate of tens of Lambdas — typically mostly
Node.js with some Java, mostly simple, using S3, SQS, SNS and DynamoDB, VPC-attached, deployed with Terraform and
GitHub Actions — and who work with a central platform team that owns the Azure landing zone.

You leave with a representative slice migrated into a private, keyless Azure Functions environment, a record of
the decisions you made and why, and a repeatable, Copilot-driven way to migrate the rest.

All data is synthetic: the fictional company Contoso and its Batch Exchange workflow (prefix `bx`).

## Format

30 minutes of pre-work, three sessions (8 h 15 min in total) and an optional bring-your-own-Lambda session.

## Participant quick start

*Placeholder — the full steps arrive with the lab guide in `docs/lab/`.*

1. Complete the Module 0 pre-work: install the toolchain at the versions recorded in `docs/versions.md`.
2. Clone this repository, or create your own copy from the template with **Include all branches** selected, into
   a short local folder (see [Before you clone](#before-you-clone)).
3. Sign in to GitHub, the Azure CLI and the Azure Developer CLI, and install the Azure Skills plugin.
4. Create your working branch: `git switch -c work/<alias>`.
5. Check your progress and next step: `node tools/labcheck status`.

## Facilitator quick start

*Placeholder — the full runbook arrives with the facilitator kit in `docs/facilitator/`.*

1. Read the facilitator guide and the environment runbook in `docs/facilitator/`.
2. Add each participant's alias to the `participants` list, then deploy the private sandbox landing zone from
   `infra/landing-zone/` with Terraform, once per sandbox subscription.
3. Give each participant their alias and jumpbox access.

## Repository layout

| Path | Contents |
|---|---|
| [`aws/`](aws/) | The source estate: AWS SAM template, six Lambda functions, sample events, characterization tests |
| `data/` | Deterministic synthetic batch files and their generator |
| [`tests/`](tests/) | Scenario catalogue and golden outputs shared by the AWS and Azure tests |
| [`samples/`](samples/) | Generated sample estate for inventory and wave planning |
| [`docs/`](docs/) | Lab modules, decision cards, facilitator kit, architecture, tool versions |
| [`infra/`](infra/) | Terraform for the facilitator-run sandbox landing zone |
| [`tools/`](tools/) | `labcheck`, the estate inventory tool and the end-to-end smoke test |
| [`scripts/`](scripts/) | Repository checks and helper scripts |
| `.github/` | Copilot assets for participants (coach agent, standards skill, prompt files, issue form) and CI |
| `.devcontainer/` | Development container with the lab toolchain |

The `main` branch is the participant starting point and contains no Azure Functions code. The reference end state
is on the `solution` branch, and catch-up states are on the `checkpoint/module-<n>` branches.

## Before you clone

These settings apply to everyone who clones the repository, participants and contributors alike.

- **Line endings.** Every text file uses LF line endings on every operating system; only `*.cmd` and `*.bat`
  files use CRLF. `.gitattributes` enforces this in Git whatever your `core.autocrlf` setting, and
  `.editorconfig` does the same in editors.
- **Git long paths (Windows).** Migrated code is written to a `<clone-folder-name>-azure/` folder at the
  repository root, so paths can approach the Windows 260-character limit. Clone into a short local folder (for
  example `C:\src`), not a OneDrive-synced one, and enable long paths before you clone:
  `git config --global core.longpaths true`.

<!-- maintainer-only:start -->
## Contributing

- **Line-ending renormalization.** If you cloned before `.gitattributes` changed, run `git add --renormalize .`
  and commit the result.
- **Destructive-command hook.** Maintainer sessions in Copilot CLI run a repository `preToolUse` hook from
  `.github/hooks/` that refuses destructive Terraform and Azure commands. The hook runs on Node.js: keep Node.js
  on the `PATH` that Copilot CLI uses, because a hook that can't start refuses every shell call. Hooks load only
  in a trusted folder: confirm folder trust when Copilot CLI asks and choose to remember the folder, then type
  `/env` and check that `deny-destructive.json` is listed under hooks. Details are in `.github/hooks/README.md`.
- **Commit and PR text.** The hook refuses any shell text that mentions a blocked command, including commit
  messages and PR bodies. Write them to a file and use `git commit -F <file>` or `gh pr create --body-file <file>`.
<!-- maintainer-only:end -->

## License

[MIT](LICENSE).
