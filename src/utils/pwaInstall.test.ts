/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectIOSDevice,
  detectStandaloneMode,
  isSecurePwaContext,
} from './pwaInstall';
import { authRequest, BackendRequestError } from './authClient';

test('detectIOSDevice identifies iPhone, iPad, iPod, and touch-capable iPadOS while excluding Android/Windows', () => {
  assert.equal(detectIOSDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', 'iPhone', 5), true);
  assert.equal(detectIOSDevice('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)', 'iPad', 5), true);
  assert.equal(detectIOSDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5), true);
  assert.equal(detectIOSDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 0), false);
  assert.equal(detectIOSDevice('Mozilla/5.0 (Linux; Android 14; Pixel 8)', 'Linux armv8l', 5), false);
  assert.equal(detectIOSDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Win32', 0), false);
});

test('detectStandaloneMode detects standalone display mode and iOS navigator.standalone', () => {
  assert.equal(
    detectStandaloneMode({
      matchMedia: (q: string) => ({ matches: q.includes('standalone') }),
      navigator: {},
    } as unknown as Window),
    true
  );
  assert.equal(
    detectStandaloneMode({
      matchMedia: () => ({ matches: false }),
      navigator: { standalone: true },
    } as unknown as Window),
    true
  );
  assert.equal(
    detectStandaloneMode({
      matchMedia: () => ({ matches: false }),
      navigator: { standalone: false },
    } as unknown as Window),
    false
  );
});

test('isSecurePwaContext permits HTTPS and localhost/127.0.0.1 and flags plain HTTP hosts', () => {
  assert.equal(
    isSecurePwaContext({ isSecureContext: true, location: { protocol: 'https:', hostname: 'society.example.com' } } as unknown as Window),
    true
  );
  assert.equal(
    isSecurePwaContext({ isSecureContext: false, location: { protocol: 'http:', hostname: 'localhost' } } as unknown as Window),
    true
  );
  assert.equal(
    isSecurePwaContext({ isSecureContext: false, location: { protocol: 'http:', hostname: 'example.com' } } as unknown as Window),
    false
  );
});

test('authRequest fails closed immediately when navigator.onLine is false', async () => {
  const originalNavigator = globalThis.navigator;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { onLine: false },
  });
  try {
    await assert.rejects(
      () => authRequest({ action: 'submitPayment', token: 'tok' }),
      (err: unknown) =>
        err instanceof BackendRequestError &&
        err.code === 'OFFLINE' &&
        /offline/i.test(err.message)
    );
  } finally {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: originalNavigator,
    });
  }
});
