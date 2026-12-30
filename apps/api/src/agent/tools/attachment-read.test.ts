import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAttachmentReadTools } from './attachment-read.js';
import type { AgentToolContext } from './context.js';

const context: AgentToolContext = {
  principal: { userId: 'user-1', aiQuotaScopeId: 'scope-1', aiQuotaTokenLimit: null, aiQuotaPeriod: null, email: null, name: null },
  conversationId: 'conversation-1',
  accessToken: 'token',
  delegationEnabled: false,
  confirmUserOnlyTools: false,
  imageGeneration: false,
  imageConfig: { model: 'gpt-image-1' },
  files: [{ name: 'CV.docx', mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', data: new Uint8Array([1, 2, 3]) }],
};

async function executeRead(name: string): Promise<Record<string, unknown>> {
  const tools = buildAttachmentReadTools(context);
  const read = tools.attachment_read;
  assert.ok(read && typeof read.execute === 'function');
  // shortcut: el SDK de `ai` exige un segundo argumento (options) que la tool no usa
  return await read.execute({ name }, undefined as never) as Record<string, unknown>;
}

test('attachment_read no existe cuando no hay archivos en el turno', () => {
  const tools = buildAttachmentReadTools({ ...context, files: [] });
  assert.deepEqual(Object.keys(tools), []);
});

test('attachment_read devuelve error claro con nombres disponibles si no existe el adjunto', async () => {
  const result = await executeRead('otro.pdf');
  assert.match(String(result.error), /CV\.docx/);
});

test('attachment_read devuelve nombre, mediaType, copyHint de docx y attachHint con @file:', async () => {
  const result = await executeRead('CV.docx');
  assert.equal(result.name, 'CV.docx');
  assert.match(String(result.mediaType), /wordprocessingml/);
  assert.match(String(result.copyHint), /docx_copy/);
  assert.match(String(result.attachHint), /@file:CV\.docx|@file:<nombre>/);
});
