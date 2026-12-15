import assert from 'node:assert/strict';
import test from 'node:test';
import { consumeUiMessageStream } from '../src/stream.ts';
import { createMessagesApi } from '../src/messages.ts';

function stream(...events) {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const event of events) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      controller.close();
    },
  });
}

test('accepts a UI stream only after its finish event', async () => {
  const received = [];
  await consumeUiMessageStream(stream(
    { type: 'text-delta', delta: 'Answer' },
    { type: 'finish' },
  ), { onTextDelta: (delta) => received.push(delta) });
  assert.deepEqual(received, ['Answer']);
});

test('rejects an EOF without a finish event after dispatching partial text', async () => {
  const received = [];
  await assert.rejects(
    consumeUiMessageStream(stream({ type: 'text-delta', delta: 'Partial' }), {
      onTextDelta: (delta) => received.push(delta),
    }),
    /terminó antes de completarse/,
  );
  assert.deepEqual(received, ['Partial']);
});

test('sends the opaque turn id for runtime log correlation', async () => {
  const originalFetch = globalThis.fetch;
  let turnIdHeader;
  globalThis.fetch = async (_input, init) => {
    turnIdHeader = new Headers(init.headers).get('X-Turn-Id');
    return new Response('data: {"type":"finish"}\n\n', { status: 200 });
  };
  try {
    await createMessagesApi({ baseUrl: '', getBearer: () => undefined }).send(
      'conversation', 'hello', {}, undefined, { turnId: 'opaque-turn-id' },
    );
    assert.equal(turnIdHeader, 'opaque-turn-id');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
