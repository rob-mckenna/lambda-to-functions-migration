# AWS-side effects recorder

The recorder that the AWS characterization tests use to capture what a Lambda function *does* rather than what it
returns, and to write that as a golden file in the platform-neutral schema defined in
[`tests/golden/`](../../tests/golden/README.md). It runs entirely in process: no AWS account, no network and no
credentials.

It is the AWS half of the parity check. The Azure side records the same effects in the same schema, and a comparison
of the two documents decides whether a migrated function behaves like the original.

| Path | Contents |
|---|---|
| [`node/`](node/) | Node recorder: fake AWS SDK v3 clients, an in-memory DynamoDB and a stub of the partner API `fetch` |
| [`java/`](java/) | Java recorder: JUnit 5 and Mockito doubles for the AWS SDK v2 clients (S3, SQS, DynamoDB, Lambda) |
| [`fixtures/`](fixtures/) | Three recorded documents, one per scenario shape, used to test the recorder |

## Run the self-tests

Both suites work offline once their dependencies are installed.

```bash
# Node 20 or later; the recorder has no dependencies
cd aws/test-support/node
npm test

# JDK 21 or later; Maven resolves the AWS SDK v2, Jackson, Mockito and JUnit 5 pinned in the pom
cd aws/test-support/java
mvn -B -ntp verify
```

Continuous integration runs the Node suite in the `Node tests` job and the Java suite in the `Java tests` job, which
runs `mvn verify` for every tracked `pom.xml`.

What the self-tests prove:

- Every fixture validates against [`tests/golden/schema.json`](../../tests/golden/schema.json) and the rules in the
  golden-file README that the schema can't express (canonical order, opaque identifiers, rounded numbers).
- The Java recorder reproduces, byte for byte, the sections of the Node fixtures that belong to a function written
  against the AWS SDK v2.
- The recorder's own tables (effect kinds, sort identities, scenario catalogue) equal the ones in the golden-file
  README and [`tests/scenarios.md`](../../tests/scenarios.md). A change to either file fails a test here.
- Each hazard the recorder is meant to catch is caught: an unmapped resource name (H10), a function that swallows a
  failure, an unsupported SDK call, a query that stops before its last page, a metric outside DP-4.

## Use it in a test

### The seam the functions follow

The recorder only works if a function receives its collaborators instead of creating them. Every migrated function
has the same shape, so a test can hand it the recorder's doubles. The stand-ins under
[`node/test/support/`](node/test/support/reference-functions.mjs) and
[`java/src/test/java/`](java/src/test/java/com/example/bx/testsupport/ReferenceFunctions.java) model it.

**Node.** A module exports `createHandler(deps, env)`, which returns `async (event, context) => …`, and the real
`handler` built from the real dependencies. The template's `Handler` is the module's `handler` export, for example
`src/index.handler`.

```js
// src/index.mjs
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { SecretsManagerClient } from "@aws-sdk/client-secrets-manager";

export function createHandler(deps, env) {
  let partnerKey; // module state lives in the instance: a new createHandler call is a cold start

  return async (event, context) => {
    partnerKey ??= await readSecret(deps.secretsManager, env.PARTNER_API_SECRET_ARN);
    const response = await deps.fetch(env.PARTNER_API_URL, { method: "POST", signal: AbortSignal.timeout(2500) });
    await deps.dynamo.send(/* … */);
    await deps.sleep(backoff(deps.random()));
    return { receiptId: stamp(deps.now()) };
  };
}

// Built once, at module scope, and kept trivially small: it is the only code the tests don't run.
function defaultDeps() {
  return {
    dynamo: DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } }),
    secretsManager: new SecretsManagerClient({}),
    fetch,
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    random: Math.random,
  };
}

export const handler = createHandler(defaultDeps(), process.env); // the warm instance
```

`deps` carries the AWS clients the function uses plus `fetch`, a clock (`now`), `sleep` and `random`. A bare fake
can't go through `DynamoDBDocumentClient.from`, so the function receives the document client (or the native client)
rather than building it from a lower-level one.

