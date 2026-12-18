// Characterization tests: each one runs the handler against doubles and checks what the function does to the outside
// world (the manifest it writes, the conditional update, the invoke), not only what it returns. The catalogue scenarios
// run against the effects recorder; the failure cases run against small in-memory doubles so a rival writer can be
// slipped in between the read and the write.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Logger } from '@aws-lambda-powertools/logger';

import { createHandler } from '../src/index.ts';
import { releaseRequestOf } from '../src/message.ts';

const FUNCTION = 'bx-release-router';
const BATCH_ID = 'BX-601104-v-0001';
const OTHER_ID = 'BX-601104-v-0002';
const NOW = '2026-12-17T00:30:00Z';
const EVENTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'events', FUNCTION);
const sample = (name) => JSON.parse(fs.readFileSync(path.join(EVENTS, name), 'utf8'));

const validated = (extra = {}) => ({ batchId: BATCH_ID, status: 'VALIDATED', version: 1, partsValidated: 3, validRecords: 10, invalidRecords: 0, receivedAt: '2026-12-17T00:00:00Z', updatedAt: '2026-12-17T00:29:00Z', ...extra });
const statusMessage = (extra = {}) => ({ schemaVersion: '1', batchId: BATCH_ID, status: 'VALIDATED', previousStatus: 'RECEIVED', occurredAt: '2026-12-17T00:29:00Z', ...extra });
const envelope = (message, extra = {}) => ({
  Type: 'Notification',
  MessageId: 'sns-1',
  TopicArn: 'topic',
  Subject: 'batch.status.changed',
  Message: typeof message === 'string' ? message : JSON.stringify(message),
  MessageAttributes: { status: { Type: 'String', Value: 'VALIDATED' } },
  ...extra,
});
const record = (messageId, body) => ({ messageId, body: typeof body === 'string' ? body : JSON.stringify(body), attributes: { ApproximateReceiveCount: '1' } });
const release = (messageId = 'm-1', batchId = BATCH_ID) => record(messageId, envelope(statusMessage({ batchId })));
// The mapping has no partial batch response, so a failed record fails the delivery: the handler throws once every record
// has been tried, and the error names the records that failed.
const failedIds = async (promise) => {
  try {
    await promise;
  } catch (error) {
    assert.equal(error.name, 'BatchFailure');
    return error.failedMessageIds;
  }
  return assert.fail('the delivery was expected to fail');
};

// ---- the recorder: the catalogue scenarios ------------------------------------------------------------------------

// The recorder builds a document only for a whole scenario, and the catalogue scenarios that include the router list
// the splitter as well, so the document tests record an empty stand-in run of it. Only the router's effects are checked.
async function setup() {
  const scenario = 'duplicate-delivery';
  const { EffectsRecorder } = await import('bx-test-support');
  const rec = new EffectsRecorder({ scenario });
  const idempotencyKey = createHash('sha256').update(`${BATCH_ID}|partner-api`).digest('hex').slice(0, 32);
  rec.tokens.pattern('BATCH_ID', /BX-601104-v-0001/).pattern('TIMESTAMP', /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ/).literal('IDEMPOTENCY_KEY', idempotencyKey);
  const clients = rec.clients();
  const env = {
    BATCHES_TABLE_NAME: rec.estate.name('table', 'bx-batches'),
    RELEASES_BUCKET_NAME: rec.estate.arn('bucket', 'bx-releases'),
    NOTIFY_FUNCTION_ARN: rec.estate.arn('function', 'bx-notify-sender'),
  };
  const sent = [];
  const wrap = (client) => ({ send: (command) => { sent.push(command); return client.send(command); } });
  const deps = {
    s3: wrap(clients.s3),
    dynamo: wrap(clients.dynamoDocument),
    lambda: wrap(clients.lambda),
    logger: new Logger({ serviceName: FUNCTION, logLevel: 'INFO' }),
    now: () => new Date(NOW),
  };
  const handler = createHandler(deps, env);
  const document = async () => {
    await rec.invoke({ function: 'bx-intake-splitter', input: `${scenario}/bx-intake-splitter/01` }, async () => {});
    return rec.document().functions[FUNCTION].invocations;
  };
  const invoke = async (number, records) => {
    const restore = rec.captureOutput();
    try {
      return await rec.invoke({ function: FUNCTION, input: `${scenario}/${FUNCTION}/${String(number).padStart(2, '0')}` }, () => handler({ Records: records }, {}));
    } finally {
      restore();
    }
  };
  return { rec, env, sent, invoke, document };
}

