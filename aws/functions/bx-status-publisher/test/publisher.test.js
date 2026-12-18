// Characterization tests: each one runs the handler against the effects recorder's doubles and checks what the
// function does to the outside world, not only what it returns.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Logger } from '@aws-lambda-powertools/logger';

import { createHandler } from '../src/index.js';
import { statusChangeOf } from '../src/stream.js';

const FUNCTION = 'bx-status-publisher';
const BATCH_ID = 'BX-601104-v-0001';
const NOW = '2026-12-17T00:30:00Z';
const EVENTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'events', FUNCTION);
const sample = (name) => JSON.parse(fs.readFileSync(path.join(EVENTS, name), 'utf8'));

const image = (status, extra = {}) => ({ batchId: { S: BATCH_ID }, ...(status ? { status: { S: status } } : {}), updatedAt: { S: NOW }, ...extra });
const modify = (from, to, seconds = Date.parse(NOW) / 1000) => ({
  eventID: `modify-${from}-${to}`,
  eventName: 'MODIFY',
  eventSource: 'aws:dynamodb',
  dynamodb: { ApproximateCreationDateTime: seconds, Keys: { batchId: { S: BATCH_ID } }, OldImage: image(from), NewImage: image(to), StreamViewType: 'NEW_AND_OLD_IMAGES' },
});
const counterOnly = (status) => modify(status, status);
const withoutOldImage = (record) => ({ ...record, dynamodb: { ...record.dynamodb, OldImage: undefined } });
const withOldImage = (record, OldImage) => ({ ...record, dynamodb: { ...record.dynamodb, OldImage } });
const remove = (status, userIdentity) => ({
  eventID: 'remove-1',
  eventName: 'REMOVE',
  eventSource: 'aws:dynamodb',
  ...(userIdentity ? { userIdentity } : {}),
  dynamodb: { ApproximateCreationDateTime: Date.parse(NOW) / 1000, Keys: { batchId: { S: BATCH_ID } }, OldImage: image(status), StreamViewType: 'NEW_AND_OLD_IMAGES' },
});
const TTL = { type: 'Service', principalId: 'dynamodb.amazonaws.com' };

// The recorder only builds a document for a scenario whose functions it recorded in full, and `ttl-purge` is the
// catalogue scenario that involves this function alone, so every test records under it.
async function setup({ envOverrides = {} } = {}) {
  const scenario = 'ttl-purge';
  const { EffectsRecorder } = await import('bx-test-support');
  const rec = new EffectsRecorder({ scenario });
  rec.tokens.pattern('BATCH_ID', /BX-601104-v-0001/).pattern('TIMESTAMP', /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ/);
  const clients = rec.clients();
  const env = { STATUS_TOPIC_ARN: rec.estate.arn('topic', 'bx-batch-status'), ...envOverrides };
  const sent = [];
  const deps = {
    sns: { send: (command) => { sent.push(command); return clients.sns.send(command); } },
    logger: new Logger({ serviceName: FUNCTION, logLevel: 'INFO' }),
    now: () => new Date(NOW),
  };
  const handler = createHandler(deps, env);
  const invoke = async (number, records) => {
    const restore = rec.captureOutput();
    try {
      return await rec.invoke({ function: FUNCTION, input: `${scenario}/${FUNCTION}/${String(number).padStart(2, '0')}` }, () => handler({ Records: records }, {}));
    } finally {
      restore();
    }
  };
  return { rec, env, handler, sent, invoke };
}

const invocationsOf = (doc) => doc.functions[FUNCTION].invocations;
const publishes = (invocation) => invocation.effects.filter((effect) => effect.kind === 'event.publish');
const logs = (invocation) => invocation.effects.filter((effect) => effect.kind === 'log.entry');
const nonLogEffects = (invocation) => invocation.effects.filter((effect) => effect.kind !== 'log.entry');

test('the module exports the handler the template names and a factory for it', async () => {
  const module = await import('../src/index.js');
  assert.equal(typeof module.handler, 'function');
  assert.equal(typeof module.createHandler, 'function');
});

