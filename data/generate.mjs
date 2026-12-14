#!/usr/bin/env node
// Deterministic synthetic Batch Exchange file generator (Node.js built-ins only).
// Format and choices are documented in data/README.md.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const FORMAT_NAME = 'BX-BATCH';
export const FORMAT_VERSION = '1';
// Largest value that still fits the 6-digit REC-nnnnnn recordId, which is also the sort key.
export const MAX_RECORDS = 999999;

// Fixed epoch: all timestamps derive from the seed, never from the clock.
const BASE_EPOCH_MS = Date.UTC(2026, 0, 1);
const DAY_MS = 86400000;

const SEGMENTS = ['SEG-A', 'SEG-B', 'SEG-C', 'SEG-D'];
const CLOSE_REASONS = ['REQUESTED', 'INACTIVE', 'MERGED', 'EXPIRED'];
const CHANGE_FIELDS = ['SEGMENT', 'UNITS', 'EFFECTIVE', 'NOTE'];

// mulberry32: small, fast, well-known 32-bit PRNG. Integer math only, so output is identical on every platform.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pad = (n, width) => String(n).padStart(width, '0');
const isoDate = (ms) => new Date(ms).toISOString().slice(0, 10);
const isoTimestamp = (ms) => new Date(ms).toISOString().slice(0, 19) + 'Z';

export function validateOptions({ seed, records }) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 4294967295) {
    throw new RangeError('seed must be an integer from 0 to 4294967295');
  }
  if (!Number.isInteger(records) || records < 1 || records > MAX_RECORDS) {
    throw new RangeError(`records must be an integer from 1 to ${MAX_RECORDS}`);
  }
}

/**
 * Returns the batch file as a string: one header, `records` detail records, one trailer.
 * Every line, including the last, ends with "\n".
 */
export function generate({ seed, records }) {
  validateOptions({ seed, records });
  const rng = mulberry32(seed);
  const int = (min, max) => min + Math.floor(rng() * (max - min + 1));
  const pick = (list) => list[Math.floor(rng() * list.length)];

  const fileNumber = int(1, 999999);
  const partnerNumber = int(1, 20);
  const createdMs = BASE_EPOCH_MS + int(0, 364) * DAY_MS + int(0, 86399) * 1000;
  const createdDayMs = createdMs - (createdMs % DAY_MS);

  const lines = [
    ['H', FORMAT_NAME, FORMAT_VERSION, `BX-${pad(fileNumber, 6)}`, `PARTNER-${pad(partnerNumber, 2)}`, isoTimestamp(createdMs), records].join('|'),
  ];

  // Accounts that already exist before the file, so CHANGE and CLOSE have valid targets from record 1.
  const open = [];
  const preExisting = Math.max(5, Math.floor(records / 4));
  for (let n = 1; n <= preExisting; n++) open.push(n);
  let nextAccount = preExisting + 1;

  const counts = { NEW: 0, CHANGE: 0, CLOSE: 0 };
  let unitsTotal = 0;

  for (let i = 1; i <= records; i++) {
    const roll = rng();
    let action = roll < 0.4 ? 'NEW' : roll < 0.85 ? 'CHANGE' : 'CLOSE';
    if (open.length === 0) action = 'NEW';

    let account;
    let note;
    if (action === 'NEW') {
      account = nextAccount++;
      open.push(account);
      note = `Sample account ${pad(account, 6)}`;
    } else if (action === 'CHANGE') {
      account = open[Math.floor(rng() * open.length)];
      note = `Updated ${pick(CHANGE_FIELDS)} for sample account ${pad(account, 6)}`;
    } else {
      const index = Math.floor(rng() * open.length);
      account = open[index];
      open[index] = open[open.length - 1];
      open.pop();
      note = `Closed: ${pick(CLOSE_REASONS)}`;
    }

    const units = int(0, 9999);
    counts[action]++;
    unitsTotal += units;
    lines.push(
      [
        'D',
        `REC-${pad(i, 6)}`,
        action,
        `ACCT-${pad(account, 6)}`,
        isoDate(createdDayMs + int(0, 30) * DAY_MS),
        pick(SEGMENTS),
        units,
        note,
      ].join('|'),
    );
  }

  lines.push(['T', records, counts.NEW, counts.CHANGE, counts.CLOSE, unitsTotal].join('|'));
  return lines.join('\n') + '\n';
}

function main(argv) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        seed: { type: 'string', default: '1' },
        records: { type: 'string', default: '100' },
        out: { type: 'string' },
        help: { type: 'boolean', short: 'h', default: false },
      },
      strict: true,
    }));
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    return 2;
  }

  if (values.help) {
    process.stdout.write('Usage: node data/generate.mjs --seed <n> --records <n> [--out <file>]\n');
    return 0;
  }

  if (!/^\d+$/.test(values.seed) || !/^\d+$/.test(values.records)) {
    process.stderr.write('seed and records must be non-negative integers\n');
    return 2;
  }

  let text;
  try {
    text = generate({ seed: Number(values.seed), records: Number(values.records) });
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    return 2;
  }

  if (values.out === undefined) {
    process.stdout.write(text);
  } else {
    const target = resolve(values.out);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text, 'utf8');
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
