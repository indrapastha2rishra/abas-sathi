import test from 'node:test';
import assert from 'node:assert/strict';
import { authRequest, BackendRequestError, retryableRequest } from './authClient';

test('retryableRequest retries transient NETWORK_ERROR (Failed to fetch) and resolves once recovered', async () => {
  let attempts = 0;
  const result = await retryableRequest(
    async () => {
      attempts += 1;
      if (attempts < 3) {
        throw new BackendRequestError('Failed to fetch', undefined, true, 'NETWORK_ERROR');
      }
      return { status: 'success', data: [{ Permission_ID: 'PERM-1' }] };
    },
    { maxRetries: 2, baseDelayMs: 5 }
  );
  assert.equal(attempts, 3);
  assert.equal(result.status, 'success');
  assert.equal(result.data.length, 1);
});

test('retryableRequest does not retry non-retryable errors such as AUTH_ERROR', async () => {
  let attempts = 0;
  await assert.rejects(
    retryableRequest(
      async () => {
        attempts += 1;
        throw new BackendRequestError('Unauthorized', 401, false, 'AUTH_ERROR');
      },
      { maxRetries: 2, baseDelayMs: 5 }
    ),
    /Unauthorized/
  );
  assert.equal(attempts, 1);
});

test('retryableRequest stops immediately when cancelled', async () => {
  let attempts = 0;
  let cancelled = false;
  await assert.rejects(
    retryableRequest(
      async () => {
        attempts += 1;
        cancelled = true;
        throw new BackendRequestError('Failed to fetch', undefined, true, 'NETWORK_ERROR');
      },
      { maxRetries: 2, baseDelayMs: 5, isCancelled: () => cancelled }
    ),
    /Failed to fetch/
  );
  assert.equal(attempts, 1);
});

test('authRequest converts TypeError: Failed to fetch into retryable BackendRequestError and recovers via retryableRequest', async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = (globalThis as any).window;
  let fetchCalls = 0;
  (globalThis as any).window = {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
  };
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    if (fetchCalls === 1) {
      throw new TypeError('Failed to fetch');
    }
    return new Response(JSON.stringify({ status: 'success', data: [{ Role: 'Admin' }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const res = await retryableRequest(
      () =>
        authRequest(
          { action: 'getModuleData', module: 'rolePermissions', token: 'tok' },
          { timeoutMs: 2000, url: 'https://example.invalid/exec' }
        ),
      { maxRetries: 2, baseDelayMs: 5 }
    );
    assert.equal(fetchCalls, 2);
    assert.equal(res.status, 'success');
    assert.equal(res.data[0].Role, 'Admin');
  } finally {
    globalThis.fetch = originalFetch;
    (globalThis as any).window = originalWindow;
  }
});
