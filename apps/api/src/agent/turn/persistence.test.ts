import assert from 'node:assert/strict';
import test from 'node:test';
import { persistAgentTurn } from './persistence.js';

function saveMessageSpy(saved: unknown[]) {
  return async (message: unknown) => { saved.push(message); };
}

test('persists assistant step text and tool results in stream order', async () => {
  const saved: unknown[] = [];
  await persistAgentTurn(
    saveMessageSpy(saved),
    'conversation-1',
    'user-1',
    'final response',
    [{
      text: 'Checking the record.',
      toolCalls: [{ toolName: 'lookup', input: { key: 'x' } }],
      toolResults: [{ output: { ok: true } }],
    }],
  );

  assert.deepEqual(saved, [
    {
      conversationId: 'conversation-1',
      userId: 'user-1',
      role: 'assistant',
      content: 'Checking the record.',
    },
    {
      conversationId: 'conversation-1',
      userId: 'user-1',
      role: 'tool',
      toolName: 'lookup',
      toolArgs: { key: 'x' },
      toolResult: { ok: true },
      content: 'lookup → {"ok":true}',
    },
  ]);
});

test('persists final text when no step contains assistant text', async () => {
  const saved: unknown[] = [];
  await persistAgentTurn(saveMessageSpy(saved), 'conversation-1', 'user-1', '  Answer.  ', []);

  assert.deepEqual(saved, [{
    conversationId: 'conversation-1',
    userId: 'user-1',
    role: 'assistant',
    content: 'Answer.',
  }]);
});

test('persists step text when final text is absent', async () => {
  const saved: unknown[] = [];
  await persistAgentTurn(
    saveMessageSpy(saved),
    'conversation-1',
    'user-1',
    undefined,
    [{ text: 'Step answer.' }],
  );

  assert.deepEqual(saved, [{
    conversationId: 'conversation-1',
    userId: 'user-1',
    role: 'assistant',
    content: 'Step answer.',
  }]);
});

test('persists streamed partial text as an interrupted assistant message', async () => {
  const saved: unknown[] = [];
  await persistAgentTurn(
    saveMessageSpy(saved),
    'conversation-1',
    'user-1',
    undefined,
    [{
      text: 'Completed step.',
      toolCalls: [{ toolName: 'lookup', input: { key: 'x' } }],
      toolResults: [{ output: { ok: true } }],
    }],
    new Set(),
    '  Partial answer',
  );

  assert.deepEqual(saved, [
    {
      conversationId: 'conversation-1', userId: 'user-1', role: 'tool', toolName: 'lookup',
      toolArgs: { key: 'x' }, toolResult: { ok: true }, content: 'lookup → {"ok":true}',
    },
    {
      conversationId: 'conversation-1', userId: 'user-1', role: 'assistant',
      content: 'Partial answer', status: 'interrupted',
    },
  ]);
});

test('persists userOnly calls as pending and does not expose the sentinel result', async () => {
  const saved: unknown[] = [];
  await persistAgentTurn(
    saveMessageSpy(saved),
    'conversation-1',
    'user-1',
    undefined,
    [{
      toolCalls: [{ toolName: 'mcp__change', input: { value: 42 } }],
      toolResults: [{ output: { userOnlyApproval: true, message: 'not executed' } }],
    }],
    new Set(['mcp__change']),
  );

  assert.deepEqual(saved, [{
    conversationId: 'conversation-1',
    userId: 'user-1',
    role: 'tool',
    toolName: 'mcp__change',
    toolArgs: { value: 42 },
    toolResult: { state: 'approval_pending' },
    content: 'Esperando confirmación para ejecutar mcp__change.',
  }]);
});

test('does not interpret an ordinary tool result as a confirmation request', async () => {
  const saved: unknown[] = [];
  await persistAgentTurn(
    saveMessageSpy(saved),
    'conversation-1',
    'user-1',
    undefined,
    [{
      toolCalls: [{ toolName: 'mcp__read', input: {} }],
      toolResults: [{ output: { userOnlyApproval: true } }],
    }],
  );

  assert.deepEqual(saved, [{
    conversationId: 'conversation-1',
    userId: 'user-1',
    role: 'tool',
    toolName: 'mcp__read',
    toolArgs: {},
    toolResult: { userOnlyApproval: true },
    content: 'mcp__read → {"userOnlyApproval":true}',
  }]);
});
