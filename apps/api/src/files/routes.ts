import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from '../auth/contracts.js';
import { prisma } from '../db/prisma.js';
import { decodeOptionalCursor, encodeCursor } from '../pagination/cursor.js';

const CURSOR_SCOPE = 'files';
const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 24;
const FILE_TOOLS = ['file_create', 'docx_copy', 'xlsx_copy'];

type FileBlock = { type: 'file'; data: string; mediaType?: string; mimeType?: string; filename?: string };

/** Extrae los bloques de archivo de un toolResult JSON. */
export function fileBlocks(value: unknown): FileBlock[] {
  if (!value || typeof value !== 'object') return [];
  const content = (value as { content?: unknown }).content;
  if (!Array.isArray(content)) return [];
  return content.filter((block): block is FileBlock =>
    typeof block === 'object' && block !== null
    && (block as { type?: unknown }).type === 'file'
    && typeof (block as { data?: unknown }).data === 'string'
    && typeof ((block as { mediaType?: unknown }).mediaType ?? (block as { mimeType?: unknown }).mimeType) === 'string');
}

function filenameOf(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null;
  const filename = (value as { filename?: unknown }).filename;
  return typeof filename === 'string' ? filename : null;
}

/**
 * Biblioteca de archivos generados por el usuario autenticado.
 * Derivada de los tool-result de `file_create`: no requiere tabla propia.
 * shortcut: incluye el base64 en cada página (página de 12), migrar a storage propio si el volumen crece.
 */
export const fileRoutes = new Hono<AppEnv>();

fileRoutes.get('/', async (c) => {
  const rawLimit = c.req.query('limit');
  const limit = rawLimit === undefined ? DEFAULT_LIMIT : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw new HTTPException(400, { message: `limit debe ser un entero entre 1 y ${MAX_LIMIT}.` });
  }
  let before: { timestamp: string; id: string } | undefined;
  try {
    before = decodeOptionalCursor(c.req.query('cursor'), 'createdAt', CURSOR_SCOPE);
  } catch {
    throw new HTTPException(400, { message: 'Cursor de archivos inválido.' });
  }
  const rows = await prisma.message.findMany({
    where: {
      role: 'tool',
      toolName: { in: FILE_TOOLS },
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
    const [block] = fileBlocks(row.toolResult);
    if (!block) return [];
    const mediaType = block.mediaType ?? block.mimeType ?? 'application/octet-stream';
    return [{
      id: row.id,
      conversationId: row.conversationId,
      filename: block.filename ?? filenameOf(row.toolArgs) ?? 'archivo',
      mediaType,
      dataUrl: `data:${mediaType};base64,${block.data}`,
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