const nonLog = (effects) => effects.filter((effect) => effect.kind !== 'log.entry');

test('the module exports the handler the template names and a factory for it', async () => {
  const module = await import('../src/index.ts');
  assert.equal(typeof module.handler, 'function');
  assert.equal(typeof module.createHandler, 'function');
});

test('a release: an SNS envelope around a VALIDATED status releases the batch: manifest, versioned update, asynchronous hand-off', async () => {
  const t = await setup();
  t.rec.dynamo.seed('bx-batches', [validated()]);
  const result = await t.invoke(1, sample('sqs-sns-validated.json').Records);
  assert.deepEqual(result, { batchItemFailures: [] });

  const [invocation] = await t.document();
  assert.deepEqual(invocation.result, { type: 'success' });
  const [put, write, handoff, ...rest] = nonLog(invocation.effects);
  assert.equal(rest.length, 0);
  assert.deepEqual([put.kind, put.store, put.key, put.contentType], ['object.put', 'bx-releases', '<BATCH_ID:1>/manifest.json', 'application/json']);
  assert.deepEqual(write, {
    kind: 'item.write',
    table: 'bx-batches',
    operation: 'update',
    key: { batchId: '<BATCH_ID:1>' },
    condition: { type: 'version_equals', expectedVersion: 1 },
    outcome: 'applied',
    attributes: { increment: { version: 1 }, set: { status: 'RELEASED', updatedAt: '<TIMESTAMP:1>' } },
  });
  assert.deepEqual(handoff, {
    kind: 'handoff.send',
    target: 'bx-notify-sender',
    mode: 'async',
    payload: {
      batchId: '<BATCH_ID:1>',
      idempotencyKey: '<IDEMPOTENCY_KEY:1>',
      manifest: { bucket: 'bx-releases', key: '<BATCH_ID:1>/manifest.json' },
      schemaVersion: '1',
      status: 'RELEASED',
      target: 'partner-api',
    },
  });
  const logs = invocation.effects.filter((effect) => effect.kind === 'log.entry');
  assert.deepEqual(logs.map((entry) => [entry.level, entry.message, entry.correlation?.batchId]), [['INFO', 'Batch released', '<BATCH_ID:1>']]);
});

test('the names come from the environment: the function calls only what its role allows, on the values it was given', async () => {
  const t = await setup();
  t.rec.dynamo.seed('bx-batches', [validated()]);
  await t.invoke(1, [release()]);
  assert.deepEqual(t.sent.map((command) => command.constructor.name), ['GetCommand', 'PutObjectCommand', 'UpdateCommand', 'InvokeCommand']);
  const [get, put, update, invoke] = t.sent.map((command) => command.input);
  assert.equal(get.TableName, t.env.BATCHES_TABLE_NAME);
  assert.equal(update.TableName, t.env.BATCHES_TABLE_NAME);
  assert.equal(put.Bucket, t.env.RELEASES_BUCKET_NAME);
  assert.equal(invoke.FunctionName, t.env.NOTIFY_FUNCTION_ARN);
  assert.notEqual(t.env.BATCHES_TABLE_NAME, 'bx-batches');
});

