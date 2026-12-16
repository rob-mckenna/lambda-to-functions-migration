# Migration complexity rubric

| | |
|---|---|
| **Used in** | Module 1 (Discover), Module 7 (Scale to the estate), Module 8 (Bring your own Lambda) and the estate inventory tool (`tools/inventory/`) |
| **Levels** | Simple, Simple+, Medium, Complex |
| **Verified on** | 2026-12-16 (every Azure and AWS statement links to its source in [Sources](#sources)) |
| **Reference scores** | Scored from the function specifications of the lab estate. They're re-checked against the built functions and their characterization scenarios before the estate is frozen |

The rubric answers one question for each Lambda function: **how much of its migration is a known, mechanical
rewrite, and how much needs a design decision first?** You use the answer to order the work, pick golden functions
and decide which functions are safe to hand to Copilot cloud agent.

## Contents

- [How to score a function](#how-to-score-a-function)
- [Baseline work (not scored)](#baseline-work-not-scored)
- [Tiers](#tiers)
- [Dimensions](#dimensions)
- [Work out the level](#work-out-the-level)
- [Reference estate scores](#reference-estate-scores)
- [Using the score](#using-the-score)
- [Sources](#sources)

## How to score a function

1. Read the function's handler, its entry in the SAM template (or CloudFormation or Terraform) and its event
   source configuration. The settings that matter most are `Events`, `EventInvokeConfig`,
   `ReservedConcurrentExecutions`, `ProvisionedConcurrencyConfig`, `PackageType`, `Layers`, `MemorySize` and
   any `FunctionResponseTypes` on an SQS event ([SAM function resource][aws-sam-function]).
2. Skip the [baseline work](#baseline-work-not-scored): every function needs it, so it doesn't tell functions apart.
3. Rate each of the eight [dimensions](#dimensions) from 0 to 4. Use the highest row that matches anything the
   function does.
4. [Work out the level](#work-out-the-level) from the ratings, and count the drivers.
5. Write one line of justification per rated dimension, and flag anything the rubric doesn't cover.

Record the result in your inventory, one row per function:

```markdown
| Function | Trigger | Failure | Calls | Data | Secrets | Network | Observability | Runtime | Level | Drivers | Flags |
|---|---|---|---|---|---|---|---|---|---|---|---|
| my-function | 1 | 0 | 0 | 1 | 0 | 0 | 1 | 0 | Simple | 3 | — |
```

## Baseline work (not scored)

Every Lambda function in the lab gets these changes. They're covered once by the golden function of each archetype
and by the functions migration standards, so they don't count towards complexity:

- **Handler and runtime.** Rewrite the handler for the Azure Functions Node.js v4 programming model or the Java
  annotation model, and move to the lab's runtime versions (Node.js 24, Java 21; see
  [Tool and runtime versions](../versions.md)). CommonJS, ESM and plain Maven builds are all baseline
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
| 2 | Simple+ | A known pattern that replaces behaviour AWS managed for you with a new Azure resource or code path, still inside the function app |
| 3 | Medium | A change that reaches outside the function: a new inbound contract for several callers, a platform dependency such as a static egress IP, a data-access redesign or a hosting change |
| 4 | Complex | No direct Azure equivalent. Both the function and the functions it talks to need a redesign, agreed through a decision card and an ADR |

## Dimensions

Card numbers (D1–D12) refer to the [decision cards](../decisions/cards/). A row lists what you see in the Lambda
function and what changes in Azure.

### 1. Trigger and input

| Tier | In the Lambda function | In Azure |
|---|---|---|
| 0 | SQS queue with a plain body; EventBridge schedule or `rate()` expression | Service Bus queue trigger; timer trigger (baseline) |
| 1 | S3 object notification delivered through SQS | Event Grid system topic → Service Bus queue → Service Bus trigger. The body becomes an Event Grid blob event, not an S3 event record, so field names and the idempotency key change ([blob event schema][learn-eg-blob]; [S3 event notifications][aws-s3-events]; D5) |
| 1 | SNS message in an SQS queue with raw message delivery off, so the body is a JSON envelope | Service Bus topic subscription; the message is the payload, so remove the envelope parsing ([SNS raw message delivery][aws-sns-raw]; D4) |
| 1 | DynamoDB Streams, with or without an event filter | Cosmos DB trigger (change feed) with a leases container. In the default latest version mode the trigger sees only the latest version of an item, no old image and no deletes, and you can't filter by operation type. Deletes, including TTL expiry, become soft delete plus TTL ([change feed modes][learn-cf-modes]; [current limitations][learn-cf-limits]; [Functions change feed modes][learn-cf-functions]; [TTL in DynamoDB Streams][aws-ddb-ttl]; [Lambda event filtering][aws-filtering]; D6) |
| 1 | API Gateway passing the request straight through | HTTP trigger ([migration guide][learn-migrate]) |
| 3 | No event source: other functions call it with `Invoke`, or it has more than one inbound path | A new trigger (usually a Service Bus queue), and every caller changes (D8) |
| 3 | API Gateway features beyond pass-through, such as authorizers, usage plans or a custom domain | A front-door decision: the function app itself or API Management ([migration guide][learn-migrate]) |

### 2. Failure handling and retries

| Tier | In the Lambda function | In Azure |
|---|---|---|
| 0 | Whole-message failure with a DLQ after `maxReceiveCount` | `maxDeliveryCount` and the built-in dead-letter queue (baseline) |
| 1 | Partial batch response (`ReportBatchItemFailures`, returning `batchItemFailures`) | Per-message settlement. In peek-lock mode the trigger completes a message when the function succeeds and abandons it when the function fails ([SQS partial batch response][aws-sqs-batch]; [Service Bus trigger peek-lock behaviour][learn-sb-peeklock]; D3) |
| 2 | Asynchronous invocation with retries (`MaximumRetryAttempts`) and an on-failure destination or DLQ | The function reads from a Service Bus queue. Retries become the delivery count, and the on-failure destination becomes the dead-letter queue ([async invocation][aws-async]; [async error handling][aws-async-errors]; D8) |
| 3 | Ordering the code relies on (FIFO queues, stream shard order) or retry logic spread across several functions | Flag for review: sessions or a redesign (D3) |

### 3. Calls to other functions

| Tier | In the Lambda function | In Azure |
|---|---|---|
| 0 | No calls to other functions | — |
| 2 | Asynchronous `Invoke` (`InvocationType: Event`) | A send to a Service Bus queue that the other function triggers on ([Invoke API][aws-invoke]; D8) |
| 3 | Synchronous `Invoke` (`RequestResponse`, the default) where the caller only checks success or failure | Redesign to an asynchronous send, so the caller no longer waits (D8) |
| 4 | Synchronous `Invoke` whose response the caller uses or stores | No direct equivalent. Either redesign to asynchronous with the result written back, or call HTTPS behind a private endpoint with an Entra token from the caller's managed identity. Both functions, and their tests, change (D8) |

### 4. Data access and consistency

| Tier | In the Lambda function | In Azure |
|---|---|---|
| 0 | Get and put by key; plain S3 get and put | Cosmos DB point read and upsert; Blob Storage read and write (baseline) |
| 1 | Conditional create (`attribute_not_exists`) or a version check in a condition expression | A create that fails with 409 (conflict) when the item exists; an `if-match` on the item's `_etag`, which fails with 412 ([condition expressions][aws-ddb-conditions]; [optimistic concurrency][learn-cosmos-occ]; [transactional batch][learn-cosmos-batch]; D6) |
| 1 | Atomic counters, `BatchWriteItem` with an unprocessed-item retry, streaming a large object or writing several outputs | Partial document update with `Increment`; bulk or per-item writes with the same retry behaviour; Blob Storage streams ([partial document update][learn-cosmos-patch]; D6, D10) |
| 3 | A query on a secondary index with pagination (`LastEvaluatedKey`), or reconciliation that reads several tables while other functions write to them | A query with a composite index and continuation tokens, usually across partitions, and conflict handling for concurrent writers ([DynamoDB query pagination][aws-ddb-paging]; [composite indexes][learn-cosmos-composite]; [pagination][learn-cosmos-paging]; D6) |
| 4 | Transactions that span items with different partition keys (`TransactWriteItems`) | Cosmos DB transactions cover a single logical partition only, so the data model or the workflow changes ([transactional batch][learn-cosmos-batch]; D6) |

### 5. Secrets and configuration

| Tier | In the Lambda function | In Azure |
|---|---|---|
| 0 | Environment variables with names, URLs and ARNs | App settings (baseline) |
| 2 | Reads a secret at runtime (for example from Secrets Manager), often with an in-memory cache | A Key Vault reference resolved with the app's user-assigned identity (`keyVaultReferenceIdentity`). If the target accepts Entra ID, remove the secret instead ([Key Vault references][learn-kv-refs]; [migration guide][learn-migrate]; D7) |
| 3 | Assumes another role at runtime, or rotates its own secrets | Flag for review: an identity design decision (D7) |

### 6. Network and egress

| Tier | In the Lambda function | In Azure |
|---|---|---|
| 0 | Calls only AWS services through VPC endpoints | Private endpoints and private DNS (baseline) |
| 1 | Calls a public endpoint that doesn't restrict the caller's address | The call leaves through the virtual network; Flex Consumption routes all outbound traffic through the integrated virtual network ([networking options][learn-net]; D11) |
| 3 | Calls an endpoint that allow-lists the caller's IP address (for example through a NAT gateway) | A NAT gateway on the integration subnet for a stable outbound IP, a change to the partner's allow-list, and usually a function app of its own for the egress, secret and rate-limit boundary ([NAT gateway][learn-nat]; [networking options][learn-net]; D2, D11) |

### 7. Observability

| Tier | In the Lambda function | In Azure |
|---|---|---|
| 0 | Console logs and X-Ray active tracing | Application Insights and OpenTelemetry (baseline) |
| 1 | Powertools structured logging | Structured logs with the same keys (for example `batchId`) as custom dimensions (D12) |
| 2 | EMF or Powertools custom metrics that dashboards or alarms depend on | OpenTelemetry custom metrics, with the dashboards and alerts rebuilt ([embedded metric format][aws-emf]; [OpenTelemetry custom telemetry][learn-otel]; D12) |

### 8. Runtime, packaging and hosting

| Tier | In the Lambda function | In Azure |
|---|---|---|
| 0 | A supported Node.js or Java runtime in a zip package | Baseline |
| 1 | A build step the package must reproduce (TypeScript, a bundler); Lambda layers; provisioned concurrency | The same build in the deployment pipeline; layer contents folded into the deployment package; always-ready instances ([Node.js developer guide][learn-node]; [Lambda layers][aws-layers]; [migration guide][learn-migrate]; [Flex Consumption plan][learn-flex]; D1, D10) |
| 2 | Reserved concurrency used as a throttle | A function app of its own with a maximum instance count; Functions has no per-function reserved concurrency ([reserved concurrency][aws-reserved]; [migration guide][learn-migrate]; D1, D2) |
| 3 | More than 4,096 MB of memory, a container image, or an OS-only runtime | Another hosting plan, a container image (in preview on Flex Consumption) or a custom handler. Flex Consumption instances are 512, 2,048 or 4,096 MB, while Lambda allows up to 10,240 MB ([Flex Consumption instance sizes][learn-flex-sizes]; [Lambda memory][aws-memory]; [deployment technologies][learn-deploy]; [migration guide][learn-migrate]; D1) |

## Work out the level

1. **Level = the highest tier in any dimension.** All tiers 0 or 1 → **Simple**. Highest tier 2 → **Simple+**.
   Highest tier 3 → **Medium**. Highest tier 4 → **Complex**.
2. **Drivers = the number of dimensions rated 1 or more.** Within a level, more drivers mean more work, so use the
   count to order functions inside a wave. Don't compare drivers across levels, and never use them to move a
   function to another level.
3. **Anything the rubric doesn't cover** (another trigger, service or Lambda feature): rate it 3 in the closest
   dimension and flag it for manual review. The facilitator or your architect confirms or lowers the rating.

The highest tier decides the level because one redesign makes a function hard, however small the rest is. Many
small, known rewrites are still a mechanical migration. Adding the tiers up would get this wrong: it rates
`bx-notify-sender` above `bx-status-reconciler`, although the reconciler's stored synchronous call has no direct
Azure equivalent.

## Reference estate scores

The [lab estate](../../aws/README.md) is deliberately harder than a typical one, where roughly nine functions in
ten are simple, so that every common pattern shows up at least once.

| Function | Trigger | Failure | Calls | Data | Secrets | Network | Observability | Runtime | Level | Drivers |
|---|---|---|---|---|---|---|---|---|---|---|
| `bx-intake-splitter` | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | **Simple** | 2 |
| `bx-record-validator` | 0 | 1 | 0 | 1 | 0 | 0 | 1 | 0 | **Simple** | 3 |
| `bx-status-publisher` | 1 | 0 | 0 | 0 | 0 | 0 | 1 | 0 | **Simple** | 2 |
| `bx-release-router` | 1 | 0 | 2 | 1 | 0 | 0 | 1 | 1 | **Simple+** | 5 |
| `bx-notify-sender` | 3 | 2 | 0 | 0 | 2 | 3 | 1 | 0 | **Medium** | 5 |
| `bx-status-reconciler` | 0 | 0 | 4 | 3 | 0 | 0 | 2 | 0 | **Complex** | 3 |

### `bx-intake-splitter` — Simple (2 drivers)

- **Trigger 1.** S3 `ObjectCreated` notifications arrive through SQS. In Azure they arrive as Event Grid blob events
  through a Service Bus queue, so the parsing changes and the idempotency key (object key plus version ID) is
  rebuilt from the blob event's fields.
- **Data 1.** The idempotent batch create (`attribute_not_exists`) becomes a create that fails with 409 on a
  duplicate. Streaming the file and writing one part file per record type become Blob Storage streams.
- Java 17 with Maven, the SQS sends and the X-Ray tracing are baseline.

### `bx-record-validator` — Simple (3 drivers)

- **Failure 1.** The partial batch response (`batchItemFailures`) becomes per-message settlement, and the DLQ after
  three receives becomes `maxDeliveryCount` 3.
- **Data 1.** `BatchWriteItem` with the unprocessed-item retry, the batch counters and the conditional update that
  sets `VALIDATED` or `REJECTED` when the last part completes all have known Cosmos DB equivalents (bulk writes,
  `Increment`, ETag).
- **Observability 1.** Powertools structured logging.
- The plain SQS trigger and Node.js 20 with CommonJS are baseline.

### `bx-status-publisher` — Simple (2 drivers)

- **Trigger 1.** DynamoDB Streams with a `MODIFY` and `REMOVE` filter becomes the Cosmos DB change feed, which has
  no old image, no delete events and no operation filter. The function needs another way to tell that the status
  changed, and the TTL `REMOVE` that produces `PURGED` becomes soft delete plus TTL. This is the hardest Simple
  function in the estate: if the purge needs a new writer or a scheduled job (decided in D6), score it again.
- **Observability 1.** Powertools structured logging.
- Publishing with a `status` message attribute becomes a topic send with a `status` application property (baseline).

### `bx-release-router` — Simple+ (5 drivers)

- **Calls 2.** The asynchronous `Invoke` of `bx-notify-sender` becomes a send to a Service Bus queue. This sets the
  level.
- **Trigger 1.** The SNS envelope (raw delivery off) disappears, so the double parse goes.
- **Data 1.** The version-checked update to `RELEASED` becomes an ETag `if-match`. The manifest write is a plain
  Blob Storage write.
- **Observability 1.** Powertools structured logging.
- **Runtime 1.** The TypeScript and esbuild build step must be reproduced in the deployment package.

### `bx-notify-sender` — Medium (5 drivers)

- **Trigger 3.** It has no event source: `bx-release-router` invokes it asynchronously and `bx-status-reconciler`
  synchronously. It needs a new queue trigger, and both callers change.
- **Network 3.** The partner endpoint allow-lists the caller's IP through NAT. Azure needs a NAT gateway, a partner
  allow-list change and the app boundary in D2. The timeout, retry with jitter and idempotency key stay but are
  retested.
- **Failure 2.** Two async retries and the on-failure destination `bx-notify-dlq` become the delivery count and
  the dead-letter queue.
- **Secrets 2.** The cached Secrets Manager read becomes a Key Vault reference resolved with the app's
  user-assigned identity.
- **Observability 1.** Powertools structured logging.
- Recording the receipt and `NOTIFIED` is rated 0 as a plain update. Rate it 1 if the built function makes that
  update conditional; the level doesn't change.

### `bx-status-reconciler` — Complex (3 drivers)

- **Calls 4.** It invokes `bx-notify-sender` synchronously and stores the returned `receiptId`. Nothing in Azure
  replaces this directly: D8 redesigns it to an asynchronous send with the receipt written back, or to HTTPS with an
  Entra token. Either way the reconciler, the notify function and their tests all change.
- **Data 3.** Paging through the `status-index` GSI with `LastEvaluatedKey` becomes a query with a composite index
  on `status` and `updatedAt` and continuation tokens. Recomputing counts from `bx-records` and correcting drift
  with version-checked updates runs while the other functions are writing.
- **Observability 2.** EMF metrics through Powertools become OpenTelemetry custom metrics.
- The hourly `rate(1 hour)` schedule becomes a timer trigger (baseline).

## Using the score

- **Module 1.** Score every function in the estate. The module gate checks that every function has a level.
- **Module 7.** Start the waves with Simple functions and order each wave by drivers. Promote the first migrated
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
- [Flex Consumption plan hosting][learn-flex] and its [instance sizes][learn-flex-sizes]
- [Azure Functions deployment technologies][learn-deploy]
- [Timer trigger: NCRONTAB expressions][learn-timer]
- [Service Bus trigger: peek-lock behaviour][learn-sb-peeklock]
- [Service Bus dead-letter queues][learn-sb-dlq]
- [Service Bus topics and subscriptions][learn-sb-topics]
- [Event Grid: Blob Storage event schema][learn-eg-blob]
- [Cosmos DB change feed modes][learn-cf-modes]
- [Cosmos DB change feed design patterns: current limitations][learn-cf-limits]
- [Cosmos DB change feed with Azure Functions: change feed modes][learn-cf-functions]
- [Cosmos DB optimistic concurrency control][learn-cosmos-occ]
- [Cosmos DB transactional batch][learn-cosmos-batch]
- [Cosmos DB partial document update][learn-cosmos-patch]
- [Cosmos DB composite indexes][learn-cosmos-composite]
- [Cosmos DB pagination and continuation tokens][learn-cosmos-paging]
- [Key Vault references for App Service and Azure Functions][learn-kv-refs]
- [Azure Functions networking options: outbound virtual network integration][learn-net]
- [Control Azure Functions outbound IP with a NAT gateway][learn-nat]
- [Azure Monitor OpenTelemetry: collect custom telemetry][learn-otel]

AWS documentation:

- [AWS SAM `AWS::Serverless::Function`][aws-sam-function]
- [Lambda: handling errors for an SQS event source (partial batch response)][aws-sqs-batch]
- [Lambda: asynchronous invocation][aws-async]
- [Lambda: errors and retries with asynchronous invocation][aws-async-errors]
- [Lambda `Invoke` API][aws-invoke]
- [Lambda event filtering][aws-filtering]
- [Lambda layers][aws-layers]
- [Lambda memory][aws-memory]
- [Lambda reserved concurrency][aws-reserved]
- [S3 event notifications][aws-s3-events]
- [SNS raw message delivery][aws-sns-raw]
- [DynamoDB Streams and TTL][aws-ddb-ttl]
- [DynamoDB condition expressions][aws-ddb-conditions]
- [DynamoDB query pagination][aws-ddb-paging]
- [CloudWatch embedded metric format][aws-emf]

[learn-migrate]: https://learn.microsoft.com/azure/azure-functions/migration/migrate-aws-lambda-to-azure-functions
[learn-node]: https://learn.microsoft.com/azure/azure-functions/functions-reference-node
[learn-flex]: https://learn.microsoft.com/azure/azure-functions/flex-consumption-plan
[learn-flex-sizes]: https://learn.microsoft.com/azure/azure-functions/flex-consumption-plan#instance-sizes
[learn-deploy]: https://learn.microsoft.com/azure/azure-functions/functions-deployment-technologies
[learn-timer]: https://learn.microsoft.com/azure/azure-functions/functions-bindings-timer#ncrontab-expressions
[learn-sb-peeklock]: https://learn.microsoft.com/azure/azure-functions/functions-bindings-service-bus-trigger#peeklock-behavior
[learn-sb-dlq]: https://learn.microsoft.com/azure/service-bus-messaging/service-bus-dead-letter-queues
[learn-sb-topics]: https://learn.microsoft.com/azure/service-bus-messaging/service-bus-queues-topics-subscriptions#topics-and-subscriptions
[learn-eg-blob]: https://learn.microsoft.com/azure/event-grid/event-schema-blob-storage
[learn-cf-modes]: https://learn.microsoft.com/azure/cosmos-db/change-feed-modes
[learn-cf-limits]: https://learn.microsoft.com/azure/cosmos-db/change-feed-design-patterns#current-limitations
[learn-cf-functions]: https://learn.microsoft.com/azure/cosmos-db/change-feed-functions#change-feed-modes
[learn-cosmos-occ]: https://learn.microsoft.com/azure/cosmos-db/database-transactions-optimistic-concurrency#optimistic-concurrency-control
[learn-cosmos-batch]: https://learn.microsoft.com/azure/cosmos-db/transactional-batch
[learn-cosmos-patch]: https://learn.microsoft.com/azure/cosmos-db/partial-document-update
[learn-cosmos-composite]: https://learn.microsoft.com/azure/cosmos-db/how-to-manage-indexing-policy#composite-indexing-policy-examples
[learn-cosmos-paging]: https://learn.microsoft.com/cosmos-db/query/pagination#continuation-tokens
[learn-kv-refs]: https://learn.microsoft.com/azure/app-service/app-service-key-vault-references
[learn-net]: https://learn.microsoft.com/azure/azure-functions/functions-networking-options#virtual-network-integration-outbound
[learn-nat]: https://learn.microsoft.com/azure/azure-functions/functions-how-to-use-nat-gateway
[learn-otel]: https://learn.microsoft.com/azure/azure-monitor/app/opentelemetry-add-modify#collect-custom-telemetry
[aws-sam-function]: https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/sam-resource-function.html
[aws-sqs-batch]: https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-errorhandling.html
[aws-async]: https://docs.aws.amazon.com/lambda/latest/dg/invocation-async.html
[aws-async-errors]: https://docs.aws.amazon.com/lambda/latest/dg/invocation-async-error-handling.html
[aws-invoke]: https://docs.aws.amazon.com/lambda/latest/api/API_Invoke.html
[aws-filtering]: https://docs.aws.amazon.com/lambda/latest/dg/invocation-eventfiltering.html
[aws-layers]: https://docs.aws.amazon.com/lambda/latest/dg/chapter-layers.html
[aws-memory]: https://docs.aws.amazon.com/lambda/latest/dg/configuration-memory.html
[aws-reserved]: https://docs.aws.amazon.com/lambda/latest/dg/configuration-concurrency.html
[aws-s3-events]: https://docs.aws.amazon.com/AmazonS3/latest/userguide/EventNotifications.html
[aws-sns-raw]: https://docs.aws.amazon.com/sns/latest/dg/sns-large-payload-raw-message-delivery.html
[aws-ddb-ttl]: https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/time-to-live-ttl-streams.html
[aws-ddb-conditions]: https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Expressions.ConditionExpressions.html
[aws-ddb-paging]: https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Query.Pagination.html
[aws-emf]: https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch_Embedded_Metric_Format.html
