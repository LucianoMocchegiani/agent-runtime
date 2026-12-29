import type { Tool } from 'ai';
import type { AgentToolContext } from './context.js';

/** Prefijo que el modelo escribe en lugar del base64: `@file:<nombre>`. */
const FILE_REF = /^@file:(.+)$/;

/**
 * Reemplaza las referencias `@file:<nombre>` de attachments[].content por el base64 del adjunto del turno.
 * El modelo no ve los bytes; copiarlos a mano corrompería el archivo.
 */
export function resolveFileReferences(input: unknown, files: AgentToolContext['files'] = []): unknown {
  if (typeof input !== 'object' || input === null) return input;
  const record = input as Record<string, unknown>;
  const attachments = record.attachments;
  if (!Array.isArray(attachments)) return input;
  const resolved = attachments.map((item) => {
    if (typeof item !== 'object' || item === null) return item;
    const entry = item as Record<string, unknown>;
    const match = typeof entry.content === 'string' ? FILE_REF.exec(entry.content) : null;
    if (!match) return item;
    const file = (files ?? []).find((candidate) => candidate.name === match[1]);
    if (!file) return item;
    return { ...entry, content: Buffer.from(file.data).toString('base64') };
  });
  return { ...record, attachments: resolved };
}

/** Envuelve la ejecución de una tool MCP para resolver `@file:` en sus argumentos. */
export function withFileReferences(tool: Tool, files: AgentToolContext['files'] = []): Tool {
  const candidate = tool as Tool & { execute?: (input: unknown) => unknown };
  if (!candidate.execute) return tool;
  const execute = candidate.execute.bind(tool);
  return { ...tool, execute: async (input: unknown) => execute(resolveFileReferences(input, files)) } as Tool;
}
