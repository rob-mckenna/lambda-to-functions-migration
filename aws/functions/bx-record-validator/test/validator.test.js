'use strict';

// Characterization tests: each one runs the handler against the effects recorder's doubles and checks what the
// function does to the outside world, not only what it returns.
//
// Hazard map (see also the pull request that added this file):
//   H02  SQS partial batch response and the dead-letter queue after three receives
//          src/index.js, the loop in the returned handler that collects `batchItemFailures`
//          tests: "partial batch response: ..." and "a failure of one message ...", "the same poison message ..."
//   H04  Conditional writes: a status condition on the counters and a version check on the final status
//          src/index.js, `countPart` (status condition) and `finalize` (version check)
//          tests: "the last part sets the final status ...", "concurrent last part ...", "a second completion ..."

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Logger } = require('@aws-lambda-powertools/logger');

const { createHandler } = require('../src/index.js');
const { PartMessageError, parseDetails, parsePartMessage } = require('../src/validate.js');

const FUNCTION = 'bx-record-validator';
const BATCH_ID = 'BX-601104-v-0001';
const NOW = '2026-12-17T00:30:00Z';
const RECEIVED = { batchId: BATCH_ID, status: 'RECEIVED', version: 0, receivedAt: NOW, updatedAt: NOW, partsValidated: 0, validRecords: 0, invalidRecords: 0 };

// The ten-record file of tests/scenarios.md, split into one part per action as the intake step does.
async function fileParts() {
  const { generate } = await import('../../../../data/generate.mjs');
  const details = generate({ seed: 42, records: 10 }).split('\n').filter((line) => line.startsWith('D|'));
  return ['NEW', 'CHANGE', 'CLOSE'].map((recordType, index) => ({
    partNumber: index + 1,
    recordType,
    lines: details.filter((line) => line.split('|')[2] === recordType),
  }));
}

// The recorder only builds a document for a scenario whose functions it recorded in full, and `concurrent-last-part`
// is the catalogue scenario that involves this function alone, so every test records under it.
async function setup({ scenario = 'concurrent-last-part', dynamoOverrides = {}, depsOverrides = {} } = {}) {
  const { EffectsRecorder } = await import('bx-test-support');
  const rec = new EffectsRecorder({ scenario });
  rec.tokens.pattern('BATCH_ID', /BX-601104-v-0001/).literal('TIMESTAMP', NOW);
  const clients = rec.clients();
  const env = { BATCHES_TABLE_NAME: rec.estate.name('table', 'bx-batches'), RECORDS_TABLE_NAME: rec.estate.name('table', 'bx-records'), STAGED_BUCKET_NAME: rec.estate.name('bucket', 'bx-staged') };
  const sent = [];
  const spy = (client) => ({ send: (command) => { sent.push(command); return client.send(command); } });
  const sleeps = [];
  const deps = {
    s3: spy(clients.s3),
    dynamo: spy(clients.dynamoDocument),
    logger: new Logger({ serviceName: FUNCTION, logLevel: 'INFO' }),
    now: () => new Date(NOW),
    sleep: async (ms) => { sleeps.push(ms); },
    random: () => 0.5,
    ...depsOverrides,
  };
  const handler = createHandler(deps, env);
  const partMessage = (part, extra = {}) => ({
    schemaVersion: '1',
    batchId: BATCH_ID,
    partNumber: part.partNumber,
    partCount: 3,
    recordType: part.recordType,
    stagedObject: { bucket: 'bx-staged', key: `${BATCH_ID}/part-${part.partNumber}.dat` },
    detailCount: part.lines.length,
    ...extra,
  });
  const stage = (part) => clients.s3.seed('bx-staged', `${BATCH_ID}/part-${part.partNumber}.dat`, `${part.lines.join('\n')}\n`);
  const message = (messageId, body, receiveCount = 1) => ({
    messageId,
    receiptHandle: `handle-${messageId}`,
    body: typeof body === 'string' ? body : JSON.stringify(body),
    attributes: { ApproximateReceiveCount: String(receiveCount) },
    messageAttributes: {},
    eventSource: 'aws:sqs',
  });
  const invoke = async (number, records) => {
    const restore = rec.captureOutput();
    try {
      return await rec.invoke({ function: FUNCTION, input: `${scenario}/${FUNCTION}/${String(number).padStart(2, '0')}` }, () => handler({ Records: records }, {}));
    } finally {
      restore();
    }
  };
  return { rec, clients, env, handler, sent, sleeps, partMessage, stage, message, invoke, dynamo: rec.dynamo, ...dynamoOverrides };
}

