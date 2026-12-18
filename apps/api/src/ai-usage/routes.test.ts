import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Hono } from 'hono';
import { config } from '../config.js';
import { clearAuthCache } from '../auth/service.js';
import { prisma } from '../db/prisma.js';
import { requirePrincipal } from '../auth/middleware.js';
import type { AppEnv } from '../auth/contracts.js';
import { aiUsageRoutes } from './routes.js';

const originalFetch = globalThis.fetch;
const originalIntrospectUrl = config.authIntrospectUrl;
const originalAuthMapping = config.authMapping;
const originalUsageAggregate = prisma.agentUsageRecord.aggregate;
const originalReservationAggregate = prisma.agentUsageReservation.aggregate;

const app = new Hono<AppEnv>();
app.use('/v1/ai-usage', requirePrincipal);
app.route('/v1/ai-usage', aiUsageRoutes);

let usageWhere: { scopeId?: string } = {};

before(() => {
  config.authIntrospectUrl = 'https://auth.example.test/introspect';
  config.authMapping = { userId: 'sub', email: 'email', name: 'name', aiQuotaScopeId: 'tenantId', aiQuotaTokenLimit: 'monthlyTokenLimit', aiQuotaPeriod: 'quotaPeriod' };
  globalThis.fetch = async () => new Response(JSON.stringify({ sub: 'user-123', tenantId: 'tenant-456', monthlyTokenLimit: 1000, quotaPeriod: 'monthly' }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
  prisma.agentUsageRecord.aggregate = (async (args: { where: { scopeId?: string } }) => {
    usageWhere = args.where;
    return { _sum: { inputTokens: 120, outputTokens: 80 }, _max: { occurredAt: new Date('2026-06-10T12:00:00.000Z') } };
  }) as unknown as typeof originalUsageAggregate;
  prisma.agentUsageReservation.aggregate = (async () => ({ _sum: { reservedTokens: 50n } })) as unknown as typeof originalReservationAggregate;
});

after(() => {
  globalThis.fetch = originalFetch;
  config.authIntrospectUrl = originalIntrospectUrl;
  config.authMapping = originalAuthMapping;
  prisma.agentUsageRecord.aggregate = originalUsageAggregate;
  prisma.agentUsageReservation.aggregate = originalReservationAggregate;
  clearAuthCache();
});

test('returns the quota state of the introspected scope and ignores scopeId from the client', async () => {
  clearAuthCache();
  const response = await app.request('/v1/ai-usage?scopeId=other-tenant', { headers: { Authorization: 'Bearer opaque-token' } });
  assert.equal(response.status, 200);
  assert.equal(usageWhere.scopeId, 'tenant-456');
  const body = (await response.json()) as Record<string, unknown>;
  assert.equal(body.tokenLimit, 1000);
  assert.equal(body.usedTokens, 200);
  assert.equal(body.reservedTokens, 50);
  assert.equal(body.remainingTokens, 750);
  assert.equal(body.period, 'monthly');
});

test('anonymous sessions share the IP scope and have no limit by default', async () => {
  const response = await app.request('/v1/ai-usage', { headers: { Authorization: 'Bearer anon:session-1' } });
  assert.equal(response.status, 200);
  assert.equal(usageWhere.scopeId, 'ip:unknown');
  const body = (await response.json()) as Record<string, unknown>;
  assert.equal(body.tokenLimit, null);
  assert.equal(body.remainingTokens, null);
});
