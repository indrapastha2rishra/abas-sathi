/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

declare const __ABAS_APP_VERSION__: string | undefined;
declare const __ABAS_BUILD_ID__: string | undefined;
declare const __ABAS_BUILD_DATE__: string | undefined;

export interface AppVersionManifest {
  appName: string;
  version: string;
  buildId: string;
  buildDate: string;
}

const FALLBACK_VERSION = '6.0.3';
const FALLBACK_BUILD_DATE = '2026-12-09T00:00:00.000Z';

export const APP_VERSION: string =
  typeof __ABAS_APP_VERSION__ === 'string' && __ABAS_APP_VERSION__.trim()
    ? __ABAS_APP_VERSION__.trim()
    : FALLBACK_VERSION;

export const APP_BUILD_DATE: string =
  typeof __ABAS_BUILD_DATE__ === 'string' && __ABAS_BUILD_DATE__.trim()
    ? __ABAS_BUILD_DATE__.trim()
    : FALLBACK_BUILD_DATE;

export const APP_BUILD_ID: string =
  typeof __ABAS_BUILD_ID__ === 'string' && __ABAS_BUILD_ID__.trim()
    ? __ABAS_BUILD_ID__.trim()
    : `${APP_VERSION}+local`;

export const CURRENT_APP_MANIFEST: AppVersionManifest = {
  appName: 'ABAS SATHI',
  version: APP_VERSION,
  buildId: APP_BUILD_ID,
  buildDate: APP_BUILD_DATE,
};

export function compareSemver(a: string, b: string): number {
  const parse = (v: string) =>
    String(v || '')
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((part) => {
        const n = Number.parseInt(part, 10);
        return Number.isFinite(n) ? n : 0;
      });
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i += 1) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

export function isRemoteManifestNewer(
  current: Pick<AppVersionManifest, 'version' | 'buildId'>,
  remote: Partial<AppVersionManifest> | null | undefined
): boolean {
  if (!remote || typeof remote !== 'object') return false;
  const remoteAppName = String(remote.appName || '').trim();
  if (remoteAppName && remoteAppName !== 'ABAS SATHI') return false;

  const remoteVersion = String(remote.version || '').trim();
  const remoteBuildId = String(remote.buildId || '').trim();
  const currentVersion = String(current.version || '').trim();
  const currentBuildId = String(current.buildId || '').trim();

  if (!remoteVersion && !remoteBuildId) return false;
  if (remoteVersion && currentVersion && compareSemver(remoteVersion, currentVersion) > 0) {
    return true;
  }
  if (remoteBuildId && currentBuildId && remoteBuildId !== currentBuildId) {
    // Allow version bump OR distinct buildId (for bugfix/design deployments on same semver)
    return true;
  }
  if (remoteVersion && currentVersion && remoteVersion !== currentVersion) {
    return true;
  }
  return false;
}

export function formatVersionDisplay(version: string, buildId?: string): string {
  const cleanVer = String(version || APP_VERSION).trim().replace(/^v/i, '');
  const cleanBuild = String(buildId || '').trim();
  const plusIdx = cleanBuild.indexOf('+');
  const buildTag = plusIdx >= 0 ? cleanBuild.slice(plusIdx + 1) : '';
  return buildTag ? `v${cleanVer} (${buildTag})` : `v${cleanVer}`;
}
