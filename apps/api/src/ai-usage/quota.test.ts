import assert from 'node:assert/strict';
import test from 'node:test';
import { estimatePromptTokens, getQuotaWindow } from './quota.js';

test('quota windows reset at Buenos Aires calendar boundaries', () => {
  const beforeJune = new Date('2026-06-01T02:59:00.000Z');
  assert.deepEqual(getQuotaWindow('monthly', beforeJune), {
    start: new Date('2026-05-01T03:00:00.000Z'),
    end: new Date('2026-06-01T03:00:00.000Z'),
  });
  assert.deepEqual(getQuotaWindow('daily', beforeJune), {
    start: new Date('2026-05-31T03:00:00.000Z'),
    end: new Date('2026-06-01T03:00:00.000Z'),
  });
  assert.deepEqual(getQuotaWindow('weekly', beforeJune), {
    start: new Date('2026-05-25T03:00:00.000Z'),
    end: new Date('2026-06-01T03:00:00.000Z'),
  });
});

test('prompt reservation estimator counts text and bounds image payloads', () => {
  assert.ok(estimatePromptTokens({ system: 'abcd' }) >= 2);
  assert.ok(estimatePromptTokens({ image: new Uint8Array(2_000_000) }) < 2_000);
});
