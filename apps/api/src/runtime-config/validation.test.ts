import assert from 'node:assert/strict';
import test from 'node:test';
import { validateRuntimeSettings } from './validation.js';

function validSettings(): Record<string, any> {
  return {
    ai: { providers: { openai: {
      apiKey: 'secret', baseUrl: 'https://api.openai.com/v1/',
      models: { chat: ['gpt-test', ' gpt-test '], embeddings: ['text-embedding-3-small'], realtime: ['gpt-realtime'] },
      realtime: { voices: ['alloy', 'alloy'] },
    } } },
    mcpConfig: { local: { url: 'https://mcp.example.test', headers: { Authorization: 'secret' } } },
    embeddingConfig: { model: ' openai/text-embedding-3-small ' },
    chatSystemPrompt: 'system', contextTokenBudget: 10_000, maxContextMessages: 20,
    maxOutputTokens: 4_096, reserveOutputTokens: 4_096, contextSafetyTokens: 512,
    maxToolSteps: 8, llmTraceRequests: false, summariesEnabled: true, summaryTokenBudget: 300,
  };
}

test('valida, normaliza y no muta el objeto recibido', () => {
  const source = validSettings();
  const original = structuredClone(source);
  const result = validateRuntimeSettings(source);

  assert.deepEqual(source, original);
  assert.deepEqual(result.ai.providers.openai?.models, { chat: ['gpt-test'], embeddings: ['text-embedding-3-small'], realtime: ['gpt-realtime'] });
  assert.deepEqual(result.ai.providers.openai?.realtime, { voices: ['alloy'] });
  assert.equal(result.ai.providers.openai?.baseUrl, 'https://api.openai.com/v1');
  assert.deepEqual(result.embeddingConfig, { model: 'openai/text-embedding-3-small' });
  assert.equal(result.mcpConfig.local?.auth, null);
  assert.equal(result.mcpConfig.local?.optional, false);
});

test('normaliza OAuth por servidor MCP sin restringir nombres de proveedor', () => {
  const value = validSettings();
  value.mcpConfig = {
    workspace: { url: 'https://workspace.example/mcp', oauth: { clientId: ' client ', clientSecret: ' secret ', scopes: ['tools:read', 'tools:read'] } },
    custom_server: { url: 'https://custom.example/mcp', oauth: { clientId: 'id' } },
  };
  const result = validateRuntimeSettings(value);
  assert.deepEqual(result.mcpConfig.workspace?.oauth, { clientId: 'client', clientSecret: 'secret', scopes: ['tools:read'] });
  assert.deepEqual(result.mcpConfig.custom_server?.oauth, { clientId: 'id', scopes: [] });
});

test('acepta DCR por servidor MCP y omite las credenciales hasta registrar el cliente', () => {
  const value = validSettings();
  value.mcpConfig = { workspace: { url: 'https://workspace.example/mcp', oauth: { registration: 'dynamic', scopes: ['read'] } } };
  assert.deepEqual(validateRuntimeSettings(value).mcpConfig.workspace?.oauth, { registration: 'dynamic', scopes: ['read'] });
});

test('conserva authorizationParams del OAuth por MCP', () => {
  const value = validSettings();
  value.mcpConfig.local.oauth = { clientId: 'id', scopes: [], authorizationParams: { access_type: 'offline', prompt: 'consent' } };
  assert.deepEqual(validateRuntimeSettings(value).mcpConfig.local.oauth?.authorizationParams, { access_type: 'offline', prompt: 'consent' });
});

test('rechaza credenciales OAuth incompletas o combinaciones inválidas en MCP', () => {
  const value = validSettings();
  value.mcpConfig.local.oauth = { clientId: 'id', clientSecret: '' };
  assert.throws(() => validateRuntimeSettings(value), /Invalid MCP OAuth client configuration/);

  const dynamicWithId = validSettings();
  dynamicWithId.mcpConfig.local.oauth = { registration: 'dynamic', clientId: 'id' };
  assert.throws(() => validateRuntimeSettings(dynamicWithId), /Invalid MCP OAuth client configuration/);

  const missingId = validSettings();
  missingId.mcpConfig.local.oauth = { scopes: [] };
  assert.throws(() => validateRuntimeSettings(missingId), /Invalid MCP OAuth client configuration/);
});

test('la configuración AI normalizada contiene únicamente proveedores', () => {
  const value = validSettings();
  value.ai.unusedSetting = 'ignored';
  const normalized = validateRuntimeSettings(value);
  assert.deepEqual(Object.keys(normalized.ai), ['providers']);
});

