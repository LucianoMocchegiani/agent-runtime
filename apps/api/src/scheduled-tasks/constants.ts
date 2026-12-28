/** Reglas y límites del dominio de tareas programadas. */

/** Lease del worker que ejecuta un run; igual que delegaciones. */
export const SCHEDULED_TASK_LEASE_MS = 120_000;
export const SCHEDULED_TASK_RENEW_INTERVAL_MS = 30_000;
/** Cada cuánto busca el scheduler tareas vencidas. */
export const SCHEDULED_TASK_SCHEDULER_INTERVAL_MS = 60_000;
/** Pausa del loop cuando no hay runs. */
export const SCHEDULED_TASK_POLL_INTERVAL_MS = 1_000;
/** Reintento cuando el turno de la conversación está tomado. */
export const SCHEDULED_TASK_DEFER_MS = 2_000;
/** Backoff: min(2^attempt * 60s, 1h). */
export const SCHEDULED_TASK_RETRY_BASE_MS = 60_000;
export const SCHEDULED_TASK_RETRY_MAX_MS = 3_600_000;
/** Tope de ocurrencias perdidas que se recuperan con misfire=catchup. */
export const SCHEDULED_TASK_CATCHUP_LIMIT = 20;
/** Retención de runs terminados. */
export const SCHEDULED_TASK_RUN_RETENTION_DAYS = 90;

export const SCHEDULED_TASK_NAME_MAX_LENGTH = 120;
export const SCHEDULED_TASK_PROMPT_MAX_LENGTH = 100_000;
export const SCHEDULED_TASK_CRON_MAX_LENGTH = 120;
export const SCHEDULED_TASK_TIMEZONE_MAX_LENGTH = 64;
export const SCHEDULED_TASK_RUN_TIMEOUT_DEFAULT_SEC = 300;
export const SCHEDULED_TASK_RUN_TIMEOUT_MIN_SEC = 5;
export const SCHEDULED_TASK_RUN_TIMEOUT_MAX_SEC = 3600;
export const SCHEDULED_TASK_MAX_RETRIES_MAX = 5;
export const SCHEDULED_TASK_RUNS_LIST_LIMIT = 50;

export const SCHEDULED_TASK_CONCURRENCY_POLICIES = ['allow', 'forbid', 'replace'] as const;
export const SCHEDULED_TASK_MISFIRE_POLICIES = ['skip', 'catchup'] as const;

export type ScheduledTaskConcurrencyPolicy = (typeof SCHEDULED_TASK_CONCURRENCY_POLICIES)[number];
export type ScheduledTaskMisfirePolicy = (typeof SCHEDULED_TASK_MISFIRE_POLICIES)[number];

export type ScheduledTaskRunStatus =
  | 'queued' | 'running' | 'succeeded' | 'failed' | 'skipped' | 'dead' | 'cancelled';

/** Errores que no cambian con reintentar: el run pasa directo a failed/dead. */
export const SCHEDULED_TASK_PERMANENT_ERRORS: ReadonlySet<string> = new Set([
  'profile_forbidden',
  'profile_unavailable',
  'model_unavailable',
  'mcp_oauth_reconnect',
  'target_unavailable',
  'quota_exceeded',
]);

export const SCHEDULED_TASK_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
