import { createHash } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Logger } from '@aws-lambda-powertools/logger';

import { releaseRequestOf } from './message.ts';

const SCHEMA_VERSION = '1';
const STAGED_BUCKET = 'bx-staged';
const RELEASES_BUCKET = 'bx-releases';
const NOTIFY_TARGET = 'partner-api';

export interface SqsRecord {
  messageId: string;
  body: unknown;
  attributes?: { ApproximateReceiveCount?: string };
}
export interface SqsEvent {
  Records?: SqsRecord[];
}
export interface SqsBatchResponse {
  batchItemFailures: { itemIdentifier: string }[];
}

// Thrown once every record has been tried and any of them failed, so the queue delivers the batch again.
export class BatchFailure extends Error {
  readonly failedMessageIds: string[];
  constructor(failedMessageIds: string[], total: number) {
    super(`${failedMessageIds.length} of ${total} release messages failed: ${failedMessageIds.join(', ')}`);
    this.name = 'BatchFailure';
    this.failedMessageIds = failedMessageIds;
  }
}

export interface Deps {
  s3: Pick<S3Client, 'send'>;
  dynamo: Pick<DynamoDBDocumentClient, 'send'>;
  lambda: Pick<LambdaClient, 'send'>;
  logger: Pick<Logger, 'debug' | 'info' | 'warn' | 'error'>;
  now: () => Date;
}
export interface Env {
  BATCHES_TABLE_NAME?: string;
  RELEASES_BUCKET_NAME?: string;
  NOTIFY_FUNCTION_ARN?: string;
}

// A record the function refuses on purpose. It fails the delivery, so the queue delivers it again and then
// moves it to the dead-letter queue; nothing is released for it.
class Refusal extends Error {
  readonly reason: string;
  readonly batchId: string | undefined;
  constructor(reason: string, batchId?: string) {
    super(reason);
    this.reason = reason;
    this.batchId = batchId;
  }
}

const stamp = (date: Date): string => date.toISOString().replace('.000Z', 'Z');
const isConditionFailure = (error: unknown): boolean => (error as { name?: string } | undefined)?.name === 'ConditionalCheckFailedException';
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;

// The same batch and target always give the same key, so the sender can recognise a repeated notification.
const idempotencyKeyFor = (batchId: string, target: string): string => createHash('sha256').update(`${batchId}|${target}`).digest('hex').slice(0, 32);

type Outcome = 'released' | 'already-handled' | 'missing' | 'conflict';

