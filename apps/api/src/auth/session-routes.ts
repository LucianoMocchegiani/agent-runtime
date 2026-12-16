import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { HTTPException } from 'hono/http-exception';
import { AuthServiceError, resolveSessionPrincipal } from './service.js';
import { ACCESS_COOKIE_NAME, REFRESH_COOKIE_NAME } from './constants.js';
import { config } from '../config.js';
import { isTrustedBrowserRequest } from './csrf.js';

export { ACCESS_COOKIE_NAME, REFRESH_COOKIE_NAME } from './constants.js';
const COOKIE_PATH = '/';

type SessionBody = { token?: unknown; refreshToken?: unknown };
type SessionTokens = { accessToken: string; refreshToken: string };

function cookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'Lax' as const,
    path: COOKIE_PATH,
  };
}

function setSessionCookies(c: Parameters<typeof setCookie>[0], tokens: SessionTokens) {
  setCookie(c, ACCESS_COOKIE_NAME, tokens.accessToken, cookieOptions());
  setCookie(c, REFRESH_COOKIE_NAME, tokens.refreshToken, cookieOptions());
}

function clearSessionCookies(c: Parameters<typeof deleteCookie>[0]) {
  deleteCookie(c, ACCESS_COOKIE_NAME, cookieOptions());
  deleteCookie(c, REFRESH_COOKIE_NAME, cookieOptions());
}

function raiseAuthError(error: unknown): never {
  if (error instanceof AuthServiceError) {
    throw new HTTPException(error.status, { message: error.message });
  }
  throw error;
}

/** Endpoints de sesión del navegador: guardan los tokens en cookies HttpOnly, nunca en Web Storage. */
export const authSessionRoutes = new Hono();
authSessionRoutes.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  if (!isTrustedBrowserRequest(c.req.raw)) {
    return c.json({ error: 'Untrusted origin for session request' }, 403);
  }
  await next();
});

authSessionRoutes.get('/session', async (c) => {
  const accessToken = getCookie(c, ACCESS_COOKIE_NAME) ?? null;
  const refreshToken = getCookie(c, REFRESH_COOKIE_NAME) ?? null;
  if (!accessToken && !refreshToken) return c.json({ authenticated: false });

  try {
    await resolveSessionPrincipal(accessToken, refreshToken, (tokens) => setSessionCookies(c, tokens));
    return c.json({ authenticated: true });
  } catch (error) {
    if (error instanceof AuthServiceError && error.status === 401) {
      clearSessionCookies(c);
      return c.json({ authenticated: false });
    }
    return raiseAuthError(error);
  }
});

authSessionRoutes.post('/session', async (c) => {
  let body: SessionBody;
  try {
    body = await c.req.json<SessionBody>();
  } catch {
    throw new HTTPException(400, { message: 'Request body must be valid JSON' });
  }

  const token = typeof body.token === 'string' ? body.token.trim() : '';
  const refreshToken = typeof body.refreshToken === 'string' ? body.refreshToken.trim() : '';
  if (!token || /\s/.test(token) || token.startsWith('anon:')) {
    throw new HTTPException(400, { message: 'A valid opaque Bearer token is required' });
  }
  if (body.refreshToken !== undefined && (!refreshToken || /\s/.test(refreshToken))) {
    throw new HTTPException(400, { message: 'A valid refresh token is required' });
  }
  if (refreshToken && !config.authRefreshUrl) {
    throw new HTTPException(400, { message: 'Configure an auth refresh URL before saving a refresh token' });
  }
  if (!config.authIntrospectUrl) {
    throw new HTTPException(401, { message: 'Bearer authentication is not configured' });
  }

  let sessionTokens: SessionTokens = { accessToken: token, refreshToken };
  try {
    const session = await resolveSessionPrincipal(token, refreshToken || null, (tokens) => setSessionCookies(c, tokens));
    if (session.refreshedTokens) sessionTokens = session.refreshedTokens;
  } catch (error) {
    return raiseAuthError(error);
  }

  setCookie(c, ACCESS_COOKIE_NAME, sessionTokens.accessToken, cookieOptions());
  if (sessionTokens.refreshToken) setCookie(c, REFRESH_COOKIE_NAME, sessionTokens.refreshToken, cookieOptions());
  else deleteCookie(c, REFRESH_COOKIE_NAME, cookieOptions());
  return c.json({ authenticated: true });
});

authSessionRoutes.delete('/session', (c) => {
  clearSessionCookies(c);
  return c.json({ authenticated: false });
});
