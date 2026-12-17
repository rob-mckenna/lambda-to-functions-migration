# Golden files

A golden file holds the **normalized effects** of one end-to-end scenario from [`../scenarios.md`](../scenarios.md).
The AWS characterization tests capture them from the AWS code; the Azure parity tests drive the same scenario
inputs and compare the migrated functions' effects with the same files, under the [parity rules](#parity-rules)
below.

| Item | Rule |
|---|---|
| Location and name | `tests/golden/<scenario>.json`, where `<scenario>` is a scenario id from the catalogue (`happy-path`, `malformed-trailer`, `duplicate-delivery`, `poison-record`, `partner-timeout`, `stuck-batch`, `ttl-purge`, `concurrent-last-part`) |
| Schema | [`schema.json`](schema.json) (JSON Schema draft 2020-12). One file per scenario, with a section under `functions` for each function the scenario touches, and no section for a function it doesn't. The catalogue is the source for that list and the schema enforces it |
| Section shape | `functions.<function>.invocations[]`, each `{ input, result, effects[] }`. `input` is the input id from the scenario's input table, `result` is described under [Results](#results), and `effects` are the normalized effects below |
| Provenance | Captured from the AWS code, never edited by hand. A change to a function means a regeneration and a reviewed diff. After the `aws-source-v1` freeze the golden files are frozen with `aws/` |
| Status | The schema is committed; the golden files themselves arrive with the functions, because their values can only be captured from running code. Nothing in this folder is a hand-written expectation |

## Results

`result` is one of two shapes, and neither carries a platform response format.

- `{ "type": "success" }` with two optional fields:
  - `returned`: the value the function returned, for example `{ "receiptId": "<RECEIPT_ID:1>" }`.
  - `failedMessages`: the identifiers of the input messages the function reported as failed, sorted. On AWS the
    recorder translates a partial batch response (`batchItemFailures[].itemIdentifier`) into this list. On Azure
    these are the messages the function abandoned or dead-lettered. Message identifiers in the fixtures are
    authored literals, so the Azure harness sets the same value as the message ID of each message it sends.
- `{ "type": "error", "errorType": "<code>" }`, where the code comes from a closed list. A function maps its
  failures to a code; it never records an exception class, a message or a stack trace.

| `errorType` | Meaning |
|---|---|
| `PartnerTimeout` | The partner API didn't answer within the timeout, on every attempt |
| `PartnerError` | The partner API answered with a failure status that isn't retried or ran out of retries |
| `Unexpected` | Any other failure |

A function with a deterministic input fault (a malformed batch file) doesn't throw: the retry would fail the same
way. It returns `success` and records the rejection as state (see the `malformed-trailer` scenario).

**Invocation grouping.** An input id names the unit of work that was delivered, for example a batch of three queue
messages. A platform may deliver that unit differently. The Azure Service Bus trigger delivers one message per
invocation unless the function settles messages itself, and Node.js settlement through SDK types is in preview. The
Azure harness therefore groups the per-message invocations of one input under that input id: it concatenates their
effects and sorts them into canonical order, it takes the union of the failed messages (a message whose invocation
threw counts as failed), and the group is a `success` unless an invocation failed in a way that isn't a failure of
one message. Parity compares the group with the golden `invocation`.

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
| `secret.read` | Secret id, once per real fetch | Secrets Manager `GetSecretValue` | Key Vault read, or none when a Key Vault reference supplies the value |
| `http.call` | One per attempt: method, path, idempotency key, timeout, attempt, outcome | Partner API call | Same |
| `handoff.send` | Target, mode (`async` or `sync`), payload, response (sync only) | Lambda `Invoke` (`Event` or `RequestResponse`) | Notify queue send, or the redesigned sync path |
| `metric.emit` | Namespace, name, unit, value, dimensions | Embedded Metric Format | OpenTelemetry metric |
| `log.entry` | Level, message, `batchId` correlation | Powertools structured log | OpenTelemetry log record |

Parity counterparts follow the lab's AWS-to-Azure mapping; they say which Azure effect a later parity test compares,
not what the Azure functions must do internally.

A write that a condition rejects is still an effect, with `outcome: "condition-failed"`. An `item.write` update
records its intent, not the resulting item: `attributes.set` holds assigned values and `attributes.increment` holds
counter increments. This maps to Cosmos DB patch operations (`set` and `incr`) as well as to DynamoDB update
expressions. A `put` records the whole item in `attributes`, and a `batch-put` records its `items`. A `batch-put` is
one write call together with that call's retry rounds for unprocessed items, so two parts of a batch written by two
calls are two effects; its `key` is the partition key that all of its items share. The condition
`not_exists` is a create that only succeeds when the item is absent. An `item.query` records its key condition in
`key`, including a range test on the sort key, for example
`{ "status": "RELEASED", "updatedAt": { "before": "<TIMESTAMP:1>" } }`: the age test is part of the key condition, not
a filter applied after the read. The range operators are `<`, `<=`, `>` and `>=`, recorded as `before`, `atOrBefore`,
`after` and `atOrAfter`; `BETWEEN` and `begins_with` aren't part of the vocabulary, and a function that uses one is a
violation. The `eventType` of an `event.publish` is the SNS `Subject`; a message attribute named `eventType` is an
ordinary attribute and never stands in for it.