test('every sample event is a stream batch of records the function understands', () => {
  const files = fs.readdirSync(EVENTS).filter((name) => name.endsWith('.json'));
  assert.ok(files.length > 0);
  for (const file of files) {
    const event = sample(file);
    assert.ok(event.Records.length >= 1 && event.Records.length <= 10, file);
    for (const record of event.Records) {
      assert.equal(record.eventSource, 'aws:dynamodb');
      assert.ok(['MODIFY', 'REMOVE'].includes(record.eventName), `${file}: the template delivers only MODIFY and REMOVE`);
      assert.equal(statusChangeOf(record).skip === 'malformed', false, file);
    }
  }
});

test('a counter-only update is skipped and the status change that follows is published once, with the status as attribute and in the body', async () => {
  const t = await setup();
  const result = await t.invoke(1, sample('stream-status-change.json').Records);
  assert.equal(result, undefined);

  const [invocation] = invocationsOf(t.rec.document());
  assert.deepEqual(invocation.result, { type: 'success' });
  assert.deepEqual(nonLogEffects(invocation), [{
    kind: 'event.publish',
    topic: 'bx-batch-status',
    eventType: 'batch.status.changed',
    attributes: { status: 'VALIDATED' },
    body: { schemaVersion: '1', batchId: '<BATCH_ID:1>', status: 'VALIDATED', previousStatus: 'RECEIVED', occurredAt: '<TIMESTAMP:1>' },
  }]);
  assert.deepEqual(logs(invocation).map((entry) => [entry.level, entry.message, entry.correlation?.batchId]), [['INFO', 'Status event published', '<BATCH_ID:1>']]);
});

test('each later status of the happy path is published, with the status it replaced', async () => {
  const t = await setup();
  await t.invoke(1, [modify('VALIDATED', 'RELEASED'), modify('RELEASED', 'NOTIFIED')]);

  const [invocation] = invocationsOf(t.rec.document());
  assert.deepEqual(publishes(invocation).map((effect) => [effect.attributes.status, effect.body.previousStatus]), [['RELEASED', 'VALIDATED'], ['NOTIFIED', 'RELEASED']]);
  assert.ok(publishes(invocation).every((effect) => effect.eventType === 'batch.status.changed' && effect.body.schemaVersion === '1'));
});

test('a rejected batch publishes REJECTED', async () => {
  const t = await setup();
  await t.invoke(1, [modify('RECEIVED', 'REJECTED')]);

  const [invocation] = invocationsOf(t.rec.document());
  const [event] = publishes(invocation);
  assert.deepEqual([event.attributes, event.body.status, event.body.previousStatus], [{ status: 'REJECTED' }, 'REJECTED', 'RECEIVED']);
  assert.equal(nonLogEffects(invocation).length, 1);
});

test('a batch that expires by TTL is published as PURGED with the status it had, and nothing else happens', async () => {
  const t = await setup();
  await t.invoke(1, sample('stream-ttl-expiry.json').Records);

  const [invocation] = invocationsOf(t.rec.document());
  assert.deepEqual(invocation.result, { type: 'success' });
  assert.deepEqual(nonLogEffects(invocation), [{
    kind: 'event.publish',
    topic: 'bx-batch-status',
    eventType: 'batch.status.changed',
    attributes: { status: 'PURGED' },
    body: { schemaVersion: '1', batchId: '<BATCH_ID:1>', status: 'PURGED', previousStatus: 'NOTIFIED', occurredAt: '<TIMESTAMP:1>' },
  }]);
});

test('a record removed by anything other than TTL is not a purge: nothing is published', async () => {
  const t = await setup();
  await t.invoke(1, [remove('NOTIFIED'), remove('NOTIFIED', { type: 'Service', principalId: 'other.amazonaws.com' }), remove('NOTIFIED', { type: 'IAMUser', principalId: 'dynamodb.amazonaws.com' })]);

  const [invocation] = invocationsOf(t.rec.document());
  assert.equal(nonLogEffects(invocation).length, 0);
  assert.deepEqual(logs(invocation).map((entry) => [entry.level, entry.message]), [['WARN', 'Stream record skipped'], ['WARN', 'Stream record skipped'], ['WARN', 'Stream record skipped']]);
});

