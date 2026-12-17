export type AgentUsageQuery = { userIds: string[]; from: Date; to: Date };

export function parseAgentUsageQuery(value: unknown): AgentUsageQuery | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const timestamp = (value: unknown): Date | null => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return null;
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date : null;
  };
  if (!Array.isArray(body.userIds) || body.userIds.length < 1 || body.userIds.length > 1000
    || body.userIds.some((id) => typeof id !== 'string' || !id.trim() || id !== id.trim() || id.length > 255)) return null;

  const from = timestamp(body.from);
  const to = timestamp(body.to);
  if (!from || !to) return null;
  if (from >= to || to.getTime() - from.getTime() > 366 * 24 * 60 * 60 * 1000) return null;

  return { userIds: [...new Set(body.userIds as string[])], from, to };
}

export function normalizeTokenCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 2_147_483_647
    ? value
    : null;
}
