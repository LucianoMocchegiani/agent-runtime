import { randomUUID } from 'node:crypto';
import { HTTPException } from 'hono/http-exception';
import type { LanguageModelUsage } from 'ai';
import { Prisma } from '@prisma/client';
import { prisma } from '../db/prisma.js';

type DbTx = Prisma.TransactionClient;
import type { Principal } from '../auth/contracts.js';

export type QuotaPeriod = 'daily' | 'weekly' | 'monthly';
export type QuotaWindow = { start: Date; end: Date };
export type UsageReservation = {
  id: string;
  turnId: string;
  userId: string;
  scopeId: string;
  model: string;
  period: QuotaPeriod;
  window: QuotaWindow;
  startedAt: Date;
  reservedTokens: number;
  limited: boolean;
};

const TIME_ZONE = 'America/Argentina/Buenos_Aires';
// shortcut: one-hour reservation lease, add renewal heartbeat if provider calls can outlast it.
const RESERVATION_TTL_MS = 60 * 60 * 1000;

function localDate(date: Date): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    year: 'numeric', month: 'numeric', day: 'numeric',
  }).formatToParts(date);
  return Object.fromEntries(parts.filter((part) => part.type !== 'literal').map(({ type, value }) => [type, Number(value)])) as { year: number; month: number; day: number };
}

function zonedMidnight(year: number, month: number, day: number): Date {
  const target = Date.UTC(year, month - 1, day);
  let instant = target;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: TIME_ZONE,
      year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23',
    }).formatToParts(new Date(instant));
    const values = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map(({ type, value }) => [type, Number(value)]));
    const localAsUtc = Date.UTC(values.year, values.month - 1, values.day, values.hour, values.minute, values.second);
    instant += target - localAsUtc;
  }
  return new Date(instant);
}

export function getQuotaWindow(period: QuotaPeriod, now = new Date()): QuotaWindow {
  const { year, month, day } = localDate(now);
  const localDay = new Date(Date.UTC(year, month - 1, day));
  let startDay = day;
  let endYear = year;
  let endMonth = month;
  let endDay = day + 1;
  if (period === 'weekly') {
    startDay -= (localDay.getUTCDay() + 6) % 7;
    endDay = startDay + 7;
  } else if (period === 'monthly') {
    startDay = 1;
    endMonth += 1;
    if (endMonth === 13) { endMonth = 1; endYear += 1; }
    endDay = 1;
  }
  const startDate = new Date(Date.UTC(year, month - 1, startDay));
  const endDate = period === 'monthly' ? new Date(Date.UTC(endYear, endMonth - 1, endDay)) : new Date(Date.UTC(year, month - 1, endDay));
  const start = zonedMidnight(startDate.getUTCFullYear(), startDate.getUTCMonth() + 1, startDate.getUTCDate());
  const end = zonedMidnight(endDate.getUTCFullYear(), endDate.getUTCMonth() + 1, endDate.getUTCDate());
  return { start, end };
}

function periodFor(principal: Principal): QuotaPeriod {
  return principal.aiQuotaPeriod ?? 'monthly';
}

function periodLockKey(scopeId: string, start: Date): string {
  return `${scopeId}:${start.toISOString()}`;
}

