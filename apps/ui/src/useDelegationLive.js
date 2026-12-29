import { useEffect, useState } from 'react';
import client from './client.js';

const TERMINAL_STATUSES = new Set(['completed', 'failed', 'interrupted']);

// shortcut: si el SSE se corta no reconecta; al cambiar status a terminal el historial se recarga igual, reconectar si se nota
/** Sigue por SSE el avance en vivo de la delegación activa de esta conversación. */
export default function useDelegationLive(delegationId, enabled) {
  const [progress, setProgress] = useState(null);

  useEffect(() => {
    if (!delegationId || !enabled) { setProgress(null); return; }
    const controller = new AbortController();
    let active = true;

    (async () => {
      let cursor = '0';
      try {
        await client.delegations.events(delegationId, {
          after: cursor,
          signal: controller.signal,
          onEvent: event => {
            if (!active) return;
            if (event.id) cursor = event.id;
            if (TERMINAL_STATUSES.has(event.type)) { setProgress(null); return; }
            if (event.type !== 'progress') return;
            const data = event.data;
            if (!data || typeof data !== 'object') return;
            setProgress({ text: typeof data.text === 'string' ? data.text : '', tool: typeof data.tool === 'string' ? data.tool : null });
          },
        });
      } catch (error) {
        if (active && error.name !== 'AbortError') setProgress(null);
      }
    })();

    return () => { active = false; controller.abort(); };
  }, [delegationId, enabled]);

  return progress;
}
