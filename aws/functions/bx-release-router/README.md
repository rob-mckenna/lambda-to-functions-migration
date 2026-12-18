# bx-release-router

AWS Lambda function (Node.js 22, TypeScript, bundled with esbuild) that releases a validated batch.

It reads the release queue. The queue is subscribed to the batch status topic with a filter on `status = VALIDATED` and
with raw delivery off, so every message body is an SNS notification envelope and the status event the publisher sent is
a JSON string in its `Message` field. The function parses both layers. For each message it:

1. Checks that the envelope is a `Notification` and that the status event inside it has `schemaVersion` `"1"`, a
   `batchId` made of letters, digits, `.`, `_` and `-` (at most 128 characters), and a `status` that is exactly
   `VALIDATED`. Types are checked strictly: a field that is `null`, a number or a list is not a string, and is refused.
2. Reads the batch item with a consistent read. A batch that is not `VALIDATED` any more (already `RELEASED`,
   `NOTIFIED`, or anything else) is skipped without a write or an invoke. This is how a duplicate delivery ends.
3. Writes the release manifest to the releases bucket as `<batchId>/manifest.json`.
4. Sets the batch to `RELEASED` with a version check (see below).
5. Only after that write applied, invokes `bx-notify-sender` asynchronously.

The manifest comes first so that a `RELEASED` batch always has one. Writing it twice (after a retry) is harmless: the key
is fixed and the parts are the same.

## What a message can do, and what happens to it

The queue's function event does not use partial batch responses (only `bx-record-validator` does), so a failure is
reported by failing the delivery. The function tries every record first, so one bad message does not hold back the
others in the same delivery, and then throws an error that names the failed message IDs. The whole delivery becomes
visible again after the queue's visibility timeout; after three receives the queue moves it to the release dead-letter
queue. Redelivering the records that did succeed is safe: their batches are no longer `VALIDATED`, so they are skipped.
A poison message therefore takes up to nine neighbours to the dead-letter queue with it; replaying those is harmless.

| Case | Result |
|---|---|
| Body, envelope or status event malformed: not a string, not JSON, not an object, not a notification, `Message` not a string or not JSON, unknown `schemaVersion`, `batchId` missing or not a usable string, `status` anything but `VALIDATED` | Refused: counted as failed, nothing is read or written. It ends in the dead-letter queue, which is where a message the function can never accept belongs. The log has the reason |
| Batch item is missing | Skipped with a warning, not failed. The batch has expired, and nothing can be released |
| Batch is not `VALIDATED` | Skipped (this is the duplicate and the stale case), not failed |
| `VALIDATED` batch whose item has no usable `version`, `partsValidated` or `validRecords` | Refused as above: a manifest cannot be built from it |
| Version check fails | Counted as failed (see below) |
| Any other failure (manifest write, update, invoke) | Counted as failed; the log has the error name only |

The error's message is only a count and the message IDs. A record with no `messageId`, which a queue never sends, is
skipped with a warning. If the function is missing one of its settings the whole invocation fails, and every message
stays on the queue.

## The version check

The update is `SET #s = :released, updatedAt = :now, version = version + :one` with the condition
`version = :version`, where the value is the version read in step 2. Every change of status raises `version`, so the write
applies only if nothing else changed the batch since the read: optimistic concurrency, with no lock.

When the condition fails, another writer got there first. The function does not guess: it counts the message as failed
and does not invoke the sender. The queue delivers it again, the read then finds the batch `RELEASED`, and the message
is skipped. If the other writer was a second router that is releasing the same batch, that router sends the
notification.

## The asynchronous invoke

The sender is invoked with `InvocationType` `Event`: Lambda accepts the event (status 202), queues it and calls the
sender. A response other than 202 is a failure. Retries and the failure destination are settings of the sender in
`aws/template.yaml`, not code: `MaximumRetryAttempts: 2` and an on-failure destination, the notify dead-letter queue.

The payload is small and carries no batch data:

```json
{
  "schemaVersion": "1",
  "batchId": "BX-601104-v-0001",
  "target": "partner-api",
  "idempotencyKey": "0123456789abcdef0123456789abcdef",
  "status": "RELEASED",
  "manifest": { "bucket": "bx-releases", "key": "BX-601104-v-0001/manifest.json" }
}
```

`idempotencyKey` is the first 32 hex characters of the SHA-256 of `<batchId>|<target>`, so the same batch always carries
the same key and the sender can recognise a repeat. `manifest` names the object by its logical bucket; the sender
resolves it.

If the invoke itself fails, the batch is already `RELEASED`. The message is counted as failed, but its redelivery skips
the batch (step 2), so the notification is not retried by the router. A batch that stays `RELEASED` is the
reconciler's to find: it looks for `RELEASED` batches older than its limit and notifies them.

## The release manifest

```json
{
  "schemaVersion": "1",
  "batchId": "BX-601104-v-0001",
  "partCount": 3,
  "detailCount": 10,
  "parts": [
    { "bucket": "bx-staged", "key": "BX-601104-v-0001/part-1.dat" },
    { "bucket": "bx-staged", "key": "BX-601104-v-0001/part-2.dat" },
    { "bucket": "bx-staged", "key": "BX-601104-v-0001/part-3.dat" }
  ],
  "releasedAt": "2026-12-17T00:30:00Z"
}
```

`partCount` is the batch's `partsValidated`, `detailCount` is its `validRecords`, and the parts are the staged objects
the splitter wrote (numbered from 1 without gaps). `releasedAt` is the time of the update.

## Logging

Logs carry identifiers and reasons only: `messageId`, `batchId`, the receive count, the batch's status, and a reason or
an error name. They never carry the message body, the envelope or the status event.

| Setting | Value |
|---|---|
| Handler | `index.handler` (bundled from `src/index.ts`) |
| Trigger | Release queue, batch size 10, whole-delivery retry (no partial batch response) |
| Environment | `BATCHES_TABLE_NAME`, `RELEASES_BUCKET_NAME`, `NOTIFY_FUNCTION_ARN` |
| Timeout | 30 seconds, inside the queue's visibility timeout of 180 |
| Permissions | `dynamodb:GetItem` and `dynamodb:UpdateItem` on the batches table, `s3:PutObject` on the releases bucket, `lambda:InvokeFunction` on the sender, read access to the release queue |

Sample events are in [`aws/events/bx-release-router/`](../../events/bx-release-router/): a release, and a delivery of two
messages the function refuses.

## Build and test

The template builds the function with esbuild (`BuildMethod: esbuild`). The tests use Node's built-in runner, which runs
TypeScript by removing the types, so they need Node 22.18 or later, and they run the handler against the doubles of the
recorder in `aws/test-support` and against small in-memory ones. `npm test` also type-checks `src/`.

```bash
cd aws/functions/bx-release-router
npm ci
npm test
npm run build   # bundles to build/index.js
```
