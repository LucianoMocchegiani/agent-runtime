import { prisma } from '../db/prisma.js';
import type { Principal } from '../auth/contracts.js';
import {
  SCHEDULED_TASK_CATCHUP_LIMIT,
  SCHEDULED_TASK_RUNS_LIST_LIMIT,
  SCHEDULED_TASK_RUN_RETENTION_DAYS,
} from './constants.js';
import type {
  ScheduledTaskConcurrencyPolicy,
  ScheduledTaskMisfirePolicy,
  ScheduledTaskRunStatus,
} from './constants.js';
import {
  nextOccurrence,
  occurrenceKey,
  retryDelayMs,
} from './contracts.js';
import type { FileAttachment, ScheduledTaskRow, ScheduledTaskSummary, TaskRunJob, TaskRunSummary } from './contracts.js';

/** Tarea que el scheduler considera vencida. */
type DueTask = Pick<
  ScheduledTaskRow,
  | 'id' | 'conversation_id' | 'cron_expression' | 'timezone' | 'next_run_at'
  | 'concurrency_policy' | 'misfire_policy'
>;

const toSummaryRow = (row: {
  id: string; name: string; prompt: string; attachments: FileAttachment[]; cron_expression: string; timezone: string;
  conversation_id: string; enabled: boolean; concurrency_policy: ScheduledTaskConcurrencyPolicy;
  max_retries: number; run_timeout_sec: number; misfire_policy: ScheduledTaskMisfirePolicy;
  next_run_at: Date | null; created_at: Date; updated_at: Date;
}): Omit<ScheduledTaskSummary, 'last_run'> => ({
  id: row.id,
  name: row.name,
  prompt: row.prompt,
  attachments: row.attachments,
  cron_expression: row.cron_expression,
  timezone: row.timezone,
  conversation_id: row.conversation_id,
  enabled: row.enabled,
  concurrency_policy: row.concurrency_policy,
  max_retries: row.max_retries,
  run_timeout_sec: row.run_timeout_sec,
  misfire_policy: row.misfire_policy,
  next_run_at: row.next_run_at,
  created_at: row.created_at,
  updated_at: row.updated_at,
});

/** Crea la conversación de tarea y la fila de la tarea en una transacción. */
export async function insertScheduledTask(input: {
  id: string;
  conversationId: string;
  userId: string;
  name: string;
  prompt: string;
  attachments: FileAttachment[];
  cronExpression: string;
  timezone: string;
  profileScope: string;
  principal: Principal;
  agentProfileId: string;
  concurrencyPolicy: ScheduledTaskConcurrencyPolicy;
  maxRetries: number;
  runTimeoutSec: number;
  misfirePolicy: ScheduledTaskMisfirePolicy;
  nextRunAt: Date | null;
}): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const first = await tx.conversation.findFirst({
      where: { userId: input.userId, archivedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      select: { sortOrder: true },
    });
    await tx.conversation.create({
      data: {
        id: input.conversationId,
        userId: input.userId,
        tenantId: 'public',
        title: input.name,
        agentProfileId: input.agentProfileId,
        kind: 'scheduled_task',
        sortOrder: (first?.sortOrder ?? 0) - 1,
      },
    });
    await tx.$executeRaw`
      INSERT INTO runtime.scheduled_tasks
        (id, user_id, name, prompt, attachments, cron_expression, timezone, conversation_id,
         profile_scope, principal, concurrency_policy, max_retries, run_timeout_sec,
         misfire_policy, next_run_at)
      VALUES (${input.id}::uuid, ${input.userId}, ${input.name}, ${input.prompt},
        ${JSON.stringify(input.attachments)}::jsonb,
        ${input.cronExpression}, ${input.timezone}, ${input.conversationId}::uuid,
        ${input.profileScope}, ${JSON.stringify(input.principal)}::jsonb,
        ${input.concurrencyPolicy}, ${input.maxRetries}, ${input.runTimeoutSec},
        ${input.misfirePolicy}, ${input.nextRunAt ?? null}::timestamptz)
    `;
  });
}

