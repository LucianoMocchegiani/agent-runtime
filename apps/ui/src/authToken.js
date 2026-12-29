import client from './client.js';

export function normalizeBearerToken(value) {
  const input = String(value ?? '').trim();
  const token = /^Bearer(?:\s+|$)/i.test(input) ? input.replace(/^Bearer\s*/i, '').trim() : input;
  if (!token) throw new Error('Pegá un Bearer token para continuar.');
  if (/\s/.test(token)) throw new Error('El token no puede contener espacios ni saltos de línea.');
  return token;
}

async function requestSession(request) {
  try {
    return await request();
  } catch (error) {
    if (error instanceof TypeError) {
      throw new Error('No se pudo conectar con Agent Runtime para actualizar la sesión.');
    }
    throw error;
  }
}

export async function getAuthSession() {
  return requestSession(() => client.authSession.get());
}

export async function setStoredBearerToken(value, refreshValue = '') {
  const token = normalizeBearerToken(value);
  const refreshToken = String(refreshValue ?? '').trim();
  if (/\s/.test(refreshToken)) throw new Error('El refresh token no puede contener espacios ni saltos de línea.');
  return requestSession(() => client.authSession.set(token, refreshToken || undefined));
}

export async function clearStoredBearerToken() {
  return requestSession(() => client.authSession.clear());
}

/** Lee `#access_token=…&refresh_token=…` (vínculo desde otra app). */
export function parseSessionFragment(hash) {
  const params = new URLSearchParams(String(hash ?? '').replace(/^#/, ''));
  const token = params.get('access_token')?.trim();
  const refreshToken = params.get('refresh_token')?.trim();
  if (!token || !refreshToken) return null;
  return { token, refreshToken };
}

/** Guarda la sesión del fragmento, limpia la URL y devuelve si la adoptó. */
export async function adoptSessionFragment(hash = window.location.hash) {
  const parsed = parseSessionFragment(hash);
  if (!parsed) return false;
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
  await setStoredBearerToken(parsed.token, parsed.refreshToken);
  return true;
}
