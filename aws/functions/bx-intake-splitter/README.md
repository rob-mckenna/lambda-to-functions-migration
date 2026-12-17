# bx-intake-splitter

AWS Lambda function (Java 17, Maven, AWS SDK for Java 2.x) that splits partner batch files landed in S3 into one part per record type.

## What it does

An SQS queue (`bx-intake`) delivers S3 object-created notifications for `bx-landing/incoming/`, one per invocation. For each object the function:

1. Creates the batch item in the batches table, keyed by the object's name and version ID (for example `BX-601104-v-0001`). The create is conditional on the item not existing, so a redelivered notification finds the batch and stops.
2. Reads the object as a stream, one line at a time, and checks the header and trailer counts against the detail records. A file that does not add up is marked `REJECTED` with a reason code (`HEADER_MISMATCH`, `TRAILER_MISMATCH`, `MALFORMED_FILE` or `EMPTY_BATCH`); nothing is staged and the invocation succeeds.
3. Writes one part file per record type present (`NEW`, `CHANGE`, `CLOSE`) to `<batchId>/part-N.dat` in the staged bucket. Parts are spooled to the function's temporary directory (`/tmp`) before upload, so a batch file must fit in the function's ephemeral storage.
4. Sends one message per part to the validate queue.

The batch file layout is described in [`data/README.md`](../../../data/README.md). Sample events are in [`aws/events/`](../../events/).

## Configuration

| Environment variable | Holds |
|---|---|
| `BATCHES_TABLE_NAME` | Name of the batches table |
| `STAGED_BUCKET_NAME` | Name of the staged bucket |
| `VALIDATE_QUEUE_URL` | URL of the validate queue |

The function fails to start if one is missing.

## Tests

The tests run the function against the offline effects recorder in [`aws/test-support/`](../../test-support/), which is compiled together with the tests; no AWS account or network is needed. `IntakeSplitterLargeFileTest` splits a file larger than the 64 MB test heap.

Run them with a local JDK 21 and Maven:

```bash
cd aws/functions/bx-intake-splitter
mvn -B verify
```

Or without installing Maven, using Docker from the repository root (bash):

```bash
docker run --rm -v "$PWD:/repo" -w /repo/aws/functions/bx-intake-splitter maven:3.9-eclipse-temurin-21 mvn -B verify
```

PowerShell:

```powershell
docker run --rm -v "${PWD}:/repo" -w /repo/aws/functions/bx-intake-splitter maven:3.9-eclipse-temurin-21 mvn -B verify
```

The build reads `aws/test-support/java`, so the whole repository is mounted. It requires JDK 21 or newer (enforced by `maven-enforcer-plugin`); the code compiles to Java 17 bytecode.

Maven has no lockfile: every dependency and plugin version in `pom.xml` is an exact version, never a range.