test('records that are not status changes publish nothing and do not fail the batch', async () => {
  const t = await setup();
  const insert = { ...modify('RECEIVED', 'RECEIVED'), eventName: 'INSERT' };
  const noStatus = { ...modify('RECEIVED', 'RECEIVED'), dynamodb: { Keys: { batchId: { S: BATCH_ID } }, NewImage: image(undefined), OldImage: image('RECEIVED') } };
  const result = await t.invoke(1, [counterOnly('RECEIVED'), counterOnly('VALIDATED'), insert, noStatus]);
  assert.equal(result, undefined);

  const [invocation] = invocationsOf(t.rec.document());
  assert.deepEqual(invocation.result, { type: 'success' });
  assert.equal(nonLogEffects(invocation).length, 0);
  assert.deepEqual(logs(invocation).map((entry) => entry.message), ['Stream record skipped', 'Stream record skipped']);
});

test('several changes in one batch are published in stream order', async () => {
  const t = await setup();
  await t.invoke(1, [modify('RECEIVED', 'VALIDATED'), counterOnly('VALIDATED'), modify('VALIDATED', 'RELEASED'), modify('RELEASED', 'NOTIFIED')]);
  const order = t.sent.map((command) => JSON.parse(command.input.Message).status);
  assert.deepEqual(order, ['VALIDATED', 'RELEASED', 'NOTIFIED']);
});

test('the event time is the time of the change in the stream; the clock stands in when the record has none', async () => {
  const t = await setup();
  const early = modify('RECEIVED', 'VALIDATED', Date.parse('2026-12-17T00:31:00Z') / 1000);
  const untimed = modify('VALIDATED', 'RELEASED');
  delete untimed.dynamodb.ApproximateCreationDateTime;
  await t.invoke(1, [early, untimed]);
  assert.deepEqual(t.sent.map((command) => JSON.parse(command.input.Message).occurredAt), ['2026-12-17T00:31:00Z', NOW]);
});

test('a failed publish fails the invocation so the stream delivers the batch again, and nothing after it is published', async () => {
  const sent = [];
  const logged = [];
  const failing = {
    send: async (command) => {
      sent.push(JSON.parse(command.input.Message).status);
      if (sent.length === 2) throw Object.assign(new Error('topic is not reachable'), { name: 'KMSAccessDeniedException' });
      return {};
    },
  };
  const logger = { debug() {}, info() {}, warn() {}, error: (message, fields) => logged.push([message, fields]) };
  const handler = createHandler({ sns: failing, logger, now: () => new Date(NOW) }, { STATUS_TOPIC_ARN: 'topic' });

  await assert.rejects(handler({ Records: [modify('RECEIVED', 'VALIDATED'), modify('VALIDATED', 'RELEASED'), modify('RELEASED', 'NOTIFIED')] }, {}), { name: 'KMSAccessDeniedException' });
  assert.deepEqual(sent, ['VALIDATED', 'RELEASED']);
  assert.deepEqual(logged, [['Status event publish failed', { batchId: BATCH_ID, status: 'RELEASED', errorName: 'KMSAccessDeniedException' }]]);
});

test('the topic comes from the environment: a function that names the topic itself fails the recorder', async () => {
  const t = await setup({ envOverrides: { STATUS_TOPIC_ARN: 'bx-batch-status' } });
  await assert.rejects(t.invoke(1, [modify('RECEIVED', 'VALIDATED')]));
});

test('the function calls only what its role allows: Publish on the status topic', async () => {
  const t = await setup();
  await t.invoke(1, sample('stream-status-change.json').Records);
  assert.deepEqual([...new Set(t.sent.map((command) => command.constructor.name))], ['PublishCommand']);
  assert.ok(t.sent.every((command) => command.input.TopicArn === t.env.STATUS_TOPIC_ARN));
  assert.notEqual(t.env.STATUS_TOPIC_ARN, 'bx-batch-status');
});

