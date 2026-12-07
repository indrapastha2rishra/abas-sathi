/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import type { UserRole } from '../../types/database';
import { backendUrl } from '../../utils/authClient';
import { tx, translateRole } from '../../utils/i18n';
import { clearAllUserDataCaches } from '../../utils/localDataCache';
import { ADMIN_PREVIEW_ROLES } from '../../utils/rolePreviewHelpers';
import {
  Menu,
  Languages,
  Bell,
  LogOut,
  UserRound,
  Home,
  Shield,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';

interface Props {
  onToggleSidebar: () => void;
}

export const Header: React.FC<Props> = ({ onToggleSidebar }) => {
  const {
    language,
    setLanguage,
    t,
    activeRole,
    actualRole,
    isResidentMode,
    toggleResidentMode,
    setActiveRole,
    activityRequests,
    receipts,
    setActiveTab,
    societySettings,
    syncProgress,
    refreshActiveData,
  } = useApp();

  const [residentModeNotice, setResidentModeNotice] = useState('');
  const society = {
    name: societySettings.societyName || '',
    address: societySettings.societyAddress || '',
  };
  const signOut = () => {
    const session = (() => { try { return JSON.parse(localStorage.getItem('abasSathiSession') || '{}'); } catch { return {}; } })();
    // Start server-side token revocation before navigating away. keepalive allows
    // the small logout request to finish after the current page is unloaded.
    if (session.token) {
      void fetch(backendUrl(), {
        method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'logout', token: session.token }), keepalive: true,
      }).catch(() => undefined);
    }
    clearAllUserDataCaches();
    localStorage.removeItem('abasSathiSession');
    window.location.replace(window.location.pathname);
  };

  const pendingRequestsCount = activityRequests.filter((r) => r.Request_Status === 'Pending').length;
  const pendingReceiptsCount = receipts.filter((r) => r.Receipt_Status === 'Pending Verification').length;
  const totalNotifications = pendingRequestsCount + pendingReceiptsCount;

  const syncStageLabel =
    syncProgress.stage === 'verifying'
      ? t.syncStageVerifying
      : syncProgress.stage === 'summary'
      ? t.syncStageSummary
      : t.syncStageLoading;

  return (
    <>
      <header className="sticky top-0 z-30 flex h-16 w-full items-center justify-between border-b border-[#E8E1D4] bg-white px-4 md:px-6 shadow-2xs print:hidden no-print">
        {/* Left: Mobile hamburger & Brand */}
        <div className="flex items-center gap-3">
          <button
            onClick={onToggleSidebar}
            className="flex h-10 w-10 items-center justify-center rounded-xl text-[#29352D] hover:bg-[#F7F4EC] transition-colors md:hidden cursor-pointer"
            aria-label="Toggle navigation menu"
          >
            <Menu className="h-5 w-5" />
          </button>

          <div
            onClick={() => setActiveTab('dashboard')}
            className="flex items-center gap-2.5 cursor-pointer group"
          >
            {/* House Logo Symbol with Bengali Residential Theme */}
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#536B4D] text-white shadow-xs group-hover:bg-[#3F523A] transition-colors">
              <svg
                className="h-6 w-6"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                <polyline points="9 22 9 12 15 12 15 22" />
              </svg>
            </div>
            <div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-lg font-bold tracking-tight text-[#29352D]">
                  {language === 'bn' ? t.appNameBengali : t.appName}
                </span>
                <span className="text-xs font-semibold text-[#536B4D] hidden sm:inline">
                  {language === 'bn' ? `(${t.appName})` : `(${t.appNameBengali})`}
                </span>
              </div>
              <p className="text-[10px] md:text-xs font-medium text-[#C97958] hidden xs:block">
                {t.tagline}
              </p>
            </div>
          </div>
        </div>

        {/* Right actions: Society, Language, Notifications and Sign out */}
        <div className="flex items-center gap-2 sm:gap-3">
          <div className="hidden md:block max-w-[260px] text-right leading-tight">
            <div className="truncate text-sm font-bold text-[#536B4D]" title={society.name}>{society.name}</div>
            {society.address && <div className="mt-1 truncate text-[10px] font-medium text-slate-500" title={society.address}>{society.address}</div>}
          </div>

          {/* Bengali / English Language Switcher */}
          <button
            onClick={() => setLanguage(language === 'en' ? 'bn' : 'en')}
            className="flex items-center gap-1.5 rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-2.5 py-1.5 text-xs font-semibold text-[#29352D] hover:bg-[#E8E1D4] transition-colors cursor-pointer"
            aria-label="Toggle language between English and Bengali"
            title={t.headerSwitchLanguageTitle}
            data-testid="language-switcher-btn"
          >
            <Languages className="h-4 w-4 text-[#536B4D]" />
            <span className="font-bold">{language === 'en' ? 'বাংলা' : 'English'}</span>
          </button>

          {/* PWA Install App Button */}
          <PWAInstallButton variant="header" language={language} />

          {actualRole === 'Admin' && (
            <div className="flex items-center gap-1.5 rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-2.5 py-1.5">
              <Shield className="h-3.5 w-3.5 text-[#536B4D] shrink-0" />
              <span className="hidden lg:inline text-[11px] font-semibold text-[#29352D]/70">
                {tx(language, 'View:', 'ভিউ:')}
              </span>
              <select
                aria-label={tx(language, 'Switch Dashboard View', 'ড্যাশবোর্ড ভিউ পরিবর্তন করুন')}
                data-testid="admin-role-switcher"
                value={activeRole}
                onChange={(e) => setActiveRole(e.target.value as UserRole)}
                className="bg-transparent text-xs font-bold text-[#29352D] focus:outline-none cursor-pointer pr-1"
              >
                {ADMIN_PREVIEW_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {translateRole(r, language)}
                  </option>
                ))}
              </select>
            </div>
          )}

          {['Committee','Accountant'].includes(actualRole) && (
            <button
              onClick={() => {
                const ok = toggleResidentMode();
                if (!ok) setResidentModeNotice(t.headerResidentModeNotice);
                else setResidentModeNotice('');
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${isResidentMode?'border-[#536B4D] bg-[#536B4D] text-white':'border-slate-200 text-slate-600 hover:bg-slate-50'}`}
              title={isResidentMode ? t.headerStaffMode : t.headerViewAsResident}
            >
              <Home size={15}/>
              <span className="hidden sm:inline">{isResidentMode ? t.headerStaffMode : t.headerViewAsResident}</span>
            </button>
          )}
          <button
            onClick={() => setActiveTab('profile')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
            title={t.headerProfile}
          >
            <UserRound size={15}/>
            <span className="hidden sm:inline">{t.headerProfile}</span>
          </button>

          {/* Notification Bell */}
          <div className="relative">
            <button
              onClick={() => {
                if (activeRole === 'Resident') {
                  setActiveTab('resident_requests');
                } else {
                  setActiveTab(pendingReceiptsCount > 0 ? 'payments_receipts' : 'requests_all');
                }
              }}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#E8E1D4] text-[#29352D] hover:bg-[#F7F4EC] transition-colors cursor-pointer relative"
              aria-label="View notifications"
              title={`${totalNotifications} ${t.headerPendingNotificationsSuffix}`}
            >
              <Bell className="h-4 w-4" />
              {totalNotifications > 0 && (
                <span className="absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-[#C97958] text-[9px] font-bold text-white shadow-xs">
                  {totalNotifications}
                </span>
              )}
            </button>
          </div>
          <button
            onClick={signOut}
            className="ml-2 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
            title={t.headerSignOut}
          >
            <LogOut size={15}/>
            <span className="hidden sm:inline">{t.headerSignOut}</span>
          </button>
        </div>
      </header>

      {/* Honest Database Sync Progress Indicator */}
      {syncProgress.active && (
        <div
          role="status"
          aria-live="polite"
          data-testid="database-sync-progress"
          className={`w-full border-b px-4 md:px-6 py-2 text-xs print:hidden no-print transition-colors ${
            syncProgress.phase === 'error'
              ? 'border-red-200 bg-red-50 text-red-800'
              : syncProgress.phase === 'completed'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-[#E8E1D4] bg-[#F7F4EC] text-[#29352D]'
          }`}
        >
          <div className="max-w-7xl mx-auto flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold">
                {syncProgress.phase === 'error' ? (
                  <AlertCircle className="h-3.5 w-3.5 text-red-600 shrink-0" />
                ) : syncProgress.phase === 'completed' ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5 text-[#536B4D] animate-spin shrink-0" />
                )}
                <span>
                  {syncProgress.phase === 'error'
                    ? `${t.syncDatabaseFailed}${syncProgress.error ? `: ${syncProgress.error}` : ''}`
                    : syncProgress.phase === 'completed'
                    ? t.syncDatabaseCompleted
                    : `${t.syncDatabaseProgress} ${syncProgress.percent}%`}
                </span>
                {syncProgress.phase === 'syncing' && (
                  <span className="hidden sm:inline text-[11px] font-normal text-gray-500">
                    — {syncStageLabel}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {syncProgress.phase === 'error' && (
                  <button
                    type="button"
                    onClick={() => void refreshActiveData()}
                    className="rounded-md bg-red-700 px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-red-800 cursor-pointer"
                  >
                    {t.syncRetry}
                  </button>
                )}
                <span className="font-mono text-[11px] font-bold">
                  {syncProgress.percent}%
                </span>
              </div>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E8E1D4]">
              <div
                className={`h-full transition-all duration-300 ${
                  syncProgress.phase === 'error'
                    ? 'bg-red-600'
                    : syncProgress.phase === 'completed'
                    ? 'bg-emerald-600'
                    : 'bg-[#536B4D]'
                }`}
                style={{ width: `${Math.max(0, Math.min(100, syncProgress.percent))}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {residentModeNotice && (
        <div role="status" className="w-full border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-900 flex items-center justify-between gap-3 print:hidden no-print">
          <span>{residentModeNotice}</span>
          <button onClick={() => setResidentModeNotice('')} className="text-amber-700 hover:underline cursor-pointer">{t.headerDismiss}</button>
        </div>
      )}
    </>
  );
};