async function withQuotaLock<T>(scopeId: string, start: Date, work: (tx: DbTx) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${periodLockKey(scopeId, start)}, 0))`;
    return work(tx);
  });
}

async function expireReservations(tx: DbTx, scopeId: string, window: QuotaWindow, now: Date): Promise<void> {
  const expired = await tx.agentUsageReservation.aggregate({
    where: { scopeId, periodStart: window.start, expiresAt: { lte: now } },
    _sum: { reservedTokens: true },
  });
  const expiredTokens = expired._sum.reservedTokens ?? 0n;
  if (expiredTokens === 0n) return;
  await tx.agentUsageReservation.deleteMany({ where: { scopeId, periodStart: window.start, expiresAt: { lte: now } } });
  await tx.aiQuotaBucket.update({
    where: { scopeId_periodStart: { scopeId, periodStart: window.start } },
    data: { reservedTokens: { decrement: expiredTokens } },
  });
}

async function ensureBucket(tx: DbTx, scopeId: string, window: QuotaWindow, limit: number | null) {
  return tx.aiQuotaBucket.upsert({
    where: { scopeId_periodStart: { scopeId, periodStart: window.start } },
    create: { scopeId, periodStart: window.start, periodEnd: window.end, tokenLimit: limit === null ? null : BigInt(limit) },
    update: { periodEnd: window.end, tokenLimit: limit === null ? null : BigInt(limit) },
  });
}

export async function assertAiQuotaAvailable(principal: Principal, now = new Date()): Promise<void> {
  if (principal.aiQuotaTokenLimit === null) return;
  const period = periodFor(principal);
  const window = getQuotaWindow(period, now);
  const scopeId = principal.aiQuotaScopeId || principal.userId;
  try {
    await withQuotaLock(scopeId, window.start, async (tx) => {
      await ensureBucket(tx, scopeId, window, principal.aiQuotaTokenLimit);
      await expireReservations(tx, scopeId, window, now);
      const bucket = await tx.aiQuotaBucket.findUniqueOrThrow({ where: { scopeId_periodStart: { scopeId, periodStart: window.start } } });
      if (bucket.usedTokens + bucket.reservedTokens >= BigInt(principal.aiQuotaTokenLimit!)) {
        throw new HTTPException(429, { message: 'Se alcanzó el límite de uso de IA para este período.' });
      }
    });
  } catch (error) {
    if (error instanceof HTTPException) throw error;
    console.error('[ai-quota-check-failed]', error);
    throw new HTTPException(503, { message: 'No se pudo verificar el límite de uso de IA. Intentá de nuevo.' });
  }
}

// shortcut: approximate text/image token counts; use provider tokenizers before promising an exact hard cap.
export function estimatePromptTokens(value: unknown): number {
  const visit = (item: unknown, key = ''): number => {
    if (item === null || item === undefined || typeof item === 'boolean' || typeof item === 'number') return 0;
    if (item instanceof Uint8Array || item instanceof ArrayBuffer) return 1_024;
    if (typeof item === 'string') return Math.ceil(item.length / 4);
    if (Array.isArray(item)) return item.reduce((sum, entry) => sum + visit(entry), 0);
    if (typeof item === 'object') {
      return Object.entries(item).reduce((sum, [childKey, child]) => {
        if (childKey === 'image' || childKey === 'data' || childKey === 'buffer') return sum + (child === undefined ? 0 : 1_024);
        return sum + Math.ceil(childKey.length / 4) + visit(child, childKey);
      }, 0);
    }
    return key ? Math.ceil(String(item).length / 4) : 0;
  };
  return Math.ceil(visit(value) * 1.2);
}

export async function reserveAiModelCall(params: {
  principal: Principal;
  turnId: string;
  model: string;
  estimatedInputTokens: number;
  maxOutputTokens: number;
  now?: Date;
}): Promise<UsageReservation> {
  const { principal, turnId, model } = params;
  const now = params.now ?? new Date();
  const period = periodFor(principal);
  const window = getQuotaWindow(period, now);
  const scopeId = principal.aiQuotaScopeId || principal.userId;
  const reservedTokens = Math.max(1, params.estimatedInputTokens + params.maxOutputTokens);
  const reservation: UsageReservation = {
    id: randomUUID(), turnId, userId: principal.userId, scopeId, model, period, window, startedAt: now,
    reservedTokens, limited: principal.aiQuotaTokenLimit !== null,
  };
  if (!reservation.limited) return reservation;
  try {
    await withQuotaLock(scopeId, window.start, async (tx) => {
      await ensureBucket(tx, scopeId, window, principal.aiQuotaTokenLimit);
      await expireReservations(tx, scopeId, window, now);
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        UPDATE ai_quota_buckets
        SET reserved_tokens = reserved_tokens + ${BigInt(reservedTokens)}, token_limit = ${BigInt(principal.aiQuotaTokenLimit!)}
        WHERE scope_id = ${scopeId} AND period_start = ${window.start}
          AND used_tokens + reserved_tokens + ${BigInt(reservedTokens)} <= ${BigInt(principal.aiQuotaTokenLimit!)}
        RETURNING scope_id AS id`;
      if (rows.length === 0) throw new HTTPException(429, { message: 'Se alcanzó el límite de uso de IA para este período.' });
      await tx.agentUsageReservation.create({ data: {
        id: reservation.id, scopeId, periodStart: window.start, reservedTokens: BigInt(reservedTokens),
        expiresAt: new Date(now.getTime() + RESERVATION_TTL_MS),
      } });
    });
    return reservation;
  } catch (error) {
    if (error instanceof HTTPException) throw error;
    console.error('[ai-quota-reservation-failed]', error);
    throw new HTTPException(503, { message: 'No se pudo reservar uso de IA. Intentá de nuevo.' });
  }
}