test('duplicate delivery: the same message again is a normal outcome and repeats nothing', async () => {
  const t = await setup();
  t.rec.dynamo.seed('bx-batches', [validated()]);
  const first = await t.invoke(1, [release()]);
  const second = await t.invoke(2, [release()]);
  assert.deepEqual([first, second], [{ batchItemFailures: [] }, { batchItemFailures: [] }]);

  const invocations = await t.document();
  assert.deepEqual(nonLog(invocations[0].effects).map((effect) => effect.kind), ['object.put', 'item.write', 'handoff.send']);
  assert.deepEqual(nonLog(invocations[1].effects), []);
  assert.deepEqual(invocations.map((invocation) => invocation.result), [{ type: 'success' }, { type: 'success' }]);
  assert.equal(t.rec.dynamo.get('bx-batches', { batchId: BATCH_ID }).version, 2);
});

// ---- in-memory doubles: failures, races and bad input -------------------------------------------------------------

function world({ items = [validated()], beforeUpdate, updateError, invokeError, invokeStatus = 202 } = {}) {
  const table = new Map(items.map((item) => [item.batchId, structuredClone(item)]));
  const calls = [];
  const logged = [];
  const log = (level) => (message, fields) => logged.push({ level, message, fields });
  const logger = { debug: log('DEBUG'), info: log('INFO'), warn: log('WARN'), error: log('ERROR') };
  const conflict = () => Object.assign(new Error('The conditional request failed'), { name: 'ConditionalCheckFailedException' });
  const dynamo = {
    send: async (command) => {
      calls.push({ name: command.constructor.name, input: command.input });
      const { Key, ExpressionAttributeValues: values } = command.input;
      if (command.constructor.name === 'GetCommand') return { Item: structuredClone(table.get(Key.batchId)) };
      beforeUpdate?.(table, command);
      if (updateError) throw updateError;
      const current = table.get(Key.batchId);
      if (!current || current.version !== values[':version']) throw conflict();
      Object.assign(current, { status: values[':released'], updatedAt: values[':now'], version: current.version + values[':one'] });
      return {};
    },
  };
  const s3 = { send: async (command) => { calls.push({ name: command.constructor.name, input: command.input }); return {}; } };
  const lambda = {
    send: async (command) => {
      calls.push({ name: command.constructor.name, input: command.input });
      if (invokeError) throw invokeError;
      return { StatusCode: invokeStatus };
    },
  };
  const env = { BATCHES_TABLE_NAME: 'table', RELEASES_BUCKET_NAME: 'releases-bucket', NOTIFY_FUNCTION_ARN: 'notify-arn' };
  const handler = createHandler({ s3, dynamo, lambda, logger, now: () => new Date(NOW) }, env);
  const called = (name) => calls.filter((call) => call.name === name);
  const logs = (level) => logged.filter((entry) => entry.level === level);
  return { table, calls, logged, handler, called, logs, run: (records) => handler({ Records: records }, {}) };
}

test('the manifest lists every staged part and the details released, and the update checks the version that was read', async () => {
  const w = world({ items: [validated({ version: 4, partsValidated: 3, validRecords: 10 })] });
  assert.deepEqual(await w.run([release()]), { batchItemFailures: [] });

  const [get, put, update, invoke] = w.calls;
  assert.equal(get.input.ConsistentRead, true);
  assert.deepEqual(JSON.parse(put.input.Body), {
    schemaVersion: '1',
    batchId: BATCH_ID,
    partCount: 3,
    detailCount: 10,
    parts: [1, 2, 3].map((n) => ({ bucket: 'bx-staged', key: `${BATCH_ID}/part-${n}.dat` })),
    releasedAt: NOW,
  });
  assert.deepEqual([put.input.Bucket, put.input.Key, put.input.ContentType], ['releases-bucket', `${BATCH_ID}/manifest.json`, 'application/json']);
  assert.equal(update.input.ConditionExpression, 'version = :version');
  assert.equal(update.input.UpdateExpression, 'SET #s = :released, updatedAt = :now, version = version + :one');
  assert.deepEqual(update.input.ExpressionAttributeValues, { ':released': 'RELEASED', ':now': NOW, ':one': 1, ':version': 4 });
  assert.deepEqual(w.table.get(BATCH_ID), validated({ status: 'RELEASED', version: 5, updatedAt: NOW }));
  assert.equal(invoke.name, 'InvokeCommand');
});

