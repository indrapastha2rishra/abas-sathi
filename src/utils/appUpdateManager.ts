/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  CURRENT_APP_MANIFEST,
  isRemoteManifestNewer,
  type AppVersionManifest,
} from './appVersion';

export type AppUpdateStatus =
  | 'up_to_date'
  | 'checking'
  | 'available'
  | 'updating'
  | 'waiting_safe_window'
  | 'error';

export interface AppUpdateSnapshot {
  currentVersion: string;
  currentBuildId: string;
  currentBuildDate: string;
  latestVersion: string;
  latestBuildId: string;
  latestBuildDate: string;
  lastCheckedAt: string | null;
  lastUpdatedAt: string;
  status: AppUpdateStatus;
  isBannerVisible: boolean;
  isBusyDeferred: boolean;
  pendingReason: string | null;
  errorMessage: string | null;
  serviceWorkerSupported: boolean;
  serviceWorkerRegistered: boolean;
}

export interface ServiceWorkerRegistrationLike {
  waiting?: unknown;
  installing?: unknown;
  update: () => Promise<unknown>;
}

export interface AppUpdateManagerOptions {
  baseUrl?: string;
  manifest?: AppVersionManifest;
  fetchFn?: typeof fetch;
  reloadFn?: () => void;
  nowFn?: () => number;
  isOnlineFn?: () => boolean;
  hasDomBusyFn?: () => { busy: boolean; reason: string | null };
  autoCheckCooldownMs?: number;
  periodicCheckIntervalMs?: number;
  refreshGraceDelayMs?: number;
  reloadGuardWindowMs?: number;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  sessionStore?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
}

const APP_META_STORAGE_KEY = 'abasSathiAppMeta';
const RELOAD_GUARD_SESSION_KEY = 'abasSathiUpdateReloadGuard';
const DEFAULT_AUTO_CHECK_COOLDOWN_MS = 60_000;
const DEFAULT_PERIODIC_CHECK_MS = 15 * 60_000;
const DEFAULT_REFRESH_GRACE_MS = 1_200;
const DEFAULT_RELOAD_GUARD_MS = 120_000;

interface StoredAppMeta {
  installedVersion: string;
  installedBuildId: string;
  lastUpdatedAt: string;
  lastCheckedAt: string | null;
}

function getDefaultBaseUrl(): string {
  try {
    const metaEnv = (import.meta as unknown as { env?: { BASE_URL?: string } })?.env;
    const raw = String(metaEnv?.BASE_URL || '/abas-sathi/').trim();
    return raw.endsWith('/') ? raw : `${raw}/`;
  } catch {
    return '/abas-sathi/';
  }
}

function detectDomBusyDefault(): { busy: boolean; reason: string | null } {
  if (typeof document === 'undefined') return { busy: false, reason: null };
  try {
    const criticalEl = document.querySelector('[data-critical-activity="true"]');
    if (criticalEl) {
      const reason = criticalEl.getAttribute('data-critical-reason') || 'Ongoing submission or payment activity';
      return { busy: true, reason };
    }
    const active = document.activeElement as HTMLElement | null;
    if (active && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName)) {
      const inputType = String((active as HTMLInputElement).type || '').toLowerCase();
      const isSearchFilter =
        inputType === 'search' ||
        active.getAttribute('data-search-filter') === 'true' ||
        active.getAttribute('role') === 'searchbox';
      if (!isSearchFilter && !(active as HTMLInputElement).readOnly && !(active as HTMLInputElement).disabled) {
        const insideFormOrDialog = Boolean(active.closest('form, [role="dialog"]'));
        if (insideFormOrDialog) {
          return { busy: true, reason: 'Active form input in progress' };
        }
      }
    }
  } catch {
    // Ignore DOM inspection errors
  }
  return { busy: false, reason: null };
}

function normalizeBasePath(baseUrl: string): string {
  const trimmed = String(baseUrl || '/').trim();
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
}

