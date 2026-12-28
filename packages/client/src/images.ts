import { ClientError } from './client-error.js';
import { apiFetch, apiBaseUrl, apiHeaders, parseJson } from './http.js';
import type { ClientConfig, CursorPage, CursorPageOptions, GeneratedImage } from './types.js';

function cursorQuery(options: CursorPageOptions = {}): string {
  const query = new URLSearchParams();
  if (options.limit !== undefined) query.set('limit', String(options.limit));
  if (options.cursor) query.set('cursor', options.cursor);
  return query.size ? `?${query.toString()}` : '';
}

async function fetchImagePage(config: ClientConfig, options: CursorPageOptions = {}): Promise<CursorPage<GeneratedImage>> {
  const res = await apiFetch(config, `${apiBaseUrl(config)}/v1/images${cursorQuery(options)}`, {
    headers: apiHeaders(config, { Accept: 'application/json' }),
  });
  if (!res.ok) throw new ClientError(res.status, `No se pudieron cargar las imágenes (HTTP ${res.status}).`);
  const data = await parseJson<CursorPage<GeneratedImage>>(res);
  return { items: data?.items ?? [], hasMore: data?.hasMore ?? false, nextCursor: data?.nextCursor ?? null };
}

/** Construye las operaciones HTTP de la biblioteca de imágenes generadas. */
export function createImagesApi(config: ClientConfig) {
  return {
    /** Solicita una página de imágenes generadas. @throws {ClientError} Si falla la solicitud. */
    listPage: async (options: CursorPageOptions = {}): Promise<CursorPage<GeneratedImage>> =>
      fetchImagePage(config, options),
  };
}