const invocationsOf = (doc) => doc.functions[FUNCTION].invocations;
const writesTo = (invocation, table) => invocation.effects.filter((effect) => effect.kind === 'item.write' && effect.table === table);
const batchStatusWrites = (invocation) => writesTo(invocation, 'bx-batches').filter((effect) => effect.attributes.set?.status !== undefined);

test('the module exports the handler the template names and a factory for it', () => {
  const module = require('../src/index.js');
  assert.equal(typeof module.handler, 'function');
  assert.equal(typeof module.createHandler, 'function');
});

test('every sample event is a batch of part messages the function accepts', () => {
  const folder = path.join(__dirname, '..', '..', '..', 'events', FUNCTION);
  const files = fs.readdirSync(folder).filter((name) => name.endsWith('.json'));
  assert.ok(files.length > 0);
  for (const file of files) {
    const event = JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8'));
    assert.ok(event.Records.length >= 1 && event.Records.length <= 10, file);
    for (const record of event.Records) {
      assert.equal(record.eventSource, 'aws:sqs');
      assert.doesNotThrow(() => parsePartMessage(record.body), file);
    }
  }
});

test('the last part sets the final status: every record stored, counters per part, one version-checked status write', async () => {
  const t = await setup();
  const parts = await fileParts();
  t.dynamo.seed('bx-batches', [RECEIVED]);
  parts.forEach(t.stage);

  const result = await t.invoke(1, parts.map((part) => t.message(`msg-${part.partNumber}`, t.partMessage(part))));
  assert.deepEqual(result, { batchItemFailures: [] });

  const [invocation] = invocationsOf(t.rec.document());
  assert.deepEqual(invocation.result, { type: 'success' });

  const stored = writesTo(invocation, 'bx-records');
  assert.deepEqual(stored.map((effect) => [effect.operation, effect.key, effect.items.length]), [5, 4, 1].map((n) => ['batch-put', { batchId: '<BATCH_ID:1>' }, n]));
  const [first] = stored[0].items;
  assert.deepEqual(first, {
    accountId: 'ACCT-000006', action: 'NEW', batchId: '<BATCH_ID:1>', effectiveDate: '2026-11-16', note: 'Sample account 000006',
    partNumber: 1, recordId: 'REC-000001', segment: 'SEG-C', status: 'VALID', units: 5265, validatedAt: '<TIMESTAMP:1>',
  });

  const batchWrites = writesTo(invocation, 'bx-batches');
  assert.equal(batchWrites.length, 4);
  assert.deepEqual(batchWrites.slice(0, 3).map((effect) => effect.attributes), [5, 4, 1].map((valid) => ({
    increment: { invalidRecords: 0, partsValidated: 1, validRecords: valid },
    set: { updatedAt: '<TIMESTAMP:1>' },
  })));
  assert.ok(batchWrites.slice(0, 3).every((effect) => effect.outcome === 'applied' && effect.condition.type === 'status_equals' && effect.condition.expectedStatus === 'RECEIVED'));

  const statusWrites = batchStatusWrites(invocation);
  assert.equal(statusWrites.length, 1);
  assert.equal(statusWrites[0], batchWrites[3]);
  assert.deepEqual(statusWrites[0].condition, { type: 'version_equals', expectedVersion: 0 });
  assert.equal(statusWrites[0].outcome, 'applied');
  assert.deepEqual(statusWrites[0].attributes, { increment: { version: 1 }, set: { status: 'VALIDATED', updatedAt: '<TIMESTAMP:1>' } });

  assert.deepEqual(t.dynamo.get('bx-batches', { batchId: BATCH_ID }), { ...RECEIVED, status: 'VALIDATED', version: 1, partsValidated: 3, validRecords: 10 });
  assert.equal(t.dynamo.items('bx-records').length, 10);

  const logs = invocation.effects.filter((effect) => effect.kind === 'log.entry');
  assert.deepEqual(logs.map((entry) => [entry.level, entry.message, entry.correlation?.batchId]), [
    ['INFO', 'Part validated', '<BATCH_ID:1>'], ['INFO', 'Part validated', '<BATCH_ID:1>'], ['INFO', 'Part validated', '<BATCH_ID:1>'], ['INFO', 'Batch status set', '<BATCH_ID:1>'],
  ]);
});

