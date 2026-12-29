import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { prisma } from '../db/prisma.js';
import {
  claimTaskRun,
  deleteScheduledTask,
  enqueueDueTasks,
  finishTaskRun,
  getScheduledTask,
  listTaskRuns,
  nextRetryDelay,
} from './persistence.js';
import { insertScheduledTask } from './persistence.js';
import { nextOccurrence } from './contracts.js';

const TZ = 'America/Argentina/Buenos_Aires';

test('enqueue es idempotente, claim es exclusivo y la tarea se aísla por dueño', { skip: !process.env.DATABASE_URL }, async () => {
  const userId = `task-test-${randomUUID()}`;
  const otherUserId = `task-test-${randomUUID()}`;
  const profileId = `profile-${randomUUID()}`;
  const taskId = randomUUID();
  const conversationId = randomUUID();
  const principal = {
    userId, aiQuotaScopeId: userId, aiQuotaTokenLimit: null, aiQuotaPeriod: null, email: null, name: null,
  };
  try {
    await insertScheduledTask({
      id: taskId,
      conversationId,
      userId,
      name: 'Caso testigo',
      prompt: 'resumí lo importante',
      attachments: [],
      cronExpression: '0 */4 * * 1-5',
      timezone: TZ,
      profileScope: 'user-anon',
      principal,
      agentProfileId: profileId,
      concurrencyPolicy: 'forbid',
      maxRetries: 1,
      runTimeoutSec: 300,
      misfirePolicy: 'skip',
      nextRunAt: nextOccurrence({ cron_expression: '0 */4 * * 1-5', timezone: TZ }, new Date())!,
    });

    const task = await getScheduledTask(taskId, userId);
    assert.equal(task?.name, 'Caso testigo');
    assert.equal(task?.last_run, null);
    assert.equal(await getScheduledTask(taskId, otherUserId), null);

    // fuerza el vencimiento y encola
    await prisma.$executeRaw`UPDATE runtime.scheduled_tasks SET next_run_at = clock_timestamp() - interval '1 second' WHERE id = ${taskId}::uuid`;
    assert.equal(await enqueueDueTasks(new Date()), 1);
    // doble encolado sin conflicto: la ocurrencia ya existe
    const second = await enqueueDueTasks(new Date());
    assert.equal(second, 0);

    const run = await claimTaskRun('worker-a', 120_000);
    assert.ok(run);
    assert.equal(run!.task_id, taskId);
    assert.equal(await claimTaskRun('worker-b', 120_000), null);

    // fallo reintentable vuelve a queued con attempt+1 y backoff
    await finishTaskRun(run!.id, 'worker-a', {
      status: 'failed', errorCode: 'execution_failed', retryAfterMs: nextRetryDelay(run!.attempt),
    });
    const runs = await listTaskRuns(taskId, userId);
    assert.equal(runs.length, 1);
    assert.equal(runs[0]!.status, 'queued');
    assert.equal(runs[0]!.attempt, 2);

    await prisma.$executeRaw`UPDATE runtime.task_runs SET available_at = clock_timestamp() WHERE id = ${run!.id}::uuid`;
    const claimed = await claimTaskRun('worker-c', 120_000);
    assert.equal(claimed?.attempt, 2);
    await finishTaskRun(claimed!.id, 'worker-c', { status: 'dead', errorCode: 'execution_failed' });
    const dead = await listTaskRuns(taskId, userId);
    assert.equal(dead[0]!.status, 'dead');

    assert.equal(await deleteScheduledTask(taskId, otherUserId), false);
    assert.equal(await deleteScheduledTask(taskId, userId), true);
  } finally {
    await prisma.conversation.deleteMany({ where: { userId: { in: [userId, otherUserId] } } });
  }
});
