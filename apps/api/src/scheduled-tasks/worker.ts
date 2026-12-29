import { randomUUID } from 'node:crypto';
import { HTTPException } from 'hono/http-exception';
import { acquireConversationTurn } from '../agent/turn/lock.js';
import { streamAgentTurn } from '../agent/turn/run.js';
import { createTurnTap } from '../turns/live.js';
import { getAgentProfile } from '../runtime-config/agent-profiles.js';
import { canSelectAgentProfile } from '../runtime-config/agent-profile-access.js';
import { resolveModel } from '../llm/provider.js';
import {
  SCHEDULED_TASK_DEFER_MS,
  SCHEDULED_TASK_LEASE_MS,
  SCHEDULED_TASK_POLL_INTERVAL_MS,
  SCHEDULED_TASK_RENEW_INTERVAL_MS,
  SCHEDULED_TASK_SCHEDULER_INTERVAL_MS,
  SCHEDULED_TASK_PERMANENT_ERRORS,
} from './constants.js';
import type { TaskRunJob } from './contracts.js';
import {
  claimTaskRun,
  deferTaskRun,
  enqueueDueTasks,
  finishTaskRun,
  nextRetryDelay,
  purgeOldTaskRuns,
  recordTaskRunStarted,
  renewTaskRun,
} from './persistence.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Igual que en delegaciones: drena el stream UI y detecta partes de error. */
async function consume(response: Response): Promise<void> {
  if (!response.ok) throw new Error(`turn_http_${response.status}`);
  if (!response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let streamError = false;
  const inspectBlock = (block: string) => {
    const data = block.split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .join('\n');
    if (!data || data === '[DONE]') return;
    try {
      const part = JSON.parse(data) as { type?: unknown };
      if (part.type === 'error') streamError = true;
    } catch {
      // Ignora metadata no JSON; los errores del UI Message Stream sí son JSON.
    }
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() ?? '';
      for (const block of blocks) inspectBlock(block);
      if (done) {
        if (buffer) inspectBlock(buffer);
        break;
      }
    }
    if (streamError) throw new Error('turn_stream_error');
  } finally {
    reader.releaseLock();
  }
}

/** Mapea un error de ejecución a un código estable y legible. */
function errorCodeOf(error: unknown): string {
  if (error instanceof Error) {
    if (SCHEDULED_TASK_PERMANENT_ERRORS.has(error.message)) return error.message;
    if (error.message === 'turn_stream_error') return 'turn_stream_error';
  }
  if (error instanceof HTTPException) {
    if (error.status === 429) return 'quota_exceeded';
    return `turn_http_${error.status}`;
  }
  return 'execution_failed';
}

