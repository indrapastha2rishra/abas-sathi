import { clearAllUserDataCaches } from './localDataCache';
import { trackCriticalActivity } from './appUpdateManager';

const DEFAULT_BACKEND_URL = 'https://script.google.com/macros/s/AKfycbzkKY-gpDVkUQhQ3hWunjLNCILa5TymDNx0iOp6s6w02tzZ_Zc3yRDNBqqZY9x7Jw/exec';
const LEGACY_BACKEND_URLS = [
  'https://script.google.com/macros/s/AKfycbxxlu1phgG2mxJE-atFXlwEqixpVUHHaSUWndNgvDhRTPPU8X7vSORZnvxKvYCZ6Jvj0w/exec',
  'https://script.google.com/macros/s/AKfycbzkKY-gpDVkUQqQ3hWunjLNCILa5TymDNx0iOp6s6w02tzZ_Zc3yRDNBqqZY9x7Jw/exec',
  'https://script.google.com/macros/s/AKfycbzkKY-gpDVkUQhQ3H WunjLNCILa5TymDNx0iOp6s6w02tzZ_Zc3yRDNBqqZY9x7Jw/exec'
];

export function performSignOut(): void {
  const session = (() => {
    try { return JSON.parse(localStorage.getItem('abasSathiSession') || '{}'); } catch { return {}; }
  })();
  // Start server-side token revocation before navigating away. keepalive allows
  // the small logout request to finish after the current page is unloaded.
  if (session.token) {
    void fetch(backendUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'logout', token: session.token }),
      keepalive: true,
    }).catch(() => undefined);
  }
  clearAllUserDataCaches();
  localStorage.removeItem('abasSathiSession');
  window.location.replace(window.location.pathname);
}

export type AuthRequestOptions = { timeoutMs?: number; url?: string };

export class BackendRequestError extends Error {
  status?: number;
  retryable: boolean;
  code?: string;
  constructor(message: string, status?: number, retryable = false, code?: string) {
    super(message);
    this.name = 'BackendRequestError';
    this.status = status;
    this.retryable = retryable;
    this.code = code;
  }
}

/**
 * Retries transient retryable BackendRequestError failures (e.g., TypeError: Failed to fetch / 5xx / timeout)
 * with linear backoff unless aborted/cancelled.
 */
export async function retryableRequest<T>(
  task: () => Promise<T>,
  options: {
    maxRetries?: number;
    baseDelayMs?: number;
    isCancelled?: () => boolean;
  } = {}
): Promise<T> {
  const maxRetries = Math.max(0, Number(options.maxRetries ?? 2));
  const baseDelayMs = Math.max(0, Number(options.baseDelayMs ?? 350));
  let attempt = 0;
  while (true) {
    try {
      return await task();
    } catch (error) {
      const isRetryable = error instanceof BackendRequestError && error.retryable;
      if (!isRetryable || attempt >= maxRetries || options.isCancelled?.()) {
        throw error;
      }
      attempt += 1;
      const delayMs = baseDelayMs * attempt;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      if (options.isCancelled?.()) {
        throw error;
      }
    }
  }
}

/** Resolve the current Apps Script deployment and transparently migrate the old bundled URL. */
export function backendUrl(): string {
  try {
    const cfg = JSON.parse(localStorage.getItem('abasSathiGoogleConfig') || '{}');
    const configured = String(cfg.appsScriptWebAppUrl || '').trim();
    if (!configured || LEGACY_BACKEND_URLS.includes(configured)) {
      if (configured && LEGACY_BACKEND_URLS.includes(configured)) {
        localStorage.setItem('abasSathiGoogleConfig', JSON.stringify({
          ...cfg, appsScriptWebAppUrl: DEFAULT_BACKEND_URL
        }));
      }
      return DEFAULT_BACKEND_URL;
    }
    return configured;
  } catch {
    return DEFAULT_BACKEND_URL;
  }
}

/**
 * Apps Script Web Apps redirect ContentService responses to googleusercontent.
 * Keep this as a simple CORS POST (text/plain avoids a preflight OPTIONS request),
 * omit Google account cookies, follow Google's redirect, and always parse the
 * final response body. This works with public "Anyone" web-app deployments.
 */
export async function authRequest<T = any>(
  payload: Record<string, unknown>,
  options: AuthRequestOptions = {}
): Promise<T> {
  const action = String(payload?.action || '').trim();
  const isCriticalAuthMutation = new Set([
    'updateMyProfile',
    'uploadKycDocument',
    'adminCreateUser',
    'adminUpdateUser',
    'adminApproveUser',
    'adminRejectUser',
    'adminSetUserStatus',
    'adminSetKycStatus',
    'registerResident',
    'resetPassword',
  ]).has(action);
  if (isCriticalAuthMutation) {
    return trackCriticalActivity(`Account action (${action})`, () => executeAuthRequest<T>(payload, options));
  }
  return executeAuthRequest<T>(payload, options);
}

async function executeAuthRequest<T = any>(
  payload: Record<string, unknown>,
  options: AuthRequestOptions = {}
): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new BackendRequestError(
      'You are currently offline. Please reconnect to access the latest apartment data.',
      undefined,
      true,
      'OFFLINE'
    );
  }

  const targetUrl = String(options.url || '').trim() || backendUrl();
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutMs = Math.max(1000, Number(options.timeoutMs) || 25000);
  const timeout = controller
    ? window.setTimeout(() => controller.abort(), timeoutMs)
    : undefined;

  try {
    let response: Response;
    try {
      response = await fetch(targetUrl, {
        method: 'POST',
        mode: 'cors',
        credentials: 'omit',
        redirect: 'follow',
        referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'text/plain;charset=utf-8', 'Accept': 'application/json' },
        body: JSON.stringify(payload),
        cache: 'no-store',
        signal: controller?.signal,
      });
    } catch (error: any) {
      if (error?.name === 'AbortError') {
        throw new BackendRequestError('The server did not respond within the allowed time. Please retry.', undefined, true, 'TIMEOUT');
      }
      const detail = String(error?.message || '');
      throw new BackendRequestError(
        `Could not reach the ABAS SATHI server. Check that the Apps Script Web App is deployed for access by anyone and that the deployment URL is current. ${detail}`.trim(),
        undefined,
        true,
        'NETWORK_ERROR'
      );
    }

    let raw = '';
    try { raw = await response.text(); }
    catch {
      throw new BackendRequestError('The server connection closed before returning a response. Please retry.', response.status, true, 'CONNECTION_CLOSED');
    }

    let result: any;
    try { result = JSON.parse(raw.replace(/^\uFEFF/, '').trim()); }
    catch {
      const preview = raw.slice(0, 160).replace(/\s+/g, ' ');
      throw new BackendRequestError(
        `The Apps Script endpoint returned a non-JSON response (HTTP ${response.status}). Check Web App deployment access and URL. ${preview}`,
        response.status,
        response.status >= 500,
        'INVALID_RESPONSE'
      );
    }

    if (!response.ok || result?.status !== 'success') {
      const message = result?.message || `Request failed (HTTP ${response.status})`;
      throw new BackendRequestError(message, response.status, response.status >= 500, String(result?.code || ''));
    }
    return result as T;
  } finally {
    if (timeout !== undefined) window.clearTimeout(timeout);
  }
}