export class AppUpdateManager {
  private baseUrl: string;
  private manifest: AppVersionManifest;
  private fetchFn: typeof fetch | undefined;
  private reloadFn: () => void;
  private nowFn: () => number;
  private isOnlineFn: () => boolean;
  private hasDomBusyFn: () => { busy: boolean; reason: string | null };
  private autoCheckCooldownMs: number;
  private periodicCheckIntervalMs: number;
  private refreshGraceDelayMs: number;
  private reloadGuardWindowMs: number;
  private storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  private sessionStore: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;

  private listeners = new Set<() => void>();
  private criticalActivities = new Map<string, string>();
  private activitySeq = 0;

  private registration: ServiceWorkerRegistrationLike | null = null;
  private updateServiceWorkerFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
  private swNeedRefresh = false;

  private inFlightCheck: Promise<AppUpdateSnapshot> | null = null;
  private inFlightApply: Promise<boolean> | null = null;
  private lastCheckAtMs = 0;
  private safeWindowTimer: ReturnType<typeof setTimeout> | null = null;
  private periodicTimer: ReturnType<typeof setInterval> | null = null;
  private lifecycleBound = false;
  private lifecycleCleanup: (() => void) | null = null;

  private snapshot: AppUpdateSnapshot;

  constructor(options: AppUpdateManagerOptions = {}) {
    this.baseUrl = normalizeBasePath(options.baseUrl ?? getDefaultBaseUrl());
    this.manifest = options.manifest ?? CURRENT_APP_MANIFEST;
    this.fetchFn = options.fetchFn ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined);
    this.reloadFn =
      options.reloadFn ??
      (() => {
        if (typeof window !== 'undefined' && window.location) {
          window.location.reload();
        }
      });
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.isOnlineFn =
      options.isOnlineFn ??
      (() => (typeof navigator !== 'undefined' ? navigator.onLine !== false : true));
    this.hasDomBusyFn = options.hasDomBusyFn ?? detectDomBusyDefault;
    this.autoCheckCooldownMs = options.autoCheckCooldownMs ?? DEFAULT_AUTO_CHECK_COOLDOWN_MS;
    this.periodicCheckIntervalMs = options.periodicCheckIntervalMs ?? DEFAULT_PERIODIC_CHECK_MS;
    this.refreshGraceDelayMs = options.refreshGraceDelayMs ?? DEFAULT_REFRESH_GRACE_MS;
    this.reloadGuardWindowMs = options.reloadGuardWindowMs ?? DEFAULT_RELOAD_GUARD_MS;
    this.storage =
      options.storage !== undefined
        ? options.storage
        : typeof window !== 'undefined'
        ? window.localStorage
        : null;
    this.sessionStore =
      options.sessionStore !== undefined
        ? options.sessionStore
        : typeof window !== 'undefined'
        ? window.sessionStorage
        : null;

    const meta = this.syncInstalledMeta();
    const swSupported = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;

