import { appendTurnEvent, finishTurn, insertTurn, readTurnControl, type TurnStatus } from './persistence.js';
import { TURN_CANCEL_POLL_MS, TURN_FLUSH_MS } from './constants.js';

/** Consumidor de los bloques crudos del UI Message Stream (ver `teeUiStream`). */
export type UiTap = { part: (part: unknown) => void; end: () => void };

export type TurnTap = {
  id: string;
  tap: UiTap;
  /** Se aborta cuando el usuario pide cancelar el turno. */
  signal: AbortSignal;
  /** Se resuelve cuando el turno terminó y quedó cerrado en el log. */
  done: Promise<void>;
  /** Cierra el turno a mano (cuando ni siquiera se pudo abrir el stream). */
  close: (status: Exclude<TurnStatus, 'running'>, errorCode?: string) => void;
};

/**
 * Registra el turno en `runtime.turns` y abre el log que la UI sigue por SSE.
 * Agrupa los `text-delta` consecutivos para no escribir una fila por token.
 */
export async function createTurnTap(input: { turnId: string; conversationId: string; userId: string }): Promise<TurnTap> {
  await insertTurn({ id: input.turnId, userId: input.userId, conversationId: input.conversationId });

  const controller = new AbortController();
  const cancelTimer = setInterval(() => {
    void readTurnControl(input.turnId).then((state) => {
      if (!state || state.status !== 'running' || state.cancelRequested) controller.abort(new Error('turno cancelado'));
    }).catch(() => undefined);
  }, TURN_CANCEL_POLL_MS);
  cancelTimer.unref?.();

  let pendingText = '';
  let lastFlush = Date.now();
  let errorSeen = false;
  // Las escrituras van encadenadas para respetar el orden de los bloques.
  let chain: Promise<unknown> = Promise.resolve();
  const write = (part: unknown) => { chain = chain.then(() => appendTurnEvent(input.turnId, part)).catch((error: unknown) => {
    console.error('No se pudo guardar un bloque del turno en vivo.', error);
  }); };
  const flushText = () => {
    if (!pendingText) return;
    write({ type: 'text-delta', delta: pendingText });
    pendingText = '';
    lastFlush = Date.now();
  };

  let resolveDone: () => void = () => undefined;
  const done = new Promise<void>((resolve) => { resolveDone = resolve; });
  let ended = false;

  const finish = (status: Exclude<TurnStatus, 'running'>, errorCode?: string) => {
    if (ended) return;
    ended = true;
    clearInterval(cancelTimer);
    flushText();
    chain = chain.then(() => finishTurn(input.turnId, status, errorCode))
      .catch((error: unknown) => console.error('No se pudo cerrar el turno en vivo.', error))
      .finally(resolveDone);
  };

  const tap: UiTap = {
    part(part) {
      const record = typeof part === 'object' && part !== null ? part as { type?: unknown; delta?: unknown } : {};
      if (record.type === 'error') errorSeen = true;
      if (record.type === 'text-delta' && typeof record.delta === 'string') {
        pendingText += record.delta;
        if (Date.now() - lastFlush < TURN_FLUSH_MS) return;
        flushText();
        return;
      }
      flushText();
      write(part);
    },
    end() {
      if (controller.signal.aborted) finish('interrupted', 'aborted');
      else if (errorSeen) finish('failed', 'turn_stream_error');
      else finish('completed');
    },
  };

  return { id: input.turnId, tap, signal: controller.signal, done, close: finish };
}