/** Ejecuta un run reclamado: mismo camino que un turno, sin token vivo. */
async function processRun(run: TaskRunJob, workerId: string): Promise<void> {
  let turnLease: Awaited<ReturnType<typeof acquireConversationTurn>> = null;
  let leaseLost = false;
  let renewTimer: ReturnType<typeof setInterval> | undefined;
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(new Error('run_timeout')),
    run.run_timeout_sec * 1000,
  );
  timeout.unref?.();
  try {
    const profileId = await conversationProfileId(run.conversation_id);
    if (!profileId) throw new Error('target_unavailable');
    const profile = await getAgentProfile(profileId, true);
    if (!profile) throw new Error('profile_unavailable');
    // El scope se congeló al crear/editar la tarea: no hay token para re-resolverlo.
    if (!canSelectAgentProfile(profile, run.profile_scope)) throw new Error('profile_forbidden');
    const model = resolveModel(profile.model.chat, profile.config.chat.contextTokenBudget, profile.model.reasoningEffort);
    if (!model) throw new Error('model_unavailable');

    turnLease = await acquireConversationTurn(run.principal.userId, run.conversation_id);
    if (!turnLease) {
      await deferTaskRun(run.id, workerId, SCHEDULED_TASK_DEFER_MS);
      return;
    }
    await recordTaskRunStarted(run.id, workerId);
    renewTimer = setInterval(() => {
      void renewTaskRun(run.id, workerId, SCHEDULED_TASK_LEASE_MS).then((renewed) => {
        if (!renewed) {
          leaseLost = true;
          controller.abort(new Error('Se perdió la reserva del run.'));
        }
      }).catch((error: unknown) => {
        leaseLost = true;
        controller.abort(error);
        console.error('No se pudo renovar el run de la tarea programada.', error);
      });
    }, SCHEDULED_TASK_RENEW_INTERVAL_MS);
    renewTimer.unref?.();

    // Igual que en el chat: el run deja un log en vivo que la UI puede seguir desde la conversación.
    const turnTap = await createTurnTap({
      turnId: randomUUID(),
      conversationId: run.conversation_id,
      userId: run.principal.userId,
    });
    let response: Response;
    try {
      response = await streamAgentTurn(
        run.conversation_id,
        run.principal,
        '',
        run.prompt,
        model,
        AbortSignal.any([turnTap.signal, turnLease.signal, controller.signal]),
        undefined,
        [],
        profile,
        { files: (run.attachments ?? []).map((file) => ({
          name: file.name,
          mediaType: file.mediaType,
          data: new Uint8Array(Buffer.from(file.dataUrl.replace(/^data:[^,]*,/, ''), 'base64')),
        })), tap: turnTap.tap },
      );
    } catch (error) {
      turnTap.close('failed', 'turn_unavailable');
      throw error;
    }
    await consume(response);
    if (leaseLost || turnLease.signal.aborted) {
      await finishTaskRun(run.id, workerId, { status: 'failed', errorCode: 'worker_lease_lost' });
      return;
    }
    await finishTaskRun(run.id, workerId, { status: 'succeeded' });
  } catch (error) {
    const code = errorCodeOf(error);
    const permanent = SCHEDULED_TASK_PERMANENT_ERRORS.has(code);
    const canRetry = !permanent && run.attempt <= run.max_retries;
    if (canRetry) {
      await finishTaskRun(run.id, workerId, {
        status: 'failed',
        errorCode: code,
        retryAfterMs: nextRetryDelay(run.attempt),
      });
      return;
    }
    if (!permanent && run.max_retries > 0) {
      await finishTaskRun(run.id, workerId, { status: 'dead', errorCode: code });
      return;
    }
    console.error('Falló la ejecución de una tarea programada.', error);
    await finishTaskRun(run.id, workerId, { status: 'failed', errorCode: code });
  } finally {
    clearTimeout(timeout);
    if (renewTimer) clearInterval(renewTimer);
    if (turnLease) await turnLease.release().catch((error: unknown) => console.error('No se pudo liberar el turno de la tarea programada.', error));
  }
}

/** Lee el perfil asignado a la conversación de la tarea. */
async function conversationProfileId(conversationId: string): Promise<string | null> {
  const { prisma } = await import('../db/prisma.js');
  const row = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { agentProfileId: true, archivedAt: true },
  });
  if (!row || row.archivedAt) return null;
  return row.agentProfileId;
}

/**
 * Inicia el worker de tareas programadas: un timer encola los vencidos y el loop ejecuta los runs.
 */
export function startScheduledTaskWorker(): void {
  const workerId = randomUUID();
  let stopping = false;
  const stop = () => { stopping = true; };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);

  const scheduleTimer = setInterval(() => {
    void enqueueDueTasks().catch((error: unknown) => console.error('No se pudieron encolar tareas programadas.', error));
  }, SCHEDULED_TASK_SCHEDULER_INTERVAL_MS);
  scheduleTimer.unref?.();

  void (async () => {
    console.info(`Worker de tareas programadas iniciado (${workerId}).`);
    void purgeOldTaskRuns().catch(() => undefined);
    await enqueueDueTasks().catch((error: unknown) => console.error('No se pudieron encolar tareas programadas.', error));
    while (!stopping) {
      try {
        const run = await claimTaskRun(workerId, SCHEDULED_TASK_LEASE_MS);
        if (run) {
          await processRun(run, workerId);
          continue;
        }
      } catch (error) {
        console.error('Error al reclamar un run de tarea programada.', error);
      }
      await sleep(SCHEDULED_TASK_POLL_INTERVAL_MS);
    }
    clearInterval(scheduleTimer);
  })();
}
