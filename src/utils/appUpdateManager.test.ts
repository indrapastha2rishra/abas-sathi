import test from 'node:test';
import assert from 'node:assert/strict';
import { compareSemver, formatVersionDisplay, isRemoteManifestNewer, type AppVersionManifest } from './appVersion.ts';
import { AppUpdateManager } from './appUpdateManager.ts';

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

function makeResponse(body: unknown, options: { status?: number; contentType?: string } = {}) {
  const status = options.status ?? 200;
  const contentType = options.contentType ?? 'application/json';
  const textBody = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name: string) => (name.toLowerCase() === 'content-type' ? contentType : null),
    },
    text: async () => textBody,
  } as unknown as Response;
}

const BASE_MANIFEST: AppVersionManifest = {
  appName: 'ABAS SATHI',
  version: '6.0.3',
  buildId: '6.0.3+202612090100',
  buildDate: '2026-12-09T01:00:00.000Z',
};

test('version comparison detects semver upgrades and same-semver build deployments', () => {
  assert.equal(compareSemver('6.0.4', '6.0.3'), 1);
  assert.equal(compareSemver('6.0.3', '6.0.3'), 0);
  assert.equal(compareSemver('6.0.2', '6.0.3'), -1);

  assert.equal(
    isRemoteManifestNewer(BASE_MANIFEST, {
      appName: 'ABAS SATHI',
      version: '6.0.4',
      buildId: '6.0.4+202612090200',
    }),
    true
  );

  assert.equal(
    isRemoteManifestNewer(BASE_MANIFEST, {
      appName: 'ABAS SATHI',
      version: '6.0.3',
      buildId: '6.0.3+202612090300',
    }),
    true
  );

  assert.equal(
    isRemoteManifestNewer(BASE_MANIFEST, {
      appName: 'ABAS SATHI',
      version: '6.0.3',
      buildId: '6.0.3+202612090100',
    }),
    false
  );

  assert.equal(formatVersionDisplay('6.0.3', '6.0.3+202612090100'), 'v6.0.3 (202612090100)');
});

test('Scenario 1: Mobile PWA detects waiting Service Worker update and activates cleanly', async () => {
  const localStore = createMemoryStorage();
  const sessionStore = createMemoryStorage();
  let swUpdated = false;
  let swUpdateCalls = 0;

  const manager = new AppUpdateManager({
    manifest: BASE_MANIFEST,
    storage: localStore,
    sessionStore,
    refreshGraceDelayMs: 0,
    fetchFn: (async () =>
      makeResponse({
        appName: 'ABAS SATHI',
        version: '6.0.4',
        buildId: '6.0.4+202612100900',
        buildDate: '2026-12-10T09:00:00.000Z',
      })) as typeof fetch,
  });

  const fakeReg = {
    waiting: null as unknown,
    update: async () => {
      fakeReg.waiting = { state: 'installed' };
    },
  };

  manager.setServiceWorkerControls({
    registration: fakeReg,
    updateServiceWorker: async (reloadPage?: boolean) => {
      swUpdateCalls += 1;
      assert.equal(reloadPage, true);
      swUpdated = true;
    },
  });

  const snap = await manager.checkForUpdates({ reason: 'startup' });
  assert.equal(swUpdateCalls, 1);
  assert.equal(swUpdated, true);
  assert.equal(snap.status, 'updating');
  assert.equal(snap.latestVersion, '6.0.4');
  assert.equal(snap.isBannerVisible, true);
});

test('Scenario 2: Desktop PWA / normal browser detects version.json update and reloads safely after verifying HTML', async () => {
  const localStore = createMemoryStorage();
  const sessionStore = createMemoryStorage();
  const fetchedUrls: string[] = [];
  let reloadCount = 0;

  const manager = new AppUpdateManager({
    manifest: BASE_MANIFEST,
    storage: localStore,
    sessionStore,
    refreshGraceDelayMs: 0,
    reloadFn: () => {
      reloadCount += 1;
    },
    fetchFn: (async (input: RequestInfo | URL) => {
      const url = String(input);
      fetchedUrls.push(url);
      if (url.includes('version.json')) {
        return makeResponse({
          appName: 'ABAS SATHI',
          version: '6.0.5',
          buildId: '6.0.5+202612110800',
          buildDate: '2026-12-11T08:00:00.000Z',
        });
      }
      return makeResponse('<!doctype html><html><body><div id="root"></div></body></html>', {
        contentType: 'text/html',
      });
    }) as typeof fetch,
  });

  const snap = await manager.checkForUpdates({ reason: 'visibility' });
  assert.equal(reloadCount, 1);
  assert.equal(snap.latestVersion, '6.0.5');
  assert.ok(fetchedUrls.some((u) => u.includes('version.json?t=')));
  assert.ok(fetchedUrls.some((u) => u.endsWith('index.html')));
});