test('the hand-off is an asynchronous invoke with a minimal payload and a key that is the same for the same batch', async () => {
  const w = world({ items: [validated(), validated({ batchId: OTHER_ID })] });
  await w.run([release('m-1'), release('m-2', OTHER_ID)]);
  const [first, second] = w.called('InvokeCommand').map((call) => call.input);
  assert.deepEqual([first.FunctionName, first.InvocationType], ['notify-arn', 'Event']);
  const payload = JSON.parse(first.Payload);
  assert.deepEqual(Object.keys(payload).sort(), ['batchId', 'idempotencyKey', 'manifest', 'schemaVersion', 'status', 'target']);
  assert.deepEqual(payload, {
    schemaVersion: '1',
    batchId: BATCH_ID,
    target: 'partner-api',
    idempotencyKey: payload.idempotencyKey,
    status: 'RELEASED',
    manifest: { bucket: 'bx-releases', key: `${BATCH_ID}/manifest.json` },
  });
  assert.match(payload.idempotencyKey, /^[0-9a-f]{32}$/);
  assert.notEqual(JSON.parse(second.Payload).idempotencyKey, payload.idempotencyKey);

  const again = world();
  await again.run([release()]);
  assert.equal(JSON.parse(again.called('InvokeCommand')[0].input.Payload).idempotencyKey, payload.idempotencyKey);
});

test('a version conflict fails the delivery, releases nothing and is not an error: the redelivery sees the batch released and stops', async () => {
  const rival = (table) => { Object.assign(table.get(BATCH_ID), { status: 'RELEASED', version: 2 }); };
  const w = world({ beforeUpdate: rival });
  assert.deepEqual(await failedIds(w.run([release('m-1')])), ['m-1']);
  assert.equal(w.called('InvokeCommand').length, 0);
  assert.deepEqual(w.logs('WARN').map((entry) => [entry.message, entry.fields.batchId]), [['Batch changed during release', BATCH_ID]]);
  assert.equal(w.logs('ERROR').length, 0);

  const redelivery = await w.run([release('m-1')]);
  assert.deepEqual(redelivery, { batchItemFailures: [] });
  assert.equal(w.called('InvokeCommand').length, 0);
  assert.equal(w.called('UpdateCommand').length, 1);
});

test('a version conflict on one record does not stop the others in the batch', async () => {
  let first = true;
  const rival = (table, command) => {
    if (first && command.input.Key.batchId === BATCH_ID) { first = false; table.get(BATCH_ID).version += 1; }
  };
  const w = world({ items: [validated(), validated({ batchId: OTHER_ID })], beforeUpdate: rival });
  const result = await failedIds(w.run([release('m-1'), release('m-2', OTHER_ID)]));
  assert.deepEqual(result, ['m-1']);
  assert.deepEqual(w.called('InvokeCommand').map((call) => JSON.parse(call.input.Payload).batchId), [OTHER_ID]);
});

test('any other failure of the update fails the record, logs only the error name, and does not notify', async () => {
  const w = world({ updateError: Object.assign(new Error('secret detail: table arn'), { name: 'ProvisionedThroughputExceededException' }) });
  assert.deepEqual(await failedIds(w.run([release('m-1')])), ['m-1']);
  assert.equal(w.called('InvokeCommand').length, 0);
  assert.deepEqual(w.logs('ERROR'), [{ level: 'ERROR', message: 'Release failed', fields: { messageId: 'm-1', receiveCount: '1', errorName: 'ProvisionedThroughputExceededException' } }]);
});

