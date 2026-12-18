export const SCHEMA_VERSION = '1';
export const PURGED = 'PURGED';

// DynamoDB marks a record that its TTL process deleted with this service identity.
const TTL_PRINCIPAL = 'dynamodb.amazonaws.com';

// The statuses a batch moves through; anything else in a stream image is not a batch status.
export const STATUSES = new Set(['RECEIVED', 'VALIDATED', 'REJECTED', 'RELEASED', 'NOTIFIED', PURGED]);

const text = (image, name) => {
  const value = image?.[name]?.S;
  return typeof value === 'string' && value !== '' ? value : undefined;
};

const isImage = (image) => typeof image === 'object' && image !== null && !Array.isArray(image);

const isTtlDeletion = (record) => record.userIdentity?.type === 'Service' && record.userIdentity?.principalId === TTL_PRINCIPAL;

// Decides what one stream record means for the status topic. The result is either
//   { skip: <reason> }, or
//   { batchId, status, previousStatus?, createdAt? } for a record that changes the status.
export function statusChangeOf(record) {
  const stream = record?.dynamodb ?? {};
  const createdAt = stream.ApproximateCreationDateTime;

  if (record?.eventName === 'MODIFY') {
    // The stream carries both images, so a change without either one cannot be compared and is not published.
    if (!isImage(stream.NewImage) || !isImage(stream.OldImage)) return { skip: 'malformed' };
    const batchId = text(stream.NewImage, 'batchId') ?? text(stream.Keys, 'batchId');
    const status = text(stream.NewImage, 'status');
    const previousStatus = text(stream.OldImage, 'status');
    // An old status that is there but is not a usable string is not the same as no old status, so it cannot be compared.
    const oldStatusPresent = stream.OldImage.status !== undefined;
    if (!batchId || !status || (oldStatusPresent && !previousStatus)) return { skip: 'malformed' };
    if (!STATUSES.has(status) || (previousStatus && !STATUSES.has(previousStatus))) return { skip: 'unknown-status' };
    if (status === previousStatus) return { skip: 'unchanged' };
    return { batchId, status, ...(previousStatus ? { previousStatus } : {}), createdAt };
  }

  if (record?.eventName === 'REMOVE') {
    if (!isTtlDeletion(record)) return { skip: 'not-expired' };
    const batchId = text(stream.OldImage, 'batchId') ?? text(stream.Keys, 'batchId');
    const reported = text(stream.OldImage, 'status');
    // The deletion is proven by the identity, so a status that is not a known one is left out rather than blocking the purge.
    const previousStatus = STATUSES.has(reported) ? reported : undefined;
    if (!batchId) return { skip: 'malformed' };
    return { batchId, status: PURGED, ...(previousStatus ? { previousStatus } : {}), createdAt };
  }

  return { skip: 'ignored' };
}
