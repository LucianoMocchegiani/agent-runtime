import { Hono } from 'hono';
import type { AppEnv } from '../auth/contracts.js';
import { listAgentProfiles } from './agent-profiles.js';
import { canSelectAgentProfile, resolveAgentProfileScope } from './agent-profile-access.js';

/** Endpoint autenticado que publica los metadatos mínimos de perfiles activos. */
export const agentProfileListRoutes = new Hono<AppEnv>();
agentProfileListRoutes.get('/', async (c) => {
  const scope = await resolveAgentProfileScope(c.get('accessToken'), c.get('principal').userId);
  const items = (await listAgentProfiles()).filter((profile) => canSelectAgentProfile(profile, scope));
  return c.json({ items: items.map(({ id, name, model }) => ({ id, name, model })) });
});
