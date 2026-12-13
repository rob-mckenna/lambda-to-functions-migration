import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { generate, MAX_RECORDS } from './generate.mjs';

const script = fileURLToPath(new URL('./generate.mjs', import.meta.url));
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

// Documented in data/README.md. Update both together, and only for a deliberate format change.
const GOLDEN_SEED = 42;
const GOLDEN_RECORDS = 100;
const GOLDEN_SHA256 = '8131a84a974a8393f48025f5293ab17eb494d1202da6e9b7b91e0c8bde5ed0ee';

function parse(text) {
  const lines = text.split('\n');
  assert.equal(lines.pop(), '', 'file must end with a single LF');
  return lines.map((line) => line.split('|'));
}

test('same seed and size give identical bytes', () => {
  assert.equal(generate({ seed: 7, records: 250 }), generate({ seed: 7, records: 250 }));
});

test('committed SHA-256 for the documented seed and size (Windows and Linux agree)', () => {
  const text = generate({ seed: GOLDEN_SEED, records: GOLDEN_RECORDS });
  assert.equal(sha256(Buffer.from(text, 'utf8')), GOLDEN_SHA256);
});

test('CLI writes bytes identical to the library, LF only, with the golden hash', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bx-gen-'));
  try {
    const out = join(dir, 'nested', 'batch.dat');
    execFileSync(process.execPath, [script, '--seed', String(GOLDEN_SEED), '--records', String(GOLDEN_RECORDS), '--out', out]);
    const bytes = readFileSync(out);
    assert.equal(sha256(bytes), GOLDEN_SHA256);
    assert.ok(!bytes.includes(0x0d), 'no CR bytes');
    assert.notEqual(bytes[0], 0xef, 'no BOM');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('different seed gives different output', () => {
  assert.notEqual(generate({ seed: 1, records: 100 }), generate({ seed: 2, records: 100 }));
});

test('structure: one header, N details, one trailer, in order', () => {
  const rows = parse(generate({ seed: 3, records: 60 }));
  assert.equal(rows.length, 62);
  assert.deepEqual(rows[0].slice(0, 3), ['H', 'BX-BATCH', '1']);
  assert.equal(rows[0].length, 7);
  assert.ok(rows.slice(1, -1).every((r) => r[0] === 'D' && r.length === 8));
  assert.equal(rows.at(-1)[0], 'T');
  assert.equal(rows.at(-1).length, 6);
});

test('header and trailer counts match the detail records', () => {
  for (const [seed, records] of [[1, 1], [42, 100], [99, 5000]]) {
    const rows = parse(generate({ seed, records }));
    const details = rows.filter((r) => r[0] === 'D');
    const count = (action) => details.filter((r) => r[2] === action).length;
    const units = details.reduce((sum, r) => sum + Number(r[6]), 0);
    assert.equal(Number(rows[0][6]), details.length);
    assert.deepEqual(rows.at(-1).slice(1).map(Number), [details.length, count('NEW'), count('CHANGE'), count('CLOSE'), units]);
    assert.equal(details.length, records);
  }
});

test('NEW, CHANGE and CLOSE each appear in the documented sample', () => {
  const actions = new Set(parse(generate({ seed: GOLDEN_SEED, records: GOLDEN_RECORDS })).filter((r) => r[0] === 'D').map((r) => r[2]));
  assert.deepEqual([...actions].sort(), ['CHANGE', 'CLOSE', 'NEW']);
});

test('record IDs are unique and sequential; CHANGE and CLOSE only target open accounts', () => {
  const details = parse(generate({ seed: 5, records: 2000 })).filter((r) => r[0] === 'D');
  details.forEach((r, i) => assert.equal(r[1], `REC-${String(i + 1).padStart(6, '0')}`));

  const preExisting = Math.max(5, Math.floor(details.length / 4));
  const open = new Set(Array.from({ length: preExisting }, (_, i) => `ACCT-${String(i + 1).padStart(6, '0')}`));
  for (const r of details) {
    if (r[2] === 'NEW') {
      assert.ok(!open.has(r[3]), `${r[3]} created twice`);
      open.add(r[3]);
    } else {
      assert.ok(open.has(r[3]), `${r[2]} targets unknown or closed ${r[3]}`);
      if (r[2] === 'CLOSE') open.delete(r[3]);
    }
  }
});

test('only obviously fake identifiers and synthetic values; fixed timestamps', () => {
  const rows = parse(generate({ seed: 11, records: 500 }));
  assert.match(rows[0][3], /^BX-\d{6}$/);
  assert.match(rows[0][4], /^PARTNER-\d{2}$/);
  assert.match(rows[0][5], /^2026-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  for (const r of rows.filter((x) => x[0] === 'D')) {
    assert.match(r[1], /^REC-\d{6}$/);
    assert.match(r[3], /^ACCT-\d{6}$/);
    assert.match(r[4], /^20(26-(0[1-9]|1[0-2])|27-0[1-2])-\d{2}$/);
    assert.match(r[5], /^SEG-[A-D]$/);
    assert.match(r[6], /^\d{1,4}$/);
    assert.match(r[7], /^[A-Za-z0-9 :]+$/);
  }
  const text = generate({ seed: 11, records: 500 });
  assert.ok(!/@|https?:|\b\d{9,}\b/.test(text), 'no emails, URLs or long digit runs');
});

test('the maximum size keeps 6-digit IDs in sort order; one more is rejected', () => {
  assert.equal(MAX_RECORDS, 999999);
  const rows = parse(generate({ seed: 42, records: MAX_RECORDS }));
  const details = rows.filter((r) => r[0] === 'D');
  assert.equal(details.length, MAX_RECORDS);
  assert.equal(details[0][1], 'REC-000001');
  assert.equal(details.at(-1)[1], 'REC-999999');
  for (const r of details) {
    assert.match(r[1], /^REC-\d{6}$/);
    assert.match(r[3], /^ACCT-\d{6}$/);
  }
  const ids = details.map((r) => r[1]);
  assert.deepEqual(ids, [...ids].sort());
  assert.throws(() => generate({ seed: 42, records: MAX_RECORDS + 1 }), /1 to 999999/);
});

test('invalid options are rejected', () => {
  for (const options of [
    { seed: -1, records: 10 },
    { seed: 1.5, records: 10 },
    { seed: 2 ** 32, records: 10 },
    { seed: 1, records: 0 },
    { seed: 1, records: MAX_RECORDS + 1 },
    { seed: 1, records: Number.NaN },
  ]) {
    assert.throws(() => generate(options), RangeError);
  }
  const result = spawnSync(process.execPath, [script, '--seed', '12abc'], { encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.equal(result.stdout, '');
});
