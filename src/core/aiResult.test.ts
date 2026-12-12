import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAnswerable, parseBhauBotResult } from './aiResult.ts';

void test('accepts a valid eligible result', () => {
  const r = parseBhauBotResult(
    '{"eligible":true,"confidence":0.9,"reason":"q","answer":"**hi**","locationQuery":null}'
  );
  assert.ok(r);
  assert.equal(isAnswerable(r), true);
});

void test('rejects low confidence', () => {
  const r = parseBhauBotResult(
    '{"eligible":true,"confidence":0.79,"reason":"q","answer":"x","locationQuery":null}'
  );
  assert.ok(r);
  assert.equal(isAnswerable(r), false);
});

void test('rejects malformed JSON and wrong types', () => {
  assert.equal(parseBhauBotResult('not json'), null);
  assert.equal(
    parseBhauBotResult(
      '{"eligible":"yes","confidence":0.9,"reason":"","answer":""}'
    ),
    null
  );
  assert.equal(
    parseBhauBotResult(
      '{"eligible":true,"confidence":1.5,"reason":"","answer":""}'
    ),
    null
  );
});
