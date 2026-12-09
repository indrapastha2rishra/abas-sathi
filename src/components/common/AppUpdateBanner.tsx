/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { RefreshCw, Clock } from 'lucide-react';
import { useAppUpdate } from '../../hooks/useAppUpdate';

interface AppUpdateBannerProps {
  language?: 'en' | 'bn';
}

export const AppUpdateBanner: React.FC<AppUpdateBannerProps> = ({ language = 'en' }) => {
  const { isBannerVisible, isBusyDeferred, latestVersion, currentVersion } = useAppUpdate();

  if (!isBannerVisible) return null;

  const bn = language === 'bn';

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="app-update-banner"
      className="w-full border-b border-[#536B4D]/30 bg-[#EEF3EC] px-4 py-2 text-xs text-[#29352D] shadow-2xs print:hidden no-print"
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-2 text-center">
        {isBusyDeferred ? (
          <Clock className="h-4 w-4 shrink-0 text-[#536B4D]" aria-hidden="true" />
        ) : (
          <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-[#536B4D]" aria-hidden="true" />
        )}
        <span className="font-semibold">
          {bn
            ? 'ABAS SATHI-এর একটি নতুন সংস্করণ উপলব্ধ। আপনার অ্যাপ্লিকেশন আপডেট করা হচ্ছে...'
            : 'A new version of ABAS SATHI is available. Updating your application...'}
        </span>
        {latestVersion && latestVersion !== currentVersion && (
          <span className="rounded-md bg-white/80 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#536B4D] border border-[#536B4D]/20">
            v{latestVersion}
          </span>
        )}
        {isBusyDeferred && (
          <span className="text-[11px] font-medium text-[#536B4D]">
            {bn
              ? 'আপনার চলমান ফর্ম বা পেমেন্ট কার্যক্রম শেষ হলেই নিরাপদে রিফ্রেশ হবে।'
              : 'Waiting safely for your ongoing form or transaction to finish.'}
          </span>
        )}
      </div>
    </div>
  );
};
