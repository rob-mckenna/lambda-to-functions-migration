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

The functions under test must take their clients, their environment and their `fetch` as arguments, so a test can
pass the recorder's. A bare fake can't go through `DynamoDBDocumentClient.from`, so the function receives either the
document client or the native client rather than creating it.

```js
import { EffectsRecorder } from "../../test-support/node/src/index.mjs";

const rec = new EffectsRecorder({ scenario: "duplicate-delivery" });
const { s3, sqs, dynamoDocument } = rec.clients();
const env = {
  VALIDATE_QUEUE_URL: rec.estate.url("queue", "bx-validate"),
  BATCHES_TABLE: rec.estate.name("table", "bx-batches"),
};

await rec.invoke({ function: "bx-intake-splitter", input: "duplicate-delivery/bx-intake-splitter/01" }, () =>
  handler({ s3, sqs, dynamo: dynamoDocument }, env, event));

rec.writeTo("golden/duplicate-delivery.json");   // throws on a violation or a contract problem
```

- `rec.clients()` returns `s3`, `sqs`, `sns`, `secretsManager`, `lambda`, `dynamoDocument` and `dynamoNative`.
- `rec.partnerStub({ script, timeoutMs })` returns a `fetch` replacement. `script` is an array of outcomes by attempt
  or a function; `timeoutMs` is the value the function under test configured, because a `fetch` call exposes only
  an `AbortSignal`.
- `rec.handoffs({ "bx-notify-sender": { inputs, handler } })` registers the target of a synchronous hand-off. It runs
  as its own invocation.
- `rec.captureOutput()` routes the function's stdout and stderr, where Powertools writes its JSON log and metric lines,
  into the invocation as `log.entry` and `metric.emit` effects. It returns a function that restores the streams; call
  it when the test ends.
- `rec.document()` builds the document; `rec.document({ complete: true })` also requires every input the catalogue
  lists for each recorded function.

The Java equivalent, with Mockito doubles for the SDK v2 clients:

```java
EffectsRecorder rec = new EffectsRecorder("stuck-batch");
Clients clients = rec.clients();
try (AutoCloseable restore = rec.captureOutput()) {
    rec.invoke("bx-status-reconciler", "stuck-batch/bx-status-reconciler/01", () -> {
        handler.run(clients.s3(), clients.sqs(), clients.dynamoDb(), clients.lambda(), env);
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
  that hard-codes `bx-releases` fails instead of passing by luck.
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

The golden-file README leaves a few details open. The recorder fixes them as follows, and they are easy to change in
one place each:

- Within an effect, fields are written in the order the golden-file README lists them.
- An event's `eventType` is carried as the SNS `Subject`, or failing that an `eventType` message attribute.
- Key-condition ranges `<`, `<=`, `>` and `>=` map to `before`, `atOrBefore`, `after` and `atOrAfter`.
- The `key` of a batch put is the shared partition key; the `keys` of an `item.query` are sorted by canonical JSON.
- The `status-index` name is opaque like the other resources, and the index is sparse: an item appears in it only
  when it has `updatedAt`.