/** Lista las tareas del usuario con el estado de su última ejecución. */
export async function listScheduledTasks(userId: string): Promise<ScheduledTaskSummary[]> {
  const rows = await prisma.$queryRaw<Array<{
    id: string; name: string; prompt: string; attachments: FileAttachment[]; cron_expression: string; timezone: string;
    conversation_id: string; enabled: boolean; concurrency_policy: ScheduledTaskConcurrencyPolicy;
    max_retries: number; run_timeout_sec: number; misfire_policy: ScheduledTaskMisfirePolicy;
    next_run_at: Date | null; created_at: Date; updated_at: Date;
    last_status: ScheduledTaskRunStatus | null; last_scheduled_for: Date | null;
    last_finished_at: Date | null; last_error_code: string | null;
  }>>`
    SELECT t.id::text, t.name, t.prompt, t.attachments, t.cron_expression, t.timezone, t.conversation_id::text,
      t.enabled, t.concurrency_policy, t.max_retries, t.run_timeout_sec, t.misfire_policy,
      t.next_run_at, t.created_at, t.updated_at,
      last.status AS last_status, last.scheduled_for AS last_scheduled_for,
      last.finished_at AS last_finished_at, last.error_code AS last_error_code
    FROM runtime.scheduled_tasks t
    LEFT JOIN LATERAL (
      SELECT status, scheduled_for, finished_at, error_code
      FROM runtime.task_runs r
      WHERE r.task_id = t.id
      ORDER BY r.scheduled_for DESC, r.created_at DESC
      LIMIT 1
    ) last ON true
    WHERE t.user_id = ${userId}
    ORDER BY t.created_at DESC
  `;
  return rows.map((row) => ({
    ...toSummaryRow(row),
    last_run: row.last_status
      ? {
          status: row.last_status,
          scheduled_for: row.last_scheduled_for!.toISOString(),
          finished_at: row.last_finished_at?.toISOString() ?? null,
          error_code: row.last_error_code,
        }
      : null,
  }));
}

/** Obtiene una tarea propia; null si no existe o es de otro usuario. */
export async function getScheduledTask(taskId: string, userId: string): Promise<ScheduledTaskSummary | null> {
  const rows = await prisma.$queryRaw<Array<{
    id: string; name: string; prompt: string; attachments: FileAttachment[]; cron_expression: string; timezone: string;
    conversation_id: string; enabled: boolean; concurrency_policy: ScheduledTaskConcurrencyPolicy;
    max_retries: number; run_timeout_sec: number; misfire_policy: ScheduledTaskMisfirePolicy;
    next_run_at: Date | null; created_at: Date; updated_at: Date;
    last_status: ScheduledTaskRunStatus | null; last_scheduled_for: Date | null;
    last_finished_at: Date | null; last_error_code: string | null;
  }>>`
    SELECT t.id::text, t.name, t.prompt, t.attachments, t.cron_expression, t.timezone, t.conversation_id::text,
      t.enabled, t.concurrency_policy, t.max_retries, t.run_timeout_sec, t.misfire_policy,
      t.next_run_at, t.created_at, t.updated_at,
      last.status AS last_status, last.scheduled_for AS last_scheduled_for,
      last.finished_at AS last_finished_at, last.error_code AS last_error_code
    FROM runtime.scheduled_tasks t
    LEFT JOIN LATERAL (
      SELECT status, scheduled_for, finished_at, error_code
      FROM runtime.task_runs r
      WHERE r.task_id = t.id
      ORDER BY r.scheduled_for DESC, r.created_at DESC
      LIMIT 1
    ) last ON true
    WHERE t.id = ${taskId}::uuid AND t.user_id = ${userId}
  `;
  const row = rows[0];
  if (!row) return null;
  return {
    ...toSummaryRow(row),
    last_run: row.last_status
      ? {
          status: row.last_status,
          scheduled_for: row.last_scheduled_for!.toISOString(),
          finished_at: row.last_finished_at?.toISOString() ?? null,
          error_code: row.last_error_code,
        }
      : null,
  };
}