test('a part that is not the last one only counts: no status write', async () => {
  const t = await setup();
  const [first] = await fileParts();
  t.dynamo.seed('bx-batches', [RECEIVED]);
  t.stage(first);

  await t.invoke(1, [t.message('msg-1', t.partMessage(first))]);
  const [invocation] = invocationsOf(t.rec.document());
  assert.equal(batchStatusWrites(invocation).length, 0);
  assert.equal(t.dynamo.get('bx-batches', { batchId: BATCH_ID }).status, 'RECEIVED');
});

test('partial batch response: only the message that cannot be processed is reported, and the other parts are written and counted', async () => {
  const t = await setup();
  const [parts0, , parts2] = await fileParts();
  t.dynamo.seed('bx-batches', [RECEIVED]);
  t.stage(parts0);
  t.stage(parts2);

  const result = await t.invoke(1, [
    t.message('msg-1', t.partMessage(parts0)),
    t.message('msg-2', '{"schemaVersion": "1", "batchId": '),
    t.message('msg-3', t.partMessage(parts2)),
  ]);
  assert.deepEqual(result, { batchItemFailures: [{ itemIdentifier: 'msg-2' }] });

  const [invocation] = invocationsOf(t.rec.document());
  assert.deepEqual(invocation.result, { type: 'success', failedMessages: ['msg-2'] });
  assert.deepEqual(writesTo(invocation, 'bx-records').map((effect) => effect.items.length), [5, 1]);
  assert.equal(batchStatusWrites(invocation).length, 0);
  assert.deepEqual(t.dynamo.get('bx-batches', { batchId: BATCH_ID }), { ...RECEIVED, partsValidated: 2, validRecords: 6 });
  assert.deepEqual(invocation.effects.filter((effect) => effect.kind === 'log.entry' && effect.level === 'WARN').map((effect) => effect.message), ['Invalid part message']);
});

test('the same poison message gives the same result at receive counts 1, 2 and 3: the queue moves it to the dead-letter queue, not the function', async () => {
  for (const receiveCount of [1, 2, 3]) {
    const t = await setup();
    t.dynamo.seed('bx-batches', [RECEIVED]);
    const result = await t.invoke(1, [t.message('msg-2', 'not json', receiveCount)]);
    assert.deepEqual(result, { batchItemFailures: [{ itemIdentifier: 'msg-2' }] }, `receive count ${receiveCount}`);
    const [invocation] = invocationsOf(t.rec.document());
    assert.deepEqual(invocation.result, { type: 'success', failedMessages: ['msg-2'] });
    assert.deepEqual(invocation.effects.map((effect) => effect.kind), ['log.entry']);
  }
});

test('a failure of one message (a staged file that is missing) is reported for that message alone', async () => {
  const t = await setup();
  const [first, second] = await fileParts();
  t.dynamo.seed('bx-batches', [RECEIVED]);
  t.stage(second);

  const result = await t.invoke(1, [t.message('msg-1', t.partMessage(first)), t.message('msg-2', t.partMessage(second))]);
  assert.deepEqual(result, { batchItemFailures: [{ itemIdentifier: 'msg-1' }] });
  const [invocation] = invocationsOf(t.rec.document());
  assert.deepEqual(writesTo(invocation, 'bx-records').map((effect) => effect.items.length), [4]);
  assert.deepEqual(invocation.effects.filter((effect) => effect.level === 'ERROR').map((effect) => effect.message), ['Part processing failed']);
});

