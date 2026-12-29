import assert from 'node:assert/strict';
import test from 'node:test';
import { consume } from './worker.js';

function sseResponse(blocks: string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const block of blocks) controller.enqueue(encoder.encode(block));
      controller.close();
    },
  });
  return new Response(body, { status: 200 });
}

test('consume reporta texto acumulado y herramienta en curso mientras llega el stream', async () => {
  const progress: Array<{ text: string; tool: string | null }> = [];
  const block = (payload: unknown) => `data: ${JSON.stringify(payload)}\n\n`;
  const response = sseResponse([
    block({ type: 'text-delta', delta: 'Hola ' }),
    block({ type: 'text-delta', delta: 'mundo' }),
    block({ type: 'tool-input-start', toolCallId: 't1', toolName: 'file_create' }),
    block({ type: 'tool-output-available', toolCallId: 't1' }),
    block({ type: 'finish' }),
  ]);

  await consume(response, (value) => progress.push(value));

  assert.deepEqual(progress[0], { text: 'Hola ', tool: null });
  assert.deepEqual(progress[1], { text: 'Hola mundo', tool: null });
  assert.deepEqual(progress[2], { text: 'Hola mundo', tool: 'file_create' });
  assert.deepEqual(progress[3], { text: 'Hola mundo', tool: null });
});

test('consume propaga el error del stream aunque haya reportado avance', async () => {
  const block = (payload: unknown) => `data: ${JSON.stringify(payload)}\n\n`;
  const response = sseResponse([
    block({ type: 'text-delta', delta: 'parcial' }),
    block({ type: 'error', errorText: 'boom' }),
  ]);
  await assert.rejects(() => consume(response, () => undefined), /turn_stream_error/);
});
