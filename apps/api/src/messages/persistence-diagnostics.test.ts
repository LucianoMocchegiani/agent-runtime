import assert from 'node:assert/strict';
import test from 'node:test';
import { findNullCharacterFields } from './persistence-diagnostics.js';

test('finds NUL in message text, tool metadata, and nested JSON without logging values', () => {
  assert.deepEqual(findNullCharacterFields({
    content: 'partial\0answer\0',
    toolName: 'lookup',
    toolArgs: { query: 'safe', nested: ['bad\0value'] },
    toolResult: { '\0key': 'value' },
  }), [
    { path: 'content', count: 2 },
    { path: 'toolArgs.nested[0]', count: 1 },
    { path: 'toolResult.[key]', count: 1 },
  ]);
});
