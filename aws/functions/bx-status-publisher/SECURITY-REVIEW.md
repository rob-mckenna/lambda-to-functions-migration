# bx-status-publisher: security review summary

Findings from the security review of this function and what became of each.

| # | Severity | Area | Finding | Status |
|---|---|---|---|---|
| 1 | MEDIUM | Input handling | A `MODIFY` record with a missing or non-object old image published a transition that could not be verified. | Fixed: the record is skipped with a warning. |
| 2 | LOW | Availability | A null or missing record entry, or a numeric creation time that is not a valid date, stalled the whole batch. | Fixed: the record is skipped with a warning and the batch continues. |
| 3 | LOW | Input handling | The status was not checked against the known set before it was used as the SNS message attribute. | Fixed: unknown statuses are skipped. |
| T1 | MEDIUM | Input handling | An old status that was present but not a string was treated as absent, so a transition could still be published. | Fixed: the record is skipped as malformed. |
| T2 | LOW | Input handling | A creation time of `null` was treated as missing and stamped with the clock. | Fixed: only an absent field uses the clock; `null` is skipped as an invalid time. |
| N1 | LOW | Logging | An unknown old status on a TTL `REMOVE` is dropped without a warning. | Accepted: `PURGED` is still published, without `previousStatus`, because the DynamoDB service identity proves the deletion. This is an owner decision. |
| 4 | LOW | CI | The network-level registry check in CI covers only one function. | Deferred to issue #95. |

## What passed

- **TTL identity check:** a `REMOVE` is published as `PURGED` only when the record's user identity has type `Service` and principal `dynamodb.amazonaws.com`; any other `REMOVE` is skipped.
- **Scoped role:** the role's only application data permissions are reading the batches table stream and `sns:Publish` to the status topic. Its other grants are infrastructure: writing to its own log group, sending X-Ray trace data, and the VPC network-interface actions the Lambda service uses, which are denied to function code.
- **Log minimization:** a skipped record is logged with its event ID and, for a warning, the skip reason; rejected values and stream images are not logged. Publish success and failure logs include the batch ID and status, plus the error name on failure.
- **Lockfile URLs:** the committed lockfile's 26 remote `resolved` URLs name `registry.npmjs.org`, and its one other entry is a local link to the shared test-support package. These URLs do not show where an install downloads from; local npm configuration decides that.
