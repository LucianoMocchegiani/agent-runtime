import assert from 'node:assert/strict';
import test from 'node:test';
import { config } from '../config.js';
import { listModels, resolveModel } from './provider.js';

test('resuelve DeepSeek y NaN con modelos de Chat Completions', () => {
  config.ai.providers = { deepseek: { apiKey: 'secret', baseUrl: 'https://api.deepseek.com', models: { chat: ['deepseek-chat'] } } };

  const resolved = resolveModel('deepseek/deepseek-chat', 32_000);

  assert.deepEqual(listModels().map(({ id, providerLabel }) => [id, providerLabel]), [['deepseek/deepseek-chat', 'DeepSeek']]);
  assert.equal(resolved?.contextWindowTokens, 32_000);
  // DeepSeek solo implementa Chat Completions; usar la Responses API por defecto rompería el turno.
  assert.equal((resolved?.languageModel as { provider?: string }).provider, 'openai.chat');
  assert.equal(resolveModel('deepseek/not-enabled', 32_000), null);

  config.ai.providers.nan = { apiKey: 'secret', baseUrl: 'https://api.nan.builders/v1', models: { chat: ['model-id'] } };
  const nanModel = resolveModel('nan/model-id', 32_000);
  assert.equal(nanModel?.providerLabel, 'NaN');
  assert.equal((nanModel?.languageModel as { provider?: string }).provider, 'openai.chat');
});
