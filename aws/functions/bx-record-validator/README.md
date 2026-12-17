# bx-record-validator

AWS Lambda function (Node.js 20, CommonJS) that validates one part of an inbound batch per SQS message.

For each message it reads the part's staged file from S3, checks every detail record, writes the records to the records
table (`BatchWriteItem`, at most 25 items per call, unprocessed items sent again with backoff) and counts the part on the
batch item. The invocation that counts the last part sets the batch status (`VALIDATED`, or `REJECTED` when any record
failed validation). Messages that cannot be processed are returned in `batchItemFailures`.

| Setting | Value |
|---|---|
| Handler | `src/index.handler` |
| Trigger | SQS validate queue, batch size 10, partial batch responses |
| Environment | `RECORDS_TABLE_NAME`, `BATCHES_TABLE_NAME`, `STAGED_BUCKET_NAME` |
| Permissions | `s3:GetObject` on the staged bucket, `dynamodb:BatchWriteItem` on the records table, `dynamodb:UpdateItem` on the batches table |

A part message is JSON: `schemaVersion`, `batchId`, `partNumber`, `partCount`, `recordType`, `stagedObject`
(`bucket`, `key`) and `detailCount`. The file is read from the bucket named by `STAGED_BUCKET_NAME` at the key in
`stagedObject.key`; `stagedObject.bucket` is the logical label of that bucket (`bx-staged`), not an address. A sample batch is in [`aws/events/bx-record-validator/`](../../events/bx-record-validator/).

Run the tests (Node.js built-in runner; they run the handler against the recorder in `aws/test-support`):

```bash
cd aws/functions/bx-record-validator
npm ci
npm test
```
