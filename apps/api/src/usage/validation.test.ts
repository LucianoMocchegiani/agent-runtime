import assert from 'node:assert/strict';
import test from 'node:test';
import { authorizedUsageQuery, usageRoutes } from './routes.js';
import { normalizeTokenCount, parseAgentUsageQuery } from './validation.js';

test('valida userIds únicos y un rango temporal de hasta 366 días', () => {
  const query = parseAgentUsageQuery({
    userIds: ['["tenant","STAFF","user"]', '["tenant","STAFF","user"]'],
    from: '2026-01-01T00:00:00.000Z',
    to: '2026-02-01T00:00:00.000Z',
  });
  assert.deepEqual(query?.userIds, ['["tenant","STAFF","user"]']);
  assert.equal(query?.from.toISOString(), '2026-01-01T00:00:00.000Z');
  assert.equal(query?.to.toISOString(), '2026-02-01T00:00:00.000Z');
});

test('rechaza rangos inválidos, listas vacías o excesivas e IDs con espacios', () => {
  const base = { from: '2026-01-01T00:00:00.000Z', to: '2026-02-01T00:00:00.000Z' };
  assert.equal(parseAgentUsageQuery({ ...base, userIds: [] }), null);
  assert.equal(parseAgentUsageQuery({ ...base, userIds: [' user '] }), null);
  assert.equal(parseAgentUsageQuery({ ...base, userIds: Array(1001).fill('user') }), null);
  assert.equal(parseAgentUsageQuery({ ...base, userIds: ['user'], to: base.from }), null);
  assert.equal(parseAgentUsageQuery({ ...base, userIds: ['user'], to: '2028-01-01T00:00:00.000Z' }), null);
  assert.equal(parseAgentUsageQuery({ ...base, userIds: ['user'], from: 'not-a-date' }), null);
});

test('normaliza tokens inválidos como desconocidos, no como cero', () => {
  assert.equal(normalizeTokenCount(0), 0);
  assert.equal(normalizeTokenCount(42), 42);
  assert.equal(normalizeTokenCount(undefined), null);
  assert.equal(normalizeTokenCount(-1), null);
  assert.equal(normalizeTokenCount(1.5), null);
});

test('autoriza solo el Bearer interno configurado', () => {
  assert.equal(authorizedUsageQuery('Bearer secret-value', 'secret-value'), true);
  assert.equal(authorizedUsageQuery('Bearer other', 'secret-value'), false);
  assert.equal(authorizedUsageQuery(undefined, 'secret-value'), false);
  assert.equal(authorizedUsageQuery('Bearer secret-value', undefined), false);
  assert.equal(authorizedUsageQuery('Basic secret-value', 'secret-value'), false);
});

test('la ruta interna falla cerrada sin secreto fuerte y rechaza consultas inválidas', async () => {
  const original = process.env.RUNTIME_USAGE_QUERY_TOKEN;
  try {
    delete process.env.RUNTIME_USAGE_QUERY_TOKEN;
    const disabled = await usageRoutes.request('/query', { method: 'POST', body: '{}' });
    assert.equal(disabled.status, 503);

    process.env.RUNTIME_USAGE_QUERY_TOKEN = 'short';
    const weak = await usageRoutes.request('/query', {
      method: 'POST',
      headers: { Authorization: 'Bearer short' },
      body: '{}',
    });
    assert.equal(weak.status, 503);

    process.env.RUNTIME_USAGE_QUERY_TOKEN = 'x'.repeat(32);
    const invalid = await usageRoutes.request('/query', {
      method: 'POST',
      headers: { Authorization: `Bearer ${'x'.repeat(32)}` },
      body: JSON.stringify({ userIds: ['user'], from: 'bad', to: 'bad' }),
    });
    assert.equal(invalid.status, 400);
  } finally {
    if (original === undefined) delete process.env.RUNTIME_USAGE_QUERY_TOKEN;
    else process.env.RUNTIME_USAGE_QUERY_TOKEN = original;
  }
});