    this.snapshot = {
      currentVersion: this.manifest.version,
      currentBuildId: this.manifest.buildId,
      currentBuildDate: this.manifest.buildDate,
      latestVersion: this.manifest.version,
      latestBuildId: this.manifest.buildId,
      latestBuildDate: this.manifest.buildDate,
      lastCheckedAt: meta.lastCheckedAt,
      lastUpdatedAt: meta.lastUpdatedAt,
      status: 'up_to_date',
      isBannerVisible: false,
      isBusyDeferred: false,
      pendingReason: null,
      errorMessage: null,
      serviceWorkerSupported: swSupported,
      serviceWorkerRegistered: false,
    };
  }

  private syncInstalledMeta(): StoredAppMeta {
    const fallback: StoredAppMeta = {
      installedVersion: this.manifest.version,
      installedBuildId: this.manifest.buildId,
      lastUpdatedAt: this.manifest.buildDate || new Date(this.nowFn()).toISOString(),
      lastCheckedAt: null,
    };
    if (!this.storage) return fallback;
    try {
      const raw = this.storage.getItem(APP_META_STORAGE_KEY);
      if (!raw) {
        this.storage.setItem(APP_META_STORAGE_KEY, JSON.stringify(fallback));
        return fallback;
      }
      const parsed = JSON.parse(raw) as Partial<StoredAppMeta>;
      if (parsed.installedBuildId !== this.manifest.buildId || parsed.installedVersion !== this.manifest.version) {
        const updated: StoredAppMeta = {
          installedVersion: this.manifest.version,
          installedBuildId: this.manifest.buildId,
          lastUpdatedAt: new Date(this.nowFn()).toISOString(),
          lastCheckedAt: parsed.lastCheckedAt || null,
        };
        this.storage.setItem(APP_META_STORAGE_KEY, JSON.stringify(updated));
        return updated;
      }
      return {
        installedVersion: String(parsed.installedVersion || fallback.installedVersion),
        installedBuildId: String(parsed.installedBuildId || fallback.installedBuildId),
        lastUpdatedAt: String(parsed.lastUpdatedAt || fallback.lastUpdatedAt),
        lastCheckedAt: parsed.lastCheckedAt || null,
      };
    } catch {
      return fallback;
    }
  }

  private persistMetaPatch(patch: Partial<StoredAppMeta>): void {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(APP_META_STORAGE_KEY);
      const current = raw ? (JSON.parse(raw) as Partial<StoredAppMeta>) : {};
      const next: StoredAppMeta = {
        installedVersion: this.manifest.version,
        installedBuildId: this.manifest.buildId,
        lastUpdatedAt: this.snapshot.lastUpdatedAt,
        lastCheckedAt: this.snapshot.lastCheckedAt,
        ...current,
        ...patch,
      };
      this.storage.setItem(APP_META_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors; never affect session storage
    }
  }

  private emit(): void {
    this.listeners.forEach((listener) => {
      try {
        listener();
      } catch {
        // Ignore subscriber failure
      }
    });
  }

  private setSnapshot(patch: Partial<AppUpdateSnapshot>): AppUpdateSnapshot {
    this.snapshot = {
      ...this.snapshot,
      ...patch,
    };
    this.emit();
    return this.snapshot;
  }

  public getSnapshot(): AppUpdateSnapshot {
    return this.snapshot;
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public bindLifecycleListeners(): void {
    if (this.lifecycleBound || typeof window === 'undefined' || typeof document === 'undefined') return;
    this.lifecycleBound = true;

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void this.checkForUpdates({ reason: 'visibility' });
      }
    };
    const onFocus = () => {
      void this.checkForUpdates({ reason: 'focus' });
    };
    const onOnline = () => {
      void this.checkForUpdates({ reason: 'online' });
    };

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);

    if (this.periodicCheckIntervalMs > 0) {
      this.periodicTimer = setInterval(() => {
        if (typeof document === 'undefined' || document.visibilityState === 'visible') {
          void this.checkForUpdates({ reason: 'periodic' });
        }
      }, this.periodicCheckIntervalMs);
    }

    this.lifecycleCleanup = () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
      if (this.periodicTimer) {
        clearInterval(this.periodicTimer);
        this.periodicTimer = null;
      }
      if (this.safeWindowTimer) {
        clearTimeout(this.safeWindowTimer);
        this.safeWindowTimer = null;
      }
      this.lifecycleBound = false;
    };
  }

  public dispose(): void {
    if (this.lifecycleCleanup) {
      this.lifecycleCleanup();
      this.lifecycleCleanup = null;
    } else {
      if (this.periodicTimer) {
        clearInterval(this.periodicTimer);
        this.periodicTimer = null;
      }
      if (this.safeWindowTimer) {
        clearTimeout(this.safeWindowTimer);
        this.safeWindowTimer = null;
      }
    }
  }

  public setServiceWorkerControls(controls: {
    registration?: ServiceWorkerRegistrationLike | null;
    updateServiceWorker?: ((reloadPage?: boolean) => Promise<void>) | null;
  }): void {
    if (controls.registration !== undefined) {
      this.registration = controls.registration;
      this.setSnapshot({
        serviceWorkerSupported: true,
        serviceWorkerRegistered: Boolean(controls.registration),
      });
      if (controls.registration?.waiting) {
        this.notifyServiceWorkerNeedRefresh();
      }
    }
    if (controls.updateServiceWorker !== undefined) {
      this.updateServiceWorkerFn = controls.updateServiceWorker;
    }
  }

  public notifyServiceWorkerNeedRefresh(): void {
    this.swNeedRefresh = true;
    void this.scheduleOrApplyUpdate();
  }

  public beginCriticalActivity(reason: string): string {
    this.activitySeq += 1;
    const token = `activity-${this.activitySeq}`;
    this.criticalActivities.set(token, reason || 'Ongoing operation');
    return token;
  }

  public endCriticalActivity(token: string): void {
    if (!token) return;
    this.criticalActivities.delete(token);
    if (
      this.criticalActivities.size === 0 &&
      (this.snapshot.status === 'waiting_safe_window' || this.snapshot.status === 'available' || this.swNeedRefresh)
    ) {
      void this.scheduleOrApplyUpdate();
    }
  }

  public async trackCriticalActivity<T>(reason: string, task: () => Promise<T>): Promise<T> {
    const token = this.beginCriticalActivity(reason);
    try {
      return await task();
    } finally {
      this.endCriticalActivity(token);
    }
  }

  public getBusyState(): { busy: boolean; reason: string | null } {
    if (this.criticalActivities.size > 0) {
      const firstReason = Array.from(this.criticalActivities.values())[0] || 'Ongoing database transaction';
      return { busy: true, reason: firstReason };
    }
    return this.hasDomBusyFn();
  }

  public isSafeToRefresh(): boolean {
    return !this.getBusyState().busy;
  }

  private getVersionManifestUrl(): string {
    const ts = this.nowFn();
    return `${this.baseUrl}version.json?t=${ts}`;
  }

  private getEntryHtmlUrl(): string {
    if (typeof window !== 'undefined' && window.location?.pathname) {
      return window.location.pathname;
    }
    return `${this.baseUrl}index.html`;
  }

  private hasRecentReloadAttempt(targetBuildId: string): boolean {
    if (!this.sessionStore || !targetBuildId) return false;
    try {
      const raw = this.sessionStore.getItem(RELOAD_GUARD_SESSION_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw) as { targetBuildId?: string; at?: number };
      const elapsed = this.nowFn() - Number(parsed.at || 0);
      return parsed.targetBuildId === targetBuildId && elapsed >= 0 && elapsed < this.reloadGuardWindowMs;
    } catch {
      return false;
    }
  }

  private recordReloadAttempt(targetBuildId: string): void {
    if (!this.sessionStore) return;
    try {
      this.sessionStore.setItem(
        RELOAD_GUARD_SESSION_KEY,
        JSON.stringify({ targetBuildId, at: this.nowFn() })
      );
    } catch {
      // Ignore sessionStorage errors
    }
  }

  private async fetchRemoteVersionManifest(): Promise<AppVersionManifest | null> {
    if (!this.fetchFn) return null;
    const response = await this.fetchFn(this.getVersionManifestUrl(), {
      method: 'GET',
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        Pragma: 'no-cache',
      },
    });
    if (!response.ok) {
      throw new Error(`Version manifest returned HTTP ${response.status}`);
    }
    const contentType = String(response.headers?.get?.('content-type') || '').toLowerCase();
    const rawText = await response.text();
    const trimmed = rawText.trim();
    if (!trimmed || trimmed.startsWith('<') || (contentType && contentType.includes('text/html'))) {
      throw new Error('Version manifest returned HTML instead of JSON');
    }
    const parsed = JSON.parse(trimmed) as Partial<AppVersionManifest>;
    if (
      !parsed ||
      typeof parsed.version !== 'string' ||
      typeof parsed.buildId !== 'string' ||
      (parsed.appName && parsed.appName !== 'ABAS SATHI')
    ) {
      throw new Error('Version manifest payload is invalid');
    }
    return {
      appName: String(parsed.appName || 'ABAS SATHI'),
      version: parsed.version.trim(),
      buildId: parsed.buildId.trim(),
      buildDate: String(parsed.buildDate || this.manifest.buildDate).trim(),
    };
  }

  private async verifyEntryHtmlReachable(): Promise<boolean> {
    if (!this.fetchFn) return true;
    try {
      const response = await this.fetchFn(this.getEntryHtmlUrl(), {
        method: 'GET',
        cache: 'reload',
        headers: {
          'Cache-Control': 'no-cache',
          Pragma: 'no-cache',
        },
      });
      if (!response.ok) return false;
      const html = await response.text();
      return html.includes('root') || html.includes('ABAS SATHI');
    } catch {
      return false;
    }
  }

  public async checkForUpdates(options: { manual?: boolean; reason?: string } = {}): Promise<AppUpdateSnapshot> {
    const manual = Boolean(options.manual);

    if (this.inFlightCheck) {
      return this.inFlightCheck;
    }

    if (!this.isOnlineFn()) {
      if (manual) {
        return this.setSnapshot({
          status: 'error',
          errorMessage: 'You are currently offline. Update check will resume automatically when online.',
          isBannerVisible: false,
        });
      }
      return this.snapshot;
    }

    const now = this.nowFn();
    if (!manual && this.lastCheckAtMs > 0 && now - this.lastCheckAtMs < this.autoCheckCooldownMs) {
      return this.snapshot;
    }

    this.lastCheckAtMs = now;

    const run = async (): Promise<AppUpdateSnapshot> => {
      const previousStatus = this.snapshot.status;
      if (manual || previousStatus === 'up_to_date' || previousStatus === 'error') {
        this.setSnapshot({ status: 'checking', errorMessage: null });
      }

      let swError: unknown = null;
      let manifestError: unknown = null;

      const swPromise = (async () => {
        if (!this.registration) return;
        await this.registration.update();
        if (this.registration.waiting) {
          this.swNeedRefresh = true;
        }
      })().catch((err) => {
        swError = err;
      });

      const manifestPromise = this.fetchRemoteVersionManifest().catch((err) => {
        manifestError = err;
        return null;
      });

      const [, remoteManifest] = await Promise.all([swPromise, manifestPromise]);

      const checkedIso = new Date(this.nowFn()).toISOString();
      this.persistMetaPatch({ lastCheckedAt: checkedIso });

      if (remoteManifest) {
        this.setSnapshot({
          latestVersion: remoteManifest.version,
          latestBuildId: remoteManifest.buildId,
          latestBuildDate: remoteManifest.buildDate,
          lastCheckedAt: checkedIso,
        });
      } else {
        this.setSnapshot({ lastCheckedAt: checkedIso });
      }

      const manifestHasUpdate = isRemoteManifestNewer(this.manifest, remoteManifest);
      const swHasUpdate = this.swNeedRefresh || Boolean(this.registration?.waiting);

      if (manifestHasUpdate && !swHasUpdate && this.registration) {
        // Give the SW registration one extra update check when version.json reports a new build
        try {
          await this.registration.update();
          if (this.registration.waiting) {
            this.swNeedRefresh = true;
          }
        } catch {
          // Non-fatal: manifest fallback reload handles non-SW or delayed-SW updates safely
        }
      }

      if (this.swNeedRefresh || manifestHasUpdate) {
        if (manifestHasUpdate && remoteManifest && this.hasRecentReloadAttempt(remoteManifest.buildId)) {
          // Guard against CDN cache serving stale index.html after reload
          return this.setSnapshot({
            status: 'up_to_date',
            isBannerVisible: false,
            isBusyDeferred: false,
            pendingReason: null,
          });
        }
        await this.scheduleOrApplyUpdate();
        return this.snapshot;
      }

      if (manifestError && (!this.registration || swError)) {
        const message =
          manifestError instanceof Error
            ? manifestError.message
            : 'Unable to check for updates right now. Running current version.';
        return this.setSnapshot({
          status: manual ? 'error' : 'up_to_date',
          errorMessage: manual ? message : null,
          isBannerVisible: false,
          isBusyDeferred: false,
          pendingReason: null,
        });
      }

      return this.setSnapshot({
        status: 'up_to_date',
        errorMessage: null,
        isBannerVisible: false,
        isBusyDeferred: false,
        pendingReason: null,
      });
    };

    this.inFlightCheck = run().finally(() => {
      this.inFlightCheck = null;
    });

    return this.inFlightCheck;
  }

  private scheduleSafeWindowRetry(): void {
    if (this.safeWindowTimer) return;
    this.safeWindowTimer = setTimeout(() => {
      this.safeWindowTimer = null;
      void this.scheduleOrApplyUpdate();
    }, 1500);
  }

  public async scheduleOrApplyUpdate(): Promise<boolean> {
    if (this.inFlightApply) {
      return this.inFlightApply;
    }

    const execute = async (): Promise<boolean> => {
      const busyCheck = this.getBusyState();
      if (busyCheck.busy) {
        this.setSnapshot({
          status: 'waiting_safe_window',
          isBannerVisible: true,
          isBusyDeferred: true,
          pendingReason: busyCheck.reason,
          errorMessage: null,
        });
        this.scheduleSafeWindowRetry();
        return false;
      }

      this.setSnapshot({
        status: 'updating',
        isBannerVisible: true,
        isBusyDeferred: false,
        pendingReason: null,
        errorMessage: null,
      });

      if (this.refreshGraceDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.refreshGraceDelayMs));
        const busyAfterGrace = this.getBusyState();
        if (busyAfterGrace.busy) {
          this.setSnapshot({
            status: 'waiting_safe_window',
            isBannerVisible: true,
            isBusyDeferred: true,
            pendingReason: busyAfterGrace.reason,
          });
          this.scheduleSafeWindowRetry();
          return false;
        }
      }

      if (!this.isOnlineFn()) {
        // Never attempt a hard reload while offline; keep working cached version intact
        this.setSnapshot({
          status: 'error',
          isBannerVisible: false,
          isBusyDeferred: false,
          errorMessage: 'Network unavailable while applying update. Continuing with current version.',
        });
        return false;
      }

      const targetBuild = this.snapshot.latestBuildId || `${this.snapshot.latestVersion}+sw`;
      this.recordReloadAttempt(targetBuild);

      try {
        if ((this.swNeedRefresh || this.registration?.waiting) && this.updateServiceWorkerFn) {
          let didReload = false;
          const origReload = this.reloadFn;
          try {
            await this.updateServiceWorkerFn(true);
            didReload = true;
          } catch (err) {
            throw err;
          }
          // If the injected updateServiceWorker mock/handler did not reload synchronously/directly,
          // ensure normal page reload happens once in real environments where vite-plugin-pwa doesn't reload.
          if (!didReload) {
            origReload();
          }
          return true;
        }

        const reachable = await this.verifyEntryHtmlReachable();
        if (!reachable) {
          this.setSnapshot({
            status: 'error',
            isBannerVisible: false,
            errorMessage: 'Update files could not be verified yet. Keeping current working version.',
          });
          return false;
        }

        this.reloadFn();
        return true;
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Update failed safely. Continuing with your current version.';
        this.setSnapshot({
          status: 'error',
          isBannerVisible: false,
          isBusyDeferred: false,
          errorMessage: message,
        });
        return false;
      }
    };

    this.inFlightApply = execute().finally(() => {
      this.inFlightApply = null;
    });

    return this.inFlightApply;
  }
}

let singletonManager: AppUpdateManager | null = null;

export function getAppUpdateManager(): AppUpdateManager {
  if (!singletonManager) {
    singletonManager = new AppUpdateManager();
  }
  return singletonManager;
}

export function initAppUpdateManager(controls?: {
  registration?: ServiceWorkerRegistrationLike | null;
  updateServiceWorker?: ((reloadPage?: boolean) => Promise<void>) | null;
}): AppUpdateManager {
  const manager = getAppUpdateManager();
  manager.bindLifecycleListeners();
  if (controls) {
    manager.setServiceWorkerControls(controls);
  }
  void manager.checkForUpdates({ reason: 'startup' });
  return manager;
}

export function beginCriticalActivity(reason: string): string {
  return getAppUpdateManager().beginCriticalActivity(reason);
}

export function endCriticalActivity(token: string): void {
  getAppUpdateManager().endCriticalActivity(token);
}

export function trackCriticalActivity<T>(reason: string, task: () => Promise<T>): Promise<T> {
  return getAppUpdateManager().trackCriticalActivity(reason, task);
}