test('rechaza el formato anterior del proveedor en lugar de migrarlo', () => {
  const oldVoiceFormat = validSettings();
  oldVoiceFormat.ai.providers.openai = {
    apiKey: 'secret', models: ['gpt-test'],
    voice: { baseUrl: 'http://voice.local/v1', realtimeModels: ['gpt-realtime'], speechVoices: ['alloy'] },
  };
  assert.throws(() => validateRuntimeSettings(oldVoiceFormat), /provider.voice is no longer supported/);

  const oldChatModelsFormat = validSettings();
  oldChatModelsFormat.ai.providers.openai.models = ['gpt-test'];
  assert.throws(() => validateRuntimeSettings(oldChatModelsFormat), /Invalid models/);

  const legacyContextWindows = validSettings();
  legacyContextWindows.ai.providers.openai.contextWindows = { 'gpt-test': 32_000 };
  const normalized = validateRuntimeSettings(legacyContextWindows);
  assert.deepEqual(legacyContextWindows.ai.providers.openai.contextWindows, { 'gpt-test': 32_000 });
  assert.equal(Object.hasOwn(normalized.ai.providers.openai!, 'contextWindows'), false);
});

test('migra credenciales heredadas de embeddings cuando coinciden con Provider', () => {
  const legacy = validSettings();
  delete legacy.ai.providers.openai.models.embeddings;
  legacy.embeddingConfig = {
    apiKey: 'secret', baseUrl: 'https://api.openai.com/v1/', model: 'text-embedding-3-small',
  };
  const normalized = validateRuntimeSettings(legacy);
  assert.deepEqual(normalized.embeddingConfig, { model: 'openai/text-embedding-3-small' });
  assert.deepEqual(normalized.ai.providers.openai?.models.embeddings, ['text-embedding-3-small']);
});

test('valida que el modelo de embeddings pertenezca al catálogo del proveedor', () => {
  const missingCatalogModel = validSettings();
  missingCatalogModel.embeddingConfig.model = 'openai/text-embedding-3-large';
  assert.throws(() => validateRuntimeSettings(missingCatalogModel), /is not listed.*models.embeddings/);

  const malformedModel = validSettings();
  malformedModel.embeddingConfig.model = 'text-embedding-3-small';
  assert.throws(() => validateRuntimeSettings(malformedModel), /expected provider\/model/);

  const disabled = validSettings();
  disabled.embeddingConfig = null;
  assert.equal(validateRuntimeSettings(disabled).embeddingConfig, null);
});

test('valida que el modelo de imágenes pertenezca al catálogo del proveedor', () => {
  const enabled = validSettings();
  enabled.ai.providers.openai.models.images = ['gpt-image-2.5-flare'];
  enabled.imageConfig = { model: ' openai/gpt-image-2.5-flare ' };
  assert.deepEqual(validateRuntimeSettings(enabled).imageConfig, { model: 'openai/gpt-image-2.5-flare' });

  const missingCatalogModel = validSettings();
  missingCatalogModel.ai.providers.openai.models.images = ['gpt-image-2.5-flare'];
  missingCatalogModel.imageConfig = { model: 'openai/other' };
  assert.throws(() => validateRuntimeSettings(missingCatalogModel), /is not listed.*models.images/);

  const malformedModel = validSettings();
  malformedModel.imageConfig = { model: 'gpt-image-2.5-flare' };
  assert.throws(() => validateRuntimeSettings(malformedModel), /expected provider\/model/);

  assert.equal(validateRuntimeSettings(validSettings()).imageConfig, null);
});

test('rechaza URLs de proveedor inválidas y proveedores/capacidades no permitidos', () => {
  const invalidUrl = validSettings();
  invalidUrl.ai.providers.openai.baseUrl = 'ftp://voice.local/v1';
  assert.throws(() => validateRuntimeSettings(invalidUrl), /Invalid baseUrl/);

  const noRealtimeVoices = validSettings();
  delete noRealtimeVoices.ai.providers.openai.realtime;
  assert.throws(() => validateRuntimeSettings(noRealtimeVoices), /realtime.voices is required/);
});

test('rechaza proveedores no permitidos y URLs MCP con credenciales', () => {
  const unknownProvider = validSettings();
  unknownProvider.ai.providers.anthropic = { apiKey: 'secret', models: { chat: ['x'] } };
  assert.throws(() => validateRuntimeSettings(unknownProvider), /Invalid provider/);

  const invalidUrl = validSettings();
  invalidUrl.mcpConfig.local.url = 'https://user:pass@mcp.example.test';
  assert.throws(() => validateRuntimeSettings(invalidUrl), /Invalid MCP URL/);
});

test('normaliza autenticación por defecto y admite introspección HTTP', () => {
  const value = validSettings();
  const normalized = validateRuntimeSettings(value);
  assert.equal(normalized.authIntrospectUrl, null);
  assert.equal(normalized.authRefreshUrl, null);
  assert.deepEqual(normalized.authMapping, { userId: 'userId', email: null, name: null, aiQuotaScopeId: null, aiQuotaTokenLimit: null, aiQuotaPeriod: null });

  value.authIntrospectUrl = ' http://auth.example.test/me ';
  value.authRefreshUrl = ' https://auth.example.test/refresh ';
  value.authMapping = { userId: ' sub ', email: null, name: ' displayName ', aiQuotaScopeId: ' tenantId ', aiQuotaTokenLimit: ' monthlyTokenLimit ', aiQuotaPeriod: ' quotaPeriod ' };
  const withAuth = validateRuntimeSettings(value);
  assert.equal(withAuth.authIntrospectUrl, 'http://auth.example.test/me');
  assert.equal(withAuth.authRefreshUrl, 'https://auth.example.test/refresh');
  assert.deepEqual(withAuth.authMapping, { userId: 'sub', email: null, name: 'displayName', aiQuotaScopeId: 'tenantId', aiQuotaTokenLimit: 'monthlyTokenLimit', aiQuotaPeriod: 'quotaPeriod' });
});

