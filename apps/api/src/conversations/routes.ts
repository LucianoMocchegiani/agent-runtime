import { Hono, type Context } from 'hono';
import {
  CONVERSATION_LIST_DEFAULT_LIMIT,
  CONVERSATION_LIST_MAX_LIMIT,
  CONVERSATION_LIST_SCOPE,
} from './constants.js';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from '../auth/contracts.js';
import { getAgentProfile, getNewChatDefaultProfileId, listAgentProfiles } from '../runtime-config/agent-profiles.js';
import { canPrincipalSelectAgentProfile, resolveAgentProfileScope, selectDefaultAgentProfile } from '../runtime-config/agent-profile-access.js';
import type { AgentProfile } from '../runtime-config/contracts.js';
import { requireConversationId } from './ids.js';
import { decodeOptionalConversationCursor, encodeConversationCursor } from './cursor.js';
import { readJsonBody } from '../http/request-body.js';
import {
  archiveConversation,
  createConversation,
  getConversation,
  listConversations,
  parseTitleInput,
  reorderConversation,
  updateConversation,
} from './service.js';

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new HTTPException(400, { message: 'Body must be a JSON object' });
  }
  return value as Record<string, unknown>;
}

async function defaultProfileForRequest(c: Context<AppEnv>) {
  const scope = await resolveAgentProfileScope(c.get('accessToken'), c.get('principal').userId);
  const selected = selectDefaultAgentProfile(await listAgentProfiles(), await getNewChatDefaultProfileId(), scope);
  if (!selected) throw new HTTPException(403, { message: 'No hay perfiles disponibles para este tipo de usuario.' });
  return selected;
}

async function ensureProfileSelectable(c: Context<AppEnv>, profile: AgentProfile) {
  if (!await canPrincipalSelectAgentProfile(profile, c.get('accessToken'), c.get('principal').userId)) {
    throw new HTTPException(403, { message: 'No tenés permiso para usar este perfil.' });
  }
}

/**
 * Rutas HTTP de conversaciones: listado paginado, creación, consulta, edición y archivo.
 * Todas las operaciones quedan aisladas por el principal autenticado.
 */
export const conversationRoutes = new Hono<AppEnv>();

conversationRoutes.get('/', async (c) => {
  const archived = c.req.query('archived') === 'true';
  const scope = archived ? CONVERSATION_LIST_SCOPE.ARCHIVED : CONVERSATION_LIST_SCOPE.ACTIVE;
  const rawLimit = c.req.query('limit');
  const limit = rawLimit === undefined ? CONVERSATION_LIST_DEFAULT_LIMIT : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > CONVERSATION_LIST_MAX_LIMIT) {
    throw new HTTPException(400, { message: `limit debe ser un entero entre 1 y ${CONVERSATION_LIST_MAX_LIMIT}.` });
  }
  let before: { updatedAt: string; id: string } | { sortOrder: number; id: string } | undefined;
  try {
    before = decodeOptionalConversationCursor(c.req.query('cursor'), scope, !archived);
  } catch (error) {
    throw new HTTPException(400, { message: error instanceof Error ? error.message : 'Cursor de conversaciones inválido.' });
  }
  const rows = await listConversations(c.get('principal'), archived, {
    limit: limit + 1,
    ...(before ? { before } : {}),
    manualOrder: !archived,
  });
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  const hasMore = rows.length > limit;
  return c.json({
    items,
    hasMore,
    nextCursor: hasMore && last
      ? encodeConversationCursor(archived
        ? { updatedAt: last.updatedAt, id: last.id, scope }
        : { sortOrder: last.sortOrder, id: last.id, scope })
      : null,
  });
});

conversationRoutes.post('/', async (c) => {
  const body = asRecord(await readJsonBody(c.req.raw));
  const title = parseTitleInput(body.title);
  let profileId: string;
  if (body.agentProfileId === undefined || body.agentProfileId === null) {
    profileId = (await defaultProfileForRequest(c)).id;
  } else if (typeof body.agentProfileId === 'string' && body.agentProfileId.trim()) {
    const profile = await getAgentProfile(body.agentProfileId.trim());
    if (!profile) throw new HTTPException(400, { message: 'El perfil seleccionado no existe o está archivado.' });
    await ensureProfileSelectable(c, profile);
    profileId = profile.id;
  } else {
    throw new HTTPException(400, { message: 'agentProfileId debe ser un identificador de perfil.' });
  }
  const created = await createConversation(
    c.get('principal'),
    title === undefined ? null : title,
    profileId,
  );
  return c.json(created, 201);
});

conversationRoutes.get('/:id', async (c) => {
  const id = requireConversationId(c.req.param('id'));
  const row = await getConversation(c.get('principal'), id);
  return c.json(row);
});

conversationRoutes.post('/:id/reorder', async (c) => {
  const id = requireConversationId(c.req.param('id'));
  const body = asRecord(await readJsonBody(c.req.raw));
  if (typeof body.targetId !== 'string' || (body.position !== 'before' && body.position !== 'after')) {
    throw new HTTPException(400, { message: 'targetId y position (before/after) son obligatorios.' });
  }
  const targetId = requireConversationId(body.targetId);
  await reorderConversation(c.get('principal'), id, targetId, body.position);
  return c.json({ ok: true });
});

conversationRoutes.patch('/:id', async (c) => {
  const id = requireConversationId(c.req.param('id'));
  const body = asRecord(await readJsonBody(c.req.raw));
  const title = parseTitleInput(body.title);
  let agentProfileId: string | undefined;
  if (body.agentProfileId === null) {
    agentProfileId = (await defaultProfileForRequest(c)).id;
  } else if (body.agentProfileId !== undefined) {
    if (typeof body.agentProfileId !== 'string' || !body.agentProfileId.trim()) {
      throw new HTTPException(400, { message: 'agentProfileId debe ser un identificador de perfil.' });
    }
    const profile = await getAgentProfile(body.agentProfileId.trim());
    if (!profile) throw new HTTPException(400, { message: 'El perfil seleccionado no existe o está archivado.' });
    await ensureProfileSelectable(c, profile);
    agentProfileId = profile.id;
  }
  let archived: boolean | undefined;
  if (body.archived !== undefined) {
    if (typeof body.archived !== 'boolean') {
      throw new HTTPException(400, { message: 'archived must be boolean' });
    }
    archived = body.archived;
  }
  const row = await updateConversation(c.get('principal'), id, {
    ...(title !== undefined ? { title } : {}),
    ...(archived !== undefined ? { archived } : {}),
    ...(agentProfileId !== undefined ? { agentProfileId } : {}),
  });
  return c.json(row);
});

conversationRoutes.delete('/:id', async (c) => {
  const id = requireConversationId(c.req.param('id'));
  const row = await archiveConversation(c.get('principal'), id);
  return c.json(row);
});