## Parity rules

The Azure parity tests compare each effect with the golden file by these rules. A rule says what is compared, not
how the Azure function achieves it.

| `kind` | Parity compares | Not compared |
|---|---|---|
| `object.put` | Store, key, content digest | `contentType` |
| `message.send` | Queue, body, attributes | Platform properties (message ID, delivery count, receipt handles) and the platform envelope; the body is compared as the platform-neutral JSON described in the design decisions |
| `event.publish` | Topic, event type, `status` attribute, body | Other platform properties and the platform envelope (the EventBridge detail wrapper, Service Bus and Event Grid metadata); attributes are Service Bus application properties on Azure |
| `item.write` | Table, operation, key, the condition type, outcome, and the intent or items | `expectedVersion` (an Azure implementation may use an ETag instead of a `version` attribute), `unprocessedRetryRounds` (AWS-only), and Cosmos DB system properties (`id`, `_etag`, `_ts`, `_rid`) |
| `item.query` | Table, key, item count, keys, and whether the query had more than one page | The exact `pages` count (Cosmos DB pages depend on `maxItemCount` and RU limits) |
| `secret.read` | Secret id and count, when the implementation reads the secret at run time | **Allowed absent** on Azure when a Key Vault reference supplies the value; see below |
| `http.call` | Everything | Nothing |
| `handoff.send` | Target and payload | Mode and response; see below |
| `metric.emit` | Namespace, name, value and dimensions, with units mapped (EMF `Count` is OpenTelemetry `1`) | Nothing else |
| `log.entry` | Level and correlation | Message text |

**`secret.read` on Azure.** The reference design reads the partner API key through a Key Vault reference, so the
platform resolves it into an app setting and the function never calls Key Vault. The platform caches the resolved
value and refetches it every 24 hours. The AWS in-memory cache (hazard H08) is therefore asserted on the AWS side
only. On Azure the check moves to infrastructure: the reference exists and the app's identity can read the secret.
If a later decision makes the Azure function read the secret itself, the effect is compared exactly.

**`handoff.send` on Azure.** An `async` hand-off is a send to the `notify` queue, and parity projects that send to a
`handoff.send` with the same target and payload. A `sync` hand-off keeps its response only if the decision card keeps
a synchronous path. If the card redesigns it to an asynchronous one (the starting position), these differences are
declared variances, not failures:

- The `mode` and the `response` are absent, and the golden `response` isn't compared.
- An effect that only exists because the caller received the response (for example the reconciler storing the
  receipt) is allowed to be absent from the caller. The callee may record it itself, and an extra effect on the
  callee that has no golden counterpart isn't compared.

**A failed hand-off.** The sender throws on a failed partner call on both paths. On an `async` hand-off the
platform's retries and failure destination apply to the sender, and the result is the sender's `error`. On a `sync`
hand-off the caller sees the error: the effect has `errorType` instead of `response`, and the caller records no
receipt, so the batch stays stuck for the next run. On the asynchronous Azure variant the caller never sees the
error, and the same batch is found again by the next run. The shared idempotency key makes every retry safe.

The scenario that depends on this lists it in [`../scenarios.md`](../scenarios.md).

## Name mapping

Golden files use logical names. The parity harness maps each to the Azure resource name, so a different physical
name never shows up as a difference.

| Logical name | AWS | Azure |
|---|---|---|
| `bx-landing`, `bx-staged`, `bx-releases` | S3 buckets | Blob containers `landing`, `staged`, `releases` |
| `bx-intake`, `bx-validate` | SQS queues | Service Bus queues `intake`, `validate` |
| `bx-release`, `bx-audit` | SQS queues subscribed to the topic | Service Bus topic subscriptions `release`, `audit`; never a send target |
| `bx-notify-dlq` | SQS on-failure destination | Dead-letter queue of the `notify` queue |
| `bx-batch-status` | SNS topic | Service Bus topic `batch-status` |
| `bx-batches`, `bx-records`, `status-index` | DynamoDB tables and GSI | Cosmos DB containers `batches`, `records` and the composite index on `status` and `updatedAt` |
| `bx/partner-api` | Secrets Manager secret | Key Vault secret `bx-partner-api` (secret names allow only alphanumerics and hyphens) |
| `partner-api` | Partner API | Partner simulator |
| `bx-notify-sender` as a hand-off target | Lambda function | `notify` queue (async), or HTTPS (sync) |
| `bx-<name>` functions | Lambda functions | Functions `<name>` in the three function apps |

Index names are part of the table definition and appear literally in function code and in the golden files. Every
other resource (tables, queues, buckets, the topic, the secret, the notify function and the partner endpoint) reaches
a function through its environment as an opaque value.

## Normalization

Normalization makes AWS and Azure output comparable and keeps the files reviewable.

