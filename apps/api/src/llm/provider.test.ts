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

test('traduce reasoningEffort al formato de cada proveedor y lo omite si no está configurado', () => {
  config.ai.providers = {
    deepseek: { apiKey: 'secret', baseUrl: 'https://api.deepseek.com', models: { chat: ['deepseek-chat'] } },
    nan: { apiKey: 'secret', baseUrl: 'https://api.nan.builders/v1', models: { chat: ['model-id'] } },
    openai: { apiKey: 'secret', models: { chat: ['gpt-test'] } },
    openrouter: { apiKey: 'secret', models: { chat: ['vendor/model'] } },
  };

  assert.equal(resolveModel('nan/model-id', 32_000)?.providerOptions, undefined);
  // NaN y DeepSeek usan Chat Completions: esperan reasoning_effort.
  assert.deepEqual(resolveModel('nan/model-id', 32_000, 'low')?.providerOptions, { openai: { reasoningEffort: 'low' } });
  assert.deepEqual(resolveModel('deepseek/deepseek-chat', 32_000, 'max')?.providerOptions, { openai: { reasoningEffort: 'max' } });
  assert.deepEqual(resolveModel('openai/gpt-test', 32_000, 'high')?.providerOptions, { openai: { reasoningEffort: 'high' } });
  // OpenRouter espera { reasoning: { effort } } bajo su propio namespace.
  assert.deepEqual(resolveModel('openrouter/vendor/model', 32_000, 'minimal')?.providerOptions, { openrouter: { reasoning: { effort: 'minimal' } } });
});