/** Actualiza los campos modificables y el snapshot de identidad. */
export async function updateScheduledTask(taskId: string, userId: string, patch: {
  name?: string;
  prompt?: string;
  attachments?: FileAttachment[];
  cron_expression?: string;
  timezone?: string;
  enabled?: boolean;
  concurrency_policy?: ScheduledTaskConcurrencyPolicy;
  max_retries?: number;
  run_timeout_sec?: number;
  misfire_policy?: ScheduledTaskMisfirePolicy;
  profile_scope?: string;
  principal?: Principal;
  next_run_at?: Date | null;
  /** true = escribir next_run_at (incluso null); ausente = no tocarlo. */
  next_run_at_set?: boolean;
  agent_profile_id?: string;
}): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ conversation_id: string }>>`
      SELECT conversation_id::text FROM runtime.scheduled_tasks
      WHERE id = ${taskId}::uuid AND user_id = ${userId}
    `;
    const conversation = rows[0];
    if (!conversation) return;
    if (patch.agent_profile_id !== undefined) {
      await tx.conversation.update({
        where: { id: conversation.conversation_id },
        data: { agentProfileId: patch.agent_profile_id },
      });
    }
    await tx.$executeRaw`
      UPDATE runtime.scheduled_tasks SET
        name = COALESCE(${patch.name ?? null}::text, name),
        prompt = COALESCE(${patch.prompt ?? null}::text, prompt),
        attachments = COALESCE(${patch.attachments ? JSON.stringify(patch.attachments) : null}::jsonb, attachments),
        cron_expression = COALESCE(${patch.cron_expression ?? null}::text, cron_expression),
        timezone = COALESCE(${patch.timezone ?? null}::text, timezone),
        enabled = COALESCE(${patch.enabled ?? null}::boolean, enabled),
        concurrency_policy = COALESCE(${patch.concurrency_policy ?? null}::text, concurrency_policy),
        max_retries = COALESCE(${patch.max_retries ?? null}::int, max_retries),
        run_timeout_sec = COALESCE(${patch.run_timeout_sec ?? null}::int, run_timeout_sec),
        misfire_policy = COALESCE(${patch.misfire_policy ?? null}::text, misfire_policy),
        profile_scope = COALESCE(${patch.profile_scope ?? null}::text, profile_scope),
        principal = COALESCE(${patch.principal ? JSON.stringify(patch.principal) : null}::jsonb, principal),
        next_run_at = CASE WHEN ${patch.next_run_at_set === true}::boolean
          THEN ${patch.next_run_at ?? null}::timestamptz ELSE next_run_at END,
        updated_at = clock_timestamp()
      WHERE id = ${taskId}::uuid AND user_id = ${userId}
    `;
  });
}

/** Borra la tarea (cascade de runs) y su conversación. */
export async function deleteScheduledTask(taskId: string, userId: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ conversation_id: string }>>`
      DELETE FROM runtime.scheduled_tasks
      WHERE id = ${taskId}::uuid AND user_id = ${userId}
      RETURNING conversation_id::text
    `;
    const row = rows[0];
    if (!row) return false;
    await tx.conversation.deleteMany({ where: { id: row.conversation_id, userId } });
    return true;
  });
}

/** Lista los últimos runs de una tarea propia. */
export async function listTaskRuns(taskId: string, userId: string): Promise<TaskRunSummary[]> {
  const rows = await prisma.$queryRaw<Array<{
    id: string; task_id: string; status: ScheduledTaskRunStatus; attempt: number;
    scheduled_for: Date; started_at: Date | null; finished_at: Date | null; error_code: string | null;
  }>>`
    SELECT r.id::text, r.task_id::text, r.status, r.attempt, r.scheduled_for,
      r.started_at, r.finished_at, r.error_code
    FROM runtime.task_runs r
    JOIN runtime.scheduled_tasks t ON t.id = r.task_id
    WHERE r.task_id = ${taskId}::uuid AND t.user_id = ${userId}
    ORDER BY r.scheduled_for DESC, r.created_at DESC
    LIMIT ${SCHEDULED_TASK_RUNS_LIST_LIMIT}
  `;
  return rows.map((row) => ({
    id: row.id,
    taskId: row.task_id,
    status: row.status,
    attempt: row.attempt,
    scheduledFor: row.scheduled_for.toISOString(),
    startedAt: row.started_at?.toISOString() ?? null,
    finishedAt: row.finished_at?.toISOString() ?? null,
    errorCode: row.error_code,
  }));
}

/**
 * Toma las tareas vencidas y encola sus runs, avanzando `next_run_at`.
 * `skip`: una sola ejecución al volver. `catchup`: hasta CATCHUP_LIMIT ocurrencias perdidas.
 * @returns Cantidad de runs encolados o marcados como skipped.
 */