**Java.** A handler class has a public no-arg constructor that wires the real clients and `System.getenv()`, and a
package-private constructor that takes the clients, the environment and a clock. `handleRequest(event, Context)` is
the same either way. The template's `Handler` is `com.example.bx.reconciler.StatusReconcilerHandler::handleRequest`
(and `com.example.bx.intake.IntakeSplitterHandler::handleRequest` for the splitter).

```java
public class StatusReconcilerHandler implements RequestHandler<ScheduledEvent, Void> {
    public StatusReconcilerHandler() {
        this(DynamoDbClient.create(), LambdaClient.create(), System.getenv(), Clock.systemUTC());
    }

    StatusReconcilerHandler(DynamoDbClient dynamo, LambdaClient lambda, Map<String, String> env, Clock clock) { … }

    @Override
    public Void handleRequest(ScheduledEvent event, Context context) { … }
}
```

**Names.** Index names are literal: the template hard-codes `IndexName: status-index`, and so does the function. An
opaque alias for an index stays optional. Every other resource (tables, queues, buckets, the topic, the secret, the
notify function and the partner endpoint) reaches a function through its environment as an opaque value (H10). Use the
variable names the template defines for that function in `aws/template.yaml` (for example `BATCHES_TABLE_NAME`,
`PARTNER_API_SECRET_ARN`, `PARTNER_API_URL`, `NOTIFY_FUNCTION_ARN`), because a test can't catch a name the function and
the test agree on but the deployment doesn't set.

### Drive a function with the recorder

A test consumes the recorder as a `file:` dependency on `bx-test-support`, so the import is the same in every function
package and there are no relative `../../` paths:

```json
{ "devDependencies": { "bx-test-support": "file:../../test-support/node" } }
```

```js
// aws/functions/bx-intake-splitter/test/splitter.test.mjs
import { EffectsRecorder } from "bx-test-support";
import { createHandler } from "../src/index.mjs";

const rec = new EffectsRecorder({ scenario: "duplicate-delivery" });
const { s3, sqs, dynamoDocument } = rec.clients();
const env = {
  VALIDATE_QUEUE_URL: rec.estate.url("queue", "bx-validate"),
  BATCHES_TABLE_NAME: rec.estate.name("table", "bx-batches"),
};
const handler = createHandler({ s3, sqs, dynamo: dynamoDocument, now: () => new Date("2026-12-17T00:30:00Z"), sleep: async () => {}, random: () => 0.5 }, env);

await rec.invoke({ function: "bx-intake-splitter", input: "duplicate-delivery/bx-intake-splitter/01" }, () =>
  handler(event, {}));

rec.writeTo("golden/duplicate-delivery.json");   // throws on a violation or a contract problem
```

Importing the module builds the real clients through `defaultDeps()`, which does no network I/O until something sends.
Calling `createHandler` again gives a cold instance (an empty secret cache); reusing one `handler` is the warm path.

- `rec.clients()` returns `s3`, `sqs`, `sns`, `secretsManager`, `lambda`, `dynamoDocument` and `dynamoNative`.
- `rec.partnerStub({ script, timeoutMs })` returns a `fetch` replacement. `script` is an array of outcomes by attempt
  or a function. The timeout comes from the code: during `invoke()` the recorder wraps `AbortSignal.timeout` and
  `AbortSignal.any`, remembers the milliseconds of each signal it creates, and the stub reads them from
  `init.signal`. `AbortSignal.any` takes the smallest timed input; a combination with no timed input is a violation.
  A request with no `init.signal`, or a signal the recorder can't read (a manual abort, or one created outside the
  invocation), is a violation (H09). `timeoutMs` is optional: when the test declares it, a different timeout in the
  code is a violation. The originals are restored when the invocation ends, even if it throws.
- `rec.handoffs({ "bx-notify-sender": { inputs, handler } })` registers the target of a synchronous hand-off. It runs
  as its own invocation.
