import { ClientError } from './client-error.js';
import { apiFetch, apiBaseUrl, apiHeaders, parseJson } from './http.js';
import type { ClientConfig, CursorPage, CursorPageOptions, GeneratedFile } from './types.js';

function cursorQuery(options: CursorPageOptions = {}): string {
  const query = new URLSearchParams();
  if (options.limit !== undefined) query.set('limit', String(options.limit));
  if (options.cursor) query.set('cursor', options.cursor);
  return query.size ? `?${query.toString()}` : '';
}

async function fetchFilePage(config: ClientConfig, options: CursorPageOptions = {}): Promise<CursorPage<GeneratedFile>> {
  const res = await apiFetch(config, `${apiBaseUrl(config)}/v1/files${cursorQuery(options)}`, {
    headers: apiHeaders(config, { Accept: 'application/json' }),
  });
  if (!res.ok) throw new ClientError(res.status, `No se pudieron cargar los archivos (HTTP ${res.status}).`);
  const data = await parseJson<CursorPage<GeneratedFile>>(res);
  return { items: data?.items ?? [], hasMore: data?.hasMore ?? false, nextCursor: data?.nextCursor ?? null };
}

/** Construye las operaciones HTTP de la biblioteca de archivos generados. */
export function createFilesApi(config: ClientConfig) {
  return {
    /** Solicita una página de archivos generados. @throws {ClientError} Si falla la solicitud. */
    listPage: async (options: CursorPageOptions = {}): Promise<CursorPage<GeneratedFile>> =>
      fetchFilePage(config, options),
  };
}
