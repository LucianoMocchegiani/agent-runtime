import { timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import type { AppEnv } from '../auth/contracts.js';
import { readJsonBody } from '../http/request-body.js';
import { queryAgentUsage } from './persistence.js';
import { parseAgentUsageQuery } from './validation.js';

const MAX_QUERY_BODY_BYTES = 512 * 1024;

export function authorizedUsageQuery(header: string | undefined, expected: string | undefined): boolean {
  const token = /^Bearer\s+(\S+)$/i.exec(header?.trim() ?? '')?.[1];
  if (!token || !expected?.trim()) return false;
  const actualBytes = Buffer.from(token);
  const expectedBytes = Buffer.from(expected.trim());
  return actualBytes.length === expectedBytes.length && timingSafeEqual(actualBytes, expectedBytes);
}

export const usageRoutes = new Hono<AppEnv>();

usageRoutes.post('/query', async (c) => {
  const secret = process.env.RUNTIME_USAGE_QUERY_TOKEN?.trim();
  if (!secret || Buffer.byteLength(secret) < 32) return c.json({ error: 'Usage query is not configured' }, 503);
  if (!authorizedUsageQuery(c.req.header('Authorization'), secret)) {
    return c.json({ error: 'Unauthorized' }, 401);
  }

  const body = await readJsonBody(c.req.raw, MAX_QUERY_BODY_BYTES, { allowEmpty: false });
  const query = parseAgentUsageQuery(body);
  if (!query) return c.json({ error: 'Invalid userIds or date range' }, 400);

  const items = await queryAgentUsage(query);
  return c.json({ from: query.from.toISOString(), to: query.to.toISOString(), items });
});