test('stream records: what each one means for the status topic', () => {
  const cases = [
    [modify('RECEIVED', 'VALIDATED'), { batchId: BATCH_ID, status: 'VALIDATED', previousStatus: 'RECEIVED' }],
    [counterOnly('RECEIVED'), { skip: 'unchanged' }],
    [modify(undefined, 'RECEIVED'), { batchId: BATCH_ID, status: 'RECEIVED' }],
    [{ ...modify('RECEIVED', 'VALIDATED'), dynamodb: { OldImage: image('RECEIVED') } }, { skip: 'malformed' }],
    [withoutOldImage(modify('RECEIVED', 'VALIDATED')), { skip: 'malformed' }],
    [withOldImage(modify('RECEIVED', 'VALIDATED'), null), { skip: 'malformed' }],
    [withOldImage(modify('RECEIVED', 'VALIDATED'), 'RECEIVED'), { skip: 'malformed' }],
    [withOldImage(modify('RECEIVED', 'VALIDATED'), []), { skip: 'malformed' }],
    [modify('RECEIVED', 'BOGUS'), { skip: 'unknown-status' }],
    [modify('BOGUS', 'VALIDATED'), { skip: 'unknown-status' }],
    [withOldImage(modify('RECEIVED', 'VALIDATED'), { batchId: { S: BATCH_ID }, status: { N: '1' } }), { skip: 'malformed' }],
    [remove('NOTIFIED', TTL), { batchId: BATCH_ID, status: 'PURGED', previousStatus: 'NOTIFIED' }],
    [remove('BOGUS', TTL), { batchId: BATCH_ID, status: 'PURGED' }],
    [remove('NOTIFIED'), { skip: 'not-expired' }],
    [{ eventName: 'INSERT', dynamodb: {} }, { skip: 'ignored' }],
    [undefined, { skip: 'ignored' }],
  ];
  for (const [record, expected] of cases) {
    const { createdAt, ...change } = statusChangeOf(record);
    assert.deepEqual(change, expected, JSON.stringify(record));
  }
});

// Handler runs with plain doubles, to check what is sent and what is logged for records the function must not publish.
function plain() {
  const sent = [];
  const logged = [];
  const log = (level) => (message, fields) => logged.push([level, message, fields]);
  const logger = { debug: log('DEBUG'), info: log('INFO'), warn: log('WARN'), error: log('ERROR') };
  const sns = { send: async (command) => { sent.push(JSON.parse(command.input.Message)); return {}; } };
  const handler = createHandler({ sns, logger, now: () => new Date(NOW) }, { STATUS_TOPIC_ARN: 'topic' });
  const warnings = () => logged.filter(([level]) => level === 'WARN').map(([, message, fields]) => [message, fields]);
  return { sent, logged, handler, warnings };
}

const OTHER_ID = 'BX-601104-v-0002';
const relabel = (record, batchId) => JSON.parse(JSON.stringify(record).replaceAll(BATCH_ID, batchId));

test('an update with no old image is not a status change: nothing is published for it, and the change after it still is', async () => {
  for (const malformed of [withoutOldImage(modify('RECEIVED', 'VALIDATED')), withOldImage(modify('RECEIVED', 'VALIDATED'), null), withOldImage(modify('RECEIVED', 'VALIDATED'), 'RECEIVED')]) {
    const t = plain();
    const real = relabel(modify('VALIDATED', 'RELEASED'), OTHER_ID);
    await t.handler({ Records: [malformed, real] }, {});
    assert.deepEqual(t.sent.map((body) => [body.batchId, body.status, body.previousStatus]), [[OTHER_ID, 'RELEASED', 'VALIDATED']]);
    assert.deepEqual(t.warnings(), [['Stream record skipped', { eventId: malformed.eventID, reason: 'malformed' }]]);
  }
});

test('an old status that is there but is not a usable string is never treated as no old status: nothing is published for it, and the change after it still is', async () => {
  const unusable = [{ N: '4242' }, { NULL: true }, { S: '' }, { M: { leaked: { S: 'VALIDATED' } } }, null, 'VALIDATED'];
  const records = unusable.map((status, index) => {
    const record = withOldImage(modify(undefined, 'VALIDATED'), { batchId: { S: BATCH_ID }, status });
    return { ...record, eventID: `unusable-${index}` };
  });
  const t = plain();
  const real = relabel(modify('VALIDATED', 'RELEASED'), OTHER_ID);
  await t.handler({ Records: [...records, real] }, {});
  assert.deepEqual(t.sent.map((body) => [body.batchId, body.status, body.previousStatus]), [[OTHER_ID, 'RELEASED', 'VALIDATED']]);
  assert.deepEqual(t.warnings(), records.map((record) => ['Stream record skipped', { eventId: record.eventID, reason: 'malformed' }]));
});

