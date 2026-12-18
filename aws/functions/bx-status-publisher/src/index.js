import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';
import { Logger } from '@aws-lambda-powertools/logger';

import { SCHEMA_VERSION, statusChangeOf } from './stream.js';

const EVENT_TYPE = 'batch.status.changed';

const stamp = (date) => date.toISOString().replace('.000Z', 'Z');

export function createHandler(deps, env) {
  const { sns, logger, now } = deps;
  const topicArn = env.STATUS_TOPIC_ARN;

  // The stream reports when the change was made, in epoch seconds; the clock covers a record that has no time.
  // A time that is present but not a valid date gives undefined, and the record is skipped.
  const occurredAt = (createdAt) => {
    if (createdAt === undefined || createdAt === null) return stamp(now());
    const date = new Date(typeof createdAt === 'number' ? createdAt * 1000 : NaN);
    return Number.isNaN(date.getTime()) ? undefined : stamp(date);
  };

  async function publish(change, at) {
    const body = {
      schemaVersion: SCHEMA_VERSION,
      batchId: change.batchId,
      status: change.status,
      ...(change.previousStatus ? { previousStatus: change.previousStatus } : {}),
      occurredAt: at,
    };
    await sns.send(new PublishCommand({
      TopicArn: topicArn,
      Subject: EVENT_TYPE,
      Message: JSON.stringify(body),
      // Subscriptions filter on this attribute, so it stays outside the body as well as inside it.
      MessageAttributes: { status: { DataType: 'String', StringValue: change.status } },
    }));
  }

  return async (event, _context) => {
    const records = Array.isArray(event?.Records) ? event.Records : [];
    for (const record of records) {
      const eventId = record?.eventID;
      const change = statusChangeOf(record);
      if (change.skip) {
        if (change.skip === 'unchanged') {
          logger.debug('Status did not change', { eventId });
        } else {
          logger.warn('Stream record skipped', { eventId, reason: change.skip });
        }
        continue;
      }
      const at = occurredAt(change.createdAt);
      if (!at) {
        logger.warn('Stream record skipped', { eventId, reason: 'invalid-time' });
        continue;
      }
      try {
        await publish(change, at);
      } catch (error) {
        // The error ends the invocation, so the stream delivers the whole batch again, in order.
        logger.error('Status event publish failed', { batchId: change.batchId, status: change.status, errorName: error?.name });
        throw error;
      }
      logger.info('Status event published', { batchId: change.batchId, status: change.status });
    }
  };
}

// Built once per container, at module scope.
function defaultDeps() {
  return {
    sns: new SNSClient({}),
    logger: new Logger(),
    now: () => new Date(),
  };
}

export const handler = createHandler(defaultDeps(), process.env);