test('Scenario 3: Cooldown throttling avoids repeated checks and safe-refresh defers during ongoing payment/form transaction', async () => {
  const localStore = createMemoryStorage();
  const sessionStore = createMemoryStorage();
  let now = 1_765_000_000_000;
  let fetchCount = 0;
  let reloadCount = 0;

  const manager = new AppUpdateManager({
    manifest: BASE_MANIFEST,
    storage: localStore,
    sessionStore,
    nowFn: () => now,
    autoCheckCooldownMs: 60_000,
    refreshGraceDelayMs: 0,
    reloadFn: () => {
      reloadCount += 1;
    },
    fetchFn: (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('version.json')) {
        fetchCount += 1;
        return makeResponse(BASE_MANIFEST);
      }
      return makeResponse('<div id="root"></div>', { contentType: 'text/html' });
    }) as typeof fetch,
  });

  await manager.checkForUpdates({ reason: 'startup' });
  assert.equal(fetchCount, 1);

  // Rapid background focus/visibility within cooldown should NOT trigger extra network fetch
  now += 5_000;
  await manager.checkForUpdates({ reason: 'focus' });
  assert.equal(fetchCount, 1);

  // Now simulate active payment submission and a new deployment appearing
  now += 65_000;
  const managerWithNewBuild = new AppUpdateManager({
    manifest: BASE_MANIFEST,
    storage: localStore,
    sessionStore,
    nowFn: () => now,
    refreshGraceDelayMs: 0,
    reloadFn: () => {
      reloadCount += 1;
    },
    fetchFn: (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('version.json')) {
        return makeResponse({
          appName: 'ABAS SATHI',
          version: '6.0.6',
          buildId: '6.0.6+202612120100',
          buildDate: '2026-12-12T01:00:00.000Z',
        });
      }
      return makeResponse('<div id="root"></div>', { contentType: 'text/html' });
    }) as typeof fetch,
  });

  const paymentToken = managerWithNewBuild.beginCriticalActivity('Payment submission');
  const deferredSnap = await managerWithNewBuild.checkForUpdates({ manual: true });
  assert.equal(reloadCount, 0);
  assert.equal(deferredSnap.status, 'waiting_safe_window');
  assert.equal(deferredSnap.isBusyDeferred, true);
  assert.equal(deferredSnap.isBannerVisible, true);
  assert.equal(deferredSnap.pendingReason, 'Payment submission');

  // Finishing payment triggers safe automatic refresh immediately
  managerWithNewBuild.endCriticalActivity(paymentToken);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(reloadCount, 1);
  manager.dispose();
  managerWithNewBuild.dispose();
});

test('Scenario 4: Login session, language, Google config, and society caches remain preserved across updates', async () => {
  const initialSession = JSON.stringify({
    token: 'tok-resident-123',
    expiresAt: Date.now() + 3_600_000,
    societyCode: 'SOC01',
    user: { userId: 'USR-10', role: 'Resident', fullName: 'Ayan Roy' },
  });
  const localStore = createMemoryStorage({
    abasSathiSession: initialSession,
    abasSathiLanguage: 'bn',
    abasSathiGoogleConfig: JSON.stringify({ appsScriptWebAppUrl: 'https://script.google.com/macros/s/abc/exec' }),
    abasSathiAppMeta: JSON.stringify({
      installedVersion: '6.0.2',
      installedBuildId: '6.0.2+202612010000',
      lastUpdatedAt: '2026-12-01T00:00:00.000Z',
      lastCheckedAt: null,
    }),
  });
  const sessionStore = createMemoryStorage();
  let reloadCount = 0;

  const manager = new AppUpdateManager({
    manifest: BASE_MANIFEST,
    storage: localStore,
    sessionStore,
    refreshGraceDelayMs: 0,
    reloadFn: () => {
      reloadCount += 1;
    },
    fetchFn: (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('version.json')) {
        return makeResponse({
          appName: 'ABAS SATHI',
          version: '6.0.7',
          buildId: '6.0.7+202612130000',
          buildDate: '2026-12-13T00:00:00.000Z',
        });
      }
      return makeResponse('<div id="root"></div>', { contentType: 'text/html' });
    }) as typeof fetch,
  });

  await manager.checkForUpdates({ reason: 'startup' });
  assert.equal(reloadCount, 1);
  assert.equal(localStore.getItem('abasSathiSession'), initialSession);
  assert.equal(localStore.getItem('abasSathiLanguage'), 'bn');
  assert.ok(localStore.getItem('abasSathiGoogleConfig')?.includes('script.google.com'));
  const updatedMeta = JSON.parse(localStore.getItem('abasSathiAppMeta') || '{}');
  assert.equal(updatedMeta.installedVersion, '6.0.3');
  assert.equal(updatedMeta.installedBuildId, BASE_MANIFEST.buildId);
});

