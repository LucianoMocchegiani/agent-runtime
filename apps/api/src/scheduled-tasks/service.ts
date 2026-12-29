import { randomUUID } from 'node:crypto';
import { HTTPException } from 'hono/http-exception';
import type { Principal } from '../auth/contracts.js';
import { readFiles } from '../files/upload.js';
import { getAgentProfile } from '../runtime-config/agent-profiles.js';
import {
  canPrincipalSelectAgentProfile,
  resolveAgentProfileScope,
} from '../runtime-config/agent-profile-access.js';
import {
  SCHEDULED_TASK_CONCURRENCY_POLICIES,
  SCHEDULED_TASK_CRON_MAX_LENGTH,
  SCHEDULED_TASK_MAX_RETRIES_MAX,
  SCHEDULED_TASK_MISFIRE_POLICIES,
  SCHEDULED_TASK_NAME_MAX_LENGTH,
  SCHEDULED_TASK_PROMPT_MAX_LENGTH,
  SCHEDULED_TASK_RUN_TIMEOUT_DEFAULT_SEC,
  SCHEDULED_TASK_RUN_TIMEOUT_MAX_SEC,
  SCHEDULED_TASK_RUN_TIMEOUT_MIN_SEC,
  SCHEDULED_TASK_TIMEZONE_MAX_LENGTH,
} from './constants.js';
import type {
  ScheduledTaskConcurrencyPolicy,
  ScheduledTaskMisfirePolicy,
} from './constants.js';
import { nextOccurrence, validateCron } from './contracts.js';
import {
  deleteScheduledTask,
  getScheduledTask,
  insertScheduledTask,
  listScheduledTasks,
  listTaskRuns,
  updateScheduledTask,
} from './persistence.js';

function requireText(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new HTTPException(400, { message: `${field} es obligatorio.` });
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    throw new HTTPException(400, { message: `${field} admite hasta ${maxLength} caracteres.` });
  }
  return trimmed;
}

function optionalText(value: unknown, field: string, maxLength: number): string | undefined {
  if (value === undefined) return undefined;
  return requireText(value, field, maxLength);
}

function parsePolicy<T extends string>(value: unknown, field: string, allowed: readonly T[]): T | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new HTTPException(400, { message: `${field} debe ser ${allowed.join(' o ')}.` });
  }
  return value as T;
}

function parseIntInRange(value: unknown, field: string, min: number, max: number): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new HTTPException(400, { message: `${field} debe ser un entero entre ${min} y ${max}.` });
  }
  return value;
}

/** Valida cron + zona y devuelve la próxima ejecución desde ahora. */
function requireSchedule(cronValue: unknown, timezoneValue: unknown): { cron: string; timezone: string; nextRunAt: Date } {
  const cron = requireText(cronValue, 'cronExpression', SCHEDULED_TASK_CRON_MAX_LENGTH);
  const timezone = requireText(timezoneValue, 'timezone', SCHEDULED_TASK_TIMEZONE_MAX_LENGTH);
  const invalid = validateCron(cron, timezone);
  if (invalid) throw new HTTPException(400, { message: invalid });
  const nextRunAt = nextOccurrence({ cron_expression: cron, timezone }, new Date());
  if (!nextRunAt) throw new HTTPException(400, { message: 'La expresión cron no produce ninguna ejecución futura.' });
  return { cron, timezone, nextRunAt };
}

/** Comprueba que el perfil exista y sea seleccionable por el principal con su token vivo. */
async function requireProfileForRequest(principal: Principal, accessToken: string, profileId: string) {
  const profile = await getAgentProfile(profileId);
  if (!profile) throw new HTTPException(400, { message: 'El perfil seleccionado no existe o está archivado.' });
  if (!await canPrincipalSelectAgentProfile(profile, accessToken, principal.userId)) {
    throw new HTTPException(403, { message: 'No tenés permiso para usar este perfil.' });
  }
  return profile;
}

/** Lista las tareas programadas del principal. */
export async function listTasks(principal: Principal) {
  return listScheduledTasks(principal.userId);
}

/** Obtiene una tarea propia o lanza 404. */
export async function getTask(taskId: string, principal: Principal) {
  const task = await getScheduledTask(taskId, principal.userId);
  if (!task) throw new HTTPException(404, { message: 'Tarea programada no encontrada.' });
  return task;
}

/** Lista los runs de una tarea propia. */
export async function getTaskRuns(taskId: string, principal: Principal) {
  await getTask(taskId, principal);
  return listTaskRuns(taskId, principal.userId);
}

/**
 * Crea la tarea y su conversación, congelando principal y profileScope en la fila.
 * El perfil y el scope se resuelven con el token vivo de este request.
 */
