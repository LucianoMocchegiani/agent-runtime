import { Hono } from 'hono';
import type { AppEnv } from '../auth/contracts.js';
import { getAiUsageSummary } from './quota.js';

/** Estado de la cuota de IA del ámbito de la identidad validada; no acepta scopeId del cliente. */
export const aiUsageRoutes = new Hono<AppEnv>();

aiUsageRoutes.get('/', async (c) => c.json(await getAiUsageSummary(c.get('principal'))));
