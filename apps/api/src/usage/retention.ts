import { deleteExpiredAgentUsage } from './persistence.js';

const RETENTION_INTERVAL_MS = 24 * 60 * 60 * 1000;

export function startAgentUsageRetention(): void {
  const prune = async () => {
    try {
      const deleted = await deleteExpiredAgentUsage();
      if (deleted) console.info(`[agent-usage-retention] deleted=${deleted}`);
    } catch (error) {
      console.error('[agent-usage-retention-failed]', error instanceof Error ? error.name : 'unknown');
    }
  };
  void prune();
  const timer = setInterval(() => void prune(), RETENTION_INTERVAL_MS);
  timer.unref?.();
}
