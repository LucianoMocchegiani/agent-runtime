import { prisma } from '../db/prisma.js';
import type { AgentUsageQuery } from './validation.js';

export async function recordAgentUsage(input: {
  turnId: string;
  userId: string;
  model: string;
  outcome: 'ok' | 'aborted' | 'error';
  inputTokens: number | null;
  outputTokens: number | null;
  durationMs: number;
  occurredAt: Date;
}): Promise<void> {
  await prisma.agentUsageRecord.createMany({
    data: [input],
    skipDuplicates: true,
  });
}

export async function queryAgentUsage({ userIds, from, to }: AgentUsageQuery) {
  const groups = await prisma.agentUsageRecord.groupBy({
    by: ['model', 'outcome'],
    where: { userId: { in: userIds }, occurredAt: { gte: from, lt: to } },
    _count: { _all: true, inputTokens: true, outputTokens: true },
    _sum: { inputTokens: true, outputTokens: true, durationMs: true },
  });
  return groups.map(({ model, outcome, _count, _sum }) => ({
    model,
    outcome,
    turns: _count._all,
    turnsWithInputTokens: _count.inputTokens,
    turnsWithOutputTokens: _count.outputTokens,
    inputTokens: _sum.inputTokens,
    outputTokens: _sum.outputTokens,
    durationMs: _sum.durationMs,
  }));
}

export async function deleteExpiredAgentUsage(): Promise<number> {
  const cutoff = new Date();
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 1);
  const { count } = await prisma.agentUsageRecord.deleteMany({
    where: { occurredAt: { lt: cutoff } },
  });
  return count;
}
