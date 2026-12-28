import { type Tool } from 'ai';
import { HTTPException } from 'hono/http-exception';
import type { Principal } from '../../auth/contracts.js';
import type { McpConfig } from '../../config.js';
import { McpRegistry } from '../../mcp/registry.js';
import { getMcpOAuthAccessToken } from '../../mcp-oauth/service.js';
import { AgentToolNameConflictError, buildAgentTools } from '../tools/index.js';
import type { AgentToolContext } from '../tools/context.js';

const failMessage = 'El asistente no está disponible.';

/** Conecta los servidores MCP y reúne las herramientas disponibles para un turno. */
export async function prepareAgentTurnTools(params: {
  mcpConfig: McpConfig;
  accessToken: string;
  mcpTokens?: Record<string, string>;
  principal: Principal;
  conversationId: string;
  delegationEnabled: boolean;
  confirmUserOnlyTools: boolean;
  imageGeneration: boolean;
  imageConfig: AgentToolContext['imageConfig'];
  files?: AgentToolContext['files'];
  signal?: AbortSignal;
}): Promise<{ registry: McpRegistry; tools: Record<string, Tool> }> {
  const {
    mcpConfig,
    accessToken,
    mcpTokens,
    principal,
    conversationId,
    delegationEnabled,
    confirmUserOnlyTools,
    imageGeneration,
    imageConfig,
    files,
    signal,
  } = params;

  const effectiveMcpTokens = { ...mcpTokens };
  for (const [name, mcp] of Object.entries(mcpConfig)) {
    if (!mcp.oauth) continue;
    const oauthToken = await getMcpOAuthAccessToken(principal.userId, name, mcpConfig);
    if (oauthToken) effectiveMcpTokens[name] = oauthToken;
  }

  let registry: McpRegistry;
  try {
    registry = new McpRegistry(mcpConfig);
    await registry.connect(accessToken, effectiveMcpTokens, signal);
  } catch (error) {
    if (signal?.aborted) signal.throwIfAborted();
    console.error(error);
    throw new HTTPException(502, { message: failMessage });
  }

  try {
    const mcpTools = await registry.getAllTools(signal) as Record<string, Tool>;
    const tools = buildAgentTools(mcpTools, {
      principal,
      conversationId,
      accessToken,
      mcpTokens: effectiveMcpTokens,
      delegationEnabled,
      confirmUserOnlyTools,
      imageGeneration,
      imageConfig,
      files,
    }, registry.userOnlyToolNames());
    return { registry, tools };
  } catch (error) {
    await registry.close().catch(() => undefined);
    if (signal?.aborted) signal.throwIfAborted();
    if (!(error instanceof AgentToolNameConflictError)) {
      console.error(error);
    }
    throw new HTTPException(502, { message: failMessage });
  }
}