1. **Logical names, never identifiers.** Buckets, queues, the topic, tables, the index, the secret and the partner
   API appear as their logical names (`bx-staged`, `bx-validate`, `bx-batch-status`, `bx-batches`, `status-index`,
   `bx/partner-api`, `partner-api`). ARNs, queue URLs, endpoints, account IDs and Regions never appear. The
   characterization tests feed the functions opaque environment values that are never equal to a logical name (ARN-
   or URL-shaped, see [`../scenarios.md`](../scenarios.md#input-conventions)) and the recorder maps them back to
   logical names when it records effects. **The recorder fails on a resource name it can't map**, so a function that
   hard-codes a name (hazard H10) fails instead of passing. The schema rejects values that start with `arn:` or a URL
   scheme, and the schema test scans every golden file for ARNs, URLs and 12-digit numbers.
2. **Generated values become tokens.** Values the code generates, or that AWS generates, are replaced with
   `<KIND:n>`: `<BATCH_ID:n>` (the splitter derives it from the object key and version ID), `<RECEIPT_ID:n>`,
   `<IDEMPOTENCY_KEY:n>`, `<MESSAGE_ID:n>` and `<TIMESTAMP:n>`. `n` starts at 1 and counts distinct values of that
   kind in order of first appearance, over the whole file, walking functions in the order of the catalogue, then
   invocations, then effects. The same value always gets the same token, so the file shows that an idempotency key is
   reused across retries and that the key in the notify payload is the one sent to the partner. Values that are
   authored fixture inputs (a batch ID in a seeded table, a message ID in a hand-built event) stay literal.
3. **Time is injected.** Tests inject a fixed clock, so timestamps are tokens only where the value is still
   generated. Durations, jitter delays, backoff waits and request IDs are never recorded: retries show as numbered
   `http.call` attempts, not as waits.
4. **JSON is canonical.** Object keys are sorted, numbers are numbers, and a queue or event body that was a JSON
   string on the wire is recorded as the parsed object. Object bodies are recorded as a digest
   (`byteLength`, `lineCount`, `sha256` over the UTF-8 bytes, LF line ends), not as text. A number that isn't an
   integer is rounded to 6 decimal places and written in its shortest decimal form, with no exponent; `NaN` and
   infinities are never recorded. Integers stay integers, and a `Count` metric value is an integer. The fields of an
   effect are written in the order of that kind's properties in [`schema.json`](schema.json), with `kind` first.
5. **Canonical order.** Unordered things are sorted so a harmless reordering isn't a diff. Within an invocation,
   `effects` sort by `kind` in the order of the Effects table, then by the effect's identity from the table below,
   then by emission order. Items in a `batch-put` sort by their `recordId`, the `keys` of an `item.query` by their
   canonical JSON, invocations by input id, and `failedMessages` by message ID. An identity is its fields, in the
   listed order, joined with a line feed. Fields that are objects are written as canonical JSON, and the identity is
   compared as a string in UTF-16 code unit order. Sorting uses the identity with its tokens reduced to their kind
   (`<BATCH_ID:3>` is `<BATCH_ID>`), so token numbering can't change the order.
6. **Errors are codes.** A failed invocation records an error code from the closed list under
   [Results](#results), not the message text or a stack trace. The platform behaviours that follow a failure (SQS
   redrive, Lambda asynchronous retries, the on-failure destination) are performed by AWS, not by a function, so they
   aren't effects; the scenarios list them as platform behaviour.
7. **Logs keep only the contract.** A `log.entry` records level, the message template and the `batchId`
   correlation. Free-text fields, stack traces and Powertools service metadata (including the default `service`
   dimension that Powertools adds to metrics) are dropped. Parity tests compare level and correlation.
8. **No content that would fail the repository's content scan.** No real-looking account IDs, ARNs, hosts or
   emails; the synthetic Batch Exchange identifiers (`BX-000123`, `PARTNER-07`, `ACCT-000123`) are fixed
   fixtures and are fine.

| `kind` | Sort identity |
|---|---|
| `object.put` | `store`, `key` |
| `message.send` | `queue` |
| `event.publish` | `topic` |
| `item.write` | `table`, `key` |
| `item.query` | `table`, `index` (empty when absent), `key` |
| `secret.read` | `secretId` |
| `http.call` | `target`, `method`, `path` |
| `handoff.send` | `target` |
| `metric.emit` | `namespace`, `name` |
| `log.entry` | none: emission order |

## Checks

`node --test tests/scripts/golden-schema.test.mjs` parses the schema and checks it against the catalogue, and
validates every `tests/golden/<scenario>.json` that exists against the schema. For each committed file it also
checks that:

- the file name is a catalogue scenario and the function sections match the scenario;
- every input id belongs to its own section and the section has every input id the catalogue lists for it;
- invocations, `failedMessages` and `batch-put` items are sorted, and `effects` are in canonical order;
- numbers follow the rounding rule, and no string or number looks like an ARN, a URL or an account ID.

The test doesn't yet require a file for every scenario, because none exists. The golden-file capture issue (#30)
commits all eight files, and it must switch the test to require every scenario's file (the constant at the top of
the test) in the same change.
