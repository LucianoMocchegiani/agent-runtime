import assert from 'node:assert/strict';
import test from 'node:test';
import { cronOf, nextOccurrence, occurrenceKey, retryDelayMs, validateCron } from './contracts.js';

const TZ = 'America/Argentina/Buenos_Aires';
const TASK = { cron_expression: '0 */4 * * 1-5', timezone: TZ };

test('el caso testigo genera las próximas ocurrencias en la zona de la tarea', () => {
  const from = new Date('2026-12-28T19:42:00.000Z'); // lunes 16:42 en Buenos Aires
  const next = nextOccurrence(TASK, from);
  assert.equal(next?.toISOString(), '2026-12-28T23:00:00.000Z'); // 20:00 local
  const all = cronOf(TASK.cron_expression, TZ).nextRuns(5, from).map((d) => d.toISOString());
  assert.deepEqual(all, [
    '2026-12-28T23:00:00.000Z',
    '2026-12-29T03:00:00.000Z',
    '2026-12-29T07:00:00.000Z',
    '2026-12-29T11:00:00.000Z',
    '2026-12-29T15:00:00.000Z',
  ]);
});

test('el cron salta el fin de semana y continúa en el año siguiente', () => {
  // viernes 20:00 local → siguiente es lunes 00:00 local
  const next = nextOccurrence(TASK, new Date('2026-12-25T23:30:00.000Z'));
  assert.equal(next?.toISOString(), '2026-12-28T03:00:00.000Z');
  // 31/12 20:00 → 1/1 no es hábil: pasa al lunes
  const afterNewYear = nextOccurrence({ cron_expression: '0 9 * * 1-5', timezone: TZ }, new Date('2027-01-01T00:00:00.000Z'));
  assert.equal(afterNewYear?.toISOString(), '2027-01-01T12:00:00.000Z');
});

test('valida expresión y zona: acepta 5 campos y rechaza el resto', () => {
  assert.equal(validateCron(TASK.cron_expression, TZ), null);
  assert.match(validateCron('0 0 0 * * *', TZ) ?? '', /5 campos/);
  assert.match(validateCron('0 24 * * *', TZ) ?? '', /./);
  assert.match(validateCron('0 * * * *', 'Foo/Bar') ?? '', /timezone|Invalid/i);
});

test('occurrenceKey es estable y retryDelayMs respeta el tope', () => {
  const d = new Date('2026-12-28T23:00:00.000Z');
  assert.equal(occurrenceKey('t-1', d), 't-1:2026-12-28T23:00:00.000Z');
  assert.equal(retryDelayMs(1), 60_000);
  assert.equal(retryDelayMs(2), 120_000);
  assert.equal(retryDelayMs(10), 3_600_000);
});
