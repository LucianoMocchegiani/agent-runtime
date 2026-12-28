import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Hono } from 'hono';
import { prisma } from '../db/prisma.js';
import { imageRoutes } from './routes.js';
import type { AppEnv, Principal } from '../auth/contracts.js';

const app = new Hono<AppEnv>();
// Stub de auth: el endpoint debe filtrar por el principal, no por query params.
app.use('/v1/images', async (c, next) => {
  c.set('principal', {
    userId: 'user-1',
    aiQuotaScopeId: 'ip:unknown',
    aiQuotaTokenLimit: null,
    aiQuotaPeriod: null,
    email: null,
    name: null,
  } satisfies Principal);
  await next();
});
app.route('/v1/images', imageRoutes);

const originalFindMany = prisma.message.findMany;
let lastWhere: unknown;

before(() => {
  prisma.message.findMany = (async (args: { where: unknown }) => {
    lastWhere = args.where;
    return [
      {
        id: 'm-1',
        conversationId: 'c-1',
        toolArgs: { prompt: 'un gato' },
        toolResult: { content: [{ type: 'image', data: 'AAA', mimeType: 'image/png' }] },
        createdAt: new Date('2026-12-20T12:00:00.000Z'),
      },
      {
        id: 'm-2',
        conversationId: 'c-2',
        toolArgs: { prompt: 'sin imagen' },
        toolResult: { content: [{ type: 'text', text: 'error' }] },
        createdAt: new Date('2026-12-19T12:00:00.000Z'),
      },
      {
        id: 'm-3',
        conversationId: 'c-3',
        toolArgs: { prompt: 'otro' },
        toolResult: { content: [{ type: 'image', data: 'BBB', mimeType: 'image/jpeg' }] },
        createdAt: new Date('2026-12-18T12:00:00.000Z'),
      },
    ];
  }) as unknown as typeof originalFindMany;
});

after(() => {
  prisma.message.findMany = originalFindMany;
});

test('lists only image blocks, scoped to the principal, with cursor pagination', async () => {
  const response = await app.request('/v1/images?limit=2');
  assert.equal(response.status, 200);
  const body = (await response.json()) as { items: Array<Record<string, unknown>>; hasMore: boolean; nextCursor: string | null };
  assert.equal(body.hasMore, true);
  assert.ok(body.nextCursor);
  assert.equal(body.items.length, 1, 'la fila sin bloque de imagen se omite');
  assert.equal(body.items[0].prompt, 'un gato');
  assert.equal(body.items[0].dataUrl, 'data:image/png;base64,AAA');
  assert.equal(body.items[0].conversationId, 'c-1');
  assert.deepEqual(lastWhere, {
    role: 'tool',
    toolName: 'image_generate',
    conversation: { userId: 'user-1' },
  });
});

test('rejects an invalid cursor and an out-of-range limit', async () => {
  assert.equal((await app.request('/v1/images?cursor=no-es-un-cursor')).status, 400);
  assert.equal((await app.request('/v1/images?limit=999')).status, 400);
  assert.equal((await app.request('/v1/images?limit=0')).status, 400);
});