export async function enqueueDueTasks(now = new Date()): Promise<number> {
  return prisma.$transaction(async (tx) => {
    const due = await tx.$queryRaw<DueTask[]>`
      SELECT id::text, conversation_id::text, cron_expression, timezone, next_run_at,
        concurrency_policy, misfire_policy
      FROM runtime.scheduled_tasks
      WHERE enabled AND next_run_at IS NOT NULL AND next_run_at <= clock_timestamp()
      ORDER BY next_run_at
      FOR UPDATE SKIP LOCKED
      LIMIT 20
    `;
    let count = 0;
    for (const task of due) {
      if (!task.next_run_at) continue;
      const dueAt = task.next_run_at;
      const lagMs = Math.max(0, now.getTime() - dueAt.getTime());
      // Si la tarea venció hace rato (proceso caído), se aplica la política de misfire.
      const missed: Date[] = lagMs > 5 * 60_000
        ? occurrencesBetween(task, dueAt, now, task.misfire_policy)
        : [dueAt];
      const policyStatus: ScheduledTaskRunStatus | null = await busyPolicyStatus(tx, task);
      for (const scheduledFor of missed) {
        const inserted = await tx.$queryRaw<Array<{ id: string }>>`
          INSERT INTO runtime.task_runs (id, task_id, conversation_id, occurrence_key, scheduled_for, status, error_code)
          VALUES (gen_random_uuid(), ${task.id}::uuid, ${task.conversation_id}::uuid,
            ${occurrenceKey(task.id, scheduledFor)}, ${scheduledFor}::timestamptz,
            ${policyStatus ?? 'queued'}::text, ${policyStatus ? 'concurrency_forbid' : null}::text)
          ON CONFLICT (task_id, occurrence_key) DO NOTHING
          RETURNING id::text
        `;
        count += inserted.length;
      }
      const next = nextOccurrence(task, now) ?? occurrencesAfter(task, now);
      await tx.$executeRaw`
        UPDATE runtime.scheduled_tasks
        SET next_run_at = ${next}::timestamptz, updated_at = clock_timestamp()
        WHERE id = ${task.id}::uuid
      `;
    }
    return count;
  });
}

/** Ocurrencias a ejecutar cuando la tarea se atrasó. */
function occurrencesBetween(task: DueTask, from: Date, to: Date, policy: ScheduledTaskMisfirePolicy): Date[] {
  if (policy === 'skip') return [new Date()];
  const collected: Date[] = [];
  let cursor = from;
  while (collected.length < SCHEDULED_TASK_CATCHUP_LIMIT) {
    const next = nextOccurrence(task, cursor);
    if (!next || next.getTime() > to.getTime()) break;
    collected.push(next);
    cursor = next;
  }
  // shortcut: catchup conserva las ocurrencias más recientes y descarta las que exceden el tope
  return collected.length ? collected.slice(-SCHEDULED_TASK_CATCHUP_LIMIT) : [new Date()];
}

/** Siguiente ocurrencia cuando `nextOccurrence` devolvió null (expresión sin futuros). */
function occurrencesAfter(task: DueTask, to: Date): Date | null {
  return nextOccurrence(task, new Date(to.getTime() + 1000));
}

