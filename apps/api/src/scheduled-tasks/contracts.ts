import { Cron } from 'croner';
import type { Principal } from '../auth/contracts.js';
import type { AgentProfileScope } from '../runtime-config/contracts.js';
import type {
  ScheduledTaskConcurrencyPolicy,
  ScheduledTaskMisfirePolicy,
  ScheduledTaskRunStatus,
} from './constants.js';
import { SCHEDULED_TASK_RETRY_BASE_MS, SCHEDULED_TASK_RETRY_MAX_MS } from './constants.js';

/** Adjunto tal como se guarda en la tarea y se manda al turno. */
export type FileAttachment = { name: string; mediaType: string; dataUrl: string };

/** Tarea tal como se guarda en runtime.scheduled_tasks. */
export type ScheduledTaskRow = {
  id: string;
  user_id: string;
  name: string;
  prompt: string;
  /** Archivos `{name, mediaType, dataUrl}` que se adjuntan a cada turno de la tarea. */
  attachments: FileAttachment[];
  cron_expression: string;
  timezone: string;
  conversation_id: string;
  /// 'user-anon' | 'user-auth' | 'admin', congelado al crear/editar la tarea.
  profile_scope: AgentProfileScope;
  principal: Principal;
  enabled: boolean;
  concurrency_policy: ScheduledTaskConcurrencyPolicy;
  max_retries: number;
  run_timeout_sec: number;
  misfire_policy: ScheduledTaskMisfirePolicy;
  next_run_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

/** Vista pública de una tarea; excluye el snapshot de principal. */
export type ScheduledTaskSummary = Omit<
  ScheduledTaskRow,
  'user_id' | 'profile_scope' | 'principal'
> & {
  last_run: {
    status: ScheduledTaskRunStatus;
    scheduled_for: string;
    finished_at: string | null;
    error_code: string | null;
  } | null;
};

/** Run que el worker reclama, con los datos de la tarea necesarios para ejecutarlo. */
export type TaskRunJob = {
  id: string;
  task_id: string;
  conversation_id: string;
  scheduled_for: Date;
  attempt: number;
  prompt: string;
  attachments: FileAttachment[];
  cron_expression: string;
  timezone: string;
  profile_scope: AgentProfileScope;
  principal: Principal;
  max_retries: number;
  run_timeout_sec: number;
  concurrency_policy: ScheduledTaskConcurrencyPolicy;
  missed_occurrences: number;
};

/** Run visible en la API. */
export type TaskRunSummary = {
  id: string;
  taskId: string;
  status: ScheduledTaskRunStatus;
  attempt: number;
  scheduledFor: string;
  startedAt: string | null;
  finishedAt: string | null;
  errorCode: string | null;
};

/** Crea el evaluador de la expresión cron en la zona de la tarea. */
export function cronOf(cronExpression: string, timezone: string): Cron {
  return new Cron(cronExpression, { timezone, paused: true, mode: '5-part' });
}

/** Valida expresión + zona; devuelve un mensaje legible o null si es válida. */
export function validateCron(cronExpression: string, timezone: string): string | null {
  if (!/^\S+( \S+){4}$/.test(cronExpression.trim())) {
    return 'cronExpression debe tener exactamente 5 campos.';
  }
  try {
    const job = cronOf(cronExpression.trim(), timezone);
    if (!job.nextRun(new Date()) && !job.nextRun(new Date(Date.now() + 5 * 365 * 86_400_000))) {
      return 'La expresión cron no produce ninguna ejecución futura.';
    }
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : 'cronExpression inválida.';
  }
}

/** Próxima ocurrencia estrictamente posterior a `after`. */
export function nextOccurrence(task: { cron_expression: string; timezone: string }, after: Date): Date | null {
  return cronOf(task.cron_expression, task.timezone).nextRun(after);
}

/** Clave de idempotencia para una ocurrencia. */
export function occurrenceKey(taskId: string, scheduledFor: Date): string {
  return `${taskId}:${scheduledFor.toISOString()}`;
}

/** Backoff exponencial acotado para el intento dado. */
export function retryDelayMs(attempt: number): number {
  return Math.min(2 ** Math.max(0, attempt - 1) * SCHEDULED_TASK_RETRY_BASE_MS, SCHEDULED_TASK_RETRY_MAX_MS);
}