- `rec.captureOutput()` routes the function's stdout and stderr, where Powertools writes its JSON log and metric lines,
  into the invocation as `log.entry` and `metric.emit` effects. It returns a function that restores the streams; call
  it when the test ends.
- `rec.document()` builds the document; `rec.document({ complete: true })` also requires every input the catalogue
  lists for each recorded function.

The Java equivalent, with Mockito doubles for the SDK v2 clients, calls the package-private constructor from a test in
the handler's package:

```java
EffectsRecorder rec = new EffectsRecorder("stuck-batch");
Clients clients = rec.clients();
Map<String, String> env = Map.of("BATCHES_TABLE_NAME", rec.estate().name("table", "bx-batches") /* … */);
var handler = new StatusReconcilerHandler(clients.dynamoDb(), clients.lambda(), env, Clock.fixed(NOW, ZoneOffset.UTC));
try (AutoCloseable restore = rec.captureOutput()) {
    rec.invoke("bx-status-reconciler", "stuck-batch/bx-status-reconciler/01", () -> {
        handler.handleRequest(event, null);
        return null;
    });
}
String json = Canonical.pretty(rec.document());
```

A Java function module can use the recorder in either of two ways: run `mvn install` in `aws/test-support/java` and
add `com.example.bx:bx-test-support:0.0.0` as a `test` dependency, or add `aws/test-support/java/src/main/java` as a
test source root with `build-helper-maven-plugin`.

## What the recorder enforces

- **Opaque names (H10).** Environment values are ARN- or URL-shaped, contain `ACCOUNT_ID` and never equal a logical
  name. The recorder maps each one back to its logical name and fails on any resource name it can't map, so a function
  that hard-codes `bx-releases` fails instead of passing by luck. Index names are the exception: they are literal
  (`status-index`), and an opaque alias for one is optional.
- **Platform-neutral bodies (DP-3).** Queue bodies and hand-off payloads are recorded as JSON objects. Platform
  envelopes (the S3 notification wrapper, the SQS record, the Lambda response metadata) are not part of the document.
- **Metrics (DP-4).** A metric is a `Count` in namespace `BatchExchange` with the single dimension `Status`. Anything
  else is a violation; the Powertools `service` dimension is dropped.
- **Nothing hidden.** A call the recorder doesn't implement, a condition or update expression outside the supported
  subset, a `FilterExpression`, an unprocessed batch item or a query not followed to its last page is a violation.
  A violation is raised again at the end of the invocation even if the function swallowed the error.
- **Canonical output.** Effects are sorted by kind and sort identity, ties keep emission order, and identifiers the
  platform generates (such as message ids) are replaced by numbered tokens in order of first appearance.

## Limits

- The Java doubles cover S3 `PutObject` and `GetObject`, SQS `SendMessage`, DynamoDB `PutItem`, `UpdateItem`,
  `GetItem` and `Query`, and Lambda `Invoke`. `BatchWriteItem`, SNS and Secrets Manager are in the Node recorder only;
  a Java call to any of them is a violation, not a silent pass.
- The Java recorder doesn't validate its document against the JSON schema. The Java output is compared with the Node
  fixtures instead, and the Node validator is the only schema check.
- The Java `Estate` and `Expressions` classes are ports of the Node ones, so the two can drift. The parity test is the
  guard.
- A function that uses an unsupported part of the DynamoDB expression language needs the recorder extended first; it
  isn't guessed.

## Regenerate the fixtures

The fixtures and the Java batch file `java/src/test/resources/BX-601104.dat` are generated. A Node test fails when
either differs from what the recorder and the synthetic generator produce. After an intended change, regenerate with
`UPDATE_FIXTURES=1 npm test` in `node/`, and review the diff.

## Assumptions

The contract the recorder follows (field order, the range vocabulary, one `batch-put` per write call, sorted query
keys, the event type from the SNS `Subject`, literal index names) is written in the
[golden-file README](../../tests/golden/README.md). One behavior belongs to the doubles and is described here: the
`status-index` is sparse, so an item appears in it only when it has `updatedAt`.
