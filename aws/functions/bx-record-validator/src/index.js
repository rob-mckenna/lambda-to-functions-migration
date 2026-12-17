'use strict';

const { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, BatchWriteCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');
const { Logger } = require('@aws-lambda-powertools/logger');

const { PartMessageError, parsePartMessage, parseDetails } = require('./validate');

const BATCH_WRITE_LIMIT = 25;
const BATCH_WRITE_ATTEMPTS = 5;
const BACKOFF_BASE_MS = 50;

const stamp = (date) => date.toISOString().replace('.000Z', 'Z');
const isConditionFailure = (error) => error?.name === 'ConditionalCheckFailedException';

function createHandler(deps, env) {
  const { s3, dynamo, logger, now, sleep, random } = deps;
  const recordsTable = env.RECORDS_TABLE_NAME;
  const batchesTable = env.BATCHES_TABLE_NAME;
  const stagedBucket = env.STAGED_BUCKET_NAME;

  // The part message labels the bucket; the bucket that is read comes from the environment.
  async function readPart(part) {
    const object = await s3.send(new GetObjectCommand({ Bucket: stagedBucket, Key: part.stagedObject.key }));
    return object.Body.transformToString();
  }

  // BatchWriteItem takes at most 25 items and can return some of them unprocessed; those are sent again with backoff.
  async function writeRecords(items) {
    for (let from = 0; from < items.length; from += BATCH_WRITE_LIMIT) {
      let pending = items.slice(from, from + BATCH_WRITE_LIMIT).map((Item) => ({ PutRequest: { Item } }));
      for (let attempt = 1; ; attempt += 1) {
        const response = await dynamo.send(new BatchWriteCommand({ RequestItems: { [recordsTable]: pending } }));
        pending = response.UnprocessedItems?.[recordsTable] ?? [];
        if (pending.length === 0) break;
        if (attempt === BATCH_WRITE_ATTEMPTS) throw new Error('items are still unprocessed after the last attempt');
        await sleep(Math.round(BACKOFF_BASE_MS * 2 ** (attempt - 1) * (0.5 + random())));
      }
    }
  }

  // Adds the part to the batch counters, as long as the batch is still waiting for parts. Returns the batch item, or
  // undefined when the batch no longer accepts parts.
  async function countPart(part, valid, invalid, at) {
    try {
      const { Attributes } = await dynamo.send(new UpdateCommand({
        TableName: batchesTable,
        Key: { batchId: part.batchId },
        UpdateExpression: 'ADD partsValidated :one, validRecords :valid, invalidRecords :invalid SET updatedAt = :now',
        ConditionExpression: '#s = :received',
        ExpressionAttributeNames: { '#s': 'status' },
        ExpressionAttributeValues: { ':one': 1, ':valid': valid, ':invalid': invalid, ':now': at, ':received': 'RECEIVED' },
        ReturnValues: 'ALL_NEW',
      }));
      return Attributes;
    } catch (error) {
      if (isConditionFailure(error)) return undefined;
      throw error;
    }
  }

  // Sets the final status. The version read with the counters must still be current, so one invocation wins when
  // several see the last part complete.
  async function finalize(batch, at) {
    const rejected = batch.invalidRecords > 0;
    const status = rejected ? 'REJECTED' : 'VALIDATED';
    try {
      await dynamo.send(new UpdateCommand({
        TableName: batchesTable,
        Key: { batchId: batch.batchId },
        UpdateExpression: `SET #s = :status, updatedAt = :now, version = version + :one${rejected ? ', rejectReason = :reason' : ''}`,
        ConditionExpression: 'version = :version',
        ExpressionAttributeNames: { '#s': 'status' },
        ExpressionAttributeValues: {
          ':status': status,
          ':now': at,
          ':one': 1,
          ':version': batch.version,
          ...(rejected ? { ':reason': `${batch.invalidRecords} records failed validation` } : {}),
        },
      }));
      return status;
    } catch (error) {
      if (isConditionFailure(error)) return undefined;
      throw error;
    }
  }

  async function processMessage(record) {
    const part = parsePartMessage(record.body);
    const at = stamp(now());
    const details = parseDetails(await readPart(part), part.partNumber);
    const invalid = details.filter((detail) => detail.errors.length > 0).length;
    const valid = details.length - invalid;

    const items = details.map(({ errors, ...fields }) => ({
      ...Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)),
      batchId: part.batchId,
      partNumber: part.partNumber,
      status: errors.length > 0 ? 'INVALID' : 'VALID',
      ...(errors.length > 0 ? { errors } : {}),
      validatedAt: at,
    }));
    await writeRecords(items);

    const batch = await countPart(part, valid, invalid, at);
    if (!batch) {
      logger.info('Batch is not waiting for parts', { batchId: part.batchId, partNumber: part.partNumber });
      return;
    }
    logger.info('Part validated', { batchId: part.batchId, partNumber: part.partNumber, validRecords: valid, invalidRecords: invalid });

    if (batch.partsValidated < part.partCount) return;
    const status = await finalize(batch, at);
    if (status) {
      logger.info('Batch status set', { batchId: part.batchId, status });
    } else {
      logger.info('Batch status was set by another invocation', { batchId: part.batchId });
    }
  }

  return async (event, _context) => {
    const batchItemFailures = [];
    for (const record of event.Records) {
      try {
        await processMessage(record);
      } catch (error) {
        const receiveCount = Number(record.attributes?.ApproximateReceiveCount);
        if (error instanceof PartMessageError) {
          logger.warn('Invalid part message', { messageId: record.messageId, receiveCount, reason: error.message });
        } else {
          logger.error('Part processing failed', { messageId: record.messageId, receiveCount, errorName: error?.name });
        }
        batchItemFailures.push({ itemIdentifier: record.messageId });
      }
    }
    return { batchItemFailures };
  };
}

// Built once per container, at module scope.
function defaultDeps() {
  return {
    s3: new S3Client({}),
    dynamo: DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } }),
    logger: new Logger(),
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    random: Math.random,
  };
}

module.exports = { createHandler, handler: createHandler(defaultDeps(), process.env) };
