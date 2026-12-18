# bx-status-publisher: security review summary

Findings from the security review of this function and what became of each.

| # | Severity | Area | Finding | Status |
|---|---|---|---|---|
| 1 | MEDIUM | Input handling | A `MODIFY` record with a missing or non-object old image published a transition that could not be verified. | Fixed: the record is skipped with a warning. |
| 2 | LOW | Availability | Null or non-object records, or an invalid creation time, stalled the whole batch. | Fixed: the record is skipped with a warning and the batch continues. |
| 3 | LOW | Input handling | The status was not checked against the known set before it was used as the SNS message attribute. | Fixed: unknown statuses are skipped. |
| T1 | MEDIUM | Input handling | An old status that was present but not a string was treated as absent, so a transition could still be published. | Fixed: the record is skipped as malformed. |
| T2 | LOW | Input handling | A creation time of `null` was treated as missing and stamped with the clock. | Fixed: only an absent field uses the clock; `null` is skipped as an invalid time. |
| N1 | LOW | Logging | An unknown old status on a TTL `REMOVE` is dropped without a warning. | Accepted: `PURGED` is still published, without `previousStatus`, because the DynamoDB service identity proves the deletion. This is an owner decision. |
| 4 | LOW | CI | The network-level registry check in CI covers only one function. | Deferred to issue #95. |

## What passed

- **TTL identity check:** a `REMOVE` is published as `PURGED` only when the record's user identity is the DynamoDB service.
- **Least-privilege role:** the function can publish to the status topic and read the batches stream, and nothing else.
- **Log minimization:** warnings carry the event ID and a reason only; stream values are never logged.
- **Lockfile hosts:** every resolved package in the lockfile comes from the public npm registry.
