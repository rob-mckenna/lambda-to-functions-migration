# Test scenarios

The scenario catalogue shared by the AWS characterization tests and the Azure parity tests. Each scenario drives
the functions it touches with fixed inputs and produces **normalized effects**, saved as one golden file per
scenario. The effect model, normalization rules and file shape are in [`golden/README.md`](golden/README.md); the
machine-checkable shape is [`golden/schema.json`](golden/schema.json).

**Status.** This file and the schema are the contract. The functions, the characterization tests and the golden
files themselves come later, because effect values can only be captured from running code. Where the scenarios
leave a design choice to the function, it is listed under [Design decisions](#design-decisions) and the golden
file records the choice.

**Test data.** Batch files come from the deterministic generator (`node data/generate.mjs`, see
[`../data/README.md`](../data/README.md)), so every scenario input is reproducible. Fixture resources use opaque
names; nothing in a scenario needs an account ID or an ARN (see
[Normalization](golden/README.md#normalization)).

## Functions

| Function | Runtime | Test runner | Input event |
|---|---|---|---|
| `bx-intake-splitter` | Java 17 | JUnit 5 and Mockito | SQS records, each carrying an S3 `ObjectCreated` notification |
| `bx-record-validator` | Node.js 20, CommonJS | Node.js test runner | SQS records (batch up to 10, partial batch response) |
| `bx-status-publisher` | Node.js 22, ESM | Node.js test runner | DynamoDB Streams records (`MODIFY` and `REMOVE` only) |
| `bx-release-router` | Node.js 22, TypeScript | Node.js test runner | SQS records whose body is an SNS envelope |
| `bx-notify-sender` | Node.js 20, ESM | Node.js test runner | Asynchronous (`Event`) or synchronous (`RequestResponse`) invoke payload |
| `bx-status-reconciler` | Java 17, Powertools | JUnit 5 and Mockito | Scheduler event, hourly |

## Scenario catalogue

Functions are listed in pipeline order. That order is also the order golden-file tokens are numbered in.

| Scenario | Name | Functions touched | Golden file |
|---|---|---|---|
| `happy-path` | Happy path | `bx-intake-splitter`, `bx-record-validator`, `bx-status-publisher`, `bx-release-router`, `bx-notify-sender` | `tests/golden/happy-path.json` |
| `malformed-trailer` | Malformed trailer | `bx-intake-splitter` | `tests/golden/malformed-trailer.json` |
| `duplicate-delivery` | Duplicate delivery | `bx-intake-splitter`, `bx-release-router` | `tests/golden/duplicate-delivery.json` |
| `poison-record` | Poison record | `bx-record-validator`, `bx-status-publisher` | `tests/golden/poison-record.json` |
| `partner-timeout` | Partner timeout | `bx-notify-sender` | `tests/golden/partner-timeout.json` |
| `stuck-batch` | Stuck batch | `bx-status-reconciler`, `bx-notify-sender` | `tests/golden/stuck-batch.json` |
| `ttl-purge` | TTL purge | `bx-status-publisher` | `tests/golden/ttl-purge.json` |
| `concurrent-last-part` | Concurrent last-part completion | `bx-record-validator` | `tests/golden/concurrent-last-part.json` |

## Hazard matrix

The deliberate migration hazards, each mapped to at least one scenario and one function. A hazard marked
**Partial** has a facet no scenario can observe offline; the Notes column names it and says what checks it
instead. Hazard ids are stable (`H01` to `H13`).

| Id | Hazard | Scenarios | Functions | Status | Notes |
|---|---|---|---|---|---|
| `H01` | SNS envelope inside the SQS body (raw delivery off); the router double-parses | `happy-path`, `duplicate-delivery` | `bx-release-router` | Covered | Router inputs are SQS records whose body is the SNS notification envelope. The subscription's raw-delivery setting is template configuration |
| `H02` | SQS partial batch response (`batchItemFailures`) and a DLQ after three receives | `poison-record`, `happy-path` | `bx-record-validator` | Partial | The function's contract (the failing message in `failedMessages`, an empty list otherwise, same result at receive counts 1 to 3) is covered. SQS performs the move to the DLQ, so `maxReceiveCount: 3` is checked in the template assertion test (#23), not in a golden file |
| `H03` | DynamoDB Streams `REMOVE` events (TTL expiry) handled as `PURGED` | `ttl-purge` | `bx-status-publisher` | Covered | The TTL record carries the service `userIdentity`. The event filter that delivers only `MODIFY` and `REMOVE` is template configuration |
| `H04` | Conditional writes: `attribute_not_exists` (idempotent create) and a `version` check (optimistic concurrency) | `happy-path`, `duplicate-delivery`, `concurrent-last-part`, `stuck-batch` | `bx-intake-splitter`, `bx-release-router`, `bx-record-validator`, `bx-status-reconciler` | Covered | Both a condition that applies and one that fails appear as `item.write` effects |
| `H05` | GSI query by status with pagination (`LastEvaluatedKey`) | `stuck-batch` | `bx-status-reconciler` | Covered | The fixture returns at least two pages for one status |
| `H06` | Async invoke with retries and an on-failure destination | `happy-path`, `partner-timeout` | `bx-release-router`, `bx-notify-sender` | Partial | The `Event` invoke by the router (recorded as `handoff.send`) and the sender's failed result are covered. Lambda performs the retries and the delivery to `bx-notify-dlq`, so `MaximumRetryAttempts: 2` and the destination are checked in the template assertion test (#23) |
| `H07` | Sync invoke (`RequestResponse`) whose result the caller stores | `stuck-batch` | `bx-status-reconciler`, `bx-notify-sender` | Covered | The reconciler stores the `receiptId` the sender returns, recorded as a `handoff.send` with mode `sync` and a `response`. See the [Azure variance](#stuck-batch) |
| `H08` | Secrets Manager read with an in-memory cache | `stuck-batch`, `partner-timeout`, `happy-path` | `bx-notify-sender` | Covered | A cache hit shows as the absence of a `secret.read` in the second invocation of a warm instance. That is the AWS facet only: on Azure the value can come from a Key Vault reference, so `secret.read` may be absent, and the caching invariant becomes an infrastructure check (see [Azure counterparts](#azure-counterparts)) |
| `H09` | Outbound call from a VPC through NAT to an allow-listed partner endpoint, with a timeout, retry with jitter and an idempotency key | `happy-path`, `partner-timeout` | `bx-notify-sender` | Partial | Timeout, retries and the reused idempotency key are covered. The VPC attachment, NAT egress and the allow-list are infrastructure: `VpcConfig` is checked in the template assertion test (#23), and NAT egress and the allow-list are documented in the `aws/README.md` network section (#32) |
| `H10` | Configuration through environment variables holding ARNs, queue URLs and table names | `happy-path`, `stuck-batch` | `bx-intake-splitter`, `bx-record-validator`, `bx-status-publisher`, `bx-release-router`, `bx-notify-sender`, `bx-status-reconciler` | Covered | Every function runs against opaque environment values that never equal a logical name, and effects are recorded by logical name. A hard-coded name reaches the recorder as a name it can't map, and the recorder (#22) fails on it, so the hazard is really tested |
| `H11` | Powertools structured logging, EMF metrics and X-Ray tracing | `happy-path`, `stuck-batch` | `bx-record-validator`, `bx-status-publisher`, `bx-release-router`, `bx-notify-sender`, `bx-status-reconciler` | Partial | Logging (Node.js functions and the reconciler) and EMF metrics (reconciler) are `log.entry` and `metric.emit` effects. X-Ray active tracing can't be observed offline and is checked in the template assertion test (#23, `Tracing: Active`). The splitter has no Powertools |
| `H12` | Streaming a large object and writing several outputs | `happy-path` | `bx-intake-splitter` | Partial | The scenario streams the object in chunks that split lines and writes three part files. Bounded memory on a large file isn't a golden effect; the splitter's own bounded-memory unit test covers it (#24) |
| `H13` | Mixed module styles and runtimes (CommonJS, ESM, TypeScript; `nodejs20.x`, `nodejs22.x`, `java17`) | `happy-path`, `stuck-batch` | `bx-intake-splitter`, `bx-record-validator`, `bx-status-publisher`, `bx-release-router`, `bx-notify-sender`, `bx-status-reconciler` | Partial | Every module style runs in a scenario. The runtime identifiers are template configuration, checked in the template assertion test (#23) |

## Scenarios and inputs

### Input conventions

- An **input id** is `<scenario>/<function>/<nn>` and appears in the golden file as `invocations[].input`.
- **Source** is `authored` (the fixture is written by hand from the AWS event documentation, with the content
  below) or `chain` (the fixture is the AWS event envelope around an upstream golden effect, so the pipeline's
  real output feeds the next function). Chained inputs can't exist before the upstream golden file does.
- Event envelopes follow the AWS documentation: an
  [S3 event notification](https://docs.aws.amazon.com/AmazonS3/latest/userguide/notification-content-structure.html)
  carried in an SQS record body; an [SNS notification envelope](https://docs.aws.amazon.com/sns/latest/dg/sns-large-payload-raw-message-delivery.html)
  (raw message delivery disabled) in an SQS record body; a DynamoDB Streams record; an SQS batch for a
  [partial batch response](https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-errorhandling.html), returning
  `batchItemFailures` with `itemIdentifier` values; and a Lambda
  [`Invoke`](https://docs.aws.amazon.com/lambda/latest/api/API_Invoke.html) payload with `Event` or
  `RequestResponse`.
- **Fixtures** use stubs, not an AWS account: mocked AWS SDK v3 clients (Node.js), Mockito (Java), and an HTTP
  stub for the partner API. A DynamoDB test double that implements condition expressions and atomic counters is
  required wherever a scenario depends on conditional writes.
- **Clock and randomness** are injected. The partner stub and timers run on fake time, so no scenario waits.
- **Batch files** are generated with `node data/generate.mjs --seed 42 --records 10`. The file has 5 `NEW`,
  4 `CHANGE` and 1 `CLOSE` detail records, so the splitter writes three part files. Its trailer is
  `T|10|5|4|1|52435`.
- **Object key** for the fixture drop is `incoming/BX-601104.dat` in `bx-landing`, version ID `v-0001`.
- **Opaque environment values**: tests set every resource variable to an opaque value that never equals a logical
  name: an ARN-shaped value (for example `arn:aws:sqs:us-east-1:ACCOUNT_ID:opaque-bx-validate`) or a URL-shaped value
  (for example `https://sqs.us-east-1.example.test/ACCOUNT_ID/opaque-bx-validate`), with the literal `ACCOUNT_ID`;
  never a 12-digit number. The recorder (#22) maps each value back to its logical name and must fail on a
  resource name it can't map, so a function that hard-codes a name can't pass ([hazard H10](#hazard-matrix)).
- **Azure inputs**: the Azure parity tests build the same scenarios from Azure-shaped inputs (a Service Bus or
  Storage Queue message, an Event Grid `BlobCreated` event, a Cosmos DB change feed item) carrying the same content.
  An Event Grid `BlobCreated` event has no version id (it carries `eTag` and `sequencer`), so the batch id is derived
  from the blob name, as the object key's `BX-<n>` part. The Azure inputs are not listed here.

### `happy-path`

A valid file travels the whole pipeline to `NOTIFIED`.

| Input id | Function | Delivered as | Content | Source |
|---|---|---|---|---|
| `happy-path/bx-intake-splitter/01` | `bx-intake-splitter` | SQS record with one S3 `ObjectCreated` notification | The 10-record file above, served as a stream in 64-byte chunks so lines split across chunks. Pre-state: `bx-batches` empty | authored |
| `happy-path/bx-record-validator/01` | `bx-record-validator` | SQS batch of three, one per part | The part messages the splitter sent. Pre-state: the batch item the splitter wrote, status `RECEIVED`, counters zero | chain: splitter 01 |
| `happy-path/bx-status-publisher/01` | `bx-status-publisher` | Stream batch of two `MODIFY` records | A counter-only update (status unchanged), then `RECEIVED` to `VALIDATED`. One `MODIFY` record per applied `bx-batches` write in validator 01, so the batch is as long as that golden file's applied writes to `bx-batches` (counter-only updates, then the status update) | chain: validator 01 |
| `happy-path/bx-status-publisher/02` | `bx-status-publisher` | Stream batch of one `MODIFY` record | `VALIDATED` to `RELEASED` | chain: router 01 |
| `happy-path/bx-status-publisher/03` | `bx-status-publisher` | Stream batch of one `MODIFY` record | `RELEASED` to `NOTIFIED` | chain: sender 01 |
| `happy-path/bx-release-router/01` | `bx-release-router` | SQS record whose body is an SNS envelope | `batch.status.changed` for status `VALIDATED`, with the `status` message attribute. Pre-state: batch item at `VALIDATED`, version 1 | chain: publisher 01 |
| `happy-path/bx-notify-sender/01` | `bx-notify-sender` | Asynchronous invoke (`Event`) | The router's payload. Pre-state: secret `bx/partner-api` holds a placeholder; the partner stub answers success | chain: router 01 |

Invariants (the golden file must show them):

- Splitter: one `item.write` put with `not_exists` that applies; three `object.put` to `bx-staged`, one
  per record type, under the batch's key prefix, with 5, 4 and 1 lines; three `message.send` to `bx-validate`.
- Validator: `result.failedMessages` is empty; one `batch-put` into `bx-records` per part (10 items in
  all); counters updated per part; exactly one update sets `VALIDATED`, with a version condition, and it comes from
  the invocation's last part.
- Publisher: no `event.publish` for the counter-only update; one per status change, each with the `status`
  attribute; no event for a record whose status didn't change.
- Router: one `object.put` to `bx-releases` (manifest); one `item.write` update to `RELEASED` with
  `version_equals`; one `handoff.send` with mode `async`.
- Sender: one `secret.read` (allowed to be absent on Azure, see [Azure counterparts](#azure-counterparts)); one
  `http.call` POST with an `<IDEMPOTENCY_KEY:n>` token, attempt 1, response 2xx; one `item.write` storing the
  receipt and `NOTIFIED`.
- Powertools-based functions emit their `log.entry` effects with the `batchId` correlation.

### `malformed-trailer`

The trailer's total doesn't match the file, so the splitter must refuse it before staging anything. The refusal is
state, not a failure: the function returns `success`, so the message isn't retried or dead-lettered
([decision DP-1](#design-decisions)).

| Input id | Function | Delivered as | Content | Source |
|---|---|---|---|---|
| `malformed-trailer/bx-intake-splitter/01` | `bx-intake-splitter` | SQS record with one S3 `ObjectCreated` notification | The 10-record file with the trailer's total detail count changed from 10 to 11 (the per-action counts and the units total are untouched). Pre-state: `bx-batches` empty | authored |

Invariants:

- The result is `success` with no failed messages.
- No `object.put` to `bx-staged`, no `message.send` to `bx-validate` and no `handoff.send`.
- Two `item.write` effects on `bx-batches`, in this order: a `put` with `not_exists` that applies and creates the
  batch item at status `RECEIVED`, then an `update` with `version_equals` that sets `status` to `REJECTED` and
  `rejectReason` to `TRAILER_MISMATCH`.

### `duplicate-delivery`

Queues deliver at least once. The same message arrives twice and must not repeat its effects.

| Input id | Function | Delivered as | Content | Source |
|---|---|---|---|---|
| `duplicate-delivery/bx-intake-splitter/01` | `bx-intake-splitter` | SQS record with one S3 `ObjectCreated` notification | Same as `happy-path/bx-intake-splitter/01`. Pre-state: `bx-batches` empty | authored |
| `duplicate-delivery/bx-intake-splitter/02` | `bx-intake-splitter` | The identical SQS record again | Pre-state: the state after invocation 01 | authored |
| `duplicate-delivery/bx-release-router/01` | `bx-release-router` | SQS record whose body is an SNS envelope | `VALIDATED` event as in `happy-path/bx-release-router/01` | authored |
| `duplicate-delivery/bx-release-router/02` | `bx-release-router` | The identical SQS record again | Pre-state: the state after invocation 01 (status `RELEASED`, version incremented) | authored |

Invariants:

- Splitter 02: its create is `not_exists` with outcome `condition-failed`; no `message.send`, no
  `object.put` (the batch item is created first, so a duplicate stops there).
- Router 02: its `RELEASED` update is `version_equals` with outcome `condition-failed`; no `handoff.send`. Any
  `object.put` it makes has the same key and digest as in invocation 01.
- Neither duplicate returns an error result: a duplicate is a normal outcome.

### `poison-record`

One bad message in a validate batch must not fail the whole batch, and a bad record in the last part must reject
the batch.

| Input id | Function | Delivered as | Content | Source |
|---|---|---|---|---|
| `poison-record/bx-record-validator/01` | `bx-record-validator` | SQS batch of three, receive count 1 | Messages 1 and 3 are valid part messages (the `NEW` and `CLOSE` parts of the 10-record file). Message 2's body isn't valid JSON. Pre-state: the batch item at `RECEIVED`, counters zero | authored |
| `poison-record/bx-record-validator/02` | `bx-record-validator` | SQS batch of one (the poison message), receive count 2 | Same message as in 01 | authored |
| `poison-record/bx-record-validator/03` | `bx-record-validator` | SQS batch of one (the poison message), receive count 3 | Same message as in 01 | authored |
| `poison-record/bx-record-validator/04` | `bx-record-validator` | SQS batch of one | The last part of a three-part batch, with one detail record whose action is `REOPEN` (not `NEW`, `CHANGE` or `CLOSE`). A separate, hand-authored batch, not the 10-record file (the splitter never produces a `REOPEN` record). Pre-state: the other two parts completed | authored |
| `poison-record/bx-status-publisher/01` | `bx-status-publisher` | Stream batch of one `MODIFY` record | `RECEIVED` to `REJECTED` | chain: validator 04 |

Invariants:

- Validator 01, 02 and 03: `result.failedMessages` contains exactly the poison message's identifier (the
  `messageId` of the input message);
  in 01 the two valid parts are written and counted, and the batch isn't finalized. 02 and 03 give the same result.
  The move to the DLQ after the third receive is performed by SQS ([hazard H02](#hazard-matrix)).
- Validator 04: no failure is reported for the message (`failedMessages` is empty); the final-status update sets
  `REJECTED` with a condition.
- Publisher 01: one `event.publish` with the `status` attribute `REJECTED`.

### `partner-timeout`

The partner API doesn't answer in time.

| Input id | Function | Delivered as | Content | Source |
|---|---|---|---|---|
| `partner-timeout/bx-notify-sender/01` | `bx-notify-sender` | Asynchronous invoke (`Event`) | The router's payload for a `RELEASED` batch. The partner stub exceeds the timeout on every attempt. Fresh instance (module state reset) | authored |
| `partner-timeout/bx-notify-sender/02` | `bx-notify-sender` | Asynchronous invoke (`Event`) | Same payload. The stub exceeds the timeout on attempt 1 and succeeds on attempt 2. Fresh instance (module state reset), so it has its own `secret.read` | authored |

Invariants:

- Sender 01: at least two `http.call` effects with consecutive `attempt` numbers, the same `timeoutMs`, the outcome
  `timeout` and the same `<IDEMPOTENCY_KEY:1>` token; one `secret.read`; no receipt write and no `NOTIFIED`; the
  result is `error` with `errorType` `PartnerTimeout`: the sender throws, so the platform's retries and the failure
  destination apply ([hazard H06](#hazard-matrix), [decision DP-5](#design-decisions)).
- Sender 02: a `timeout` attempt followed by a `response` attempt with the same idempotency key token, then the
  receipt and `NOTIFIED` writes; the result is `success`.
- The idempotency key is deterministic from the batch id and the target, so invocations 01 and 02 use the same
  `<IDEMPOTENCY_KEY:1>` token (they share the same batch). Within one invocation, the retries reuse it too, and it is
  also the `idempotencyKey` in the notify payload.
- Jitter delays are never recorded.

### `stuck-batch`

The hourly reconciliation finds batches stuck past `STUCK_BATCH_HOURS` and nudges them through a synchronous
invoke.

| Input id | Function | Delivered as | Content | Source |
|---|---|---|---|---|
| `stuck-batch/bx-status-reconciler/01` | `bx-status-reconciler` | Scheduler event | Pre-state in `bx-batches`: two `RELEASED` batches older than `STUCK_BATCH_HOURS`, one `RELEASED` batch younger than it, and one `RECEIVED` batch whose counters disagree with `bx-records`. The `status-index` query for `RELEASED` returns two pages (the first has a `LastEvaluatedKey`). The sender stub returns a receipt | authored |
| `stuck-batch/bx-notify-sender/01` | `bx-notify-sender` | Synchronous invoke (`RequestResponse`) | The reconciler's payload for the first stuck batch. Fresh instance | chain: reconciler 01 |
| `stuck-batch/bx-notify-sender/02` | `bx-notify-sender` | Synchronous invoke (`RequestResponse`) | The reconciler's payload for the second stuck batch. The same warm instance as 01 | chain: reconciler 01 |

Invariants:

- Reconciler ([decision DP-2](#design-decisions)): two `item.query` effects on `status-index`, in this order.
  The stuck query has the key condition `{ "status": "RELEASED", "updatedAt": { "before": "<TIMESTAMP:1>" } }`
  (the age test is in the key condition, not a filter) and `pages` of at least 2. The drift query has the key
  condition `{ "status": "RECEIVED" }`. Then a recount query on `bx-records` for each `RECEIVED` batch; an
  `item.write` update with `version_equals` that corrects the drifted counters; two `handoff.send` effects with
  mode `sync`, each with a `response` holding the receipt; an `item.write` update storing each receipt, with
  `version_equals`; the young batch gets no hand-off.
- Reconciler metrics ([decision DP-4](#design-decisions)): two `metric.emit` effects, `StuckBatches` with value 2
  and dimension `Status` = `RELEASED`, and `DriftedBatches` with value 1 and dimension `Status` = `RECEIVED`, both
  unit `Count` in namespace `BatchExchange`.
- If the partner call fails, the sender throws, the reconciler sees the error and records no receipt, and the batch
  stays stuck for the next run ([decision DP-5](#design-decisions)). The shared idempotency key makes the retry
  safe. This failure isn't a golden input.
- Sender 01: one `secret.read`. Sender 02: no `secret.read` (the cache). Both return `{ receiptId }` as a token.
  On Azure the `secret.read` may be absent in both (Key Vault reference), and the caching check is an
  infrastructure check (see [Azure counterparts](#azure-counterparts)).
- The harness keeps module state between the two sender invocations, as a warm Lambda instance does.
- **Azure variance (D8).** The target design replaces the synchronous invoke with an asynchronous hand-off through
  the `notify` queue. On Azure the reconciler's `handoff.send` is then mode `async` with no `response`, and the
  receipt is stored when the sender completes, so the reconciler's receipt write and the sender's result differ
  from this golden file. The comparison rules are in the [parity rules](golden/README.md#parity-rules); the decision
  card decides whether a synchronous path is kept.

### `ttl-purge`

DynamoDB's TTL deletes an expired batch item and the stream reports it.

| Input id | Function | Delivered as | Content | Source |
|---|---|---|---|---|
| `ttl-purge/bx-status-publisher/01` | `bx-status-publisher` | Stream batch of one `REMOVE` record | Old image of a `NOTIFIED` batch item; `userIdentity` type `Service` and principal `dynamodb.amazonaws.com`, which is how [DynamoDB marks TTL deletions](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/time-to-live-ttl-streams.html) | authored |

Invariants: exactly one `event.publish`, with the `status` attribute `PURGED`, and nothing else besides logs.

### `concurrent-last-part`

Two invocations complete the last two parts of a batch at the same time. Only one may finalize it.

| Input id | Function | Delivered as | Content | Source |
|---|---|---|---|---|
| `concurrent-last-part/bx-record-validator/01` | `bx-record-validator` | SQS batch of one | The `CHANGE` part of the 10-record file. Pre-state: the `NEW` part is already counted; the `CLOSE` part is in flight | authored |
| `concurrent-last-part/bx-record-validator/02` | `bx-record-validator` | SQS batch of one | The `CLOSE` part, run interleaved with 01 on the same stateful DynamoDB test double | authored |

Invariants:

- Exactly one of the two invocations has an applied final-status update (`VALIDATED`); the other either makes no
  final-status write or has it as `condition-failed`.
- Neither returns a failed message for the lost race, and both results are `success`.
- Each writes its own part's items, and the counters add up to the batch's detail count once both finish.
- The harness interleaves the two deterministically (a barrier between the counter update and the final-status
  write) and releases invocation 01 first, so the winner is the same on every run.

## Design decisions

The scenarios fix the observable contract. These choices belong to the functions; the product owner decided each one,
and the golden file records the result. The AWS code and the Azure parity tests both follow them.

| Id | Decision | Used by |
|---|---|---|
| DP-1 | A malformed trailer isn't an error. The splitter returns `success` (no retry, no dead-letter) and stages nothing. It records the batch in two writes: it creates the batch item at `RECEIVED`, then updates it to `REJECTED` with a `rejectReason` | `malformed-trailer` |
| DP-2 | The reconciler runs two paginated `status-index` queries. `RELEASED` older than `STUCK_BATCH_HOURS` is stuck, and the age test is in the key condition, not a filter. `RECEIVED` is checked for counter drift against `bx-records` | `stuck-batch` |
| DP-3 | The part message to `bx-validate`, the `batch.status.changed` event, the release manifest and the notify payload are platform-neutral JSON bodies that carry `schemaVersion` and `batchId` (field lists below). The notify payload also carries a deterministic idempotency key derived from the batch id and the target. Platform envelopes (the EventBridge `detail` wrapper, Service Bus and Event Grid metadata) are excluded from golden comparison. The bodies are neither CloudEvents nor AWS-native shapes | all |
| DP-4 | The reconciler's metrics are `Count` metrics (`StuckBatches`, `DriftedBatches`) in namespace `BatchExchange` with the single dimension `Status`. There is no `FunctionName` dimension. AWS emits them as EMF; Azure emits them as Application Insights custom metrics through OpenTelemetry | `stuck-batch` |
| DP-5 | `bx-notify-sender` throws on a failed partner call on both paths. Asynchronous: the platform's retries and failure destination apply. Synchronous (the reconciler): the reconciler sees the error and the batch stays stuck for the next run. The shared idempotency key makes retries safe | `partner-timeout`, `stuck-batch` |
| DP-6 | Test environment values use the literal `ACCOUNT_ID` placeholder where an account would appear, and the golden files keep it. Environment values stay opaque and never equal a logical name. Any other 12-digit integer fails the golden check | all |

### Body shapes

Each body is JSON with `schemaVersion` (a string, `"1"`) and `batchId`. Field lists, not full schemas; the functions
(#24 to #29) fix the types.

| Body | Sent by, to | Fields besides `schemaVersion` and `batchId` |
|---|---|---|
| Part message | `bx-intake-splitter` to `bx-validate` | `partNumber`, `partCount`, `recordType`, `stagedObject` (the logical bucket and key of the staged part), `detailCount` |
| Batch status event | `bx-status-publisher` to `bx-batch-status` | `status`, `previousStatus` (set for a purge and a status change), `occurredAt` |
| Release manifest | `bx-release-router` to `bx-releases` (an `object.put`) | `partCount`, `detailCount`, `parts` (the logical object per part), `releasedAt` |
| Notify payload | `bx-release-router` to `bx-notify-sender` | `target`, `idempotencyKey`, `status`, `manifest` (the logical object in `bx-releases`) |

The `status` attribute that the router filters on stays a message attribute (SNS) or application property (Service
Bus) as well as a body field, so a subscription filter keeps working on both platforms.

## Azure counterparts

What each hazard becomes on Azure, and the check that covers it there. The hazard ids and meaning don't change: the
matrix above stays the contract, and this table adds the Azure behaviour a parity test or an infrastructure check
has to account for. A row marked "infrastructure" is not a golden-file comparison. The Azure-side infrastructure
checks are Terraform plan assertions under `tests/parity/` in milestone M3; no issue owns them yet, and each needs
one before M3 starts. Platform facts are from Microsoft Learn: the
[Service Bus message lock and delivery count](https://learn.microsoft.com/azure/service-bus-messaging/message-transfers-locks-settlement),
the [Service Bus trigger](https://learn.microsoft.com/azure/azure-functions/functions-bindings-service-bus-trigger),
[Event Grid delivery and retry](https://learn.microsoft.com/azure/event-grid/delivery-and-retry),
[Key Vault references](https://learn.microsoft.com/azure/app-service/app-service-key-vault-references) and the
[Cosmos DB change feed](https://learn.microsoft.com/azure/cosmos-db/change-feed).

| Id | On Azure | Check on the Azure side |
|---|---|---|
| `H01` | There is no SNS envelope. The status is a Service Bus application property on the topic message, so the router has no double parse | Parity on the router's input and the `event.publish` attribute; the AWS envelope itself isn't compared |
| `H02` | The Service Bus queue `maxDeliveryCount` of 3 moves the message to the DLQ with reason `MaxDeliveryCountExceeded`. The peek lock lasts at most 5 minutes and renews automatically; compare it with the function timeout, which defaults to 30 minutes on the Flex Consumption plan and has no maximum | `failedMessages` parity per message; infrastructure: `maxDeliveryCount`, lock duration and the function timeout in the plan |
| `H03` | The Cosmos DB change feed in latest-version mode reports no deletes and no old image, and orders changes per partition key only. A TTL purge needs a soft delete that stores `previousStatus` | Parity on the `PURGED` event; infrastructure: change feed mode and the TTL setting |
| `H04` | A conditional create is a 409 on an existing `id`; the version check is an ETag (`If-Match`) | Parity on `not_exists` and `version_equals` outcomes; `expectedVersion` isn't compared |
| `H05` | A query with continuation tokens; the status filter needs a composite index | Parity on item count and the multi-page flag; infrastructure: the composite index |
| `H06` | The `notify` queue has `maxDeliveryCount` 3 and a DLQ. Redelivery is immediate, whereas Lambda waits 1 then 2 minutes. An Event Grid leg retries on a schedule from 10 seconds to 24 hours, can deliver duplicates and needs a dead-letter destination | Infrastructure: queue settings, DLQ and any Event Grid dead-letter destination in the plan assertion |
| `H07` | The decision card replaces the synchronous call with an asynchronous hand-off; see the [stuck-batch variance](#stuck-batch) | Parity rule for `handoff.send` |
| `H08` | A Key Vault reference resolves into an app setting and the platform caches it for 24 hours, so the function never reads the secret and `secret.read` can be absent | Infrastructure: the Key Vault reference exists and the identity can read the secret (M3 reference app layer, #44 for the identity and role assignment) |
| `H09` | VNet integration and a NAT gateway give the allow-listed egress address | Infrastructure: the plan assertion on the subnet, the NAT gateway and the egress address |
| `H10` | Configuration is identity-based app settings and Key Vault references, with opaque values as on AWS | Parity through the name mapping; the harness fails on an unmappable name |
| `H11` | Metrics go through OpenTelemetry into Application Insights custom metrics (`Count` is unit `1`), with the same namespace and the single `Status` dimension ([DP-4](#design-decisions)); there is no X-Ray, and trace context has to cross the Event Grid and Service Bus hops | Parity on `log.entry` and `metric.emit`; infrastructure: Application Insights and the OpenTelemetry settings |
| `H12` | Java reads the blob as a stream and writes three blobs | The splitter's own bounded-memory unit test (#24), run against the Azure implementation |
| `H13` | Node.js 24 (v4 programming model) and Java 21 replace the mixed AWS runtimes | Infrastructure: runtime versions in the plan assertion |

## Checks

`node --test tests/scripts/golden-schema.test.mjs` checks that this file's hazard matrix covers all thirteen
hazards with known scenarios and functions, that every scenario's input ids use known functions, that the schema's
per-scenario function sections match the catalogue, that every Partial hazard cites an owning issue, that the Azure
counterparts table has a row for each hazard, and that any committed golden file meets the contract in
[`golden/README.md`](golden/README.md#checks) (canonical order included). The golden-file capture issue (#30)
commits the files and makes the test require one for every scenario.
