'use strict';

const ACTIONS = new Set(['NEW', 'CHANGE', 'CLOSE']);
const RECORD_ID = /^REC-\d{6}$/;
const MAX_UNITS = 9999;

class PartMessageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PartMessageError';
  }
}

const isText = (value) => typeof value === 'string' && value !== '';
const isCount = (value, minimum) => Number.isInteger(value) && value >= minimum;

// The message the intake step sends to the validate queue for each staged part file.
function parsePartMessage(body) {
  let message;
  try {
    message = JSON.parse(body);
  } catch {
    throw new PartMessageError('the body is not JSON');
  }
  if (message === null || typeof message !== 'object' || Array.isArray(message)) {
    throw new PartMessageError('the body is not a JSON object');
  }
  const { schemaVersion, batchId, partNumber, partCount, recordType, stagedObject, detailCount } = message;
  if (schemaVersion !== '1') throw new PartMessageError('unsupported schemaVersion');
  if (!isText(batchId)) throw new PartMessageError('batchId is missing');
  if (!isCount(partCount, 1) || !isCount(partNumber, 1) || partNumber > partCount) {
    throw new PartMessageError('partNumber and partCount are not valid');
  }
  if (!ACTIONS.has(recordType)) throw new PartMessageError('recordType is not valid');
  if (!isText(stagedObject?.bucket) || !isText(stagedObject?.key)) throw new PartMessageError('stagedObject is not valid');
  if (!isCount(detailCount, 0)) throw new PartMessageError('detailCount is not valid');
  return { batchId, partNumber, partCount, recordType, stagedObject: { bucket: stagedObject.bucket, key: stagedObject.key }, detailCount };
}

function isCalendarDate(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

// One detail line: D|recordId|action|accountId|effectiveDate|segment|units|note
// A line that is not valid is still returned, with its errors, so that it can be stored and counted.
function parseDetail(line, partNumber, lineNumber) {
  const fields = line.split('|');
  const errors = [];
  if (fields.length !== 8 || fields[0] !== 'D') {
    errors.push('the line is not a detail record with 8 fields');
    return { recordId: `UNPARSED-${partNumber}-${String(lineNumber).padStart(6, '0')}`, errors };
  }
  const [, recordId, action, accountId, effectiveDate, segment, units, note] = fields;
  if (!RECORD_ID.test(recordId)) errors.push('recordId is not valid');
  if (!ACTIONS.has(action)) errors.push('action is not NEW, CHANGE or CLOSE');
  if (!/^ACCT-\d{6}$/.test(accountId)) errors.push('accountId is not valid');
  if (!isCalendarDate(effectiveDate)) errors.push('effectiveDate is not a date');
  if (!/^SEG-[A-D]$/.test(segment)) errors.push('segment is not valid');
  const unitsValid = /^\d{1,4}$/.test(units) && Number(units) <= MAX_UNITS;
  if (!unitsValid) errors.push('units is not an integer from 0 to 9999');
  return {
    recordId: RECORD_ID.test(recordId) ? recordId : `UNPARSED-${partNumber}-${String(lineNumber).padStart(6, '0')}`,
    action,
    accountId,
    effectiveDate,
    segment,
    units: unitsValid ? Number(units) : units,
    note,
    errors,
  };
}

function parseDetails(text, partNumber) {
  const details = [];
  text.split('\n').forEach((line, index) => {
    if (line.trim() !== '') details.push(parseDetail(line.replace(/\r$/, ''), partNumber, index + 1));
  });
  return details;
}

module.exports = { PartMessageError, parsePartMessage, parseDetails };