test('rechaza URL o mapeo de identidad inválidos', () => {
  const invalidProtocol = validSettings();
  invalidProtocol.authIntrospectUrl = 'ftp://auth.example.test/me';
  assert.throws(() => validateRuntimeSettings(invalidProtocol), /HTTP or HTTPS/);

  const invalidRefreshUrl = validSettings();
  invalidRefreshUrl.authRefreshUrl = 'https://user:pass@auth.example.test/refresh';
  assert.throws(() => validateRuntimeSettings(invalidRefreshUrl), /without credentials/);

  const invalidMapping = validSettings();
  invalidMapping.authMapping = { userId: '  ', email: null, name: null, aiQuotaScopeId: null, aiQuotaTokenLimit: null, aiQuotaPeriod: null };
  assert.throws(() => validateRuntimeSettings(invalidMapping), /userId must be a non-empty/);

  const literalQuotaMapping = validSettings();
  literalQuotaMapping.authMapping = { userId: 'sub', aiQuotaTokenLimit: 100000000 };
  assert.throws(() => validateRuntimeSettings(literalQuotaMapping), /aiQuotaTokenLimit must be a non-empty field name or null/);
});

test('normaliza la cuota anónima por IP y rechaza valores inválidos', () => {
  assert.deepEqual(validateRuntimeSettings(validSettings()).anonQuota, { tokenLimit: null, period: 'monthly' });

  const limited = validSettings();
  limited.anonQuota = { tokenLimit: 50000, period: 'daily' };
  assert.deepEqual(validateRuntimeSettings(limited).anonQuota, { tokenLimit: 50000, period: 'daily' });

  const withoutLimit = validSettings();
  withoutLimit.anonQuota = { tokenLimit: null, period: 'daily' };
  assert.deepEqual(validateRuntimeSettings(withoutLimit).anonQuota, { tokenLimit: null, period: 'monthly' });

  const badLimit = validSettings();
  badLimit.anonQuota = { tokenLimit: 0, period: 'daily' };
  assert.throws(() => validateRuntimeSettings(badLimit), /anonQuota.tokenLimit/);

  const badPeriod = validSettings();
  badPeriod.anonQuota = { tokenLimit: 100, period: 'hourly' };
  assert.throws(() => validateRuntimeSettings(badPeriod), /anonQuota.period/);
});

test('rechaza reservas de salida menores al máximo de respuesta', () => {
  const value = validSettings();
  value.reserveOutputTokens = 1;
  assert.throws(() => validateRuntimeSettings(value), /reserveOutputTokens must be greater than or equal/);
});

test('admite DeepSeek y NaN con baseUrl predeterminada o propia, y la rechaza en OpenRouter', () => {
  const defaults = validSettings();
  defaults.ai.providers.deepseek = { apiKey: 'secret', models: { chat: ['deepseek-chat', ' deepseek-reasoner '] } };
  const normalized = validateRuntimeSettings(defaults);
  assert.equal(normalized.ai.providers.deepseek?.baseUrl, 'https://api.deepseek.com');
  assert.deepEqual(normalized.ai.providers.deepseek?.models, { chat: ['deepseek-chat', 'deepseek-reasoner'] });

  const custom = validSettings();
  custom.ai.providers.deepseek = { apiKey: 'secret', baseUrl: 'https://proxy.example.test/v1/', models: { chat: ['deepseek-chat'] } };
  assert.equal(validateRuntimeSettings(custom).ai.providers.deepseek?.baseUrl, 'https://proxy.example.test/v1');

  const nanDefaults = validSettings();
  nanDefaults.ai.providers.nan = { apiKey: 'secret', models: { chat: ['model-id'] } };
  assert.equal(validateRuntimeSettings(nanDefaults).ai.providers.nan?.baseUrl, 'https://api.nan.builders/v1');

  const nanCustom = validSettings();
  nanCustom.ai.providers.nan = { apiKey: 'secret', baseUrl: 'https://proxy.example.test/v1/', models: { chat: ['model-id'] } };
  assert.equal(validateRuntimeSettings(nanCustom).ai.providers.nan?.baseUrl, 'https://proxy.example.test/v1');

  const openrouter = validSettings();
  openrouter.ai.providers.openrouter = { apiKey: 'secret', baseUrl: 'https://openrouter.ai/api/v1', models: { chat: ['x'] } };
  assert.throws(() => validateRuntimeSettings(openrouter), /baseUrl is currently configurable only for OpenAI, DeepSeek, and NaN/);
});
