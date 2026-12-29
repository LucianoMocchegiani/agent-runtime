import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from '../auth/contracts.js';
import { getActiveTurnId, listTurnEvents, readTurnControl, requestTurnCancel } from './persistence.js';
import { TURN_CURSOR_PATTERN, TURN_SSE_HEARTBEAT_MS, TURN_SSE_POLL_MS, TURN_UUID_PATTERN } from './constants.js';

function readCursor(raw: string | undefined): string {
  if (raw === undefined || raw === '') return '0';
  if (!TURN_CURSOR_PATTERN.test(raw)) throw new HTTPException(400, { message: 'Cursor de eventos inválido.' });
  return raw;
}

/** Sigue el log del turno en curso: el cliente lo consume como un UI Message Stream. */
export const turnRoutes = new Hono<AppEnv>();

turnRoutes.get('/:id/events', async (c) => {
  const id = c.req.param('id');
  if (!TURN_UUID_PATTERN.test(id)) throw new HTTPException(404, { message: 'Turno no encontrado.' });
  const userId = c.get('principal').userId;
  const control = await readTurnControl(id);
  // El id del turno es un UUID aleatorio: sólo lo posee quien lo creó y lo sigue.
  if (!control) throw new HTTPException(404, { message: 'Turno no encontrado.' });

  let cursor = readCursor(c.req.header('Last-Event-ID') ?? c.req.query('after'));
  let cancelled = false;
  let lastHeartbeat = Date.now();

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      const send = (value: string) => controller.enqueue(encoder.encode(value));
      void (async () => {
        try {
          while (!cancelled) {
            const events = await listTurnEvents(id, cursor);
            for (const event of events) {
              cursor = event.id;
              // Los bloques del UI Message Stream se reenvían tal cual (data: {...}).
              if (event.type === 'chunk') send(`id: ${event.id}\ndata: ${JSON.stringify(event.data)}\n\n`);
              else send(`id: ${event.id}\nevent: terminal\ndata: ${JSON.stringify(event.data)}\n\n`);
            }
            const current = await readTurnControl(id);
            if (!current) break;
            if (Date.now() - lastHeartbeat >= TURN_SSE_HEARTBEAT_MS) {
              send(': keep-alive\n\n');
              lastHeartbeat = Date.now();
            }
            if (current.status !== 'running' && events.length === 0) break;
            await new Promise((resolve) => setTimeout(resolve, TURN_SSE_POLL_MS));
          }
        } catch {
          // El cliente puede desconectarse entre consultas; el log queda y se reanuda con `after`.
        } finally {
          try { controller.close(); } catch { /* cancelado */ }
        }
      })();
    },
    cancel() { cancelled = true; },
  });

  return new Response(body, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
});

turnRoutes.get('/active', async (c) => {
  const conversationId = c.req.query('conversationId');
  if (!conversationId || !TURN_UUID_PATTERN.test(conversationId)) {
    throw new HTTPException(400, { message: 'conversationId inválido.' });
  }
  const turnId = await getActiveTurnId(conversationId, c.get('principal').userId);
  return c.json({ turnId });
});

turnRoutes.post('/:id/cancel', async (c) => {
  const id = c.req.param('id');
  if (!TURN_UUID_PATTERN.test(id)) throw new HTTPException(404, { message: 'Turno no encontrado.' });
  const ok = await requestTurnCancel(id, c.get('principal').userId);
  if (!ok) throw new HTTPException(409, { message: 'El turno ya terminó.' });
  return c.json({ ok: true });
});
