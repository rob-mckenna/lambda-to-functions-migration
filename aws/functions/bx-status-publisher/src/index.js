import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';
import { Logger } from '@aws-lambda-powertools/logger';

import { SCHEMA_VERSION, statusChangeOf } from './stream.js';

const EVENT_TYPE = 'batch.status.changed';

const stamp = (date) => date.toISOString().replace('.000Z', 'Z');

export function createHandler(deps, env) {
  const { sns, logger, now } = deps;
  const topicArn = env.STATUS_TOPIC_ARN;

  // The stream reports when the change was made, in epoch seconds; the clock covers a record that has no time.
  const occurredAt = (createdAt) => stamp(typeof createdAt === 'number' ? new Date(createdAt * 1000) : now());

  async function publish(change) {
    const body = {
      schemaVersion: SCHEMA_VERSION,
      batchId: change.batchId,
      status: change.status,
      ...(change.previousStatus ? { previousStatus: change.previousStatus } : {}),
      occurredAt: occurredAt(change.createdAt),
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
    for (const record of event.Records ?? []) {
      const change = statusChangeOf(record);
      if (change.skip) {
        if (change.skip === 'unchanged') {
          logger.debug('Status did not change', { eventId: record.eventID });
        } else {
          logger.warn('Stream record skipped', { eventId: record.eventID, reason: change.skip });
        }
        continue;
      }
      try {
        await publish(change);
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