test('a failed or refused hand-off fails the record; the batch is already released, so the redelivery sends nothing more', async () => {
  for (const options of [{ invokeError: Object.assign(new Error('throttled'), { name: 'TooManyRequestsException' }) }, { invokeStatus: 200 }]) {
    const w = world(options);
    assert.deepEqual(await failedIds(w.run([release('m-1')])), ['m-1']);
    assert.equal(w.table.get(BATCH_ID).status, 'RELEASED');
    assert.equal(w.logs('ERROR').some((entry) => entry.message === 'Notification hand-off failed' && entry.fields.batchId === BATCH_ID), true);

    const callsBefore = w.calls.length;
    assert.deepEqual(await w.run([release('m-1')]), { batchItemFailures: [] });
    assert.equal(w.calls.length, callsBefore + 1);
    assert.equal(w.calls.at(-1).name, 'GetCommand');
  }
});

test('a failed manifest write stops before the status changes', async () => {
  const calls = [];
  const handler = createHandler({
    s3: { send: async () => { throw Object.assign(new Error('denied'), { name: 'AccessDenied' }); } },
    dynamo: { send: async (command) => { calls.push(command.constructor.name); return { Item: validated() }; } },
    lambda: { send: async () => { throw new Error('must not be called'); } },
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    now: () => new Date(NOW),
  }, { BATCHES_TABLE_NAME: 'table', RELEASES_BUCKET_NAME: 'bucket', NOTIFY_FUNCTION_ARN: 'arn' });
  assert.deepEqual(await failedIds(handler({ Records: [release('m-1')] }, {})), ['m-1']);
  assert.deepEqual(calls, ['GetCommand']);
});

const refusals = {
  'the body is not a string': [{ messageId: 'm-1', body: { Type: 'Notification' } }, 'body-not-a-string'],
  'the body is missing': [{ messageId: 'm-1' }, 'body-not-a-string'],
  'the body is null': [{ messageId: 'm-1', body: null }, 'body-not-a-string'],
  'the body is not JSON': [record('m-1', 'not json'), 'envelope-not-json'],
  'the body is an empty string': [record('m-1', ''), 'envelope-not-json'],
  'the body is an array': [record('m-1', '[]'), 'envelope-not-an-object'],
  'the body is null JSON': [record('m-1', 'null'), 'envelope-not-an-object'],
  'the body is the status message with no envelope (raw delivery)': [record('m-1', statusMessage()), 'not-a-notification'],
  'the envelope is a subscription confirmation': [record('m-1', envelope(statusMessage(), { Type: 'SubscriptionConfirmation' })), 'not-a-notification'],
  'the envelope has no type': [record('m-1', envelope(statusMessage(), { Type: undefined })), 'not-a-notification'],
  'the message is missing': [record('m-1', envelope(statusMessage(), { Message: undefined })), 'message-not-a-string'],
  'the message is null': [record('m-1', envelope(statusMessage(), { Message: null })), 'message-not-a-string'],
  'the message is an object, not a JSON string': [record('m-1', envelope(statusMessage(), { Message: statusMessage() })), 'message-not-a-string'],
  'the message is not JSON': [record('m-1', envelope('{"batchId":')), 'message-not-json'],
  'the message is an array': [record('m-1', envelope('[]')), 'message-not-an-object'],
  'the message is null JSON': [record('m-1', envelope('null')), 'message-not-an-object'],
  'the schema version is missing': [record('m-1', envelope(statusMessage({ schemaVersion: undefined }))), 'unsupported-schema-version'],
  'the schema version is a number': [record('m-1', envelope(statusMessage({ schemaVersion: 1 }))), 'unsupported-schema-version'],
  'the schema version is unknown': [record('m-1', envelope(statusMessage({ schemaVersion: '2' }))), 'unsupported-schema-version'],
  'the batch id is missing': [record('m-1', envelope(statusMessage({ batchId: undefined }))), 'invalid-batch-id'],
  'the batch id is null': [record('m-1', envelope(statusMessage({ batchId: null }))), 'invalid-batch-id'],
  'the batch id is a number': [record('m-1', envelope(statusMessage({ batchId: 601104 }))), 'invalid-batch-id'],
  'the batch id is an array': [record('m-1', envelope(statusMessage({ batchId: [BATCH_ID] }))), 'invalid-batch-id'],
  'the batch id is empty': [record('m-1', envelope(statusMessage({ batchId: '' }))), 'invalid-batch-id'],
  'the batch id has a path in it': [record('m-1', envelope(statusMessage({ batchId: '../BX-1' }))), 'invalid-batch-id'],
  'the batch id has a line break in it': [record('m-1', envelope(statusMessage({ batchId: `${BATCH_ID}\n` }))), 'invalid-batch-id'],
  'the batch id is too long': [record('m-1', envelope(statusMessage({ batchId: 'B'.repeat(129) }))), 'invalid-batch-id'],
  'the status is missing': [record('m-1', envelope(statusMessage({ status: undefined }))), 'status-not-releasable'],
  'the status is null': [record('m-1', envelope(statusMessage({ status: null }))), 'status-not-releasable'],
  'the status is another batch status': [record('m-1', envelope(statusMessage({ status: 'RELEASED' }))), 'status-not-releasable'],
  'the status is in another case': [record('m-1', envelope(statusMessage({ status: 'validated' }))), 'status-not-releasable'],
  'the status has trailing space': [record('m-1', envelope(statusMessage({ status: 'VALIDATED ' }))), 'status-not-releasable'],
  'the status is a list': [record('m-1', envelope(statusMessage({ status: ['VALIDATED'] }))), 'status-not-releasable'],
};

