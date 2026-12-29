import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveFileReferences } from './attachments.js';

const files = [{ name: 'CV.docx', mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', data: new Uint8Array([1, 2, 3]) }];

test('reemplaza @file:<nombre> por el base64 del adjunto del turno', () => {
  const input = { attachments: [{ filename: 'CV.docx', content: '@file:CV.docx' }] };
  const resolved = resolveFileReferences(input, files) as { attachments: Array<{ content: string }> };
  assert.equal(resolved.attachments[0].content, Buffer.from([1, 2, 3]).toString('base64'));
});

test('deja intacto el contenido que no es @file: o referencia un archivo ausente', () => {
  const input = { attachments: [{ content: 'AAA' }, { content: '@file:otro.docx' }] };
  assert.deepEqual(resolveFileReferences(input, files), input);
});
