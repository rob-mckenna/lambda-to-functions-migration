'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const pkg = require('../package.json');

test('package is CommonJS: no "type": "module"', () => {
  assert.notEqual(pkg.type, 'module');
  assert.equal(typeof require, 'function');
  assert.equal(typeof module.exports, 'object');
});

test('runtime satisfies the minimum declared in package.json engines', () => {
  const minimum = Number(/\d+/.exec(pkg.engines.node)[0]);
  const major = Number(process.versions.node.split('.')[0]);
  assert.ok(major >= minimum, `Node.js ${major} is older than ${minimum}`);
});