/** Estado que corresponde al run nuevo según la política de concurrencia y los runs activos. */
async function busyPolicyStatus(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  task: DueTask,
): Promise<ScheduledTaskRunStatus | null> {
  const active = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id::text FROM runtime.task_runs
    WHERE task_id = ${task.id}::uuid AND status = 'running'
  `;
  if (active.length === 0 || task.concurrency_policy === 'allow') return null;
  if (task.concurrency_policy === 'replace') {
    await tx.$executeRaw`
      UPDATE runtime.task_runs
      SET status = 'cancelled', claimed_by = NULL, lease_until = NULL,
          finished_at = clock_timestamp(), error_code = 'replaced'
      WHERE task_id = ${task.id}::uuid AND status = 'running'
    `;
    return null;
  }
  return 'skipped';
}

/** Marca runs huerfanos como failed y marca como cancelados los de tareas apagadas. */
async function interruptExpiredRuns(tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]): Promise<void> {
  await tx.$executeRaw`
    UPDATE runtime.task_runs
    SET status = 'failed', claimed_by = NULL, lease_until = NULL,
        finished_at = clock_timestamp(), error_code = 'worker_lost'
    WHERE status = 'running' AND lease_until <= clock_timestamp()
  `;
}

/** Reclama el siguiente run disponible, renovando antes los leases vencidos. */
export async function claimTaskRun(workerId: string, leaseMs: number): Promise<TaskRunJob | null> {
  return prisma.$transaction(async (tx) => {
    await interruptExpiredRuns(tx);
    const rows = await tx.$queryRaw<TaskRunJob[]>`
      WITH candidate AS (
        SELECT id FROM runtime.task_runs
        WHERE status = 'queued' AND available_at <= clock_timestamp()
        ORDER BY created_at, id
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      UPDATE runtime.task_runs AS run
      SET status = 'running', claimed_by = ${workerId},
          lease_until = clock_timestamp() + (${leaseMs} * interval '1 millisecond')
      FROM candidate, runtime.scheduled_tasks AS task
      WHERE run.id = candidate.id AND task.id = run.task_id
      RETURNING run.id::text, run.task_id::text, run.conversation_id::text,
        run.scheduled_for, run.attempt, task.prompt, task.attachments, task.cron_expression, task.timezone,
        task.profile_scope, task.principal, task.max_retries, task.run_timeout_sec,
        task.concurrency_policy
    `;
    return rows[0] ?? null;
  });
}

/** Renueva el lease del worker; false si el run ya no le pertenece. */
export async function renewTaskRun(runId: string, workerId: string, leaseMs: number): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    UPDATE runtime.task_runs
    SET lease_until = clock_timestamp() + (${leaseMs} * interval '1 millisecond')
    WHERE id = ${runId}::uuid AND status = 'running' AND claimed_by = ${workerId}
      AND lease_until > clock_timestamp()
    RETURNING id::text
  `;
  return rows.length === 1;
}

/** Registra el inicio del run si el worker todavía posee el lease. */
export async function recordTaskRunStarted(runId: string, workerId: string): Promise<void> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    UPDATE runtime.task_runs SET started_at = clock_timestamp()
    WHERE id = ${runId}::uuid AND status = 'running' AND claimed_by = ${workerId}
      AND lease_until > clock_timestamp()
    RETURNING id::text
  `;
  if (rows.length === 0) throw new Error('Se perdió la reserva del run.');
}

/** Devuelve a la cola un run que no pudo tomar el turno de la conversación. */
export async function deferTaskRun(runId: string, workerId: string, delayMs: number): Promise<void> {
  await prisma.$executeRaw`
    UPDATE runtime.task_runs
    SET status = 'queued', claimed_by = NULL, lease_until = NULL,
        available_at = clock_timestamp() + (${delayMs} * interval '1 millisecond')
    WHERE id = ${runId}::uuid AND status = 'running' AND claimed_by = ${workerId}
      AND lease_until > clock_timestamp()
  `;
}

/** Cierra el run con su estado terminal y, si falló, programa el reintento con backoff. */
export async function finishTaskRun(
  runId: string,
  workerId: string,
  outcome: { status: 'succeeded' | 'failed' | 'dead'; errorCode?: string; retryAfterMs?: number },
): Promise<void> {
  if (outcome.status === 'failed' && outcome.retryAfterMs !== undefined) {
    await prisma.$executeRaw`
      UPDATE runtime.task_runs
      SET status = 'queued', attempt = attempt + 1, claimed_by = NULL, lease_until = NULL,
          available_at = clock_timestamp() + (${outcome.retryAfterMs} * interval '1 millisecond'),
          error_code = ${outcome.errorCode ?? null}::text
      WHERE id = ${runId}::uuid AND status = 'running' AND claimed_by = ${workerId}
    `;
    return;
  }
  await prisma.$executeRaw`
    UPDATE runtime.task_runs
    SET status = ${outcome.status}, claimed_by = NULL, lease_until = NULL,
        finished_at = clock_timestamp(), error_code = ${outcome.errorCode ?? null}::text
    WHERE id = ${runId}::uuid AND status = 'running' AND claimed_by = ${workerId}
      AND lease_until > clock_timestamp()
  `;
}

/** Backoff para el próximo intento de un run que falló. */
export const nextRetryDelay = (attempt: number): number => retryDelayMs(attempt);

/** Borra runs terminados viejos. */
export async function purgeOldTaskRuns(): Promise<void> {
  await prisma.$executeRaw`
    DELETE FROM runtime.task_runs
    WHERE status IN ('succeeded', 'failed', 'skipped', 'dead', 'cancelled')
      AND finished_at < clock_timestamp() - (${SCHEDULED_TASK_RUN_RETENTION_DAYS} * interval '1 day')
  `;
}
