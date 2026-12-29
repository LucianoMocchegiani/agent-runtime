/** Reglas del log de turnos en vivo (mismo patrón SSE que las delegaciones). */

/** Frecuencia de los comentarios keep-alive del stream SSE. */
export const TURN_SSE_HEARTBEAT_MS = 15_000;
/** Pausa entre consultas de eventos nuevos en el stream SSE. */
export const TURN_SSE_POLL_MS = 250;
/** Máximo de eventos leídos por consulta del SSE. */
export const TURN_EVENT_BATCH_LIMIT = 200;
/** Agrupación de `text-delta` consecutivos antes de escribir una fila (evita una por token). */
export const TURN_FLUSH_MS = 250;
/** Cada cuánto se consulta si el usuario pidió cancelar el turno. */
export const TURN_CANCEL_POLL_MS = 1_000;
/** Estados terminales del turno. */
export const TURN_TERMINAL_STATUSES = ['completed', 'failed', 'interrupted'] as const;
/** Cursor decimal de eventos. */
export const TURN_CURSOR_PATTERN = /^\d{1,18}$/;
/** UUID (v1-v8). */
export const TURN_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