test('an old image that is there but has no status is a change from no status, and is published', async () => {
  const t = plain();
  await t.handler({ Records: [modify(undefined, 'RECEIVED')] }, {});
  assert.deepEqual(t.sent.map((body) => [body.status, 'previousStatus' in body]), [['RECEIVED', false]]);
});

test('an expired batch whose stream record has only the keys is still published as PURGED, with no previous status', async () => {
  const t = plain();
  const expired = relabel(remove('NOTIFIED', TTL), OTHER_ID);
  delete expired.dynamodb.OldImage;
  const change = modify('RECEIVED', 'VALIDATED');
  await t.handler({ Records: [expired, change] }, {});
  assert.deepEqual(t.sent.map((body) => [body.batchId, body.status, body.previousStatus]), [[OTHER_ID, 'PURGED', undefined], [BATCH_ID, 'VALIDATED', 'RECEIVED']]);
  assert.equal('previousStatus' in t.sent[0], false);
});

test('a status that is not a batch status is never published, as attribute or in the body; the next record is', async () => {
  const t = plain();
  const odd = ['BOGUS', 'validated', 'VALIDATED\n', 'x'.repeat(300)];
  const records = [...odd.map((status) => modify('RECEIVED', status)), modify('BOGUS', 'RELEASED'), modify('VALIDATED', 'RELEASED')];
  await t.handler({ Records: records }, {});
  assert.deepEqual(t.sent.map((body) => [body.status, body.previousStatus]), [['RELEASED', 'VALIDATED']]);
  assert.equal(t.warnings().length, odd.length + 1);
  assert.ok(t.warnings().every(([message, fields]) => message === 'Stream record skipped' && fields.reason === 'unknown-status' && Object.keys(fields).join() === 'eventId,reason'));
});

test('an expiry whose old status is not a batch status is published without it', async () => {
  const t = plain();
  await t.handler({ Records: [remove('BOGUS', TTL)] }, {});
  assert.deepEqual(t.sent.map((body) => [body.status, 'previousStatus' in body]), [['PURGED', false]]);
});

test('a record that is not an object, or has an unusable time, is skipped without failing the batch', async () => {
  const t = plain();
  const withTime = (seconds, status) => modify('VALIDATED', status, seconds);
  const records = [null, undefined, 'record', 7, withTime(Number.NaN, 'RELEASED'), withTime(Infinity, 'RELEASED'), withTime(1e20, 'RELEASED'), withTime('1766000000', 'RELEASED'), withTime(Date.parse(NOW) / 1000, 'RELEASED')];
  const result = await t.handler({ Records: records }, {});
  assert.equal(result, undefined);
  assert.deepEqual(t.sent.map((body) => [body.status, body.occurredAt]), [['RELEASED', NOW]]);
  const reasons = t.warnings().map(([, fields]) => fields.reason);
  assert.deepEqual(reasons, ['ignored', 'ignored', 'ignored', 'ignored', 'invalid-time', 'invalid-time', 'invalid-time', 'invalid-time']);
});

test('a creation time that is null is invalid and skipped; only a record with no creation time takes the clock', async () => {
  const t = plain();
  const nullTime = modify('RECEIVED', 'VALIDATED');
  nullTime.dynamodb.ApproximateCreationDateTime = null;
  const untimed = modify('VALIDATED', 'RELEASED');
  delete untimed.dynamodb.ApproximateCreationDateTime;
  await t.handler({ Records: [nullTime, untimed] }, {});
  assert.deepEqual(t.sent.map((body) => [body.status, body.occurredAt]), [['RELEASED', NOW]]);
  assert.deepEqual(t.warnings(), [['Stream record skipped', { eventId: nullTime.eventID, reason: 'invalid-time' }]]);
});

test('an event with no list of records does nothing', async () => {
  const t = plain();
  for (const event of [undefined, null, {}, { Records: null }, { Records: 'x' }]) assert.equal(await t.handler(event, {}), undefined);
  assert.equal(t.sent.length, 0);
});
