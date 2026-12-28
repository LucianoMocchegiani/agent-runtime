/** Punto de entrada público del SDK de agent-runtime. */
export { createClient, consumeUiMessageStream, ClientError, isAbortError } from './core.js';
export type { AuthSession } from './core.js';
export type { McpOAuthConnection } from './mcp-connections.js';
export type {
  AdminAgentProfile,
  AdminProfileList,
  AdminRuntimeConfig,
  RuntimeAdmin,
  RuntimeAdminList,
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
  ClientError as ClientErrorType,
} from './core.js';