export async function createTask(input: {
  principal: Principal;
  accessToken: string;
  body: Record<string, unknown>;
}) {
  const name = requireText(input.body.name, 'name', SCHEDULED_TASK_NAME_MAX_LENGTH);
  const prompt = requireText(input.body.prompt, 'prompt', SCHEDULED_TASK_PROMPT_MAX_LENGTH);
  const attachments = readFiles(input.body, 'attachments').map((file) => ({
    name: file.name,
    mediaType: file.mediaType,
    dataUrl: `data:${file.mediaType};base64,${Buffer.from(file.data).toString('base64')}`,
  }));
  const { cron, timezone, nextRunAt } = requireSchedule(input.body.cronExpression, input.body.timezone);
  if (typeof input.body.agentProfileId !== 'string' || !input.body.agentProfileId.trim()) {
    throw new HTTPException(400, { message: 'agentProfileId es obligatorio.' });
  }
  const profile = await requireProfileForRequest(input.principal, input.accessToken, input.body.agentProfileId.trim());
  const taskId = randomUUID();
  const conversationId = randomUUID();
  await insertScheduledTask({
    id: taskId,
    conversationId,
    userId: input.principal.userId,
    name,
    prompt,
    attachments,
    cronExpression: cron,
    timezone,
    profileScope: await resolveAgentProfileScope(input.accessToken, input.principal.userId),
    principal: input.principal,
    agentProfileId: profile.id,
    concurrencyPolicy: parsePolicy(input.body.concurrencyPolicy, 'concurrencyPolicy', SCHEDULED_TASK_CONCURRENCY_POLICIES) ?? 'forbid',
    maxRetries: parseIntInRange(input.body.maxRetries, 'maxRetries', 0, SCHEDULED_TASK_MAX_RETRIES_MAX) ?? 0,
    runTimeoutSec: parseIntInRange(input.body.runTimeoutSec, 'runTimeoutSec', SCHEDULED_TASK_RUN_TIMEOUT_MIN_SEC, SCHEDULED_TASK_RUN_TIMEOUT_MAX_SEC) ?? SCHEDULED_TASK_RUN_TIMEOUT_DEFAULT_SEC,
    misfirePolicy: parsePolicy(input.body.misfirePolicy, 'misfirePolicy', SCHEDULED_TASK_MISFIRE_POLICIES) ?? 'skip',
    nextRunAt,
  });
  return getTask(taskId, input.principal);
}

/**
 * Edita la tarea; además recalcula principal y profileScope con el request actual.
 * Cambiar cron o zona reprograma nextRunAt; apagar la tarea lo deja sin próximo run.
 */
export async function patchTask(taskId: string, input: {
  principal: Principal;
  accessToken: string;
  body: Record<string, unknown>;
}) {
  const current = await getTask(taskId, input.principal);
  const body = input.body;
  const hasCron = body.cronExpression !== undefined || body.timezone !== undefined;
  const cron = optionalText(body.cronExpression, 'cronExpression', SCHEDULED_TASK_CRON_MAX_LENGTH) ?? current.cron_expression;
  const timezone = optionalText(body.timezone, 'timezone', SCHEDULED_TASK_TIMEZONE_MAX_LENGTH) ?? current.timezone;
  let nextRunAt: Date | null | undefined;
  if (hasCron) {
    const invalid = validateCron(cron, timezone);
    if (invalid) throw new HTTPException(400, { message: invalid });
    nextRunAt = nextOccurrence({ cron_expression: cron, timezone }, new Date());
  }
  let agentProfileId: string | undefined;
  if (body.agentProfileId !== undefined) {
    if (typeof body.agentProfileId !== 'string' || !body.agentProfileId.trim()) {
      throw new HTTPException(400, { message: 'agentProfileId debe ser un identificador de perfil.' });
    }
    agentProfileId = (await requireProfileForRequest(input.principal, input.accessToken, body.agentProfileId.trim())).id;
  }
  const enabled = body.enabled === undefined ? undefined : (
    typeof body.enabled === 'boolean' ? body.enabled : (() => { throw new HTTPException(400, { message: 'enabled debe ser boolean.' }); })()
  );
  if (enabled === false) nextRunAt = null;
  // Al reactivar una tarea pausada hay que reprogramarla, si no queda sin próximo run.
  if (enabled === true && nextRunAt === undefined) {
    nextRunAt = nextOccurrence({ cron_expression: cron, timezone }, new Date());
  }
  await updateScheduledTask(taskId, input.principal.userId, {
    name: optionalText(body.name, 'name', SCHEDULED_TASK_NAME_MAX_LENGTH),
    prompt: optionalText(body.prompt, 'prompt', SCHEDULED_TASK_PROMPT_MAX_LENGTH),
    attachments: body.attachments === undefined ? undefined : readFiles(body, 'attachments').map((file) => ({
      name: file.name,
      mediaType: file.mediaType,
      dataUrl: `data:${file.mediaType};base64,${Buffer.from(file.data).toString('base64')}`,
    })),
    cron_expression: hasCron ? cron : undefined,
    timezone: hasCron ? timezone : undefined,
    enabled,
    concurrency_policy: parsePolicy(body.concurrencyPolicy, 'concurrencyPolicy', SCHEDULED_TASK_CONCURRENCY_POLICIES) as ScheduledTaskConcurrencyPolicy | undefined,
    max_retries: parseIntInRange(body.maxRetries, 'maxRetries', 0, SCHEDULED_TASK_MAX_RETRIES_MAX),
    run_timeout_sec: parseIntInRange(body.runTimeoutSec, 'runTimeoutSec', SCHEDULED_TASK_RUN_TIMEOUT_MIN_SEC, SCHEDULED_TASK_RUN_TIMEOUT_MAX_SEC),
    misfire_policy: parsePolicy(body.misfirePolicy, 'misfirePolicy', SCHEDULED_TASK_MISFIRE_POLICIES) as ScheduledTaskMisfirePolicy | undefined,
    profile_scope: await resolveAgentProfileScope(input.accessToken, input.principal.userId),
    principal: input.principal,
    ...(nextRunAt !== undefined ? { next_run_at: nextRunAt, next_run_at_set: true } : {}),
    ...(agentProfileId !== undefined ? { agent_profile_id: agentProfileId } : {}),
  });
  return getTask(taskId, input.principal);
}

/** Borra la tarea propia y su conversación. */
export async function removeTask(taskId: string, principal: Principal): Promise<void> {
  const removed = await deleteScheduledTask(taskId, principal.userId);
  if (!removed) throw new HTTPException(404, { message: 'Tarea programada no encontrada.' });
}
