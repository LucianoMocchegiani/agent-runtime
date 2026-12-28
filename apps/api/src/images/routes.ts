import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from '../auth/contracts.js';
import { prisma } from '../db/prisma.js';
import { decodeOptionalCursor, encodeCursor } from '../pagination/cursor.js';

const CURSOR_SCOPE = 'images';
const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 24;
const IMAGE_TOOL = 'image_generate';

type ImageBlock = { type: 'image'; data: string; mimeType: string };

/** Extrae los bloques de imagen de un toolResult JSON. */
export function imageBlocks(value: unknown): ImageBlock[] {
  if (!value || typeof value !== 'object') return [];
  const content = (value as { content?: unknown }).content;
  if (!Array.isArray(content)) return [];
  return content.filter((block): block is ImageBlock =>
    typeof block === 'object' && block !== null
    && (block as { type?: unknown }).type === 'image'
    && typeof (block as { data?: unknown }).data === 'string'
    && typeof (block as { mimeType?: unknown }).mimeType === 'string');
}

function promptOf(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null;
  const prompt = (value as { prompt?: unknown }).prompt;
  return typeof prompt === 'string' ? prompt : null;
}

/**
 * Biblioteca de imágenes generadas por el usuario autenticado.
 * Derivada de los tool-result de `image_generate`: no requiere tabla propia.
 * shortcut: incluye el base64 en cada página (página de 12), migrar a storage propio si el volumen crece.
 */
export const imageRoutes = new Hono<AppEnv>();

imageRoutes.get('/', async (c) => {
  const rawLimit = c.req.query('limit');
  const limit = rawLimit === undefined ? DEFAULT_LIMIT : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw new HTTPException(400, { message: `limit debe ser un entero entre 1 y ${MAX_LIMIT}.` });
  }
  let before: { timestamp: string; id: string } | undefined;
  try {
    before = decodeOptionalCursor(c.req.query('cursor'), 'createdAt', CURSOR_SCOPE);
  } catch {
    throw new HTTPException(400, { message: 'Cursor de imágenes inválido.' });
  }
  const rows = await prisma.message.findMany({
    where: {
      role: 'tool',
      toolName: IMAGE_TOOL,
      conversation: { userId: c.get('principal').userId },
      ...(before ? {
        OR: [
          { createdAt: { lt: new Date(before.timestamp) } },
          { createdAt: new Date(before.timestamp), id: { lt: before.id } },
        ],
      } : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    select: { id: true, conversationId: true, toolArgs: true, toolResult: true, createdAt: true },
  });
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  const items = page.flatMap((row) => {
    const [block] = imageBlocks(row.toolResult);
    if (!block) return [];
    return [{
      id: row.id,
      conversationId: row.conversationId,
      prompt: promptOf(row.toolArgs),
      mimeType: block.mimeType,
      dataUrl: `data:${block.mimeType};base64,${block.data}`,
      createdAt: row.createdAt.toISOString(),
    }];
  });
  const last = page.at(-1);
  return c.json({
    items,
    hasMore,
    nextCursor: hasMore && last
      ? encodeCursor('createdAt', last.createdAt.toISOString(), last.id, CURSOR_SCOPE)
      : null,
  });
});
