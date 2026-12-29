import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import { requirePrincipal } from './auth/middleware.js';
import { authSessionRoutes } from './auth/session-routes.js';
import type { AppEnv } from './auth/contracts.js';
import { config } from './config.js';
import { allowCorsOrigin } from './cors.js';
import { conversationRoutes } from './conversations/routes.js';
import { modelRoutes } from './llm/routes.js';
import { aiUsageRoutes } from './ai-usage/routes.js';
import { prisma } from './db/prisma.js';
import { messageRoutes } from './messages/routes.js';
import { toolApprovalRoutes } from './messages/approval-routes.js';
import { runtimeConfigRoutes } from './runtime-config/runtime-config-routes.js';
import { agentProfileAdminRoutes } from './runtime-config/agent-profile-routes.js';
import { agentProfileListRoutes } from './runtime-config/agent-profile-list-routes.js';
import { runtimeAdminRoutes } from './runtime-config/runtime-admin-routes.js';
import { mountUi } from './ui.js';
import { delegationRoutes } from './delegations/routes.js';
import { turnRoutes } from './turns/routes.js';
import { scheduledTaskRoutes } from './scheduled-tasks/routes.js';
import { voiceRoutes } from './voice/routes.js';
import { preferenceRoutes } from './preferences/routes.js';
import { imageRoutes } from './images/routes.js';
import { fileRoutes } from './files/routes.js';
import { mcpConnectionRoutes, mcpOAuthCallbackRoutes } from './mcp-oauth/routes.js';

type DependencyStatus = 'up' | 'down';

const HEALTH_TIMEOUT_MS = 3000;

/** Comprueba la disponibilidad de PostgreSQL, compartido por Runtime y el módulo Memory. */
async function pingMemory(): Promise<DependencyStatus> {
  try {
    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), HEALTH_TIMEOUT_MS)),
    ]);
    return 'up';
  } catch {
    return 'down';
  }
}

/**
 * Construye la aplicación HTTP con CORS, health, rutas autenticadas `/v1`, administración y UI.
 * @returns Aplicación Hono lista para servir.
 */
export function createApp(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use(
    '*',
    cors({
      origin: (origin) =>
        origin ? allowCorsOrigin(origin, config.corsOrigins, config.corsAppDomain) : undefined,
      allowHeaders: [
        'Authorization',
        'Content-Type',
        'x-vercel-ai-ui-message-stream',
        'X-MCP-Auth',
        'Last-Event-ID',
        'X-Voice-Trace-Id',
        'X-Voice-Call-Id',
        'X-Turn-Id',
      ],
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      credentials: true,
    }),
  );

  app.onError((err, c) => {
    if (err instanceof HTTPException) {
      const status = err.status as 400 | 401 | 403 | 404 | 409 | 429 | 502 | 500 | 503;
      return c.json({ error: err.message }, status);
    }
    console.error(err);
    return c.json({ error: 'Internal Server Error' }, 500);
  });

  /** Probe del proceso y de PostgreSQL, dependencia compartida de Runtime y Memory. */
  app.get('/health', async (c) => {
    const memory = await pingMemory();
    return c.json(
      {
        status: memory === 'up' ? 'ok' : 'degraded',
        memory,
        checkedAt: new Date().toISOString(),
      },
      memory === 'up' ? 200 : 503,
    );
  });

  app.route('/oauth', mcpOAuthCallbackRoutes);
  app.route('/auth', authSessionRoutes);

  app.route('/admin/runtime-config', runtimeConfigRoutes);
  app.route('/admin/runtime-admins', runtimeAdminRoutes);
  app.route('/admin/agent-profiles', agentProfileAdminRoutes);

  const v1 = new Hono<AppEnv>();
  v1.use('*', requirePrincipal);
  v1.route('/conversations/:id/voice', voiceRoutes);
  v1.route('/conversations/:id/messages', messageRoutes);
  v1.route('/conversations/:id/messages', toolApprovalRoutes);
  v1.route('/conversations', conversationRoutes);
  v1.route('/models', modelRoutes);
  v1.route('/ai-usage', aiUsageRoutes);
  v1.route('/agent-profiles', agentProfileListRoutes);
  v1.route('/delegations', delegationRoutes);
  v1.route('/turns', turnRoutes);
  v1.route('/scheduled-tasks', scheduledTaskRoutes);
  v1.route('/preferences', preferenceRoutes);
  v1.route('/images', imageRoutes);
  v1.route('/files', fileRoutes);
  v1.route('/mcp-connections', mcpConnectionRoutes);
  app.route('/v1', v1);

  mountUi(app);

  return app;
}
