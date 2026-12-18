# bx-status-publisher

AWS Lambda function (Node.js 22, ESM) that publishes a status event whenever a batch changes status or expires.

It reads the change stream of the batches table. For each record it compares the status before and after the change:

- A `MODIFY` record whose status did not change (a counter-only update) is skipped.
- A `MODIFY` record whose status changed publishes the new status, with the status it replaced.
- A `REMOVE` record that DynamoDB's time-to-live process deleted (user identity type `Service`, principal
  `dynamodb.amazonaws.com`) publishes `PURGED`, with the status the batch had when it expired. A `REMOVE` record from any
  other source is not an expiry and is skipped with a warning.
- A record that cannot be trusted is skipped with a warning and does not fail the batch: a `MODIFY` record without both
  images or whose old status is present but not a usable string, a status that is not one of the batch statuses
  (`RECEIVED`, `VALIDATED`, `REJECTED`, `RELEASED`, `NOTIFIED`, `PURGED`), or a creation time that is present (including
  `null`) but not a valid date. A record with no creation time field is stamped with the current time. An expiry whose old
  status is not a batch status is still published, without `previousStatus`.

Records are published in stream order. If a publish fails, the invocation fails and the stream delivers the whole batch
again, so a status event can be delivered more than once and subscribers must tolerate that.

| Setting | Value |
|---|---|
| Handler | `src/index.handler` |
| Trigger | DynamoDB stream of the batches table, batch size 10, filtered to `MODIFY` and `REMOVE` records |
| Environment | `STATUS_TOPIC_ARN` |
| Permissions | `sns:Publish` on the status topic, read access to the batches stream |

The event is published to the status topic with the subject `batch.status.changed`. Its body is JSON: `schemaVersion`
(`"1"`), `batchId`, `status`, `previousStatus` (left out when the record carries none) and `occurredAt`, the time of the
change as reported by the stream. The same `status` is also a string message attribute, because the topic's
subscriptions filter on it. Sample stream batches are in [`aws/events/bx-status-publisher/`](../../events/bx-status-publisher/).
The findings of the security review of this function, and what became of each, are in [SECURITY-REVIEW.md](SECURITY-REVIEW.md).

Run the tests (Node.js built-in runner; they run the handler against the recorder in `aws/test-support`):

```bash
cd aws/functions/bx-status-publisher
npm ci
npm test
```