test('a part with an invalid record is still counted, and the last part then rejects the batch', async () => {
  const t = await setup();
  const closing = { partNumber: 3, recordType: 'CLOSE', lines: ['D|REC-000009|REOPEN|ACCT-000003|2026-12-01|SEG-B|8820|Reopened: REQUESTED'] };
  t.dynamo.seed('bx-batches', [{ ...RECEIVED, partsValidated: 2, validRecords: 9 }]);
  t.stage(closing);

  const result = await t.invoke(1, [t.message('msg-1', t.partMessage(closing))]);
  assert.deepEqual(result, { batchItemFailures: [] });

  const [invocation] = invocationsOf(t.rec.document());
  assert.deepEqual(invocation.result, { type: 'success' });
  const [stored] = writesTo(invocation, 'bx-records');
  assert.deepEqual(stored.items.map((item) => [item.recordId, item.status, item.errors]), [['REC-000009', 'INVALID', ['action is not NEW, CHANGE or CLOSE']]]);
  const [status] = batchStatusWrites(invocation);
  assert.deepEqual(status.attributes.set, { rejectReason: '1 records failed validation', status: 'REJECTED', updatedAt: '<TIMESTAMP:1>' });
  assert.deepEqual(status.condition, { type: 'version_equals', expectedVersion: 0 });
  assert.equal(status.outcome, 'applied');
  assert.equal(t.dynamo.get('bx-batches', { batchId: BATCH_ID }).status, 'REJECTED');
});

test('concurrent last part: two invocations interleaved on one table, exactly one sets the final status', async () => {
  const t = await setup('concurrent-last-part');
  const [, change, close] = await fileParts();
  t.dynamo.seed('bx-batches', [{ ...RECEIVED, partsValidated: 1, validRecords: 5 }]);
  t.stage(change);
  t.stage(close);

  // Invocation 1 is released first and the other waits until it has counted its part.
  const [first, second] = await Promise.all([
    t.invoke(1, [t.message('msg-1', t.partMessage(change))]),
    (async () => { await new Promise((resolve) => setImmediate(resolve)); return t.invoke(2, [t.message('msg-2', t.partMessage(close))]); })(),
  ]);
  assert.deepEqual([first, second], [{ batchItemFailures: [] }, { batchItemFailures: [] }]);

  const invocations = invocationsOf(t.rec.document());
  assert.deepEqual(invocations.map((invocation) => invocation.result), [{ type: 'success' }, { type: 'success' }]);
  const applied = invocations.flatMap(batchStatusWrites).filter((effect) => effect.outcome === 'applied');
  assert.equal(applied.length, 1);
  assert.equal(applied[0].attributes.set.status, 'VALIDATED');
  assert.deepEqual(invocations.map((invocation) => writesTo(invocation, 'bx-records').length), [1, 1]);
  const batch = t.dynamo.get('bx-batches', { batchId: BATCH_ID });
  assert.equal(batch.validRecords + batch.invalidRecords, 10);
  assert.equal(batch.version, 1);
});

test('a second completion of the last part loses the version check: one applied status write, one condition-failed, no failed message', async () => {
  const t = await setup('concurrent-last-part');
  const [, , close] = await fileParts();
  t.dynamo.seed('bx-batches', [{ ...RECEIVED, partsValidated: 2, validRecords: 9 }]);
  t.stage(close);

  // Both invocations read the batch at version 0 after counting; neither status write starts before both have counted.
  t.dynamo.beforeCall(async ({ table, operation, input }) => {
    if (table !== 'bx-batches' || operation !== 'update' || input.ConditionExpression !== 'version = :version') return;
    while (t.dynamo.get('bx-batches', { batchId: BATCH_ID }).partsValidated < 4) await new Promise((resolve) => setImmediate(resolve));
  });
  const results = await Promise.all([
    t.invoke(1, [t.message('msg-1', t.partMessage(close))]),
    t.invoke(2, [t.message('msg-2', t.partMessage(close))]),
  ]);
  assert.deepEqual(results, [{ batchItemFailures: [] }, { batchItemFailures: [] }]);

  const invocations = invocationsOf(t.rec.document());
  const outcomes = invocations.flatMap(batchStatusWrites).map((effect) => [effect.condition.type, effect.condition.expectedVersion, effect.outcome]).sort();
  assert.deepEqual(outcomes, [['version_equals', 0, 'applied'], ['version_equals', 0, 'condition-failed']]);
  assert.deepEqual(invocations.map((invocation) => invocation.result), [{ type: 'success' }, { type: 'success' }]);
  assert.equal(t.dynamo.get('bx-batches', { batchId: BATCH_ID }).version, 1);
  assert.equal(t.dynamo.items('bx-records').length, 1, 'a part written twice stays one set of items');
});

