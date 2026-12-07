/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';

interface OfflineBannerProps {
  language?: 'en' | 'bn';
}

export const OfflineBanner: React.FC<OfflineBannerProps> = ({ language = 'en' }) => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="assertive"
      data-testid="pwa-offline-banner"
      className="w-full border-b border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-950 shadow-2xs print:hidden no-print"
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-2 text-center">
        <WifiOff className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
        <span className="font-semibold">
          {language === 'bn'
            ? 'আপনি বর্তমানে অফলাইনে আছেন। সর্বশেষ অ্যাপার্টমেন্ট তথ্য পেতে অনুগ্রহ করে পুনরায় সংযোগ করুন। (অফলাইন অবস্থায় আর্থিক লেনদেন ও ডাটাবেস আপডেট বন্ধ রাখা হয়েছে।)'
            : 'You are currently offline. Please reconnect to access the latest apartment data.'}
        </span>
        {language === 'en' && (
          <span className="text-[11px] text-amber-800">
            Financial transactions and database updates are disabled while offline.
          </span>
        )}
      </div>
    </div>
  );
};
