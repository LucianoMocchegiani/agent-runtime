import { createAdminApi } from './admin.js';
import { createAuthSessionApi } from './auth-session.js';
import { createCatalogApi } from './catalog.js';
import { createConversationsApi } from './conversations.js';
import { createDelegationsApi } from './delegations.js';
import { createMessagesApi } from './messages.js';
import { createMcpConnectionsApi } from './mcp-connections.js';
import { createPreferencesApi } from './preferences.js';
import { createImagesApi } from './images.js';
import { createFilesApi } from './files.js';
import { createScheduledTasksApi } from './scheduled-tasks.js';
import { createTurnsApi } from './turns.js';
import { createVoiceApi } from './voice.js';
import type { ClientConfig } from './types.js';

export { ClientError } from './client-error.js';
export type { AuthSession } from './auth-session.js';
export type { McpOAuthConnection } from './mcp-connections.js';
export { isAbortError } from './abort.js';
export { consumeUiMessageStream } from './stream.js';
export type { AdminAgentProfile, AdminProfileList, AdminRuntimeConfig, RuntimeAdmin, RuntimeAdminList } from './admin.js';
export type {
  AgentProfileInfo,
  ClientConfig,
  Conversation,
  CursorPage,
  CursorPageOptions,
  Delegation,
  DelegationEvent,
  DelegationStatus,
  ScheduledTask,
  ScheduledTaskInput,
  ScheduledTaskRun,
  GeneratedImage,
  GeneratedFile,
  Message,
  MessageCursor,
  MessageListOptions,
  MessagePage,
  ModelInfo,
  ModelList,
  SavePreferenceOptions,
  SendOptions,
  StreamHandlers,
  UserPreference,
} from './types.js';

/**
 * Crea el cliente tipado de agent-runtime, agrupado por recurso de la API.
 * Las credenciales configuradas se consultan en cada solicitud.
 *
 * @param config URL base y callbacks de credenciales.
 * @returns Operaciones HTTP de conversaciones, mensajes, modelos, voz, preferencias, delegaciones y tareas programadas.
 */
export function createClient(config: ClientConfig) {
  const catalog = createCatalogApi(config);
  return {
    admin: createAdminApi(config),
    authSession: createAuthSessionApi(config),
    conversations: createConversationsApi(config),
    preferences: createPreferencesApi(config),
    images: createImagesApi(config),
    files: createFilesApi(config),
    ...catalog,
    delegations: createDelegationsApi(config),
    scheduledTasks: createScheduledTasksApi(config),
    turns: createTurnsApi(config),
    voice: createVoiceApi(config),
    messages: createMessagesApi(config),
    mcpConnections: createMcpConnectionsApi(config),
  };
}
