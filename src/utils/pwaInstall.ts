/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[];
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type InstallMethod = 'native' | 'ios' | 'manual' | 'installed';

export interface PWAInstallSnapshot {
  isInstallable: boolean;
  isInstalled: boolean;
  isIOS: boolean;
  isHttpsOrLocalhost: boolean;
  installMethod: InstallMethod;
}

export function detectIOSDevice(
  userAgent = '',
  platform = '',
  maxTouchPoints = 0
): boolean {
  const ua = String(userAgent || '').toLowerCase();
  const plat = String(platform || '').toLowerCase();
  if (/iphone|ipad|ipod/.test(ua)) return true;
  if (plat === 'macintel' && Number(maxTouchPoints || 0) > 1) return true;
  return false;
}

export function detectStandaloneMode(win: Window | undefined = typeof window !== 'undefined' ? window : undefined): boolean {
  if (!win) return false;
  try {
    if (typeof win.matchMedia === 'function') {
      if (win.matchMedia('(display-mode: standalone)').matches) return true;
      if (win.matchMedia('(display-mode: window-controls-overlay)').matches) return true;
    }
    const nav = win.navigator as unknown as { standalone?: boolean };
    if (nav && nav.standalone === true) return true;
  } catch {
    // Ignore restricted matchMedia checks in non-browser contexts
  }
  return false;
}

export function isSecurePwaContext(win: Window | undefined = typeof window !== 'undefined' ? window : undefined): boolean {
  if (!win) return true;
  try {
    if (win.isSecureContext) return true;
    const proto = String(win.location?.protocol || '').toLowerCase();
    const host = String(win.location?.hostname || '').toLowerCase();
    return proto === 'https:' || host === 'localhost' || host === '127.0.0.1';
  } catch {
    return true;
  }
}

type Listener = () => void;

let deferredPromptEvent: BeforeInstallPromptEvent | null = null;
let installedState = false;
let iosDeviceState = false;
let listenersBound = false;
const listeners = new Set<Listener>();

function emitChange(): void {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Prevent one subscriber error from breaking others
    }
  });
}

export function initPWAInstallListeners(): void {
  if (listenersBound || typeof window === 'undefined') return;
  listenersBound = true;

  installedState = detectStandaloneMode(window);
  iosDeviceState = detectIOSDevice(
    window.navigator?.userAgent,
    window.navigator?.platform,
    window.navigator?.maxTouchPoints
  );

  const handleBeforeInstallPrompt = (event: Event) => {
    event.preventDefault();
    deferredPromptEvent = event as BeforeInstallPromptEvent;
    installedState = detectStandaloneMode(window);
    emitChange();
  };

  const handleAppInstalled = () => {
    installedState = true;
    deferredPromptEvent = null;
    emitChange();
  };

  window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
  window.addEventListener('appinstalled', handleAppInstalled);

  if (typeof window.matchMedia === 'function') {
    const standaloneMedia = window.matchMedia('(display-mode: standalone)');
    const handleDisplayModeChange = (e: MediaQueryListEvent) => {
      if (e.matches) {
        installedState = true;
        deferredPromptEvent = null;
        emitChange();
      }
    };
    if (typeof standaloneMedia.addEventListener === 'function') {
      standaloneMedia.addEventListener('change', handleDisplayModeChange);
    }
  }
}

export function getPWAInstallSnapshot(): PWAInstallSnapshot {
  initPWAInstallListeners();
  const isInstalled = installedState || detectStandaloneMode();
  const isInstallable = !isInstalled && deferredPromptEvent !== null;
  const isIOS = iosDeviceState;
  const installMethod: InstallMethod = isInstalled
    ? 'installed'
    : isInstallable
    ? 'native'
    : isIOS
    ? 'ios'
    : 'manual';

  return {
    isInstallable,
    isInstalled,
    isIOS,
    isHttpsOrLocalhost: isSecurePwaContext(),
    installMethod,
  };
}

export function subscribePWAInstall(listener: Listener): () => void {
  initPWAInstallListeners();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function triggerNativePWAInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferredPromptEvent) return 'unavailable';
  const promptEvent = deferredPromptEvent;
  deferredPromptEvent = null;
  try {
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    if (outcome === 'accepted') {
      installedState = true;
      emitChange();
      return 'accepted';
    }
    emitChange();
    return 'dismissed';
  } catch {
    emitChange();
    return 'unavailable';
  }
}

// Initialize listeners immediately when module is imported
if (typeof window !== 'undefined') {
  initPWAInstallListeners();
}
