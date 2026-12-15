import { HTTPException } from 'hono/http-exception';
import {
  listConversations as persistListConversations,
  createConversation as persistCreateConversation,
  getConversation as persistGetConversation,
  updateConversation as persistUpdateConversation,
  applyAutomaticTitle as persistAutomaticTitle,
  reorderConversation as persistReorderConversation,
} from './persistence.js';
import type { Principal } from '../auth/contracts.js';
import type { ConversationDto, UpdateConversationPatch } from './contracts.js';
import { CONVERSATION_TITLE_MAX_LENGTH } from './constants.js';

/**
 * Lista las conversaciones del principal, ordenadas por actividad reciente.
 * @param principal Identidad propietaria de los datos.
 * @param archived Si es `true`, incluye archivadas; si es `false`, solo activas.
 * @param options Límite y cursor de continuación.
 */
export async function listConversations(
  principal: Principal,
  archived: boolean,
  options: { limit: number; before?: { updatedAt: string; id: string } | { sortOrder: number; id: string }; manualOrder?: boolean },
): Promise<ConversationDto[]> {
  return persistListConversations({
    userId: principal.userId,
    archived,
    limit: options.limit,
    ...(options.before ? { before: options.before } : {}),
    ...(options.manualOrder ? { manualOrder: true } : {}),
  });
}

/**
 * Crea un hilo vacío asociado al principal autenticado.
 * @param principal Identidad propietaria del hilo.
 * @param title Título inicial o `null` para asignarlo automáticamente.
 * @param agentProfileId Perfil fijado al nuevo hilo.
 */
export async function createConversation(
  principal: Principal,
  title: string | null,
  agentProfileId: string,
): Promise<ConversationDto> {
  return persistCreateConversation({
    userId: principal.userId,
    title,
    agentProfileId,
  });
}

/** Reordena dos conversaciones activas propiedad del principal. */
export async function reorderConversation(
  principal: Principal,
  id: string,
  targetId: string,
  position: 'before' | 'after',
): Promise<void> {
  return persistReorderConversation({ userId: principal.userId, id, targetId, position });
}

/** Obtiene una conversación del principal; nunca permite consultar hilos ajenos. */
export async function getConversation(
  principal: Principal,
  id: string,
): Promise<ConversationDto> {
  return persistGetConversation({
    id,
    userId: principal.userId,
  });
}

/** Aplica un parche a una conversación propiedad del principal. */
export async function updateConversation(
  principal: Principal,
  id: string,
  patch: UpdateConversationPatch,
): Promise<ConversationDto> {
  return persistUpdateConversation({
    id,
    userId: principal.userId,
    patch,
  });
}

/**
 * Asigna un título automático al primer mensaje solo si el hilo aún no tiene título.
 * @returns El título aplicado o `null` si ya existía uno.
 */
export async function applyAutomaticTitle(
  principal: Principal,
  conversationId: string,
  userText: string,
): Promise<string | null> {
  return persistAutomaticTitle({
    conversationId,
    userId: principal.userId,
    userText,
  });
}

/**
 * Archiva lógicamente la conversación. La operación es idempotente.
 */
export async function archiveConversation(
  principal: Principal,
  id: string,
): Promise<ConversationDto> {
  return updateConversation(principal, id, { archived: true });
}

/** Valida y normaliza `title`, preservando la diferencia entre ausente y `null`.
 * @throws {HTTPException} 400 si no es texto o excede el máximo permitido.
 */
export function parseTitleInput(value: unknown): string | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === null) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new HTTPException(400, { message: 'title must be a string' });
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length > CONVERSATION_TITLE_MAX_LENGTH) {
    throw new HTTPException(400, { message: `title max ${CONVERSATION_TITLE_MAX_LENGTH} chars` });
  }
  return trimmed;
}