# Tools

Lab tooling. Every tool uses Node.js built-ins only — no third-party packages — so it runs behind restricted
package feeds.

*Placeholder — the tools arrive with the participant assets and the validation kit.*

| Path | Contents |
|---|---|
| [`labcheck/`](labcheck/) | `node tools/labcheck status`, `next`, `verify <module>` and `decide <card>`: progress, the next step and automated checks for each module |
| [`inventory/`](inventory/) | Estate inventory and complexity scoring for SAM, CloudFormation or Terraform estates, with a draft wave plan |
| [`e2e/`](e2e/) | End-to-end smoke test against a deployed participant environment |