for (const [name, [bad, reason]] of Object.entries(refusals)) {
  test(`fail closed: ${name}`, async () => {
    const w = world({ items: [validated(), validated({ batchId: OTHER_ID })] });
    const result = await failedIds(w.run([bad, release('m-2', OTHER_ID)]));
    // Nothing is read or written for the bad record, and the good record after it is still released.
    assert.deepEqual(result, ['m-1']);
    assert.deepEqual(w.table.get(BATCH_ID), validated());
    assert.deepEqual(w.calls.map((call) => call.name), ['GetCommand', 'PutObjectCommand', 'UpdateCommand', 'InvokeCommand']);
    assert.ok(w.calls.every((call) => JSON.stringify(call.input).includes(OTHER_ID) && !JSON.stringify(call.input).includes(BATCH_ID)));
    const [warning, ...others] = w.logs('WARN');
    assert.deepEqual([warning.message, warning.fields.messageId, warning.fields.reason], ['Release message refused', 'm-1', reason]);
    assert.equal(others.length, 0);
    assert.equal(w.logs('ERROR').length, 0);
  });
}

test('a refusal logs identifiers and the reason, never the payload', async () => {
  const marker = 'PAYLOAD-MARKER-4242';
  const w = world();
  const failure = await w.run([
    record('m-1', envelope(statusMessage({ status: 'RELEASED', note: marker }), { Subject: marker })),
    record('m-2', envelope(`{"note":"${marker}"`)),
    record('m-3', `${marker} not json`),
    release('m-4'),
  ]).catch((error) => error);
  assert.equal(failure.message, '3 of 4 release messages failed: m-1, m-2, m-3');
  const text = JSON.stringify(w.logged);
  assert.equal(text.includes(marker), false);
  assert.equal(text.includes('occurredAt'), false);
  for (const entry of w.logged) assert.ok(Object.keys(entry.fields).every((key) => ['messageId', 'batchId', 'reason', 'receiveCount', 'status', 'errorName'].includes(key)), JSON.stringify(entry));
  assert.deepEqual(w.logs('WARN').map((entry) => [entry.fields.messageId, entry.fields.reason, entry.fields.batchId]), [
    ['m-1', 'status-not-releasable', BATCH_ID],
    ['m-2', 'message-not-json', undefined],
    ['m-3', 'envelope-not-json', undefined],
  ]);
});

test('a batch that is not waiting for release is skipped, without a failure, a write or a notification', async () => {
  for (const status of ['RELEASED', 'NOTIFIED', 'RECEIVED', 'REJECTED', 'PURGED', undefined, 5]) {
    const w = world({ items: [validated({ status })] });
    assert.deepEqual(await w.run([release()]), { batchItemFailures: [] }, String(status));
    assert.deepEqual(w.calls.map((call) => call.name), ['GetCommand'], String(status));
    assert.equal(w.logs('ERROR').length + w.logs('WARN').length, 0, String(status));
  }
});

