import type { AgentProfile, AgentProfileScope } from './contracts.js';
import { ANONYMOUS_TOKEN_PREFIX } from '../auth/constants.js';
import { prisma } from '../db/prisma.js';

/** Resolve scope from middleware-validated identity, never from request data. */
export async function resolveAgentProfileScope(accessToken: string, userId: string): Promise<AgentProfileScope> {
  if (!accessToken || accessToken.startsWith(ANONYMOUS_TOKEN_PREFIX)) return 'user-anon';
  const admin = await prisma.runtimeAdmin.findUnique({ where: { userId }, select: { userId: true } });
  return admin ? 'admin' : 'user-auth';
}

/** Profiles predating allowedScopes remain available to preserve existing behavior. */
export function canSelectAgentProfile(profile: AgentProfile, scope: AgentProfileScope): boolean {
  return !profile.config.allowedScopes || profile.config.allowedScopes.includes(scope);
}

export async function canPrincipalSelectAgentProfile(profile: AgentProfile, accessToken: string, userId: string): Promise<boolean> {
  return canSelectAgentProfile(profile, await resolveAgentProfileScope(accessToken, userId));
}

export function selectDefaultAgentProfile(
  profiles: AgentProfile[],
  defaultId: string,
  scope: AgentProfileScope,
): AgentProfile | null {
  const selectable = profiles.filter((profile) => canSelectAgentProfile(profile, scope));
  return selectable.find((profile) => profile.id === defaultId) ?? selectable[0] ?? null;
}
