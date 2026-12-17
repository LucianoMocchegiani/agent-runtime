import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { getCookie, setCookie } from 'hono/cookie';
import { randomUUID } from 'node:crypto';
import type { AppEnv } from './contracts.js';
import { AuthServiceError, resolveSessionPrincipal } from './service.js';
import { ANONYMOUS_TOKEN_PREFIX, ACCESS_COOKIE_NAME, REFRESH_COOKIE_NAME } from './constants.js';
import { config } from '../config.js';
import { isTrustedBrowserRequest } from './csrf.js';

function readBearer(header: string | undefined): string | null {
  if (!header) {
    return null;
  }
  const match = /^Bearer\s+(\S+)/i.exec(header.trim());
  return match?.[1] ?? null;
}

/**
 * Middleware que asocia a la petición un principal identificado o una sesión anónima.
 * @remarks No mantiene estado: el cliente conserva el UUID como `anon:<uuid>`; sin Bearer se crea una sesión nueva.
 */
function isAnonToken(value: string): boolean {
  return value.startsWith(ANONYMOUS_TOKEN_PREFIX);
}

function stripAnonPrefix(value: string): string {
  return value.slice(ANONYMOUS_TOKEN_PREFIX.length);
}

function setSessionCookies(c: Parameters<typeof setCookie>[0], tokens: { accessToken: string; refreshToken: string }): void {
  const options = { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'Lax' as const, path: '/' };
  setCookie(c, ACCESS_COOKIE_NAME, tokens.accessToken, options);
  setCookie(c, REFRESH_COOKIE_NAME, tokens.refreshToken, options);
}

function parseMcpAuth(header: string | undefined): Record<string, string> | null {
  if (!header) {
    return null;
  }
  try {
    const parsed = JSON.parse(header) as Record<string, string>;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** Valida la identidad y carga principal, token y credenciales MCP en el contexto Hono. */
export const requirePrincipal = createMiddleware<AppEnv>(async (c, next) => {
  if (c.req.method === 'OPTIONS') {
    await next();
    return;
  }
  const bearer = readBearer(c.req.header('Authorization'));
  const cookieToken = getCookie(c, ACCESS_COOKIE_NAME) ?? null;
  const refreshCookie = getCookie(c, REFRESH_COOKIE_NAME) ?? null;
  // La cookie de sesión reemplaza el UUID anónimo; los Bearers explícitos conservan precedencia.
  const usesCookieToken = (!bearer || isAnonToken(bearer)) && (cookieToken !== null || refreshCookie !== null);
  const token = usesCookieToken ? cookieToken : bearer ?? cookieToken;
  if (usesCookieToken && !isTrustedBrowserRequest(c.req.raw)) {
    throw new HTTPException(403, { message: 'Untrusted origin for cookie-authenticated request' });
  }

  if (token && isAnonToken(token)) {
    const sessionId = stripAnonPrefix(token);
    const principal = {
      userId: sessionId,
      aiQuotaScopeId: sessionId,
      aiQuotaTokenLimit: null,
      aiQuotaPeriod: null,
      email: null,
      name: null,
    };
    c.set('principal', principal);
    c.set('accessToken', token);
    c.set('mcpAuth', parseMcpAuth(c.req.header('X-MCP-Auth')));
    await next();
    return;
  }

  // Sin introspección no se puede validar una identidad vinculada a una cookie o Bearer opaco.
  if (!config.authIntrospectUrl && (token || usesCookieToken)) {
    throw new HTTPException(401, { message: 'Bearer authentication is not configured' });
  }

  if (!config.authIntrospectUrl || (!token && !refreshCookie)) {
    const sessionId = randomUUID();
    c.set('principal', { userId: sessionId, aiQuotaScopeId: sessionId, aiQuotaTokenLimit: null, aiQuotaPeriod: null, email: null, name: null });
    c.set('accessToken', '');
    c.set('mcpAuth', parseMcpAuth(c.req.header('X-MCP-Auth')));
    await next();
    return;
  }

  try {
    const session = await resolveSessionPrincipal(token, usesCookieToken ? refreshCookie : null, (tokens) => setSessionCookies(c, tokens));
    c.set('principal', session.principal);
    c.set('accessToken', session.accessToken);
  } catch (error) {
    if (error instanceof AuthServiceError) throw new HTTPException(error.status, { message: error.message });
    throw error;
  }
  c.set('mcpAuth', parseMcpAuth(c.req.header('X-MCP-Auth')));
  await next();
});