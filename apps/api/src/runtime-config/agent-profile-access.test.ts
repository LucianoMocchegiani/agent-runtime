import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { AgentProfile } from './contracts.js';
import { prisma } from '../db/prisma.js';
import { canSelectAgentProfile, resolveAgentProfileScope, selectDefaultAgentProfile } from './agent-profile-access.js';

const originalFindUnique = prisma.runtimeAdmin.findUnique;
let admin = false;
prisma.runtimeAdmin.findUnique = (async () => admin ? { userId: 'user-1' } : null) as unknown as typeof originalFindUnique;
after(() => { prisma.runtimeAdmin.findUnique = originalFindUnique; });

const profile = (id: string, allowedScopes?: AgentProfile['config']['allowedScopes']) => ({
  id,
  config: { ...(allowedScopes ? { allowedScopes } : {}) },
}) as AgentProfile;

test('resolves anonymous, authenticated and registered admin scopes from trusted identity', async () => {
  assert.equal(await resolveAgentProfileScope('', 'anon-1'), 'user-anon');
  assert.equal(await resolveAgentProfileScope('anon:anon-1', 'anon-1'), 'user-anon');
  admin = false;
  assert.equal(await resolveAgentProfileScope('validated-token', 'user-1'), 'user-auth');
  admin = true;
  assert.equal(await resolveAgentProfileScope('validated-token', 'user-1'), 'admin');
});

test('filters scopes, preserves access to legacy profiles, and selects an allowed default or fallback', () => {
  const profiles = [profile('admin', ['admin']), profile('all', ['admin', 'user-auth', 'user-anon']), profile('legacy')];
  assert.equal(canSelectAgentProfile(profiles[0], 'user-auth'), false);
  assert.equal(canSelectAgentProfile(profiles[2], 'user-anon'), true);
  assert.equal(selectDefaultAgentProfile(profiles, 'admin', 'user-auth')?.id, 'all');
  assert.equal(selectDefaultAgentProfile([profiles[0]], 'admin', 'user-anon'), null);
});
