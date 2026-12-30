import { prisma } from '../db/prisma.js';
import { TURN_EVENT_BATCH_LIMIT } from './constants.js';

export type TurnStatus = 'running' | 'completed' | 'failed' | 'interrupted';

export type TurnEvent = { id: string; type: 'chunk' | 'terminal'; data: unknown };

/**
 * Al arrancar (instancia única), todo turno en 'running' quedó huérfano por un
 * reinicio del proceso: nadie va a leer su flag de cancelación.
 */
export async function interruptOrphanedTurns(): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    UPDATE runtime.turns
    SET status = 'interrupted', error_code = 'server_restart', finished_at = clock_timestamp()
    WHERE status = 'running'
    RETURNING id::text
  `;
  return rows.length;
}

/** Abre el turno en el log y cierra los anteriores que hubieran quedado colgados. */
export async function insertTurn(input: { id: string; userId: string; conversationId: string }): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      UPDATE runtime.turns
      SET status = 'interrupted', error_code = 'superseded', finished_at = clock_timestamp()
      WHERE conversation_id = ${input.conversationId}::uuid AND status = 'running'
    `;
    await tx.$executeRaw`
      INSERT INTO runtime.turns (id, user_id, conversation_id, status)
      VALUES (${input.id}::uuid, ${input.userId}, ${input.conversationId}::uuid, 'running')
    `;
  });
}

/** Agrega un bloque del stream UI al log del turno. */
export async function appendTurnEvent(turnId: string, part: unknown): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO runtime.turn_events (turn_id, event_type, data)
    VALUES (${turnId}::uuid, 'chunk', ${JSON.stringify(part)}::jsonb)
  `;
}

/** Cierra el turno con su estado terminal y registra el evento que corta el SSE. */
export async function finishTurn(turnId: string, status: Exclude<TurnStatus, 'running'>, errorCode?: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      UPDATE runtime.turns
      SET status = ${status}, error_code = ${errorCode ?? null}::text, finished_at = clock_timestamp()
      WHERE id = ${turnId}::uuid AND status = 'running'
      RETURNING id::text
    `;
    if (rows.length === 0) return;
    await tx.$executeRaw`
      INSERT INTO runtime.turn_events (turn_id, event_type, data)
      VALUES (${turnId}::uuid, 'terminal', ${JSON.stringify({ status, errorCode: errorCode ?? null })}::jsonb)
    `;
  });
}

/** El usuario canceló el turno desde la UI. */
export async function requestTurnCancel(turnId: string, userId: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    UPDATE runtime.turns SET cancel_requested = true
    WHERE id = ${turnId}::uuid AND user_id = ${userId} AND status = 'running'
    RETURNING id::text
  `;
  return rows.length === 1;
}

/** Estado del turno, incluido si el usuario pidió cancelarlo. */
export async function readTurnControl(turnId: string): Promise<{ status: TurnStatus; cancelRequested: boolean } | null> {
  const rows = await prisma.$queryRaw<Array<{ status: TurnStatus; cancel_requested: boolean }>>`
    SELECT status, cancel_requested FROM runtime.turns WHERE id = ${turnId}::uuid
  `;
  const row = rows[0];
  return row ? { status: row.status, cancelRequested: row.cancel_requested } : null;
}

/** Eventos posteriores al cursor monotónico. */
export async function listTurnEvents(turnId: string, afterId: string): Promise<TurnEvent[]> {
  const rows = await prisma.$queryRaw<Array<{ id: string; event_type: string; data: unknown }>>`
    SELECT id::text, event_type, data
    FROM runtime.turn_events
    WHERE turn_id = ${turnId}::uuid AND id > ${afterId}::bigint
    ORDER BY id
    LIMIT ${TURN_EVENT_BATCH_LIMIT}
  `;
  return rows.map((row) => ({ id: row.id, type: row.event_type as TurnEvent['type'], data: row.data }));
}

/** Turno activo de la conversación, si lo hay. */
export async function getActiveTurnId(conversationId: string, userId: string): Promise<string | null> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id::text FROM runtime.turns
    WHERE conversation_id = ${conversationId}::uuid AND user_id = ${userId} AND status = 'running'
  `;
  return rows[0]?.id ?? null;
}
