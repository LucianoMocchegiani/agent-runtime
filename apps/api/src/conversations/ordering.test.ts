import assert from 'node:assert/strict';
import test from 'node:test';
import { reorderConversationIds } from './ordering.js';

const ids = ['a', 'b', 'c', 'd'];

test('moves a conversation before or after another while preserving the rest', () => {
  assert.deepEqual(reorderConversationIds(ids, 'd', 'b', 'before'), ['a', 'd', 'b', 'c']);
  assert.deepEqual(reorderConversationIds(ids, 'a', 'c', 'after'), ['b', 'c', 'a', 'd']);
});

test('keeps order for the same item and rejects missing conversations', () => {
  assert.deepEqual(reorderConversationIds(ids, 'b', 'b', 'after'), ids);
  assert.equal(reorderConversationIds(ids, 'missing', 'b', 'before'), null);
});
