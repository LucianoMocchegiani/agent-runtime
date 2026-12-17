import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from '../auth/contracts.js';
import { listModels } from './provider.js';
import { getNewChatDefaultProfileId, listAgentProfiles } from '../runtime-config/agent-profiles.js';
import { resolveAgentProfileScope, selectDefaultAgentProfile } from '../runtime-config/agent-profile-access.js';

/** Modelos habilitados para definir perfiles; el default informa el modelo elegido para nuevos chats. */
/** Endpoint autenticado que lista modelos habilitados y el predeterminado de chats nuevos. */
export const modelRoutes = new Hono<AppEnv>();

modelRoutes.get('/', async (c) => {
  const scope = await resolveAgentProfileScope(c.get('accessToken'), c.get('principal').userId);
  const profile = selectDefaultAgentProfile(await listAgentProfiles(), await getNewChatDefaultProfileId(), scope);
  if (!profile) throw new HTTPException(403, { message: 'No hay perfiles disponibles para este tipo de usuario.' });
  return c.json({ default: profile.model.chat, items: listModels() });
});
