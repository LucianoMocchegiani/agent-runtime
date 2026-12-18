import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import { config } from '../config.js';
import { requirePrincipal } from './middleware.js';
import type { AppEnv } from './contracts.js';

type ResponseBody = {
  principal: { userId: string; aiQuotaScopeId: string; aiQuotaTokenLimit: number | null; aiQuotaPeriod: 'daily' | 'weekly' | 'monthly' | null; email: string | null; name: string | null };
  accessToken: string;
};

const app = new Hono<AppEnv>();
app.use('/protected', requirePrincipal);
app.get('/protected', (c) =>
  c.json({ principal: c.get('principal'), accessToken: c.get('accessToken') }),
);

test('without introspection, opaque Bearer requests are rejected', async () => {
  const previousUrl = config.authIntrospectUrl;
  config.authIntrospectUrl = null;
  try {
    const response = await app.request('/protected', {
      headers: { Authorization: 'Bearer opaque-host-token' },
    });

    assert.equal(response.status, 401);
    assert.equal(await response.text(), 'Bearer authentication is not configured');
  } finally {
    config.authIntrospectUrl = previousUrl;
  }
});

test('without introspection, requests without Bearer remain public', async () => {
  const previousUrl = config.authIntrospectUrl;
  config.authIntrospectUrl = null;
  try {
    const response = await app.request('/protected');
    const body = (await response.json()) as ResponseBody;

    assert.equal(response.status, 200);
    assert.match(body.principal.userId, /^[0-9a-f-]{36}$/i);
    assert.equal(body.principal.aiQuotaScopeId, 'ip:unknown');
    assert.equal(body.principal.aiQuotaTokenLimit, null);
    assert.equal(body.principal.aiQuotaPeriod, null);
    assert.equal(body.principal.email, null);
    assert.equal(body.principal.name, null);
    assert.equal(body.accessToken, '');
  } finally {
    config.authIntrospectUrl = previousUrl;
  }
});

test('anonymous UUID Bearer stays stable in public mode', async () => {
  const previousUrl = config.authIntrospectUrl;
  config.authIntrospectUrl = null;
  try {
    const response = await app.request('/protected', {
      headers: { Authorization: 'Bearer anon:stable-session-id' },
    });
    const body = (await response.json()) as ResponseBody;

    assert.equal(response.status, 200);
    assert.equal(body.principal.userId, 'stable-session-id');
  } finally {
    config.authIntrospectUrl = previousUrl;
  }
});

test('anonymous quota scope uses the last X-Forwarded-For entry and applies the configured limit', async () => {
  const previousUrl = config.authIntrospectUrl;
  const previousQuota = config.anonQuota;
  config.authIntrospectUrl = null;
  config.anonQuota = { tokenLimit: 5000, period: 'daily' };
  try {
    const response = await app.request('/protected', {
      headers: {
        Authorization: 'Bearer anon:session-a',
        'X-Forwarded-For': '203.0.113.9, 198.51.100.7',
      },
    });
    const body = (await response.json()) as ResponseBody;

    assert.equal(response.status, 200);
    assert.equal(body.principal.userId, 'session-a');
    assert.equal(body.principal.aiQuotaScopeId, 'ip:198.51.100.7');
    assert.equal(body.principal.aiQuotaTokenLimit, 5000);
    assert.equal(body.principal.aiQuotaPeriod, 'daily');

    const otherSession = await app.request('/protected', {
      headers: { Authorization: 'Bearer anon:session-b', 'X-Forwarded-For': '198.51.100.7' },
    });
    const otherBody = (await otherSession.json()) as ResponseBody;
    assert.equal(otherBody.principal.aiQuotaScopeId, 'ip:198.51.100.7');
    assert.notEqual(otherBody.principal.userId, body.principal.userId);
  } finally {
    config.authIntrospectUrl = previousUrl;
    config.anonQuota = previousQuota;
  }
});

test('anonymous quota scope groups IPv6 addresses by /64 prefix', async () => {
  const previousUrl = config.authIntrospectUrl;
  config.authIntrospectUrl = null;
  try {
    const response = await app.request('/protected', {
      headers: { Authorization: 'Bearer anon:session-v6', 'X-Forwarded-For': '2001:db8:1:2:aaaa::1' },
    });
    const body = (await response.json()) as ResponseBody;
    assert.equal(body.principal.aiQuotaScopeId, 'ip:2001:db8:1:2');
  } finally {
    config.authIntrospectUrl = previousUrl;
  }
});
