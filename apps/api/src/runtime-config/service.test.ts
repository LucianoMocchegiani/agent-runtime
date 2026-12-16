import assert from 'node:assert/strict';
import test from 'node:test';

process.env.CORS_ORIGIN ||= 'https://app.example.test';
const [{ config }, { getRuntimeSettings }] = await Promise.all([
  import('../config.js'),
  import('./service.js'),
]);

config.mcpConfig = {
  work: { url: 'https://work.example.test', auth: null, headers: {}, optional: true },
  personal: { url: 'https://personal.example.test', auth: null, headers: {}, optional: true },
};

const profile = (mcpServers?: string[]) => ({
  model: { chat: 'openai/test' },
  config: { systemPrompt: '', chat: {}, ...(mcpServers === undefined ? {} : { mcpServers }) },
}) as Parameters<typeof getRuntimeSettings>[0];

test('profile MCP allowlist isolates its runtime settings and empty list disables all MCPs', () => {
  assert.deepEqual(Object.keys(getRuntimeSettings(profile(['work'])).mcpConfig), ['work']);
  assert.deepEqual(Object.keys(getRuntimeSettings(profile([])).mcpConfig), []);
  assert.deepEqual(Object.keys(getRuntimeSettings(profile()).mcpConfig), ['work', 'personal']);
});
