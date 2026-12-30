import assert from 'node:assert/strict';
import test from 'node:test';
import type { GetContextResult } from '../../messages/contracts.js';
import type { ResolvedModel } from '../../llm/provider.js';
import { currentDatePrompt, prepareTurnContext } from './context.js';

const context: GetContextResult = {
  messages: [{
    id: 'message-1',
    conversationId: 'conversation-1',
    role: 'user',
    content: 'Ayudame con este recibo',
    toolName: null,
    toolArgs: null,
    toolResult: null,
    createdAt: '2025-01-01T00:00:00.000Z',
  }],
  summary: null,
  summaryRevision: 0,
  summaryThroughMessageId: null,
  summaryThroughCreatedAt: null,
  hasMore: false,
};

const common = {
  saveSummary: async () => true,
  searchPreferences: async () => [],
  model: { contextWindowTokens: 8_000 } as ResolvedModel,
  conversationId: 'conversation-1',
  userId: 'user-1',
  principal: { userId: 'user-1', aiQuotaScopeId: 'scope-1', aiQuotaTokenLimit: null, aiQuotaPeriod: null, email: null, name: null },
  turnId: 'turn-1',
  userText: 'Ayudame con este recibo',
  context,
  runtimeSettings: {
    summariesEnabled: false,
    summaryTokenBudget: 500,
    maxOutputTokens: 1_000,
    reserveOutputTokens: 1_200,
    contextSafetyTokens: 100,
    maxContextMessages: 20,
  },
  systemPrompt: 'Instrucciones del sistema',
  tools: {},
  images: [],
};

test('currentDatePrompt uses Buenos Aires date regardless of UTC day', () => {
  // 01:30 UTC del 22 = 22:30 del 21 en Buenos Aires (UTC-3)
  const prompt = currentDatePrompt(new Date('2026-12-22T01:30:00Z'));
  assert.match(prompt, /21 de diciembre de 2026/);
  assert.match(prompt, /22:30/);
});

test('prepares prompt, token limits and multimodal messages with applicable preferences', async () => {
  let preferenceQuery = '';
  const imageData = new Uint8Array([1, 2, 3]);
  const prepared = await prepareTurnContext({
    ...common,
    searchPreferences: async (params: { query: string }) => {
      preferenceQuery = params.query;
      return [{
        id: 'preference-1',
        preference: 'Usar respuestas concisas',
        activationCondition: 'Al responder consultas',
        category: 'estilo',
        createdAt: '2025-01-01T00:00:00.000Z',
      }];
    },
    objective: null,
    images: [{ data: imageData, mediaType: 'image/png' }],
  });

  assert.match(preferenceQuery, /Ayudame con este recibo/);
  assert.equal(prepared.outputTokenLimits.maxOutputTokens, 1_000);
  assert.match(prepared.systemPrompt, /Instrucciones del sistema/);
  assert.match(prepared.systemPrompt, /Usar respuestas concisas/);
  assert.doesNotMatch(prepared.systemPrompt, /Objetivo operativo persistente/);
  assert.equal(prepared.messages.length, 1);
  const userMessage = prepared.messages[0];
  assert.equal(userMessage.role, 'user');
  assert.ok(Array.isArray(userMessage.content));
  assert.deepEqual(userMessage.content, [
    { type: 'text', text: 'Ayudame con este recibo' },
    { type: 'image', image: imageData, mediaType: 'image/png' },
  ]);
});

test('con archivos adjuntos solo inyecta el manifiesto, no el contenido', async () => {
  const fileData = new Uint8Array([1, 2, 3, 4]);
  const prepared = await prepareTurnContext({
    ...common,
    objective: null,
    files: [{
      name: 'CV.docx',
      mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      data: fileData,
    }],
  });

  const userMessage = prepared.messages[0];
  assert.ok(Array.isArray(userMessage.content));
  const textPart = userMessage.content[0];
  assert.ok(textPart.type === 'text');
  assert.match(textPart.text, /CV\.docx/);
  assert.match(textPart.text, /attachment_read/);
  assert.match(textPart.text, /@file:CV\.docx/);
  // El texto extraído del docx (basura binaria/XML) no debe aparecer en el prompt.
  assert.doesNotMatch(textPart.text, /word\/document\.xml/);
});

test('recovers the database objective even when compacted history only has a summary', async () => {
  const prepared = await prepareTurnContext({
    ...common,
    context: { ...context, messages: [], summary: 'Resumen comprimido, sin la descripción operativa.' },
    objective: {
      id: 'objective-1',
      conversationId: 'conversation-1',
      title: 'Preparar propuesta',
      description: 'Entregar versión revisada',
      status: 'active',
      steps: [{ id: 'draft', description: 'Revisar borrador', status: 'in_progress' }],
      nextStep: 'Validar costos',
      revision: 3,
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-02T00:00:00.000Z',
    },
  });

  assert.match(prepared.systemPrompt, /Resumen comprimido/);
  assert.match(prepared.systemPrompt, /Preparar propuesta/);
  assert.match(prepared.systemPrompt, /Validar costos/);
  assert.match(prepared.systemPrompt, /revision 3/);
  assert.match(prepared.systemPrompt, /no reconstruyas ni reemplaces el estado desde el resumen/i);
});