test('a batch that no longer exists is skipped with a warning and no failure', async () => {
  const w = world({ items: [] });
  assert.deepEqual(await w.run([release()]), { batchItemFailures: [] });
  assert.deepEqual(w.calls.map((call) => call.name), ['GetCommand']);
  assert.deepEqual(w.logs('WARN').map((entry) => [entry.message, entry.fields.batchId]), [['Batch not found', BATCH_ID]]);
});

test('a validated batch whose counters cannot make a manifest is refused before anything is written', async () => {
  const broken = [{ version: null }, { version: '1' }, { version: -1 }, { version: 1.5 }, { partsValidated: 0 }, { partsValidated: null }, { partsValidated: '3' }, { validRecords: null }, { validRecords: '10' }, { validRecords: -2 }];
  for (const change of broken) {
    const w = world({ items: [validated(change)] });
    assert.deepEqual(await failedIds(w.run([release('m-1')])), ['m-1'], JSON.stringify(change));
    assert.deepEqual(w.calls.map((call) => call.name), ['GetCommand'], JSON.stringify(change));
    assert.deepEqual(w.logs('WARN').map((entry) => entry.fields.reason), ['batch-item-malformed'], JSON.stringify(change));
  }
});

test('a failure on one record does not stall the others: every record is tried, then the delivery fails naming the failed ones', async () => {
  const w = world({ items: [validated(), validated({ batchId: OTHER_ID })] });
  const result = await failedIds(w.run([record('bad-1', 'nope'), release('m-1'), record('bad-2', envelope(statusMessage({ status: 'RELEASED' }))), release('m-2', OTHER_ID)]));
  assert.deepEqual(result, ['bad-1', 'bad-2']);
  assert.deepEqual(w.called('InvokeCommand').map((call) => JSON.parse(call.input.Payload).batchId), [BATCH_ID, OTHER_ID]);
});

test('two messages for the same batch in one delivery release it once', async () => {
  const w = world();
  assert.deepEqual(await w.run([release('m-1'), release('m-2')]), { batchItemFailures: [] });
  assert.equal(w.called('InvokeCommand').length, 1);
  assert.equal(w.table.get(BATCH_ID).version, 2);
});

test('records with no message id are skipped, and an event with no records does nothing', async () => {
  const w = world();
  assert.deepEqual(await w.run([null, undefined, { body: 'x' }, { messageId: 7, body: 'x' }]), { batchItemFailures: [] });
  for (const event of [undefined, null, {}, { Records: null }, { Records: 'x' }]) assert.deepEqual(await w.handler(event, {}), { batchItemFailures: [] });
  assert.equal(w.calls.length, 0);
});

test('the handler fails the whole invocation, and so keeps every message, when it is missing the names it needs', async () => {
  const deps = { s3: {}, dynamo: {}, lambda: {}, logger: {}, now: () => new Date(NOW) };
  const env = { BATCHES_TABLE_NAME: 't', RELEASES_BUCKET_NAME: 'b', NOTIFY_FUNCTION_ARN: 'a' };
  for (const missing of Object.keys(env)) {
    await assert.rejects(createHandler(deps, { ...env, [missing]: undefined })({ Records: [release()] }, {}), /must be set/);
  }
});

test('the sample events: the first is a release, the second is refused for the reasons its records show', () => {
  assert.deepEqual(sample('sqs-sns-validated.json').Records.map((r) => releaseRequestOf(r.body)), [{ ok: true, batchId: BATCH_ID }]);
  assert.deepEqual(sample('sqs-sns-refused.json').Records.map((r) => releaseRequestOf(r.body)), [
    { ok: false, reason: 'message-not-json' },
    { ok: false, reason: 'status-not-releasable', batchId: BATCH_ID },
  ]);
});
