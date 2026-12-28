import { ClientError } from './client-error.js';
import { apiFetch, apiBaseUrl, apiHeaders, parseJson } from './http.js';
import type { ClientConfig, ScheduledTask, ScheduledTaskInput, ScheduledTaskRun } from './types.js';

/** Construye las operaciones HTTP de tareas programadas. */
export function createScheduledTasksApi(config: ClientConfig) {
  const base = () => `${apiBaseUrl(config)}/v1/scheduled-tasks`;
  const status = async (res: Response, action: string) => {
    if (!res.ok) throw new ClientError(res.status, `No se pudo ${action} (HTTP ${res.status}).`);
  };

  return {
    /** Lista las tareas programadas del usuario. @throws {ClientError} Si falla la solicitud. */
    list: async (): Promise<ScheduledTask[]> => {
      const res = await apiFetch(config, base(), { headers: apiHeaders(config, { Accept: 'application/json' }) });
      await status(res, 'listar las tareas programadas');
      return (await parseJson<{ items: ScheduledTask[] }>(res))?.items ?? [];
    },

    /** Crea una tarea programada con su conversación. @throws {ClientError} Si falla la solicitud. */
    create: async (input: ScheduledTaskInput): Promise<ScheduledTask> => {
      const res = await apiFetch(config, base(), {
        method: 'POST',
        headers: apiHeaders(config, { 'Content-Type': 'application/json', Accept: 'application/json' }),
        body: JSON.stringify(input),
      });
      await status(res, 'crear la tarea programada');
      return parseJson<ScheduledTask>(res);
    },

    /** Consulta una tarea propia. @throws {ClientError} Si falla la solicitud. */
    get: async (id: string): Promise<ScheduledTask> => {
      const res = await apiFetch(config, `${base()}/${encodeURIComponent(id)}`, {
        headers: apiHeaders(config, { Accept: 'application/json' }),
      });
      await status(res, 'consultar la tarea programada');
      return parseJson<ScheduledTask>(res);
    },

    /** Edita solo los campos presentes. @throws {ClientError} Si falla la solicitud. */
    patch: async (id: string, patch: ScheduledTaskInput): Promise<ScheduledTask> => {
      const res = await apiFetch(config, `${base()}/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: apiHeaders(config, { 'Content-Type': 'application/json', Accept: 'application/json' }),
        body: JSON.stringify(patch),
      });
      await status(res, 'editar la tarea programada');
      return parseJson<ScheduledTask>(res);
    },

    /** Borra la tarea y su conversación. @throws {ClientError} Si falla la solicitud. */
    delete: async (id: string): Promise<void> => {
      const res = await apiFetch(config, `${base()}/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: apiHeaders(config),
      });
      await status(res, 'borrar la tarea programada');
    },

    /** Lista las últimas ejecuciones de una tarea. @throws {ClientError} Si falla la solicitud. */
    runs: async (id: string): Promise<ScheduledTaskRun[]> => {
      const res = await apiFetch(config, `${base()}/${encodeURIComponent(id)}/runs`, {
        headers: apiHeaders(config, { Accept: 'application/json' }),
      });
      await status(res, 'cargar las ejecuciones');
      return (await parseJson<{ items: ScheduledTaskRun[] }>(res))?.items ?? [];
    },
  };
}