test('the staged file is read from the bucket in the environment, whatever label the message carries', async () => {
  const t = await setup();
  const [first] = await fileParts();
  t.dynamo.seed('bx-batches', [RECEIVED]);
  t.stage(first);

  const labelled = t.message('msg-1', t.partMessage(first, { stagedObject: { bucket: 'bx-staged', key: `${BATCH_ID}/part-1.dat` } }));
  assert.deepEqual(await t.invoke(1, [labelled]), { batchItemFailures: [] });
  const [read] = t.sent.filter((command) => command.constructor.name === 'GetObjectCommand');
  assert.equal(read.input.Bucket, t.env.STAGED_BUCKET_NAME);
  assert.notEqual(read.input.Bucket, 'bx-staged');
  assert.equal(read.input.Key, `${BATCH_ID}/part-1.dat`);
});

test('a part that arrives after the batch was finalized is not counted', async () => {
  const t = await setup();
  const [first] = await fileParts();
  const done = { ...RECEIVED, status: 'VALIDATED', version: 1, partsValidated: 3, validRecords: 10 };
  t.dynamo.seed('bx-batches', [done]);
  t.stage(first);

  const result = await t.invoke(1, [t.message('msg-1', t.partMessage(first))]);
  assert.deepEqual(result, { batchItemFailures: [] });
  const [invocation] = invocationsOf(t.rec.document());
  const [counters] = writesTo(invocation, 'bx-batches');
  assert.equal(counters.outcome, 'condition-failed');
  assert.deepEqual(counters.condition, { type: 'status_equals', expectedStatus: 'RECEIVED' });
  assert.equal(batchStatusWrites(invocation).length, 0);
  assert.deepEqual(t.dynamo.get('bx-batches', { batchId: BATCH_ID }), done);
});

test('unprocessed items from BatchWriteItem are sent again after a backoff, and only those', async () => {
  const t = await setup();
  const [first] = await fileParts();
  t.dynamo.seed('bx-batches', [RECEIVED]);
  t.dynamo.leaveUnprocessed('bx-records', [2]);
  t.stage(first);

  const result = await t.invoke(1, [t.message('msg-1', t.partMessage(first))]);
  assert.deepEqual(result, { batchItemFailures: [] });
  const [stored] = writesTo(invocationsOf(t.rec.document())[0], 'bx-records');
  assert.equal(stored.items.length, 5);
  assert.equal(stored.unprocessedRetryRounds, 1);
  assert.deepEqual(t.sleeps, [50]);
  const calls = t.sent.filter((command) => command.constructor.name === 'BatchWriteCommand');
  assert.deepEqual(calls.map((command) => Object.values(command.input.RequestItems)[0].length), [5, 2]);
});

test('a part of more than 25 records is written in calls of at most 25', async () => {
  const t = await setup();
  const { generate } = await import('../../../../data/generate.mjs');
  const lines = generate({ seed: 7, records: 30 }).split('\n').filter((line) => line.startsWith('D|'));
  const big = { partNumber: 1, recordType: 'NEW', lines };
  t.dynamo.seed('bx-batches', [RECEIVED]);
  t.stage(big);

  await t.invoke(1, [t.message('msg-1', t.partMessage(big))]);
  const stored = writesTo(invocationsOf(t.rec.document())[0], 'bx-records');
  assert.deepEqual(stored.map((effect) => effect.items.length), [25, 5]);
  assert.equal(t.dynamo.items('bx-records').length, 30);
});

test('items that stay unprocessed after the last attempt fail the message, with a longer wait before each attempt', async () => {
  const sleeps = [];
  const quiet = { info() {}, warn() {}, error() {} };
  const line = 'D|REC-000001|NEW|ACCT-000006|2026-11-16|SEG-C|5265|Sample account 000006';
  const deps = {
    s3: { send: async () => ({ Body: { transformToString: async () => `${line}\n` } }) },
    dynamo: { send: async (command) => ({ UnprocessedItems: command.input.RequestItems }) },
    logger: quiet,
    now: () => new Date(NOW),
    sleep: async (ms) => { sleeps.push(ms); },
    random: () => 0.5,
  };
  const handler = createHandler(deps, { BATCHES_TABLE_NAME: 'batches', RECORDS_TABLE_NAME: 'records', STAGED_BUCKET_NAME: 'staged' });
  const body = JSON.stringify({ schemaVersion: '1', batchId: BATCH_ID, partNumber: 1, partCount: 3, recordType: 'NEW', stagedObject: { bucket: 'bx-staged', key: 'k' }, detailCount: 1 });
  const result = await handler({ Records: [{ messageId: 'msg-1', body, attributes: { ApproximateReceiveCount: '1' } }] }, {});
  assert.deepEqual(result, { batchItemFailures: [{ itemIdentifier: 'msg-1' }] });
  assert.deepEqual(sleeps, [50, 100, 200, 400]);
});

