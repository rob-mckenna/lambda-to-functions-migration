# Migration complexity rubric

| | |
|---|---|
| **Used in** | Module 1 (Discover), Module 7 (Scale to the estate), Module 8 (Bring your own Lambda) and the estate inventory tool (`tools/inventory/`) |
| **Levels** | Simple, Simple+, Medium, Complex |
| **Verified on** | 2026-12-16 (every Azure and AWS statement links to its source in [Sources](#sources)) |
| **Reference scores** | One worked example is below. The scores for the whole lab estate are in the facilitator reference inventory (`docs/facilitator/reference-inventory.md`), which is re-checked against the built functions before the estate is frozen |

The rubric answers one question for each Lambda function: **how much of its migration is a known, mechanical
rewrite, and how much needs a design decision first?** You use the answer to order the work, pick golden functions
and decide which functions are safe to hand to Copilot cloud agent.

## Contents

- [How to score a function](#how-to-score-a-function)
- [Scoring rules](#scoring-rules)
- [Baseline work (not scored)](#baseline-work-not-scored)
- [Tiers](#tiers)
- [Dimensions](#dimensions)
- [Work out the level](#work-out-the-level)
- [Worked example](#worked-example)
- [Using the score](#using-the-score)
- [Sources](#sources)

## How to score a function

1. Read the function's handler, its entry in the SAM template (or CloudFormation or Terraform) and its event
   source configuration. The settings that matter most are `Events`, `EventInvokeConfig`,
   `ReservedConcurrentExecutions`, `ProvisionedConcurrencyConfig`, `PackageType`, `Layers`, `MemorySize` and
   any `FunctionResponseTypes` on an SQS event ([SAM function resource][aws-sam-function]).
2. Skip the [baseline work](#baseline-work-not-scored): every function needs it, so it doesn't tell functions apart.
3. Rate each of the eight [dimensions](#dimensions) from 0 to 4. Use the highest row that matches anything the
   function does, and follow the [scoring rules](#scoring-rules).
4. [Work out the level](#work-out-the-level) from the ratings, and count the drivers.
5. Write one line of justification per rated dimension. Flag anything the rubric doesn't cover with `unlisted-feature`,
   and use the other flags named in the dimension tables, such as `change-feed-semantics` and
   `runtime-outside-lab`, where they apply.

Record the result in your inventory, one row per function. `Top` is the number of dimensions rated at the level's
highest tier, and `Drivers` is the number of dimensions rated 1 or more:

```markdown
| Function | Trigger | Failure | Calls | Data | Secrets | Network | Observability | Runtime | Level | Top | Drivers | Flags |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| my-function | 1 | 0 | 0 | 1 | 0 | 0 | 1 | 0 | Simple | 3 | 3 | — |
```

## Scoring rules

1. **Score the source, not the target.** Rate what the Lambda function does today, not what you'd choose to build in
   Azure. A plain update by key is Data 0 even if you later add an `if-match` in Azure. Re-score if the Lambda code
   itself makes the update conditional.
2. **Score new work on the function that owns it.** Some Azure designs need work that doesn't exist in Lambda, such as
   a sweep that marks items before they expire. Rate it on the function that will own and run that work, not on the
   function whose behaviour exposed the gap.
3. **Unlisted features default to 3, with a flag.** Rate anything the tables don't cover 3 and flag it
   `unlisted-feature` for manual review. Put the rating in the dimension that matches what the feature is:
   - an event source goes in Trigger;
   - a call to an AWS service goes in Data, Secrets or Network, depending on whether it reads or writes data, handles
     a credential, or needs a particular network path;
   - a Lambda configuration setting goes in Runtime.

   The facilitator or your architect confirms or lowers the rating.

## Baseline work (not scored)

Every Lambda function in the lab gets these changes. They're covered once by the golden function of each archetype
and by the functions migration standards, so they don't count towards complexity:

- **Handler and runtime.** Rewrite the handler for the Azure Functions Node.js v4 programming model or the Java
  annotation model, and move to the lab's runtime versions (Node.js 24, Java 21; see
  [Tool and runtime versions](../versions.md)). CommonJS, ESM and plain Maven builds are all baseline. Node.js 20
  isn't available on Flex Consumption, so a Node.js 20 function moves two major versions
  ([Node.js developer guide][learn-node]; [Flex Consumption plan][learn-flex]).
- **Configuration.** Environment variables that hold table names, queue URLs and resource ARNs become app settings
  with Azure resource names or endpoints, and identity-based connections replace keys.
- **Identity.** The per-function IAM execution role becomes one user-assigned managed identity per function app
  with least-privilege data-plane roles (decision card D7).
- **Network.** A VPC-attached function that calls only AWS services through VPC endpoints becomes a function app
  with virtual network integration that reaches Azure services through private endpoints (D11).
- **Plain triggers and outputs.** An SQS queue whose body is the message itself becomes a Service Bus queue trigger
  (D3). A schedule becomes a timer trigger with an NCRONTAB expression, which runs in UTC unless you change the time
  zone ([timer trigger][learn-timer]). Sending to a queue or publishing to a topic becomes a Service Bus send; an
  SNS message attribute becomes an application property that subscription filters can match
  ([topics and subscriptions][learn-sb-topics]). Plain object reads and writes become Blob Storage reads and writes.
- **Simple dead-lettering.** An SQS dead-letter queue with `maxReceiveCount` becomes `maxDeliveryCount` and the
  queue's built-in dead-letter queue ([Service Bus dead-letter queues][learn-sb-dlq]).
- **Logs and tracing.** Console logging and X-Ray active tracing become Application Insights with OpenTelemetry
  (D12).

## Tiers

| Tier | Name | What it means |
|---|---|---|
| 0 | Baseline | Only baseline work, or the function doesn't use this dimension |
| 1 | Simple | A one-to-one rewrite inside the function. The mapping is known, and the parity tests catch mistakes |
| 2 | Simple+ | A known pattern that replaces behaviour AWS managed for you with a new Azure resource or code path, still inside the function app. A function whose highest tier is 2 is **Simple+**: it has one or more known pattern changes and nothing at tier 3 or above |
| 3 | Medium | A change that reaches outside the function: a new inbound contract for more than one caller, a platform dependency such as a static egress IP, a data-access redesign or a hosting change |
| 4 | Complex | No managed Azure equivalent. Both the function and the functions it talks to need a redesign, agreed through a decision card and an ADR. If Azure has a managed service for the job, even one that needs a data-model change, it's tier 3 |

## Dimensions

Card numbers (D1–D12) refer to the [decision cards](../decisions/cards/). A row lists what you see in the Lambda
function and what changes in Azure.

### 1. Trigger and input

| Tier | In the Lambda function | In Azure |
|---|---|---|
| 0 | SQS queue with a plain body; EventBridge schedule or `rate()` expression | Service Bus queue trigger; timer trigger (baseline) |
| 1 | S3 object notification delivered through SQS | Event Grid system topic → Service Bus queue → Service Bus trigger. The body becomes an Event Grid blob event, not an S3 event record, so field names and the idempotency key change. The event has an `eTag` and a `sequencer` but no version ID, so key on the blob URL plus `eTag` instead of the object key plus version ID ([blob event schema][learn-eg-blob]; [Event Grid to Service Bus][learn-eg-sb]; [S3 event notifications][aws-s3-events]; D5) |
| 1 | S3 object notification sent straight to the function. S3 invokes the function asynchronously, so also rate [Failure](#2-failure-handling-and-retries) (1 on the default settings) | The same Event Grid system topic, filtered by event type and by subject prefix or suffix in place of the S3 key filter, → Service Bus queue → Service Bus trigger (D5) ([S3 trigger][aws-s3-lambda]; [Event Grid filtering][learn-eg-filter]; [Event Grid to Service Bus][learn-eg-sb]) |
| 1 | SNS message in an SQS queue with raw message delivery off, so the body is a JSON envelope | Service Bus topic subscription; the message is the payload, so remove the envelope parsing ([SNS raw message delivery][aws-sns-raw]; D4) |
| 1 | SNS topic subscribed directly to the function (standard topics only). SNS invokes the function asynchronously, so also rate [Failure](#2-failure-handling-and-retries) (1 on the default settings) | Service Bus topic subscription with the function triggered from the subscription. The SNS record wrapper disappears, and a filter policy becomes a subscription filter on application properties ([SNS trigger][aws-sns-lambda]; [topics and subscriptions][learn-sb-topics]; D4) |
| 1 | EventBridge rule with an event pattern, on events that your own estate publishes. Rules invoke the function asynchronously, so also rate [Failure](#2-failure-handling-and-retries) (1 on the default settings) | An Event Grid system topic or custom topic with a subscription filter that delivers to a Service Bus queue. Rewrite the pattern as event types, a subject filter or advanced filters, and check that each pattern operator has a filter operator ([EventBridge rules][aws-eb-rules]; [Event Grid topics][learn-eg-topics]; [Event Grid filtering][learn-eg-filter]; [Event Grid to Service Bus][learn-eg-sb]; D4) |
| 1 | Function URL with `AuthType: NONE` | HTTP trigger with the `anonymous` authorization level ([function URL access control][aws-url-auth]; [HTTP trigger authorization levels][learn-http]) |
| 1 | DynamoDB Streams, with or without an event filter | Cosmos DB trigger (change feed) with a leases container. Flag `change-feed-semantics` when the function depends on the old image, on `REMOVE` events or TTL expiry, or on filtering by event name. See [change-feed semantics](#change-feed-semantics) ([change feed modes][learn-cf-modes]; [Lambda event filtering][aws-filtering]; D6) |
| 1 | API Gateway passing the request straight through | HTTP trigger ([migration guide][learn-migrate]) |
| 2 | Kinesis Data Streams event source mapping, where each record is independent | Event Hubs trigger. Checkpoints are per partition and the pointer advances whether or not the function throws, so Kinesis failure handling has no direct equivalent: also rate [Failure](#2-failure-handling-and-retries) (always 2 for a Kinesis mapping) ([Kinesis trigger][aws-kinesis]; [reliable Event Hubs processing][learn-eh-reliable]) |
| 2 | No event source: one other function calls it asynchronously (`InvocationType: Event`) | A new Service Bus queue trigger. One caller changes (D8) |
| 3 | Kinesis stream whose code relies on record order within a shard | Event Hubs keeps order only for events with the same partition key, so the partition key and partition count become design decisions. Flag for review ([Event Hubs partitions][learn-eh-partitions]; [Kinesis trigger][aws-kinesis]) |
| 3 | No event source: more than one function calls it, or any caller invokes it synchronously (`RequestResponse`) | A new trigger (usually a Service Bus queue), and every caller changes (D8) |
| 3 | API Gateway features beyond pass-through, such as authorizers, usage plans or a custom domain | A front-door decision: the function app itself or API Management ([migration guide][learn-migrate]) |
| 3 | Function URL with `AuthType: AWS_IAM`, where callers sign requests with their IAM identity | An authentication decision: Microsoft Entra authentication on the function app, or API Management, and every caller gets and sends an Entra token ([function URL access control][aws-url-auth]; [Entra authentication for Functions][learn-entra-auth]) |
| 3 | EventBridge rule on events that only AWS produces (for example CloudTrail or EC2 state changes) | No Azure source sends the same event. Decide what produces the event in Azure, or whether the function is needed. Flag for review ([EventBridge rules][aws-eb-rules]) |

#### Change-feed semantics

The Cosmos DB trigger in Node.js and Java reads the change feed in latest version mode only. That mode has no old
image, no delete events and no operation-type filter, and it coalesces intermediate updates. The
all-versions-and-deletes mode needs continuous backup, and the Functions trigger supports it for .NET only
([change feed modes][learn-cf-modes]; [current limitations][learn-cf-limits];
[Functions change feed modes][learn-cf-functions]). So the work moves:

- **Old image.** Compare against a field that the function stores, such as the last status it handled. A function that
  writes to the container it listens to triggers itself, so it needs a guard.
- **Deletes.** An explicit delete becomes a soft delete (a status or flag that the writer sets) followed by a TTL. The
  function that deletes the item sets the flag.
- **TTL expiry.** Both services delete an expired item without a writer, but a latest-version feed never shows the
  delete. A scheduled sweep has to mark the item before it expires. The sweep is new work, so it's scored on the
  function that owns it ([scoring rule 2](#scoring-rules)), not on the function that listens to the feed.
- **TTL clock.** The Cosmos DB `ttl` counts seconds from the item's last modification. The DynamoDB TTL attribute is an
  absolute epoch time, so every update to an item restarts the Cosmos DB clock ([time to live][learn-cosmos-ttl];
  [TTL in DynamoDB Streams][aws-ddb-ttl]).

The flag keeps the Trigger rating at 1 because the listener's own rewrite is one-to-one.

### 2. Failure handling and retries

| Tier | In the Lambda function | In Azure |
|---|---|---|
| 0 | Whole-message failure with a DLQ after `maxReceiveCount` | `maxDeliveryCount` and the built-in dead-letter queue (baseline) |
| 1 | Partial batch response (`ReportBatchItemFailures`, returning `batchItemFailures`) | One message per invocation, so a failure settles only that message. A Service Bus trigger completes the message when the function succeeds and abandons it when it fails. In Java and Node.js a batch trigger can't settle messages one by one: `autoComplete` must be `true` for languages other than C#, so one failure abandons the whole batch. Manual settlement in Node.js through SDK types is in preview, and Java has no equivalent, so use the generally available route: `cardinality: one`, the default, with `maxConcurrentCalls` set for throughput. Don't build an SQS-shaped `batchItemFailures` response. Let the invocation fail (throw), so the trigger abandons only that message. Work that outlives the lock renewal window (`maxAutoLockRenewalDuration` in `host.json`, 5 minutes by default, which applies only to functions that receive one message at a time) needs that setting raised ([SQS partial batch response][aws-sqs-batch]; [Service Bus trigger][learn-sb-trigger]; [Service Bus host.json settings][learn-sb-host]; [PeekLock behaviour][learn-sb-peeklock]; D3) |
| 1 | Asynchronous invocation with the default retries (two, or `MaximumRetryAttempts` and `MaximumEventAgeInSeconds` set to other values) and no on-failure destination or DLQ. S3, SNS, EventBridge and another function calling with `InvocationType: Event` all invoke this way. Lambda discards an event that fails every attempt or ages out | The function reads from a Service Bus queue, or a topic subscription for SNS. Set `maxDeliveryCount` to the Lambda attempt count (the first try plus the retries, so 3 by default; the Service Bus default is 10). A message that fails every attempt moves to the queue's dead-letter queue instead of being discarded, so add a parity test that checks for the dead-lettered message, and agree who reads the dead-letter queue, because nothing empties it. For S3 and EventBridge, Event Grid delivers the event to the queue and retries that delivery for up to 24 hours or 30 attempts by default, then drops the event unless you configure a dead-letter storage account ([async invocation][aws-async]; [async error handling][aws-async-errors]; [async error settings][aws-async-config]; [maximum delivery count][learn-sb-maxdelivery]; [Event Grid retry][learn-eg-retry]; [Event Grid dead-lettering][learn-eg-dlq]; D4, D5, D8) |
| 2 | Asynchronous invocation with an on-failure destination or DLQ, or code that depends on the retry delay | The queue's built-in dead-letter queue replaces the destination or DLQ. Whatever consumed the destination, such as an alert or a reprocessing function, now reads the dead-letter queue, where messages carry `DeadLetterReason` and `DeadLetterErrorDescription` instead of Lambda's failure record. Lambda waits one minute, then two, between async retries, but a Service Bus abandon releases the message for immediate redelivery, so rebuild the wait yourself, for example by re-sending the message with a scheduled enqueue time ([async error handling][aws-async-errors]; [dead-letter queues][learn-sb-dlq]; [settlement][learn-sb-settle]; [scheduled messages][learn-sb-sched]; D8) |
| 2 | Kinesis event source mapping that handles failure for the whole batch: a failed batch is retried and blocks its shard, by default until the records expire (`MaximumRetryAttempts` and `MaximumRecordAgeInSeconds` default to `-1`), with optional `BisectBatchOnFunctionError` and an on-failure destination | An Event Hubs trigger moves its checkpoint after the function finishes, with or without an exception, so an unhandled failure loses events instead of retrying them. Set a retry policy (fixed delay or exponential backoff), which holds the checkpoint until the retries finish, as the Kinesis retry did; a `maxRetryCount` of `-1` retries forever. The retry count is lost if the instance fails, and the new instance starts again from zero. Catch errors inside the function and send the events that still fail to a Service Bus queue or a store you own, in place of the on-failure destination. Bisecting has no equivalent, so handle each event in its own try and catch to isolate a bad record ([Kinesis trigger][aws-kinesis]; [Kinesis mapping parameters][aws-kinesis-params]; [reliable Event Hubs processing][learn-eh-reliable]; [retry policies][learn-retry]) |
| 2 | Partial batch failure reporting on a stream (Kinesis `ReportBatchItemFailures`, returning `batchItemFailures`) | There is no per-record response. The Event Hubs trigger moves its checkpoint after the function finishes, so there's nothing to return: handle each event in its own try and catch, send the events that fail to a Service Bus queue or a store you own, and let the function finish so the checkpoint advances. A retry policy reruns the whole batch, not just the failed records, so the processing must be idempotent ([Kinesis partial batch response][aws-kinesis-batch]; [reliable Event Hubs processing][learn-eh-reliable]; [retry policies][learn-retry]) |
| 3 | Ordering the code relies on (FIFO queues, stream shard order) or retry logic spread across several functions | Flag for review: sessions or a redesign (D3) |

### 3. Calls to other functions

| Tier | In the Lambda function | In Azure |
|---|---|---|
| 0 | No calls to other functions | — |
| 2 | Asynchronous `Invoke` (`InvocationType: Event`) | A send to a Service Bus queue that the other function triggers on ([Invoke API][aws-invoke]; D8) |
| 3 | Synchronous `Invoke` (`RequestResponse`, the default) where the caller only checks success or failure | Redesign to an asynchronous send, so the caller no longer waits (D8) |
| 4 | Synchronous `Invoke` whose response the caller uses or stores | No managed equivalent. Either redesign to asynchronous with the result written back by the called function, or call HTTPS behind a private endpoint with an Entra token from the caller's managed identity. Both functions, and their tests, change (D8) |

### 4. Data access and consistency

| Tier | In the Lambda function | In Azure |
|---|---|---|
| 0 | Get and put by key, including a plain update by key; plain S3 get and put | Cosmos DB point read and upsert; Blob Storage read and write (baseline). If the Lambda code makes an update conditional, rate it 1 |
| 1 | Conditional create (`attribute_not_exists`) or a version check in a condition expression | A create that fails with 409 (conflict) when the item exists; an `if-match` on the item's `_etag`, which fails with 412 ([condition expressions][aws-ddb-conditions]; [optimistic concurrency][learn-cosmos-occ]; [transactional batch][learn-cosmos-batch]; D6) |
| 1 | Atomic counters, `BatchWriteItem` with an unprocessed-item retry, streaming a large object or writing several outputs | Partial document update with `Increment`; bulk or per-item writes with the same retry behaviour; Blob Storage streams ([partial document update][learn-cosmos-patch]; D6, D10) |
| 3 | A query on a secondary index with pagination (`LastEvaluatedKey`), or a function that reads more than one table and writes back with a version check to items that other functions also write | A query with a composite index and continuation tokens, usually across partitions, and conflict handling for concurrent writers ([DynamoDB query pagination][aws-ddb-paging]; [composite indexes][learn-cosmos-composite]; [pagination][learn-cosmos-paging]; D6) |
| 4 | Transactions that span items with different partition keys (`TransactWriteItems`) | Cosmos DB transactions cover a single logical partition only, and there's no managed cross-partition transaction, so the data model or the workflow changes ([transactional batch][learn-cosmos-batch]; D6) |

### 5. Secrets and configuration

| Tier | In the Lambda function | In Azure |
|---|---|---|
| 0 | Environment variables with names, URLs and ARNs | App settings (baseline) |
| 2 | Reads a secret at runtime (for example from Secrets Manager), often with an in-memory cache | A Key Vault reference resolved with the app's user-assigned identity (`keyVaultReferenceIdentity`, which applies to every reference in the app). The platform resolves the reference into an app setting, so the function reads a setting and never calls Key Vault: the in-memory cache goes, and so does any test that expects a secret read. Values are cached and refetched every 24 hours, or when the app's configuration changes, so a rotated secret can take up to a day to arrive. If the target accepts Entra ID, remove the secret instead ([Key Vault references][learn-kv-refs]; [migration guide][learn-migrate]; D7) |
| 3 | Assumes another role at runtime, or rotates its own secrets | Flag for review: an identity design decision (D7) |

### 6. Network and egress

| Tier | In the Lambda function | In Azure |
|---|---|---|
| 0 | Calls only AWS services through VPC endpoints | Private endpoints and private DNS (baseline) |
| 1 | Calls a public endpoint that doesn't restrict the caller's address | The call leaves through the virtual network; Flex Consumption routes all outbound traffic through the integrated virtual network ([networking options][learn-net]; D11) |
| 3 | Calls an endpoint that allow-lists the caller's IP address (for example through a NAT gateway) | A NAT gateway on the integration subnet for a stable outbound IP, and a change to the partner's allow-list. A NAT gateway belongs to a subnet, so every app on that subnet shares the allow-listed address. Give the function its own app and its own integration subnet, which also gives it its own egress, secret and rate-limit boundary ([NAT gateway][learn-nat]; [networking options][learn-net]; D2, D11) |

### 7. Observability

| Tier | In the Lambda function | In Azure |
|---|---|---|
| 0 | Console logs and X-Ray active tracing | Application Insights and OpenTelemetry, enabled with `"telemetryMode": "OpenTelemetry"` in `host.json` (baseline) ([OpenTelemetry with Azure Functions][learn-otel-functions]) |
| 1 | Powertools structured logging | Structured logs with the same keys (for example `batchId`) as custom dimensions (D12) |
| 2 | EMF or Powertools custom metrics that dashboards or alarms depend on | OpenTelemetry custom metrics, with the dashboards and alerts rebuilt ([embedded metric format][aws-emf]; [OpenTelemetry with Azure Functions][learn-otel-functions]; [OpenTelemetry custom telemetry][learn-otel]; D12) |

### 8. Runtime, packaging and hosting

| Tier | In the Lambda function | In Azure |
|---|---|---|
| 0 | A zip package on a runtime that Functions supports: Node.js and Java, which the lab teaches, and also Python, .NET and Go (including a Go binary on `provided.al2` or `provided.al2023`), which have Functions workers on Flex Consumption but no lab golden function. Flag these three `runtime-outside-lab` | Baseline. Check the worker's trigger and binding support for the language ([supported languages][learn-languages]; [Go hosting plan support][learn-go]) |
| 1 | A build step the package must reproduce (TypeScript, a bundler); Lambda layers; provisioned concurrency | The same build in the deployment pipeline; layer contents folded into the deployment package; always-ready instances ([Node.js developer guide][learn-node]; [Lambda layers][aws-layers]; [migration guide][learn-migrate]; [Flex Consumption plan][learn-flex]; D1, D10) |
| 2 | Reserved concurrency used as a throttle | A function app of its own with a maximum instance count; Functions has no per-function reserved concurrency ([reserved concurrency][aws-reserved]; [migration guide][learn-migrate]; D1, D2) |
| 3 | More than 4,096 MB of memory, a container image, or an OS-only runtime with no Functions worker (`provided.al2` or `provided.al2023`, for example a Rust binary) | More memory means another hosting plan, because Flex Consumption instances are 512, 2,048 or 4,096 MB while Lambda allows up to 10,240 MB. A container image on Flex Consumption is in preview and doesn't support the Service Bus extension or Java, so for a Service Bus-triggered function plan on another plan. An OS-only runtime with no worker becomes a custom handler ([Flex Consumption instance sizes][learn-flex-sizes]; [Flex Consumption containers][learn-flex-containers]; [Lambda memory][aws-memory]; [Lambda runtimes][aws-runtimes]; [custom handlers][learn-custom-handlers]; [deployment technologies][learn-deploy]; [migration guide][learn-migrate]; D1) |

## Work out the level

1. **Level = the highest tier in any dimension.** Highest tier 0 or 1 → **Simple**. Highest tier 2 →
   **Simple+**. Highest tier 3 → **Medium**. Highest tier 4 → **Complex**.
2. **Drivers = the number of dimensions rated 1 or more.** **Top = the number of dimensions rated at the level's
   highest tier**. A function rated 0 in every dimension is still **Simple**, with Top 0 and Drivers 0. Don't compare
   either count across levels, and never use them to move a function to another level.
3. **Order within a level by Top, then Drivers, then the sum of the eight ratings, fewest first.** Top comes first
   because one more tier-3 dimension is a bigger change than several tier-1 rewrites. So a function with one tier-3
   dimension and four tier-1 dimensions comes before a function with two tier-3 dimensions. A Simple+ function with two
   tier-2 dimensions comes after one with a single tier-2 dimension. So the all-zero Simple function sorts first
   within Simple.
4. **Anything the rubric doesn't cover** follows [scoring rule 3](#scoring-rules): rate it 3 and flag it for manual
   review.

The highest tier decides the level because one redesign makes a function hard, however small the rest is. Many
small, known rewrites are still a mechanical migration. Adding the tiers up would get this wrong: it can rate a function
with several design choices above one whose single stored synchronous call has no managed Azure equivalent.

## Worked example

The [lab estate](../../aws/README.md) is deliberately harder than a typical one, where roughly nine functions in
ten are simple, so that every common pattern shows up at least once. The scores for all of its functions are in the
facilitator reference inventory. This example is one Simple function from the estate.

### `bx-intake-splitter` — Simple

| Trigger | Failure | Calls | Data | Secrets | Network | Observability | Runtime | Level | Top | Drivers |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | **Simple** | 2 | 2 |

- **Trigger 1.** S3 `ObjectCreated` notifications arrive through SQS. In Azure they arrive as Event Grid blob events
  through a Service Bus queue, so the parsing changes. Event Grid blob events have no version ID, so the idempotency key
  (object key plus version ID) is rebuilt from the blob URL and `eTag`.
- **Data 1.** The idempotent batch create (`attribute_not_exists`) becomes a create that fails with 409 on a
  duplicate. Streaming the file and writing one part file per record type become Blob Storage streams.
- Java 17 with Maven, the SQS sends and the X-Ray tracing are baseline.

## Using the score

- **Module 1.** Score every function in the estate. The module gate checks that every function has a level.
- **Module 7.** Start the waves with Simple functions and order each wave with the
  [ordering rule](#work-out-the-level): fewest Top, then fewest drivers, then the lowest sum. Promote the first migrated
  function of each archetype to a golden function before the rest of its wave. The function you hand to Copilot
  cloud agent in this module is a Simple one that follows a golden function. Medium and Complex functions need their
  decision cards and ADRs first.
- **Module 8.** Pick one Simple and one Medium function from your own estate. Flag anything the rubric doesn't
  cover and bring it to the facilitator.
- **Migration issues.** The complexity field in the Lambda migration issue template takes the level.

## Sources

Microsoft Learn:

- [Migrate AWS Lambda workloads to Azure Functions][learn-migrate]
- [Azure Functions Node.js developer guide][learn-node]
- [Supported languages in Azure Functions][learn-languages]
- [Azure Functions custom handlers][learn-custom-handlers]
- [Azure Functions Go developer reference: hosting plan support][learn-go]
- [Flex Consumption plan hosting][learn-flex] and its [instance sizes][learn-flex-sizes]
- [Flex Consumption containers: preview limitations][learn-flex-containers]
- [Azure Functions deployment technologies][learn-deploy]
- [Timer trigger: NCRONTAB expressions][learn-timer]
- [Service Bus trigger for Azure Functions][learn-sb-trigger]
- [Service Bus bindings for Azure Functions: host.json settings][learn-sb-host]
- [Service Bus trigger: peek-lock behaviour][learn-sb-peeklock]
- [Service Bus message transfers, locks and settlement][learn-sb-settle]
- [Service Bus scheduled messages][learn-sb-sched]
- [Service Bus dead-letter queues][learn-sb-dlq] and the [maximum delivery count][learn-sb-maxdelivery]
- [Service Bus topics and subscriptions][learn-sb-topics]
- [Event Hubs trigger: reliable event processing][learn-eh-reliable]
- [Event Hubs features: mapping of events to partitions][learn-eh-partitions]
- [Azure Functions error handling and retries: retry policies][learn-retry]
- [Azure Functions HTTP trigger: authorization levels][learn-http]
- [Microsoft Entra authentication for App Service and Azure Functions][learn-entra-auth]
- [Event Grid: Blob Storage event schema][learn-eg-blob]
- [Event Grid: Service Bus as an event handler][learn-eg-sb]
- [Event Grid: message delivery and retry policy][learn-eg-retry] and [dead-letter events][learn-eg-dlq]
- [Event Grid: event filtering for subscriptions][learn-eg-filter]
- [Event Grid: system topics and custom topics][learn-eg-topics]
- [Cosmos DB change feed modes][learn-cf-modes]
- [Cosmos DB change feed design patterns: current limitations][learn-cf-limits]
- [Cosmos DB change feed with Azure Functions: change feed modes][learn-cf-functions]
- [Cosmos DB time to live][learn-cosmos-ttl]
- [Cosmos DB optimistic concurrency control][learn-cosmos-occ]
- [Cosmos DB transactional batch][learn-cosmos-batch]
- [Cosmos DB partial document update][learn-cosmos-patch]
- [Cosmos DB composite indexes][learn-cosmos-composite]
- [Cosmos DB pagination and continuation tokens][learn-cosmos-paging]
- [Key Vault references for App Service and Azure Functions][learn-kv-refs]
- [Azure Functions networking options: outbound virtual network integration][learn-net]
- [Control Azure Functions outbound IP with a NAT gateway][learn-nat]
- [Use OpenTelemetry with Azure Functions][learn-otel-functions]
- [Azure Monitor OpenTelemetry: collect custom telemetry][learn-otel]

AWS documentation:

- [AWS SAM `AWS::Serverless::Function`][aws-sam-function]
- [Lambda: handling errors for an SQS event source (partial batch response)][aws-sqs-batch]
- [Lambda: asynchronous invocation][aws-async]
- [Lambda: errors and retries with asynchronous invocation][aws-async-errors]
- [Lambda: error handling settings for asynchronous invocation][aws-async-config]
- [Lambda `Invoke` API][aws-invoke]
- [Lambda event filtering][aws-filtering]
- [Lambda layers][aws-layers]
- [Lambda memory][aws-memory]
- [Lambda reserved concurrency][aws-reserved]
- [Lambda runtimes (OS-only runtimes)][aws-runtimes]
- [S3 event notifications][aws-s3-events]
- [Using Lambda with Amazon S3][aws-s3-lambda]
- [SNS raw message delivery][aws-sns-raw]
- [Using Lambda with Amazon SNS][aws-sns-lambda]
- [Using Lambda with Amazon Kinesis][aws-kinesis]
- [Lambda: Kinesis event source mapping parameters][aws-kinesis-params]
- [Lambda: partial batch response with Kinesis][aws-kinesis-batch]
- [Amazon EventBridge rules][aws-eb-rules]
- [Control access to Lambda function URLs][aws-url-auth]
- [DynamoDB Streams and TTL][aws-ddb-ttl]
- [DynamoDB condition expressions][aws-ddb-conditions]
- [DynamoDB query pagination][aws-ddb-paging]
- [CloudWatch embedded metric format][aws-emf]

[learn-migrate]: https://learn.microsoft.com/azure/azure-functions/migration/migrate-aws-lambda-to-azure-functions
[learn-node]: https://learn.microsoft.com/azure/azure-functions/functions-reference-node
[learn-languages]: https://learn.microsoft.com/azure/azure-functions/supported-languages
[learn-custom-handlers]: https://learn.microsoft.com/azure/azure-functions/functions-custom-handlers
[learn-go]: https://learn.microsoft.com/azure/azure-functions/functions-reference-go#hosting-plan-support
[learn-flex]: https://learn.microsoft.com/azure/azure-functions/flex-consumption-plan
[learn-flex-sizes]: https://learn.microsoft.com/azure/azure-functions/flex-consumption-plan#instance-sizes
[learn-flex-containers]: https://learn.microsoft.com/azure/azure-functions/flex-consumption-os-level-dependencies#preview-limitations
[learn-deploy]: https://learn.microsoft.com/azure/azure-functions/functions-deployment-technologies
[learn-timer]: https://learn.microsoft.com/azure/azure-functions/functions-bindings-timer#ncrontab-expressions
[learn-sb-trigger]: https://learn.microsoft.com/azure/azure-functions/functions-bindings-service-bus-trigger#configuration
[learn-sb-peeklock]: https://learn.microsoft.com/azure/azure-functions/functions-bindings-service-bus-trigger#peeklock-behavior
[learn-sb-host]: https://learn.microsoft.com/azure/azure-functions/functions-bindings-service-bus#hostjson-settings
[learn-sb-maxdelivery]: https://learn.microsoft.com/azure/service-bus-messaging/service-bus-dead-letter-queues#maximum-delivery-count
[learn-sb-settle]: https://learn.microsoft.com/azure/service-bus-messaging/message-transfers-locks-settlement#settling-receive-operations
[learn-sb-sched]: https://learn.microsoft.com/azure/service-bus-messaging/message-sequencing#scheduled-messages
[learn-sb-dlq]: https://learn.microsoft.com/azure/service-bus-messaging/service-bus-dead-letter-queues
[learn-sb-topics]: https://learn.microsoft.com/azure/service-bus-messaging/service-bus-queues-topics-subscriptions#topics-and-subscriptions
[learn-eh-reliable]: https://learn.microsoft.com/azure/azure-functions/functions-reliable-event-processing#how-the-event-hubs-trigger-consumes-events
[learn-eh-partitions]: https://learn.microsoft.com/azure/event-hubs/event-hubs-features#mapping-of-events-to-partitions
[learn-retry]: https://learn.microsoft.com/azure/azure-functions/functions-bindings-error-pages#retry-policies
[learn-http]: https://learn.microsoft.com/azure/azure-functions/functions-bindings-http-webhook-trigger#usage
[learn-entra-auth]: https://learn.microsoft.com/azure/app-service/configure-authentication-provider-aad#authorize-requests
[learn-eg-blob]: https://learn.microsoft.com/azure/event-grid/event-schema-blob-storage
[learn-eg-sb]: https://learn.microsoft.com/azure/event-grid/handler-service-bus#service-bus-queues
[learn-eg-retry]: https://learn.microsoft.com/azure/event-grid/delivery-and-retry#retry-policy
[learn-eg-dlq]: https://learn.microsoft.com/azure/event-grid/delivery-and-retry#dead-letter-events
[learn-eg-filter]: https://learn.microsoft.com/azure/event-grid/event-filtering#subject-filtering
[learn-eg-topics]: https://learn.microsoft.com/azure/event-grid/system-topics
[learn-cf-modes]: https://learn.microsoft.com/azure/cosmos-db/change-feed-modes
[learn-cf-limits]: https://learn.microsoft.com/azure/cosmos-db/change-feed-design-patterns#current-limitations
[learn-cf-functions]: https://learn.microsoft.com/azure/cosmos-db/change-feed-functions#change-feed-modes
[learn-cosmos-ttl]: https://learn.microsoft.com/azure/cosmos-db/how-to-time-to-live
[learn-cosmos-occ]: https://learn.microsoft.com/azure/cosmos-db/database-transactions-optimistic-concurrency#optimistic-concurrency-control
[learn-cosmos-batch]: https://learn.microsoft.com/azure/cosmos-db/transactional-batch
[learn-cosmos-patch]: https://learn.microsoft.com/azure/cosmos-db/partial-document-update
[learn-cosmos-composite]: https://learn.microsoft.com/azure/cosmos-db/how-to-manage-indexing-policy#composite-indexing-policy-examples
[learn-cosmos-paging]: https://learn.microsoft.com/cosmos-db/query/pagination#continuation-tokens
[learn-kv-refs]: https://learn.microsoft.com/azure/app-service/app-service-key-vault-references
[learn-net]: https://learn.microsoft.com/azure/azure-functions/functions-networking-options#virtual-network-integration-outbound
[learn-nat]: https://learn.microsoft.com/azure/azure-functions/functions-how-to-use-nat-gateway
[learn-otel]: https://learn.microsoft.com/azure/azure-monitor/app/opentelemetry-add-modify#collect-custom-telemetry
[learn-otel-functions]: https://learn.microsoft.com/azure/azure-functions/opentelemetry-howto#enable-opentelemetry-in-the-functions-host
[aws-sam-function]: https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/sam-resource-function.html
[aws-sqs-batch]: https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-errorhandling.html
[aws-async]: https://docs.aws.amazon.com/lambda/latest/dg/invocation-async.html
[aws-async-errors]: https://docs.aws.amazon.com/lambda/latest/dg/invocation-async-error-handling.html
[aws-async-config]: https://docs.aws.amazon.com/lambda/latest/dg/invocation-async-configuring.html
[aws-invoke]: https://docs.aws.amazon.com/lambda/latest/api/API_Invoke.html
[aws-filtering]: https://docs.aws.amazon.com/lambda/latest/dg/invocation-eventfiltering.html
[aws-layers]: https://docs.aws.amazon.com/lambda/latest/dg/chapter-layers.html
[aws-memory]: https://docs.aws.amazon.com/lambda/latest/dg/configuration-memory.html
[aws-reserved]: https://docs.aws.amazon.com/lambda/latest/dg/configuration-concurrency.html
[aws-runtimes]: https://docs.aws.amazon.com/lambda/latest/dg/runtimes-provided.html
[aws-s3-lambda]: https://docs.aws.amazon.com/lambda/latest/dg/with-s3.html
[aws-sns-lambda]: https://docs.aws.amazon.com/lambda/latest/dg/with-sns.html
[aws-kinesis]: https://docs.aws.amazon.com/lambda/latest/dg/with-kinesis.html
[aws-kinesis-params]: https://docs.aws.amazon.com/lambda/latest/dg/services-kinesis-parameters.html
[aws-kinesis-batch]: https://docs.aws.amazon.com/lambda/latest/dg/services-kinesis-batchfailurereporting.html
[aws-eb-rules]: https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-rules.html
[aws-url-auth]: https://docs.aws.amazon.com/lambda/latest/dg/urls-auth.html
[aws-s3-events]: https://docs.aws.amazon.com/AmazonS3/latest/userguide/EventNotifications.html
[aws-sns-raw]: https://docs.aws.amazon.com/sns/latest/dg/sns-large-payload-raw-message-delivery.html
[aws-ddb-ttl]: https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/time-to-live-ttl-streams.html
[aws-ddb-conditions]: https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Expressions.ConditionExpressions.html
[aws-ddb-paging]: https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Query.Pagination.html
[aws-emf]: https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch_Embedded_Metric_Format.html
