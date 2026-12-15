import { decodeOptionalCursor, encodeCursor } from '../pagination/cursor.js';
import { CONVERSATION_LIST_SCOPE } from './constants.js';

/** Filtro incluido en el cursor para impedir reutilizarlo con otro alcance. */
export type ConversationListScope = (typeof CONVERSATION_LIST_SCOPE)[keyof typeof CONVERSATION_LIST_SCOPE];

type ActivityCursor = { updatedAt: string; id: string };
type ManualCursor = { sortOrder: number; id: string };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Codifica la posición de una página de conversaciones junto con su filtro. */
export function encodeConversationCursor(payload: (ActivityCursor | ManualCursor) & { scope: ConversationListScope }): string {
  if ('updatedAt' in payload) return encodeCursor('updatedAt', payload.updatedAt, payload.id, payload.scope);
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

/** Decodifica el cursor opcional y comprueba el filtro y la clave de orden. */
export function decodeOptionalConversationCursor(cursor: string | undefined, expectedScope: ConversationListScope, manualOrder: true): ManualCursor | undefined;
export function decodeOptionalConversationCursor(cursor: string | undefined, expectedScope: ConversationListScope, manualOrder?: false): ActivityCursor | undefined;
export function decodeOptionalConversationCursor(cursor: string | undefined, expectedScope: ConversationListScope, manualOrder: boolean): ActivityCursor | ManualCursor | undefined;
export function decodeOptionalConversationCursor(
  cursor: string | undefined,
  expectedScope: ConversationListScope,
  manualOrder = false,
): ActivityCursor | ManualCursor | undefined {
  if (!manualOrder) {
    try {
      const decoded = decodeOptionalCursor(cursor, 'updatedAt', expectedScope);
      return decoded ? { updatedAt: decoded.timestamp, id: decoded.id } : undefined;
    } catch {
      throw new Error('El cursor de conversaciones no es válido o no coincide con el filtro actual.');
    }
  }
  if (cursor === undefined || cursor.trim() === '') return undefined;
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error();
    const payload = value as Record<string, unknown>;
    if (!Number.isSafeInteger(payload.sortOrder) || typeof payload.id !== 'string'
      || !UUID_PATTERN.test(payload.id) || payload.scope !== expectedScope) throw new Error();
    return { sortOrder: payload.sortOrder as number, id: payload.id };
  } catch {
    throw new Error('El cursor de conversaciones no es válido o no coincide con el filtro actual.');
  }
}

/** Decodifica un cursor obligatorio de conversaciones. */
export function decodeConversationCursor(
  cursor: string,
  expectedScope: ConversationListScope,
  manualOrder = false,
): ActivityCursor | ManualCursor {
  const decoded = decodeOptionalConversationCursor(cursor, expectedScope, manualOrder);
  if (!decoded) throw new Error('El cursor de conversaciones no es válido o no coincide con el filtro actual.');
  return decoded;
}
