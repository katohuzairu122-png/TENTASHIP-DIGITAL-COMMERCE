import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectPng} from './png-integrity.mjs';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGMQ0bD5DwACRAF4aig0hQAAAABJRU5ErkJggg==',
  'base64'
);

test('valid PNG structure and dimensions', () => {
  const result = inspectPng(png);
  assert.ok(result);
  assert.equal(result.width, 1);
  assert.equal(result.height, 1);
});

test('reject signature-only payload', () => {
  assert.equal(inspectPng(png.subarray(0,8)), null);
});

test('reject truncated PNG', () => {
  assert.equal(inspectPng(png.subarray(0,-1)), null);
});

test('reject corrupted chunk', () => {
  const copy = Buffer.from(png);
  copy[20] ^= 1;
  assert.equal(inspectPng(copy), null);
});

test('reject appended payload', () => {
  assert.equal(
    inspectPng(Buffer.concat([png,Buffer.from('extra')])),
    null
  );
});

test('reject oversized payload', () => {
  assert.equal(inspectPng(new Uint8Array(524289)), null);
});

test('reject invalid input types', () => {
  assert.equal(inspectPng(null), null);
  assert.equal(inspectPng('image/png'), null);
});
