import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { getCookie, setCookie } from 'hono/cookie';
import { getConnInfo } from '@hono/node-server/conninfo';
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

/** Agrupa IPv6 por /64: el visitante puede rotar direcciones sueltas del mismo prefijo. */
function normalizeIp(address: string): string {
  const ip = address.trim().replace(/^::ffff:/i, '').toLowerCase();
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('::');
  const headParts = head ? head.split(':') : [];
  const tailParts = tail ? tail.split(':') : [];
  const groups = ip.includes('::')
    ? [...headParts, ...Array<string>(Math.max(0, 8 - headParts.length - tailParts.length)).fill('0'), ...tailParts]
    : headParts;
  return groups.slice(0, 4).join(':');
}

/**
 * IP del visitante: la última entrada de X-Forwarded-For (la agrega Traefik; la primera la elige el cliente).
 */
function clientIp(c: Parameters<typeof getCookie>[0]): string {
  const forwarded = c.req.header('x-forwarded-for');
  const last = forwarded?.split(',').map((part) => part.trim()).filter(Boolean).pop();
  if (last) return normalizeIp(last);
  try {
    const address = getConnInfo(c).remote.address;
    if (address) return normalizeIp(address);
  } catch {
    // Sin socket (por ejemplo app.request en tests).
  }
  return 'unknown';
}

/** Principal anónimo: aísla conversaciones por sesión y comparte la cuota de IA por IP. */
function anonymousPrincipal(c: Parameters<typeof getCookie>[0], sessionId: string) {
  const { tokenLimit, period } = config.anonQuota;
  return {
    userId: sessionId,
    aiQuotaScopeId: `ip:${clientIp(c)}`,
    aiQuotaTokenLimit: tokenLimit,
    aiQuotaPeriod: tokenLimit === null ? null : period,
    email: null,
    name: null,
  };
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
    c.set('principal', anonymousPrincipal(c, stripAnonPrefix(token)));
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
    c.set('principal', anonymousPrincipal(c, randomUUID()));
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