import type { Principal } from '../../auth/contracts.js';
import type { ImageConfig } from '../../runtime-config/contracts.js';

/** Dependencias e identidad compartidas por los constructores de herramientas del agente. */
export type AgentToolContext = {
  principal: Principal;
  conversationId: string;
  accessToken: string;
  mcpTokens?: Record<string, string>;
  delegationEnabled: boolean;
  confirmUserOnlyTools: boolean;
  imageGeneration: boolean;
  imageConfig: ImageConfig;
  /** Archivos adjuntos del turno (bytes en memoria, no persistidos). */
  files?: Array<{ name: string; mediaType: string; data: Uint8Array }>;
};
