import assert from 'node:assert/strict';
import test from 'node:test';
import { teeUiStream } from './tee.js';

function uiStream(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index < chunks.length) controller.enqueue(encoder.encode(chunks[index++]));
      else controller.close();
    },
  });
}

test('espeja cada bloque SSE al tap y reenvía los bytes al cliente', async () => {
  const parts: unknown[] = [];
  let ended = 0;
  const body = teeUiStream(
    uiStream([
      'data: {"type":"text-delta","delta":"Hola"}\n\ndata: {"type":"text-',
      'delta","delta":"!"}\n\n',
    ]),
    (part) => parts.push(part),
    () => { ended += 1; },
  );

  const text = await new Response(body).text();
  assert.match(text, /"delta":"Hola"/);
  assert.match(text, /"delta":"!"/);
  assert.deepEqual(parts, [
    { type: 'text-delta', delta: 'Hola' },
    { type: 'text-delta', delta: '!' },
  ]);
  assert.equal(ended, 1);
});

test('ignora comentarios y bloques no JSON del stream', async () => {
  const parts: unknown[] = [];
  const body = teeUiStream(
    uiStream([': keep-alive\n\n', 'data: [DONE]\n\n', 'data: {"type":"finish"}\n\n']),
    (part) => parts.push(part),
  );
  await new Response(body).text();
  assert.deepEqual(parts, [{ type: 'finish' }]);
});

test('si el cliente cancela, el bombeo del turno sigue y el tap se completa', async () => {
  const parts: unknown[] = [];
  let ended = 0;
  const body = teeUiStream(
    uiStream(['data: {"type":"text-delta","delta":"a"}\n\n', 'data: {"type":"finish"}\n\n']),
    (part) => parts.push(part),
    () => { ended += 1; },
  );
  const reader = body.getReader();
  await reader.read();
  await reader.cancel();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(ended, 1);
  assert.deepEqual(parts, [{ type: 'text-delta', delta: 'a' }, { type: 'finish' }]);
});
