import assert from 'node:assert/strict';
import test from 'node:test';
import type { Tool } from 'ai';
import type { Principal } from '../../auth/contracts.js';
import { config } from '../../config.js';
import { AgentToolNameConflictError, buildAgentTools } from './index.js';

const context = {
  principal: { userId: 'user-1', aiQuotaScopeId: 'user-1', aiQuotaTokenLimit: null, aiQuotaPeriod: null, email: null, name: null } satisfies Principal,
  conversationId: 'conversation-1',
  accessToken: 'access-token',
  delegationEnabled: false,
  confirmUserOnlyTools: true,
  imageGeneration: false,
  imageConfig: null,
};

test('combines MCP tools with core agent tools without mutating the registry result', () => {
  const mcpTool = {} as Tool;
  const mcpTools = { example_mcp_tool: mcpTool };

  const result = buildAgentTools(mcpTools, context);

  assert.deepEqual(Object.keys(mcpTools), ['example_mcp_tool']);
  assert.equal(result.example_mcp_tool, mcpTool);
  assert.deepEqual(
    Object.keys(result).sort(),
    [
      'example_mcp_tool',
      'list_conversations',
      'create_conversation',
      'memory__searchMemory',
      'memory__savePreference',
      'memory__listPreferences',
      'memory__deletePreference',
      'update_conversation_objective',
      'file_create',
      'docx_copy',
      'xlsx_copy',
      'docx_styles_list',
    ].sort(),
  );
});

test('adds delegation tools only when delegation is enabled', () => {
  const result = buildAgentTools({}, { ...context, delegationEnabled: true });

  assert.ok(result.delegate_to_conversation);
  assert.ok(result.get_delegation_status);
});

test('image_generate returns text to the model instead of an image block', async () => {
  config.ai.providers.openai = { apiKey: 'test', models: { chat: [], images: ['gpt-image-2.5-flare'] } };
  try {
    const result = buildAgentTools({}, { ...context, imageGeneration: true, imageConfig: { model: 'openai/gpt-image-2.5-flare' } });
    const imageTool = result.image_generate as unknown as {
      toModelOutput: (args: { output: unknown }) => unknown;
    };
    const output = imageTool.toModelOutput({ output: {} }) as { type: string; value: string };
    assert.equal(output.type, 'text');
    assert.match(output.value, /no podés verla/);
    assert.match(output.value, /Usar como contexto/);
  } finally {
    delete config.ai.providers.openai;
  }
});

test('rejects MCP tools that collide with reserved agent tool names', () => {
  const alwaysReserved = [
    'list_conversations',
    'create_conversation',
    'memory__searchMemory',
    'memory__savePreference',
    'memory__listPreferences',
    'memory__deletePreference',
    'update_conversation_objective',
    'file_create',
    'docx_copy',
    'docx_styles_list',
  ];
  const delegationReserved = ['delegate_to_conversation', 'get_delegation_status'];

  for (const name of alwaysReserved) {
    assert.throws(
      () => buildAgentTools({ [name]: {} as Tool }, context),
      AgentToolNameConflictError,
    );
  }
  for (const name of delegationReserved) {
    assert.throws(
      () => buildAgentTools({ [name]: {} as Tool }, { ...context, delegationEnabled: true }),
      AgentToolNameConflictError,
    );
  }
});