export function createHandler(deps: Deps, env: Env) {
  const { s3, dynamo, lambda, logger, now } = deps;
  const tableName = env.BATCHES_TABLE_NAME;
  const releasesBucket = env.RELEASES_BUCKET_NAME;
  const notifyFunction = env.NOTIFY_FUNCTION_ARN;

  async function release(batchId: string, at: string): Promise<Outcome> {
    // A consistent read, so a batch released a moment ago is never seen as still waiting.
    const { Item: item } = await dynamo.send(new GetCommand({ TableName: tableName, Key: { batchId }, ConsistentRead: true }));
    if (!item) return 'missing';
    if (item.status !== 'VALIDATED') {
      logger.info('Batch is not waiting for release', { batchId, status: typeof item.status === 'string' ? item.status : undefined });
      return 'already-handled';
    }
    const { version, partsValidated, validRecords } = item;
    if (!isCount(version) || !isCount(partsValidated) || partsValidated < 1 || !isCount(validRecords)) {
      throw new Refusal('batch-item-malformed');
    }

    // The manifest goes first: a batch that is RELEASED always has one. Writing it again on a retry is harmless.
    const manifestKey = `${batchId}/manifest.json`;
    const manifest = {
      schemaVersion: SCHEMA_VERSION,
      batchId,
      partCount: partsValidated,
      detailCount: validRecords,
      parts: Array.from({ length: partsValidated }, (_, index) => ({ bucket: STAGED_BUCKET, key: `${batchId}/part-${index + 1}.dat` })),
      releasedAt: at,
    };
    await s3.send(new PutObjectCommand({ Bucket: releasesBucket, Key: manifestKey, Body: JSON.stringify(manifest), ContentType: 'application/json' }));

    // Every change of status raises the version, so a write that sees the version it read has the batch to itself.
    try {
      await dynamo.send(new UpdateCommand({
        TableName: tableName,
        Key: { batchId },
        UpdateExpression: 'SET #s = :released, updatedAt = :now, version = version + :one',
        ConditionExpression: 'version = :version',
        ExpressionAttributeNames: { '#s': 'status' },
        ExpressionAttributeValues: { ':released': 'RELEASED', ':now': at, ':one': 1, ':version': version },
      }));
    } catch (error) {
      if (isConditionFailure(error)) return 'conflict';
      throw error;
    }

    // Asynchronous: Lambda queues the event, retries it twice and sends it to the sender's on-failure destination.
    const payload = {
      schemaVersion: SCHEMA_VERSION,
      batchId,
      target: NOTIFY_TARGET,
      idempotencyKey: idempotencyKeyFor(batchId, NOTIFY_TARGET),
      status: 'RELEASED',
      manifest: { bucket: RELEASES_BUCKET, key: manifestKey },
    };
    try {
      const response = await lambda.send(new InvokeCommand({ FunctionName: notifyFunction, InvocationType: 'Event', Payload: JSON.stringify(payload) }));
      if (response.StatusCode !== 202) throw new Error(`The invoke was not accepted (status ${response.StatusCode})`);
    } catch (error) {
      // The batch is RELEASED by now, so a retry of this record skips it; the reconciler notifies stuck batches.
      logger.error('Notification hand-off failed', { batchId, errorName: (error as { name?: string } | undefined)?.name });
      throw error;
    }
    return 'released';
  }

  return async (event: SqsEvent | undefined, _context?: unknown): Promise<SqsBatchResponse> => {
    // A function that is missing its settings fails the whole invocation, so every message stays on the queue.
    if (!tableName || !releasesBucket || !notifyFunction) {
      throw new Error('BATCHES_TABLE_NAME, RELEASES_BUCKET_NAME and NOTIFY_FUNCTION_ARN must be set');
    }
    const failed: string[] = [];
    const records = Array.isArray(event?.Records) ? event.Records : [];
    for (const record of records) {
      const messageId = record?.messageId;
      if (typeof messageId !== 'string') {
        logger.warn('Record skipped', { reason: 'no-message-id' });
        continue;
      }
      const receiveCount = record.attributes?.ApproximateReceiveCount;
      try {
        const request = releaseRequestOf(record.body);
        if (!request.ok) throw new Refusal(request.reason, request.batchId);
        const { batchId } = request;
        const outcome = await release(batchId, stamp(now()));
        switch (outcome) {
          case 'released':
            logger.info('Batch released', { messageId, batchId });
            break;
          case 'already-handled':
            break;
          case 'missing':
            logger.warn('Batch not found', { messageId, batchId });
            break;
          case 'conflict':
            logger.warn('Batch changed during release', { messageId, batchId, receiveCount });
            failed.push(messageId);
            break;
        }
      } catch (error) {
        if (error instanceof Refusal) {
          logger.warn('Release message refused', { messageId, reason: error.reason, batchId: error.batchId, receiveCount });
        } else {
          logger.error('Release failed', { messageId, receiveCount, errorName: (error as { name?: string } | undefined)?.name });
        }
        failed.push(messageId);
      }
    }
    // The queue mapping does not use the partial batch response, so a returned failure list would be ignored and the
    // message deleted. Throwing keeps the whole batch on the queue; the records that did succeed are skipped on the
    // next delivery because their batches are no longer VALIDATED.
    if (failed.length > 0) throw new BatchFailure(failed, records.length);
    return { batchItemFailures: [] };
  };
}

// Built once per container, at module scope.
function defaultDeps(): Deps {
  return {
    s3: new S3Client({}),
    dynamo: DynamoDBDocumentClient.from(new DynamoDBClient({})),
    lambda: new LambdaClient({}),
    logger: new Logger(),
    now: () => new Date(),
  };
}

export const handler = createHandler(defaultDeps(), process.env);
