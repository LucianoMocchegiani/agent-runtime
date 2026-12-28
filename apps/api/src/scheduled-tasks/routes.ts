import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from '../auth/contracts.js';
import { readJsonBody } from '../http/request-body.js';
import { SCHEDULED_TASK_UUID_PATTERN } from './constants.js';
import { createTask, getTask, getTaskRuns, listTasks, patchTask, removeTask } from './service.js';

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new HTTPException(400, { message: 'Body must be a JSON object' });
  }
  return value as Record<string, unknown>;
}

function requireTaskId(id: string | undefined): string {
  if (!id || !SCHEDULED_TASK_UUID_PATTERN.test(id)) {
    throw new HTTPException(404, { message: 'Tarea programada no encontrada.' });
  }
  return id;
}

/** Rutas HTTP de tareas programadas, aisladas por el principal autenticado. */
export const scheduledTaskRoutes = new Hono<AppEnv>();

scheduledTaskRoutes.get('/', async (c) => {
  return c.json({ items: await listTasks(c.get('principal')) });
});

scheduledTaskRoutes.post('/', async (c) => {
  const body = asRecord(await readJsonBody(c.req.raw));
  const created = await createTask({
    principal: c.get('principal'),
    accessToken: c.get('accessToken'),
    body,
  });
  return c.json(created, 201);
});

scheduledTaskRoutes.get('/:id', async (c) => {
  const id = requireTaskId(c.req.param('id'));
  return c.json(await getTask(id, c.get('principal')));
});

scheduledTaskRoutes.patch('/:id', async (c) => {
  const id = requireTaskId(c.req.param('id'));
  const body = asRecord(await readJsonBody(c.req.raw));
  return c.json(await patchTask(id, {
    principal: c.get('principal'),
    accessToken: c.get('accessToken'),
    body,
  }));
});

scheduledTaskRoutes.delete('/:id', async (c) => {
  const id = requireTaskId(c.req.param('id'));
  await removeTask(id, c.get('principal'));
  return c.json({ ok: true });
});

scheduledTaskRoutes.get('/:id/runs', async (c) => {
  const id = requireTaskId(c.req.param('id'));
  return c.json({ items: await getTaskRuns(id, c.get('principal')) });
});
