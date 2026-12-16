# Golden files

A golden file holds the **normalized effects** of one end-to-end scenario from [`../scenarios.md`](../scenarios.md).
The AWS characterization tests capture them from the AWS code; the Azure parity tests drive the same scenario
inputs and compare the migrated functions' effects with the same files.

| Item | Rule |
|---|---|
| Location and name | `tests/golden/<scenario>.json`, where `<scenario>` is a scenario id from the catalogue (`happy-path`, `malformed-trailer`, `duplicate-delivery`, `poison-record`, `partner-timeout`, `stuck-batch`, `ttl-purge`, `concurrent-last-part`) |
| Schema | [`schema.json`](schema.json) (JSON Schema draft 2020-12). One file per scenario, with a section under `functions` for each function the scenario touches, and no section for a function it doesn't. The catalogue is the source for that list and the schema enforces it |
| Section shape | `functions.<function>.invocations[]`, each `{ input, result, effects[] }`. `input` is the input id from the scenario's input table, `result` is `success` (with the value the function returned, if any) or `error` (with an error type, never a message), and `effects` are the normalized effects below |
| Provenance | Captured from the AWS code, never edited by hand. A change to a function means a regeneration and a reviewed diff. After the `aws-source-v1` freeze the golden files are frozen with `aws/` |
| Status | The schema is committed; the golden files themselves arrive with the functions, because their values can only be captured from running code. Nothing in this folder is a hand-written expectation |

## Effects

An effect is something a function does to the outside world. Reads aren't effects, with two exceptions the
scenarios need to prove a hazard: a secret fetch (the cache) and a followed query (pagination).

| `kind` | Records | AWS source | Azure parity counterpart |
|---|---|---|---|
| `object.put` | Bucket, key, content digest | S3 `PutObject` | Blob write |
| `message.send` | Queue, body, attributes | SQS `SendMessage` | Service Bus queue send |
| `event.publish` | Topic, event type, `status` attribute, body | SNS `Publish` | Service Bus topic send |
| `item.write` | Table, operation, key, condition, outcome, attributes or items | DynamoDB `PutItem`, `UpdateItem`, `BatchWriteItem` | Cosmos DB write (ETag, conditional create) |
| `item.query` | Table or index, key condition, pages, item count | DynamoDB `Query`, all pages | Cosmos DB query with continuation tokens |
| `secret.read` | Secret id, once per real fetch | Secrets Manager `GetSecretValue` | Key Vault read |
| `http.call` | One per attempt: method, path, idempotency key, timeout, attempt, outcome | Partner API call | Same |
| `function.invoke` | Target, invocation type, payload, response (synchronous only) | Lambda `Invoke` (`Event` or `RequestResponse`) | Notify queue send, or the redesigned sync path |
| `metric.emit` | Namespace, name, unit, value, dimensions | Embedded Metric Format | OpenTelemetry metric |
| `log.entry` | Level, message, `batchId` correlation | Powertools structured log | OpenTelemetry log record |

Parity counterparts follow the lab's AWS-to-Azure mapping; they say which Azure effect a later parity test compares,
not what the Azure functions must do internally.

A write that a condition rejects is still an effect, with `outcome: "condition-failed"`. The partial batch response
a queue-triggered function returns goes in `result.returned`, for example `{ "batchItemFailures": [...] }`.

## Normalization

Normalization makes AWS and Azure output comparable and keeps the files reviewable.

1. **Logical names, never identifiers.** Buckets, queues, the topic, tables, the index, the secret and the partner
   API appear as their logical names (`bx-staged`, `bx-validate`, `bx-batch-status`, `bx-batches`, `status-index`,
   `bx/partner-api`, `partner-api`). ARNs, queue URLs, endpoints, account IDs and Regions never appear. The
   characterization tests feed the functions opaque environment values and map them back to logical names when they
   record effects. The schema rejects values that start with `arn:` or a URL scheme, and the schema test scans every
   golden file for ARNs, URLs and 12-digit numbers.
2. **Generated values become tokens.** Values the code generates, or that AWS generates, are replaced with
   `<KIND:n>`: `<BATCH_ID:n>` (the splitter derives it from the object key and version ID), `<RECEIPT_ID:n>`,
   `<IDEMPOTENCY_KEY:n>`, `<MESSAGE_ID:n>` and `<TIMESTAMP:n>`. `n` starts at 1 and counts distinct values of that
   kind in order of first appearance, over the whole file, walking functions in the order of the catalogue, then
   invocations, then effects. The same value always gets the same token, so the file shows that an idempotency key is
   reused across retries. Values that are authored fixture inputs (a batch ID in a seeded table, a message ID in a
   hand-built event) stay literal.
3. **Time is injected.** Tests inject a fixed clock, so timestamps are tokens only where the value is still
   generated. Durations, jitter delays, backoff waits and request IDs are never recorded: retries show as numbered
   `http.call` attempts, not as waits.
4. **JSON is canonical.** Object keys are sorted, numbers are numbers, and a queue or event body that was a JSON
   string on the wire is recorded as the parsed object. Object bodies are recorded as a digest
   (`byteLength`, `lineCount`, `sha256` over the UTF-8 bytes, LF line ends), not as text.
5. **Canonical order.** Unordered things are sorted so a harmless reordering isn't a diff. Within an invocation,
   `effects` sort by `kind` in the order of the table above, then by the effect's own identity (queue, table and key,
   bucket and key, and so on), then by emission order. Items in a `batch-put` sort by sort key, invocations by input
   id, and `batchItemFailures` by message ID. Sorting uses the effect with its tokens reduced to their kind, so token
   numbering can't change the order.
6. **Errors are types.** A failed invocation records an error type, not the message text or a stack trace. The
   platform behaviours that follow a failure (SQS redrive, Lambda asynchronous retries, the on-failure destination)
   are performed by AWS, not by a function, so they aren't effects; the scenarios list them as platform behaviour.
7. **Logs keep only the contract.** A `log.entry` records level, the message template and the `batchId`
   correlation. Free-text fields, stack traces and Powertools service metadata are dropped. Parity tests compare
   level and correlation.
8. **No content that would fail the repository's content scan.** No real-looking account IDs, ARNs, hosts or
   emails; the synthetic Batch Exchange identifiers (`BX-000123`, `PARTNER-07`, `ACCT-000123`) are fine.

## Checks

`node --test tests/scripts/golden-schema.test.mjs` parses the schema and checks it against the catalogue, and
validates every `tests/golden/<scenario>.json` that exists against the schema. A golden file whose name isn't a
catalogue scenario, or whose function sections don't match the scenario, fails.
