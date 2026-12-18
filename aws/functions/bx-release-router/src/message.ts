// The queue holds SNS notifications as they come from the topic (raw delivery is off), so every record body is an
// envelope, and the status message the publisher sent is a JSON string inside it. Both layers are parsed here, and
// anything that is not exactly what the publisher sends is refused.

export const SCHEMA_VERSION = '1';
export const RELEASABLE_STATUS = 'VALIDATED';

// The batch id becomes part of object keys, so it is limited to characters that need no escaping.
const BATCH_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export type ReleaseRequest = { ok: true; batchId: string } | { ok: false; reason: string; batchId?: string };

const refuse = (reason: string, batchId?: string): ReleaseRequest => ({ ok: false, reason, ...(batchId === undefined ? {} : { batchId }) });

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function parseJson(text: string): { value: unknown } | undefined {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return undefined;
  }
}

export function releaseRequestOf(body: unknown): ReleaseRequest {
  if (typeof body !== 'string') return refuse('body-not-a-string');
  const envelope = parseJson(body);
  if (!envelope) return refuse('envelope-not-json');
  if (!isObject(envelope.value)) return refuse('envelope-not-an-object');
  if (envelope.value.Type !== 'Notification') return refuse('not-a-notification');
  if (typeof envelope.value.Message !== 'string') return refuse('message-not-a-string');

  const message = parseJson(envelope.value.Message);
  if (!message) return refuse('message-not-json');
  if (!isObject(message.value)) return refuse('message-not-an-object');
  const { schemaVersion, batchId, status } = message.value;
  if (schemaVersion !== SCHEMA_VERSION) return refuse('unsupported-schema-version');
  if (typeof batchId !== 'string' || !BATCH_ID.test(batchId)) return refuse('invalid-batch-id');
  if (status !== RELEASABLE_STATUS) return refuse('status-not-releasable', batchId);
  return { ok: true, batchId };
}