test('Scenario 5: Up-to-date app stays quiet with no unnecessary update popups', async () => {
  const localStore = createMemoryStorage();
  const sessionStore = createMemoryStorage();
  let reloadCount = 0;

  const manager = new AppUpdateManager({
    manifest: BASE_MANIFEST,
    storage: localStore,
    sessionStore,
    reloadFn: () => {
      reloadCount += 1;
    },
    fetchFn: (async () => makeResponse(BASE_MANIFEST)) as typeof fetch,
  });

  const snap = await manager.checkForUpdates({ reason: 'startup' });
  assert.equal(reloadCount, 0);
  assert.equal(snap.status, 'up_to_date');
  assert.equal(snap.isBannerVisible, false);
  assert.equal(snap.errorMessage, null);
});

test('Scenario 6: Failed update / offline / invalid HTML never blanks the app and prevents reload loops', async () => {
  const localStore = createMemoryStorage();
  const sessionStore = createMemoryStorage();
  let reloadCount = 0;

  // Case A: Offline during startup
  const offlineManager = new AppUpdateManager({
    manifest: BASE_MANIFEST,
    storage: localStore,
    sessionStore,
    isOnlineFn: () => false,
    reloadFn: () => {
      reloadCount += 1;
    },
  });
  const offlineSnap = await offlineManager.checkForUpdates({ reason: 'startup' });
  assert.equal(offlineSnap.isBannerVisible, false);
  assert.equal(reloadCount, 0);

  // Case B: version.json returns 404 HTML page (captive portal / CDN error)
  const htmlErrorManager = new AppUpdateManager({
    manifest: BASE_MANIFEST,
    storage: localStore,
    sessionStore,
    reloadFn: () => {
      reloadCount += 1;
    },
    fetchFn: (async () =>
      makeResponse('<html><body>404 Not Found</body></html>', {
        status: 404,
        contentType: 'text/html',
      })) as typeof fetch,
  });
  const bgSnap = await htmlErrorManager.checkForUpdates({ reason: 'startup' });
  assert.equal(bgSnap.isBannerVisible, false);
  assert.equal(bgSnap.status, 'up_to_date');
  assert.equal(reloadCount, 0);

  const manualSnap = await htmlErrorManager.checkForUpdates({ manual: true });
  assert.equal(manualSnap.status, 'error');
  assert.equal(manualSnap.isBannerVisible, false);
  assert.equal(reloadCount, 0);

  // Case C: Entry HTML verification fails when trying to reload -> aborts reload cleanly
  const brokenEntryManager = new AppUpdateManager({
    manifest: BASE_MANIFEST,
    storage: localStore,
    sessionStore,
    refreshGraceDelayMs: 0,
    reloadFn: () => {
      reloadCount += 1;
    },
    fetchFn: (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('version.json')) {
        return makeResponse({
          appName: 'ABAS SATHI',
          version: '6.0.8',
          buildId: '6.0.8+202612140000',
          buildDate: '2026-12-14T00:00:00.000Z',
        });
      }
      throw new Error('Network dropped mid-update');
    }) as typeof fetch,
  });
  const failedApplySnap = await brokenEntryManager.checkForUpdates({ manual: true });
  assert.equal(reloadCount, 0);
  assert.equal(failedApplySnap.status, 'error');
  assert.equal(failedApplySnap.isBannerVisible, false);

  // Case D: Reload guard prevents infinite reload loop if CDN still serves stale HTML after one reload
  const now = 1_765_000_000_000;
  const loopGuardedSession = createMemoryStorage({
    abasSathiUpdateReloadGuard: JSON.stringify({
      targetBuildId: '6.0.9+202612150000',
      at: now - 10_000,
    }),
  });
  const loopManager = new AppUpdateManager({
    manifest: BASE_MANIFEST,
    storage: localStore,
    sessionStore: loopGuardedSession,
    nowFn: () => now,
    refreshGraceDelayMs: 0,
    reloadFn: () => {
      reloadCount += 1;
    },
    fetchFn: (async () =>
      makeResponse({
        appName: 'ABAS SATHI',
        version: '6.0.9',
        buildId: '6.0.9+202612150000',
        buildDate: '2026-12-15T00:00:00.000Z',
      })) as typeof fetch,
  });
  const loopSnap = await loopManager.checkForUpdates({ manual: true });
  assert.equal(reloadCount, 0);
  assert.equal(loopSnap.status, 'up_to_date');
});
