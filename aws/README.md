# AWS source estate

The synthetic AWS Lambda estate that participants migrate: Contoso's Batch Exchange workflow (prefix `bx`). It is
the reference for every migration in the lab and is frozen once complete (tag `aws-source-v1`); after that it
changes only through a maintainer ADR.

*Placeholder — this page becomes the estate map (a Mermaid diagram) and explains how to run the tests offline.*

| Path | Contents |
|---|---|
| `template.yaml` | AWS SAM template: six functions, buckets, queues, topic, tables, secret and schedule |
| `functions/<function-name>/` | One folder per Lambda function, with its characterization tests |
| [`events/`](events/) | Sample events for each function |
| [`test-support/`](test-support/) | The offline effects recorder (Node and Java) that the characterization tests use |
| [`terraform/`](terraform/) | An equivalent Terraform definition of the estate (validated, never deployed) |
