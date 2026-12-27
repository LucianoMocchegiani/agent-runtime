import assert from 'node:assert/strict';
import test from 'node:test';
import { APICallError, RetryError } from 'ai';
import { describeLlmError, identifiedFacingLlmError } from './errors.js';

function apiError(statusCode: number, message: string) {
  return new APICallError({
    message,
    url: 'https://example.test',
    requestBodyValues: {},
    statusCode,
    responseBody: JSON.stringify({ error: { message, code: statusCode } }),
  });
}

test('clasifica el error real aunque el AI SDK lo envuelva en AI_RetryError', () => {
  const api = apiError(429, 'Provider returned error');
  const retry = new RetryError({
    message: 'Failed after 3 attempts. Last error: Provider returned error',
    reason: 'maxRetriesExceeded',
    errors: [api, api, api],
  });

  assert.equal(identifiedFacingLlmError({ error: retry }, 'OpenRouter'), 'OpenRouter está saturado. Esperá un momento y reintentá.');
  assert.equal(identifiedFacingLlmError(api, 'OpenRouter'), 'OpenRouter está saturado. Esperá un momento y reintentá.');
  // El log conserva el status real que el RetryError escondía.
  assert.equal(describeLlmError({ error: retry }).statusCode, 429);
  assert.equal(describeLlmError({ error: retry }).innerName, 'AI_APICallError');
});