test('the function calls only what its role allows: GetObject, BatchWriteItem on records and UpdateItem on batches', async () => {
  const t = await setup();
  const parts = await fileParts();
  t.dynamo.seed('bx-batches', [RECEIVED]);
  parts.forEach(t.stage);
  await t.invoke(1, parts.map((part) => t.message(`msg-${part.partNumber}`, t.partMessage(part))));

  const used = new Set(t.sent.map((command) => {
    const tables = command.constructor.name === 'BatchWriteCommand' ? Object.keys(command.input.RequestItems) : [command.input.TableName];
    return `${command.constructor.name} ${tables.join(',')}`;
  }));
  assert.deepEqual([...used].sort(), [
    `BatchWriteCommand ${t.env.RECORDS_TABLE_NAME}`,
    'GetObjectCommand ',
    `UpdateCommand ${t.env.BATCHES_TABLE_NAME}`,
  ]);
});

test('record rules: each rule that a detail line breaks is reported, and an unreadable line gets a key of its own', () => {
  const good = 'D|REC-000001|NEW|ACCT-000006|2026-11-16|SEG-C|5265|Sample account 000006';
  const cases = [
    [good, []],
    [`${good}\r`.replace('Sample account 000006\r', 'Sample account 000006'), []],
    [good.replace('NEW', 'REOPEN'), ['action is not NEW, CHANGE or CLOSE']],
    [good.replace('5265', '10000'), ['units is not an integer from 0 to 9999']],
    [good.replace('5265', '-1'), ['units is not an integer from 0 to 9999']],
    [good.replace('2026-11-16', '2026-02-30'), ['effectiveDate is not a date']],
    [good.replace('SEG-C', 'SEG-E'), ['segment is not valid']],
    [good.replace('ACCT-000006', 'ACCT-6'), ['accountId is not valid']],
    [good.replace('REC-000001', 'REC-1'), ['recordId is not valid']],
  ];
  for (const [line, errors] of cases) {
    const [detail] = parseDetails(`${line}\n`, 1);
    assert.deepEqual(detail.errors, errors, line);
  }
  const [short, blankSkipped] = parseDetails('D|REC-000001|NEW\n\nD|REC-000002|NEW|ACCT-000006|2026-11-16|SEG-C|1|x\n', 2);
  assert.equal(short.recordId, 'UNPARSED-2-000001');
  assert.deepEqual(short.errors, ['the line is not a detail record with 8 fields']);
  assert.equal(blankSkipped.recordId, 'REC-000002');
  assert.equal(parseDetails(`${good.replace('REC-000001', 'REC-1')}\n`, 3)[0].recordId, 'UNPARSED-3-000001');
});

test('part messages: anything but the documented shape is refused', () => {
  const valid = { schemaVersion: '1', batchId: BATCH_ID, partNumber: 1, partCount: 3, recordType: 'NEW', stagedObject: { bucket: 'b', key: 'k' }, detailCount: 5 };
  assert.deepEqual(parsePartMessage(JSON.stringify(valid)).stagedObject, { bucket: 'b', key: 'k' });
  const broken = [
    'not json', '[]', 'null',
    { ...valid, schemaVersion: '2' }, { ...valid, batchId: '' }, { ...valid, partNumber: 4 }, { ...valid, partNumber: 0 },
    { ...valid, recordType: 'REOPEN' }, { ...valid, stagedObject: { bucket: 'b' } }, { ...valid, detailCount: -1 },
  ];
  for (const body of broken) {
    assert.throws(() => parsePartMessage(typeof body === 'string' ? body : JSON.stringify(body)), PartMessageError, JSON.stringify(body));
  }
});
