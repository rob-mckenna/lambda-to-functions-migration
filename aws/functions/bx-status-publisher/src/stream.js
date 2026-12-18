export const SCHEMA_VERSION = '1';
export const PURGED = 'PURGED';

// DynamoDB marks a record that its TTL process deleted with this service identity.
const TTL_PRINCIPAL = 'dynamodb.amazonaws.com';

const text = (image, name) => {
  const value = image?.[name]?.S;
  return typeof value === 'string' && value !== '' ? value : undefined;
};

const isTtlDeletion = (record) => record.userIdentity?.type === 'Service' && record.userIdentity?.principalId === TTL_PRINCIPAL;

// Decides what one stream record means for the status topic. The result is either
//   { skip: <reason> }, or
//   { batchId, status, previousStatus?, createdAt? } for a record that changes the status.
export function statusChangeOf(record) {
  const stream = record?.dynamodb ?? {};
  const createdAt = stream.ApproximateCreationDateTime;

  if (record?.eventName === 'MODIFY') {
    const batchId = text(stream.NewImage, 'batchId') ?? text(stream.Keys, 'batchId');
    const status = text(stream.NewImage, 'status');
    const previousStatus = text(stream.OldImage, 'status');
    if (!batchId || !status) return { skip: 'malformed' };
    if (status === previousStatus) return { skip: 'unchanged' };
    return { batchId, status, ...(previousStatus ? { previousStatus } : {}), createdAt };
  }

  if (record?.eventName === 'REMOVE') {
    if (!isTtlDeletion(record)) return { skip: 'not-expired' };
    const batchId = text(stream.OldImage, 'batchId') ?? text(stream.Keys, 'batchId');
    const previousStatus = text(stream.OldImage, 'status');
    if (!batchId) return { skip: 'malformed' };
    return { batchId, status: PURGED, ...(previousStatus ? { previousStatus } : {}), createdAt };
  }

  return { skip: 'ignored' };
}