async function closeReservation(reservation: UsageReservation, usage: LanguageModelUsage | null, outcome: string): Promise<void> {
  const reportedInput = usage?.inputTokens;
  const reportedOutput = usage?.outputTokens;
  const hasReportedUsage = Number.isSafeInteger(reportedInput) && reportedInput! >= 0
    && Number.isSafeInteger(reportedOutput) && reportedOutput! >= 0;
  const inputTokens = hasReportedUsage ? reportedInput! : reservation.limited ? Math.min(reservation.reservedTokens, 2_147_483_647) : null;
  const outputTokens = hasReportedUsage ? reportedOutput! : reservation.limited ? 0 : null;
  const consumed = hasReportedUsage ? inputTokens! + outputTokens! : reservation.limited ? reservation.reservedTokens : 0;
  const recordedOutcome = !hasReportedUsage && reservation.limited && outcome === 'ok' ? 'usage_unreported' : outcome;
  const occurredAt = new Date();
  const persist = async (tx: DbTx) => {
    if (reservation.limited) {
      const rows = await tx.$queryRaw<Array<{ reserved_tokens: bigint }>>`
        DELETE FROM agent_usage_reservations WHERE id = ${reservation.id}::uuid RETURNING reserved_tokens`;
      if (rows.length > 0) {
        await tx.aiQuotaBucket.update({
          where: { scopeId_periodStart: { scopeId: reservation.scopeId, periodStart: reservation.window.start } },
          data: { reservedTokens: { decrement: rows[0].reserved_tokens } },
        });
      }
    }
    await tx.aiQuotaBucket.upsert({
      where: { scopeId_periodStart: { scopeId: reservation.scopeId, periodStart: reservation.window.start } },
      create: {
        scopeId: reservation.scopeId, periodStart: reservation.window.start, periodEnd: reservation.window.end,
        tokenLimit: null, usedTokens: BigInt(consumed), reservedTokens: 0n,
      },
      update: { usedTokens: { increment: BigInt(consumed) } },
    });
    await tx.agentUsageRecord.create({ data: {
      requestId: reservation.id, turnId: reservation.turnId, userId: reservation.userId, scopeId: reservation.scopeId,
      period: reservation.period, periodStart: reservation.window.start, model: reservation.model, outcome: recordedOutcome,
      inputTokens, outputTokens, durationMs: Math.max(0, occurredAt.getTime() - reservation.startedAt.getTime()), occurredAt,
    } });
  };
  try {
    await withQuotaLock(reservation.scopeId, reservation.window.start, persist);
  } catch (error) {
    console.error('[ai-quota-settlement-failed]', error);
    if (reservation.limited) throw new HTTPException(503, { message: 'No se pudo guardar el consumo de IA; el turno se interrumpió para proteger el límite.' });
  }
}

export const settleAiModelCall = (reservation: UsageReservation, usage: LanguageModelUsage) => closeReservation(reservation, usage, 'ok');
export const releaseAiModelCall = (reservation: UsageReservation, outcome = 'error') => closeReservation(reservation, null, outcome);

export async function getAiUsageSummary(principal: Principal, now = new Date()) {
  const period = periodFor(principal);
  const window = getQuotaWindow(period, now);
  const scopeId = principal.aiQuotaScopeId || principal.userId;
  const [usage, reservations] = await Promise.all([
    prisma.agentUsageRecord.aggregate({
      where: { scopeId, occurredAt: { gte: window.start, lt: window.end } },
      _sum: { inputTokens: true, outputTokens: true },
      _max: { occurredAt: true },
    }),
    prisma.agentUsageReservation.aggregate({
      where: { scopeId, periodStart: window.start, expiresAt: { gt: now } },
      _sum: { reservedTokens: true },
    }),
  ]);
  const usedTokens = (usage._sum.inputTokens ?? 0) + (usage._sum.outputTokens ?? 0);
  const reservedTokens = Number(reservations._sum.reservedTokens ?? 0n);
  const limit = principal.aiQuotaTokenLimit;
  return {
    period, startsAt: window.start.toISOString(), renewsAt: window.end.toISOString(),
    tokenLimit: limit, usedTokens, reservedTokens,
    remainingTokens: limit === null ? null : Math.max(0, limit - usedTokens - reservedTokens),
    lastUpdatedAt: usage._max.occurredAt?.toISOString() ?? null,
  };
}
