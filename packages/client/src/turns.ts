import { ClientError } from './client-error.js';
import { apiFetch, apiBaseUrl, apiHeaders, parseJson } from './http.js';
import type { ClientConfig } from './types.js';

/** Construye las operaciones del log en vivo de los turnos. */
export function createTurnsApi(config: ClientConfig) {
  return {
    /** Turno activo de la conversación, o null si no hay ninguno. */
    active: async (conversationId: string): Promise<string | null> => {
      const res = await apiFetch(
        config,
        `${apiBaseUrl(config)}/v1/turns/active?conversationId=${encodeURIComponent(conversationId)}`,
        { headers: apiHeaders(config, { Accept: 'application/json' }) },
      );
      if (!res.ok) throw new ClientError(res.status, `No se pudo consultar el turno (HTTP ${res.status}).`);
      const data = await parseJson<{ turnId: string | null }>(res);
      return data?.turnId ?? null;
    },

    /** Stream UI Message del turno en curso: se consume con `consumeUiMessageStream`. */
    stream: async (turnId: string, signal?: AbortSignal): Promise<ReadableStream<Uint8Array>> => {
      const res = await apiFetch(
        config,
        `${apiBaseUrl(config)}/v1/turns/${encodeURIComponent(turnId)}/events`,
        { headers: apiHeaders(config, { Accept: 'text/event-stream' }), signal },
      );
      if (!res.ok) throw new ClientError(res.status, `No se pudo leer el turno (HTTP ${res.status}).`);
      if (!res.body) throw new ClientError(502, 'El stream del turno no está disponible.');
      return res.body;
    },

    /** Pide cancelar el turno en curso. */
    cancel: async (turnId: string): Promise<void> => {
      const res = await apiFetch(
        config,
        `${apiBaseUrl(config)}/v1/turns/${encodeURIComponent(turnId)}/cancel`,
        { method: 'POST', headers: apiHeaders(config, { Accept: 'application/json' }) },
      );
      if (!res.ok && res.status !== 409) throw new ClientError(res.status, `No se pudo cancelar el turno (HTTP ${res.status}).`);
    },
  };
}
