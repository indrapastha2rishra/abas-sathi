/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { MasterDataManager } from './MasterDataManager';
import { DocumentCenter } from './DocumentCenter';
import { BackupManager } from './BackupManager';
import { RolePermissionManager } from './RolePermissionManager';
import { useApp } from '../../context/AppContext';
import type { UserRole } from '../../types/database';
import { formatDateDisplay, formatDateTimeDisplay } from '../../utils/dateFormat';
import { tx, translateRole, translateStatus } from '../../utils/i18n';
import { ADMIN_PREVIEW_ROLES } from '../../utils/rolePreviewHelpers';
import { useAppUpdate } from '../../hooks/useAppUpdate';
import { formatVersionDisplay } from '../../utils/appVersion';
import {
  Settings,
  CloudCog,
  Users,
  Building2,
  ShieldCheck,
  Shield,
  History,
  Copy,
  Check,
  Download,
  ExternalLink,
  Save,
  Key,
  Home,
  Info,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Clock,
} from 'lucide-react';

type SettingsSubTab = 'google' | 'users' | 'apartment' | 'maintenance' | 'audit' | 'role_permissions' | 'master' | 'documents' | 'backup' | 'dashboard_view' | 'about';

const resolveSettingsSubTab = (initialSubTab: string): SettingsSubTab => {
  if (initialSubTab === 'settings_about') return 'about';
  if (initialSubTab === 'settings_dashboard_view') return 'dashboard_view';
  if (initialSubTab === 'settings_users') return 'users';
  if (initialSubTab === 'settings_apartment') return 'apartment';
  if (initialSubTab === 'settings_maintenance') return 'maintenance';
  if (initialSubTab === 'settings_audit') return 'audit';
  if (initialSubTab === 'settings_role_permissions') return 'role_permissions';
  if (initialSubTab === 'settings_master') return 'master';
  return 'google';
};

export const SettingsView: React.FC<{ initialSubTab?: string }> = ({ initialSubTab = 'google' }) => {
  const {
    googleConfig,
    updateGoogleConfig,
    societySettings,
    updateSocietySettings,
    activeRole,
    actualRole,
    setActiveRole,
    previewPropertyId,
    setPreviewPropertyId,
    societyProperties,
    societyOwnerships,
    owners,
    currentUser,
    users,
    auditLogs,
    preventiveMaintenance,
    properties,
    language,
    t,
  } = useApp();

  const [activeTab, setActiveTab] = useState<SettingsSubTab>(() =>
    activeRole === 'Resident' ? 'about' : resolveSettingsSubTab(initialSubTab)
  );
  const appUpdate = useAppUpdate();

  React.useEffect(() => {
    setActiveTab(activeRole === 'Resident' ? 'about' : resolveSettingsSubTab(initialSubTab));
  }, [initialSubTab, activeRole]);

  // Google config local edit state
  const [webAppUrl, setWebAppUrl] = useState(googleConfig.appsScriptWebAppUrl);
  const [saveNotice, setSaveNotice] = useState('');
  const [copiedScript, setCopiedScript] = useState(false);

  // Society profile form state
  const [societyNameInput, setSocietyNameInput] = useState(societySettings.societyName);
  const [societyAddressInput, setSocietyAddressInput] = useState(societySettings.societyAddress);
  const [societyRegNoInput, setSocietyRegNoInput] = useState(societySettings.societyRegistrationNo);
  const [societySaveMsg, setSocietySaveMsg] = useState('');
  const [societySaveErr, setSocietySaveErr] = useState('');
  const [savingSociety, setSavingSociety] = useState(false);

  React.useEffect(() => {
    setSocietyNameInput(societySettings.societyName);
    setSocietyAddressInput(societySettings.societyAddress);
    setSocietyRegNoInput(societySettings.societyRegistrationNo);
  }, [societySettings.societyName, societySettings.societyAddress, societySettings.societyRegistrationNo]);

  const handleSaveSocietySettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!societyNameInput.trim()) {
      setSocietySaveErr(tx(language, 'Society Name is required.', 'সোসাইটির নাম আবশ্যক।'));
      return;
    }
    setSavingSociety(true);
    setSocietySaveErr('');
    setSocietySaveMsg('');
    try {
      await updateSocietySettings({
        societyName: societyNameInput.trim(),
        societyAddress: societyAddressInput.trim(),
        societyRegistrationNo: societyRegNoInput.trim(),
      });
      setSocietySaveMsg(tx(language, 'Society Profile saved and synced across Money Receipts and Invoices.', 'সোসাইটি প্রোফাইল সংরক্ষিত হয়েছে এবং মানি রিসিপ্ট ও ইনভয়েসে সিঙ্ক হয়েছে।'));
      setTimeout(() => setSocietySaveMsg(''), 4000);
    } catch (err: any) {
      setSocietySaveErr(err?.message || tx(language, 'Unable to update Society Profile.', 'সোসাইটি প্রোফাইল হালনাগাদ করা যায়নি।'));
    } finally {
      setSavingSociety(false);
    }
  };

  const handleSaveConfig = (e: React.FormEvent) => {
    e.preventDefault();
    updateGoogleConfig({ appsScriptWebAppUrl: webAppUrl });
    setSaveNotice(tx(language, 'Apps Script endpoint saved in this browser. Verify the deployment before using live data.', 'Apps Script এন্ডপয়েন্ট এই ব্রাউজারে সংরক্ষিত হয়েছে। লাইভ ডাটা ব্যবহারের আগে ডিপ্লয়মেন্ট যাচাই করুন।'));
    setTimeout(() => setSaveNotice(''), 3000);
  };

  const appsScriptCode = 'apps_script/Code.gs — use the complete updated file from the ABAS SATHI project ZIP. The previous inline template has been removed to prevent accidental deployment of outdated code.';

  return (
    <div className="space-y-6">
      {/* Title */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#E8E1D4] pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#29352D] flex items-center gap-2">
            <Settings className="h-5 w-5 text-[#536B4D]" />
            {t.navSettings}
          </h1>
          <p className="text-xs text-gray-500">
            {tx(language, 'Google Sheets & Apps Script integration guide, security controls, and audit logs', 'Google Sheets ও Apps Script সংযোগ নির্দেশিকা, নিরাপত্তা নিয়ন্ত্রণ ও অডিট লগ')}
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 bg-[#F7F4EC] p-1.5 rounded-2xl border border-[#E8E1D4]">
        {actualRole === 'Admin' && (
          <button
            data-testid="settings-tab-dashboard-view"
            onClick={() => setActiveTab('dashboard_view')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer inline-flex items-center gap-1.5 ${
              activeTab === 'dashboard_view' ? 'bg-[#536B4D] text-white shadow-xs' : 'text-[#29352D]/70'
            }`}
          >
            <Shield className="h-3.5 w-3.5" />
            {t.navViewDashboardAs}
          </button>
        )}
        {activeRole !== 'Resident' && (
          <>
            <button
              onClick={() => setActiveTab('google')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'google' ? 'bg-[#536B4D] text-white shadow-xs' : 'text-[#29352D]/70'
              }`}
            >
              ★ {tx(language, 'Google Backend Setup Guide', 'Google ব্যাকএন্ড সেটআপ গাইড')}
            </button>
            <button
              onClick={() => setActiveTab('apartment')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'apartment' ? 'bg-white text-[#536B4D] shadow-xs' : 'text-[#29352D]/70'
              }`}
            >
              {tx(language, 'Society Profile', 'সোসাইটি প্রোফাইল')}
            </button>
          </>
        )}
        {activeRole === 'Admin' && (
          <button
            onClick={() => setActiveTab('users')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              activeTab === 'users' ? 'bg-white text-[#536B4D] shadow-xs' : 'text-[#29352D]/70'
            }`}
          >
            {tx(language, 'User & Role Management', 'ব্যবহারকারী ও ভূমিকা পরিচালনা')}
          </button>
        )}
        {activeRole !== 'Resident' && (
          <button
            onClick={() => setActiveTab('master')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${activeTab === 'master' ? 'bg-white text-[#536B4D] shadow-xs' : 'text-[#29352D]/70'}`}
          >
            {t.navMasterData}
          </button>
        )}
        {activeRole === 'Admin' && (
          <button
            onClick={() => setActiveTab('role_permissions')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              activeTab === 'role_permissions' ? 'bg-white text-[#536B4D] shadow-xs' : 'text-[#29352D]/70'
            }`}
          >
            {t.navRolePermissions}
          </button>
        )}
        {activeRole !== 'Resident' && (
          <>
            <button
              onClick={() => setActiveTab('maintenance')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'maintenance' ? 'bg-white text-[#536B4D] shadow-xs' : 'text-[#29352D]/70'
              }`}
            >
              {t.navPreventiveMaintenance}
            </button>
            <button
              onClick={() => setActiveTab('audit')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'audit' ? 'bg-white text-[#536B4D] shadow-xs' : 'text-[#29352D]/70'
              }`}
            >
              {tx(language, `Audit Log (${auditLogs.length})`, `অডিট লগ (${auditLogs.length})`)}
            </button>
            <button onClick={() => setActiveTab('documents')} className={`px-3.5 py-2 rounded-xl text-xs font-bold ${activeTab==='documents'?'bg-white text-[#536B4D] shadow-xs':'text-[#29352D]/70'}`}>{tx(language, 'Documents', 'নথিপত্র')}</button>
          </>
        )}
        {activeRole === 'Admin' && <button onClick={() => setActiveTab('backup')} className={`px-3.5 py-2 rounded-xl text-xs font-bold ${activeTab==='backup'?'bg-white text-[#536B4D] shadow-xs':'text-[#29352D]/70'}`}>{tx(language, 'Backup & Restore', 'ব্যাকআপ ও পুনরুদ্ধার')}</button>}
        <button
          type="button"
          data-testid="settings-tab-about"
          onClick={() => setActiveTab('about')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer inline-flex items-center gap-1.5 ${
            activeTab === 'about' ? 'bg-[#536B4D] text-white shadow-xs' : 'text-[#29352D]/70'
          }`}
        >
          <Info className="h-3.5 w-3.5" />
          {tx(language, 'About ABAS SATHI', 'ABAS SATHI সম্পর্কে')}
        </button>
      </div>

      {/* VIEW DASHBOARD AS (ADMIN ROLE SWITCHER) */}
      {activeTab === 'dashboard_view' && actualRole === 'Admin' && (
        <div
          data-testid="settings-role-switcher"
          className="rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E8E1D4] pb-4">
            <div>
              <h3 className="text-base font-bold text-[#29352D] flex items-center gap-2">
                <Shield className="h-5 w-5 text-[#536B4D]" />
                {t.navViewDashboardAs}
              </h3>
              <p className="text-xs text-gray-500 mt-1">
                {tx(
                  language,
                  'Switch to and preview any role dashboard directly from your Admin login without signing out. Navigation, permissions, and data visibility reflect the selected role.',
                  'লগ আউট না করেই আপনার অ্যাডমিন লগইন থেকে সরাসরি যেকোনো ভূমিকার ড্যাশবোর্ড প্রিভিউ করুন। নেভিগেশন, অনুমতি ও তথ্য নির্বাচিত ভূমিকা অনুযায়ী প্রদর্শিত হবে।'
                )}
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#536B4D]/10 px-3 py-1 text-xs font-bold text-[#536B4D] shrink-0">
              {tx(language, 'Current View:', 'বর্তমান ভিউ:')} {translateRole(activeRole, language)}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {ADMIN_PREVIEW_ROLES.map((roleOption) => {
              const isSelected = activeRole === roleOption;
              const descriptions: Record<UserRole, string> = {
                Admin: tx(language, 'Full society administration, settings, user management, and approvals.', 'সম্পূর্ণ সোসাইটি পরিচালনা, সেটিংস, ব্যবহারকারী ব্যবস্থাপনা ও অনুমোদন।'),
                Accountant: tx(language, 'Billing, receipts, vouchers, expenses, bank accounts, and financial reports.', 'বিলিং, রসিদ, ভাউচার, ব্যয়, ব্যাংক অ্যাকাউন্ট ও আর্থিক প্রতিবেদন।'),
                Committee: tx(language, 'Member & tenant directory, requests, notices, gallery, and committee reviews.', 'সদস্য ও ভাড়াটিয়া তালিকা, অনুরোধ, নোটিশ, গ্যালারি ও কমিটি পর্যালোচনা।'),
                Resident: tx(language, 'Read-only preview of any flat’s Resident Portal, bills, receipts, and notices.', 'যেকোনো ফ্ল্যাটের বাসিন্দা পোর্টাল, বিল, রসিদ ও নোটিশের রিড-অনলি প্রিভিউ।'),
              };
              return (
                <button
                  key={roleOption}
                  type="button"
                  data-testid={`settings-role-btn-${roleOption}`}
                  onClick={() => setActiveRole(roleOption as UserRole)}
                  className={`flex flex-col justify-between rounded-2xl border p-4 text-left transition-all cursor-pointer ${
                    isSelected
                      ? 'border-[#536B4D] bg-[#536B4D]/5 ring-2 ring-[#536B4D]/25'
                      : 'border-[#E8E1D4] bg-[#F7F4EC]/50 hover:border-[#536B4D]/50 hover:bg-white'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-[#29352D]">
                        {translateRole(roleOption, language)}
                      </span>
                      {isSelected && (
                        <span className="rounded-full bg-[#536B4D] px-2 py-0.5 text-[10px] font-bold text-white">
                          {tx(language, 'Active', 'সক্রিয়')}
                        </span>
                      )}
                    </div>
                    <p className="mt-2 text-xs text-gray-600 leading-relaxed">
                      {descriptions[roleOption]}
                    </p>
                  </div>
                  <div className="mt-4 text-xs font-bold text-[#536B4D]">
                    {isSelected
                      ? tx(language, 'Currently viewing', 'বর্তমানে প্রদর্শিত হচ্ছে')
                      : tx(language, `Open ${translateRole(roleOption, language)} Dashboard →`, `${translateRole(roleOption, language)} ড্যাশবোর্ড খুলুন →`)}
                  </div>
                </button>
              );
            })}
          </div>

          {societyProperties.length > 0 && (
            <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-[#29352D]">
                <Home className="h-4 w-4 text-[#536B4D] shrink-0" />
                <span>
                  {tx(
                    language,
                    'Target Flat for Resident Dashboard Preview (read-only):',
                    'বাসিন্দা ড্যাশবোর্ড প্রিভিউয়ের জন্য ফ্ল্যাট নির্বাচন করুন (রিড-অনলি):'
                  )}
                </span>
              </div>
              <select
                data-testid="settings-resident-flat-select"
                aria-label={tx(language, 'Target flat for Resident preview', 'বাসিন্দা প্রিভিউয়ের জন্য ফ্ল্যাট')}
                value={previewPropertyId || String(societyProperties[0]?.PropertyID || '')}
                onChange={(e) => setPreviewPropertyId(e.target.value)}
                className="rounded-lg border border-[#E8E1D4] bg-white px-3 py-1.5 text-xs font-bold text-[#29352D] focus:outline-none cursor-pointer"
              >
                {societyProperties.map((prop) => {
                  const propPid = String(prop.PropertyID || '').trim();
                  const activeOwn = societyOwnerships.find(
                    (o) =>
                      String(o.PropertyID || '').trim().toUpperCase() === propPid.toUpperCase() &&
                      ['current', 'active'].includes(String(o.Ownership_Status || '').trim().toLowerCase())
                  );
                  const ownerRec = activeOwn
                    ? owners.find((ow) => String(ow.OwnerID || '').trim().toUpperCase() === String(activeOwn.OwnerID || '').trim().toUpperCase())
                    : undefined;
                  const labelParts = [prop.Flat_No || propPid];
                  if (prop.Block_Tower) labelParts.push(`(${prop.Block_Tower})`);
                  if (ownerRec?.Owner_Name) labelParts.push(`- ${ownerRec.Owner_Name}`);
                  return (
                    <option key={propPid} value={propPid}>
                      {labelParts.join(' ')}
                    </option>
                  );
                })}
              </select>
            </div>
          )}
        </div>
      )}

      {/* SOCIETY PROFILE SETTINGS */}
      {activeTab === 'apartment' && (
        <div className="rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs space-y-4">
          <div className="flex items-start justify-between gap-4 border-b border-[#E8E1D4] pb-4">
            <div>
              <h3 className="text-base font-bold text-[#29352D] flex items-center gap-2">
                <Building2 className="h-5 w-5 text-[#536B4D]" />
                {tx(language, 'Society Profile & Print Header Settings', 'সোসাইটি প্রোফাইল ও প্রিন্ট হেডার সেটিংস')}
              </h3>
              <p className="text-xs text-gray-500 mt-1">
                {tx(language, 'Dynamically displayed on Money Receipts and Invoices for Admin, Committee, Accountant, and Resident accounts.', 'অ্যাডমিন, কমিটি, হিসাবরক্ষক এবং বাসিন্দাদের মানি রিসিপ্ট ও ইনভয়েসে স্বয়ংক্রিয়ভাবে প্রদর্শিত হয়।')}
              </p>
            </div>
            {societySettings.societyCode && (
              <span className="px-2.5 py-1 rounded-lg bg-[#F7F4EC] border border-[#E8E1D4] text-xs font-mono font-bold text-[#536B4D]">
                {societySettings.societyCode}
              </span>
            )}
          </div>

          <form onSubmit={handleSaveSocietySettings} className="space-y-4 text-xs max-w-2xl">
            {societySaveMsg && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">
                {societySaveMsg}
              </div>
            )}
            {societySaveErr && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 font-semibold">
                {societySaveErr}
              </div>
            )}

            <div>
              <label htmlFor="society-name-input" className="block font-semibold text-[#29352D] mb-1">
                {tx(language, 'Society Name', 'সোসাইটির নাম')}
              </label>
              <input
                id="society-name-input"
                type="text"
                value={societyNameInput}
                onChange={(e) => setSocietyNameInput(e.target.value)}
                disabled={activeRole !== 'Admin'}
                placeholder={tx(language, 'Enter official registered Society Name', 'নিবন্ধিত সোসাইটির দাপ্তরিক নাম লিখুন')}
                className="w-full rounded-xl border border-[#E8E1D4] bg-white px-3 py-2 text-[#29352D] disabled:bg-neutral-100"
              />
            </div>

            <div>
              <label htmlFor="society-address-input" className="block font-semibold text-[#29352D] mb-1">
                {tx(language, 'Society Address', 'সোসাইটির ঠিকানা')}
              </label>
              <textarea
                id="society-address-input"
                rows={3}
                value={societyAddressInput}
                onChange={(e) => setSocietyAddressInput(e.target.value)}
                disabled={activeRole !== 'Admin'}
                placeholder={tx(language, 'Enter full Society Address', 'সোসাইটির পূর্ণ ঠিকানা লিখুন')}
                className="w-full rounded-xl border border-[#E8E1D4] bg-white px-3 py-2 text-[#29352D] disabled:bg-neutral-100"
              />
            </div>

            <div>
              <label htmlFor="society-regno-input" className="block font-semibold text-[#29352D] mb-1">
                {tx(language, 'Society Registration No.', 'সোসাইটির নিবন্ধন নং')}
              </label>
              <input
                id="society-regno-input"
                type="text"
                value={societyRegNoInput}
                onChange={(e) => setSocietyRegNoInput(e.target.value)}
                disabled={activeRole !== 'Admin'}
                placeholder="e.g. KOL/ACT/2024/0001"
                className="w-full rounded-xl border border-[#E8E1D4] bg-white px-3 py-2 text-[#29352D] disabled:bg-neutral-100"
              />
            </div>

            <div className="flex items-center justify-between pt-2">
              <span className="text-[11px] text-gray-500">
                {activeRole === 'Admin'
                  ? tx(language, 'Changes are saved directly to Society Master.', 'পরিবর্তনগুলো সরাসরি সোসাইটি মাস্টারে সংরক্ষিত হয়।')
                  : tx(language, 'Only Admin can modify Society Profile settings.', 'শুধুমাত্র অ্যাডমিন সোসাইটি প্রোফাইল সেটিংস পরিবর্তন করতে পারেন।')}
              </span>
              {activeRole === 'Admin' && (
                <button
                  type="submit"
                  disabled={savingSociety}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#536B4D] text-white font-bold hover:bg-[#3F523A] disabled:opacity-60 cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{savingSociety ? tx(language, 'Saving...', 'সংরক্ষণ হচ্ছে...') : tx(language, 'Save Society Profile', 'সোসাইটি প্রোফাইল সংরক্ষণ')}</span>
                </button>
              )}
            </div>
          </form>
        </div>
      )}

      {/* TAB 1: GOOGLE CLOUD, SHEETS & APPS SCRIPT SETUP (SECTION 2, 14, 15) */}
      {activeTab === 'google' && (
        <div className="space-y-6">
          {/* Architecture Card */}
          <div className="rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <span className="px-2.5 py-0.5 rounded-md text-[10px] font-bold bg-[#536B4D]/10 text-[#536B4D] uppercase">
                  {tx(language, '100% Free Tier Architecture', '১০০% ফ্রি টিয়ার আর্কিটেকচার')}
                </span>
                <h3 className="text-base font-bold text-[#29352D] mt-1">
                  GitHub Pages + Google Apps Script + Google Sheets &amp; Drive
                </h3>
                <p className="text-xs text-gray-600 mt-1 leading-relaxed">
                  {tx(
                    language,
                    'Per the budget restrictions in Section 2, zero paid API, hosting, or database subscriptions are required. Frontend is static React on GitHub Pages; Google Apps Script acts as the secure serverless backend; Google Sheets serves as the relational spreadsheet database; Google Drive stores receipts and vouchers.',
                    'কোনো পেইড API, হোস্টিং বা ডাটাবেজ সাবস্ক্রিপশনের প্রয়োজন নেই। ফ্রন্টএন্ড GitHub Pages-এ, Google Apps Script সার্ভারলেস ব্যাকএন্ড হিসেবে, Google Sheets ডাটাবেজ হিসেবে এবং Google Drive রশিদ ও ভাউচার সংরক্ষণে ব্যবহৃত হয়।'
                  )}
                </p>
              </div>
              <CloudCog className="h-8 w-8 text-[#536B4D] shrink-0" />
            </div>

            {/* Configuration Inputs */}
            <form onSubmit={handleSaveConfig} className="p-4 rounded-xl bg-[#F7F4EC] border border-[#E8E1D4] space-y-4 text-xs">
              <h4 className="font-bold text-[#29352D] text-xs">{tx(language, 'Configuration Parameters (Insert when available):', 'কনফিগারেশন তথ্য (প্রযোজ্য হলে বসান):')}</h4>

              {saveNotice && (
                <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">
                  {saveNotice}
                </div>
              )}

              <div className="space-y-3">
                <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
                  {tx(
                    language,
                    'Central Master Spreadsheet ID and Drive Folder ID must be configured by the Apps Script owner in Project Settings → Script Properties. They are intentionally not requested or stored in this browser.',
                    'সেন্ট্রাল মাস্টার স্প্রেডশিট আইডি ও Drive ফোল্ডার আইডি Apps Script মালিকের মাধ্যমে Project Settings → Script Properties-এ নির্ধারণ করতে হবে। নিরাপত্তার জন্য এগুলো ব্রাউজারে সংরক্ষণ করা হয় না।'
                  )}
                </p>

                <div>
                  <label className="block font-semibold mb-1">
                    {tx(language, 'Google Apps Script Web App URL:', 'Google Apps Script ওয়েব অ্যাপ URL:')} <span className="font-mono text-gray-500">[ADD_APPS_SCRIPT_WEB_APP_URL]</span>
                  </label>
                  <input
                    type="text"
                    value={webAppUrl}
                    onChange={(e) => setWebAppUrl(e.target.value)}
                    className="w-full rounded-xl border border-[#E8E1D4] bg-white px-3 py-2 font-mono text-[#29352D]"
                  />
                </div>
              </div>

              <div className="flex justify-between items-center pt-2">
                <span className="text-[11px] text-gray-500 italic">
                  {tx(language, 'Only the public Apps Script Web App endpoint is stored here. Private spreadsheet and Drive IDs remain server-side.', 'এখানে শুধুমাত্র পাবলিক Apps Script ওয়েব অ্যাপ এন্ডপয়েন্ট সংরক্ষিত হয়। ব্যক্তিগত স্প্রেডশিট ও Drive আইডি সার্ভারে সুরক্ষিত থাকে।')}
                </span>
                <button
                  type="submit"
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#536B4D] text-white font-bold hover:bg-[#3F523A] cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  {tx(language, 'Save Config', 'কনফিগ সংরক্ষণ')}
                </button>
              </div>
            </form>
          </div>

          {/* Updated Apps Script backend reference */}
          <div className="rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm text-[#29352D]">
                  {tx(language, 'Updated Google Apps Script Backend (`apps_script/Code.gs`)', 'হালনাগাদ Google Apps Script ব্যাকএন্ড (`apps_script/Code.gs`)')}
                </h3>
                <p className="text-xs text-gray-500">
                  {tx(language, 'Replace the entire Apps Script editor content with the updated file included in the project ZIP.', 'প্রজেক্টের হালনাগাদ `apps_script/Code.gs` ফাইল দিয়ে সম্পূর্ণ Apps Script এডিটর কন্টেন্ট প্রতিস্থাপন করুন।')}
                </p>
              </div>
              <button
                onClick={() => {
                  navigator.clipboard.writeText(appsScriptCode);
                  setCopiedScript(true);
                  setTimeout(() => setCopiedScript(false), 2000);
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E8E1D4] bg-[#F7F4EC] text-xs font-bold text-[#536B4D] hover:bg-[#E8E1D4] transition-colors cursor-pointer"
              >
                {copiedScript ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                <span>{copiedScript ? tx(language, 'Copied!', 'কপি হয়েছে!') : tx(language, 'Copy Code.gs file path', 'Code.gs পথ কপি করুন')}</span>
              </button>
            </div>

            <pre className="p-4 rounded-xl bg-neutral-900 text-emerald-400 font-mono text-[11px] overflow-x-auto max-h-72">
              {appsScriptCode}
            </pre>
          </div>

          {/* 21 Sheet Schema Checklist */}
          <div className="rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs">
            <h3 className="font-bold text-sm text-[#29352D] mb-2">
              {tx(language, 'Database Schema Checklist (All 21 Google Sheets Tables)', 'ডাটাবেজ স্কিমা তালিকা (২১টি Google Sheets টেবিল)')}
            </h3>
            <p className="text-xs text-gray-500 mb-4">
              {tx(language, 'All 21 table names, column structures, and relationships specified in Section 5 are pre-modeled:', 'সেকশন ৫ অনুযায়ী ২১টি টেবিলের নাম, কলাম ও সম্পর্ক পূর্ব-নির্ধারিত রয়েছে:')}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 text-xs">
              {[
                'A. Property Master',
                'B. Owner Master',
                'C. Ownership History',
                'D. Rate Master',
                'E. Invoice_Register',
                'F. Fund Inflow Register',
                'G. Bill Wise Details',
                'H. Expense Register',
                'I. Expense Category Master',
                'J. Bank Account Master',
                'K. User Master & Role Management',
                'L. Activity Request Register',
                'M. Notice Master',
                'N. Gallery Master',
                'O. Preventive Maintenance Master',
                'P. Rate Property Mapping',
                'Q. Property Utility Details',
                'R. Audit Log',
                'S. Financial Year Master',
                'T. Tenant Master',
                'U. Account Head Master',
              ].map((sheetName) => (
                <div key={sheetName} className="flex items-center gap-2 p-2 rounded-lg bg-[#F7F4EC] border border-[#E8E1D4]">
                  <Check className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                  <span className="font-semibold text-[#29352D] truncate">{sheetName}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: USER MANAGEMENT */}
      {activeTab === 'users' && activeRole === 'Admin' && (
        <div className="rounded-2xl border border-[#E8E1D4] bg-white overflow-hidden shadow-2xs">
          <div className="p-4 border-b border-[#E8E1D4] bg-[#F7F4EC] flex justify-between items-center">
            <div>
              <h3 className="font-bold text-[#29352D] text-sm">{tx(language, 'User Master & Role Management (Sheet K)', 'ইউজার মাস্টার ও ভূমিকা পরিচালনা (Sheet K)')}</h3>
              <p className="text-xs text-gray-500">{tx(language, 'Enforced roles: Admin, Committee, Accountant, Resident', 'নির্ধারিত ভূমিকা: অ্যাডমিন, কমিটি, হিসাবরক্ষক, বাসিন্দা')}</p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#536B4D] text-white">
                <tr>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'User ID', 'ইউজার আইডি')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Full Name', 'পূর্ণ নাম')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Role', 'ভূমিকা')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Email', 'ইমেইল')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Mobile', 'মোবাইল')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Associated Flat', 'সংশ্লিষ্ট ফ্ল্যাট')}</th>
                  <th className="px-4 py-3 font-semibold text-center">{tx(language, 'Status', 'অবস্থা')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8E1D4]">
                {users.slice(0, 15).map((user) => (
                  <tr key={user.UserID} className="hover:bg-neutral-50">
                    <td className="px-4 py-3 font-mono font-medium text-gray-500">{user.UserID}</td>
                    <td className="px-4 py-3 font-bold text-[#29352D]">{user.Full_Name}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                          user.Role === 'Admin'
                            ? 'bg-[#536B4D] text-white'
                            : user.Role === 'Committee'
                            ? 'bg-indigo-100 text-indigo-800'
                            : user.Role === 'Accountant'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-[#C97958] text-white'
                        }`}
                      >
                        {translateRole(user.Role, language)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-gray-600">{user.Email_ID}</td>
                    <td className="px-4 py-3 font-mono text-gray-500">{user.Mobile_No}</td>
                    <td className="px-4 py-3 font-semibold text-[#536B4D]">
                      {user.PropertyID ? user.PropertyID.replace('PROP-BlockA-', 'A-').replace('PROP-BlockB-', 'B-') : tx(language, 'Society Level', 'সোসাইটি স্তর')}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800">
                        {translateStatus(user.Account_Status, language)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ROLE PERMISSION CONFIGURATION */}
      {activeTab === 'role_permissions' && activeRole === 'Admin' && <RolePermissionManager />}

      {/* TAB 3: PREVENTIVE MAINTENANCE SETTINGS */}
      {activeTab === 'maintenance' && (
        <div className="rounded-2xl border border-[#E8E1D4] bg-white overflow-hidden shadow-2xs">
          <div className="p-4 border-b border-[#E8E1D4] bg-[#F7F4EC]">
            <h3 className="font-bold text-[#29352D] text-sm">{tx(language, 'Preventive Maintenance Master (Sheet O)', 'প্রতিরোধমূলক রক্ষণাবেক্ষণ মাস্টার (Sheet O)')}</h3>
            <p className="text-xs text-gray-500">{tx(language, 'Asset upkeep schedule for lifts, DG set, fire safety, and water pumps', 'লিফট, জেনারেটর, অগ্নিনিরাপত্তা ও জলের পাম্পের রক্ষণাবেক্ষণ সময়সূচি')}</p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#536B4D] text-white">
                <tr>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Asset Name', 'যন্ত্রপাতির নাম')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Category', 'বিভাগ')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Service Provider', 'সেবা প্রদানকারী')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Frequency', 'সময়ান্তর')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Last Serviced', 'সর্বশেষ সার্ভিস')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Next Service', 'পরবর্তী সার্ভিস')}</th>
                  <th className="px-4 py-3 font-semibold text-center">{tx(language, 'Status', 'অবস্থা')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8E1D4]">
                {preventiveMaintenance.map((p) => (
                  <tr key={p.Maintenance_ID} className="hover:bg-neutral-50">
                    <td className="px-4 py-3 font-bold text-[#29352D]">{p.Asset_Name}</td>
                    <td className="px-4 py-3 font-medium text-[#536B4D]">{p.Maintenance_Category}</td>
                    <td className="px-4 py-3">{p.Service_Provider}</td>
                    <td className="px-4 py-3 text-gray-600">{p.Frequency}</td>
                    <td className="px-4 py-3 text-gray-500">{formatDateDisplay(p.Last_Service_Date, '—')}</td>
                    <td className="px-4 py-3 font-bold text-[#C97958]">{formatDateDisplay(p.Next_Service_Date, '—')}</td>
                    <td className="px-4 py-3 text-center">
                      <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-800 border border-blue-200">
                        {translateStatus(p.Maintenance_Status, language)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: AUDIT LOG (SECTION 3 & 5 SHEET R) */}
      {activeTab === 'audit' && (
        <div className="rounded-2xl border border-[#E8E1D4] bg-white overflow-hidden shadow-2xs">
          <div className="p-4 border-b border-[#E8E1D4] bg-[#F7F4EC]">
            <h3 className="font-bold text-[#29352D] text-sm">{tx(language, 'System Audit Log (Sheet R)', 'সিস্টেম অডিট লগ (Sheet R)')}</h3>
            <p className="text-xs text-gray-500">
              {tx(language, 'Immutable log of create, update, approve, allocate, and role change events', 'তৈরি, হালনাগাদ, অনুমোদন, সমন্বয় ও ভূমিকা পরিবর্তনের অপরিবর্তনীয় রেকর্ড')}
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#536B4D] text-white">
                <tr>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Log ID', 'লগ আইডি')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Timestamp', 'সময়')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Action', 'কার্যক্রম')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Module', 'মডিউল')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Record ID', 'রেকর্ড আইডি')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Details / Change', 'বিবরণ / পরিবর্তন')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'User', 'ব্যবহারকারী')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8E1D4]">
                {auditLogs.map((log) => (
                  <tr key={log.Log_ID} className="hover:bg-neutral-50">
                    <td className="px-4 py-3 font-mono text-gray-400">{log.Log_ID}</td>
                    <td className="px-4 py-3 font-mono text-[11px] text-gray-500">{formatDateTimeDisplay(log.Action_DateTime, '—')}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold ${
                          log.Action_Type === 'CREATE'
                            ? 'bg-blue-100 text-blue-800'
                            : log.Action_Type === 'APPROVE'
                            ? 'bg-emerald-100 text-emerald-800'
                            : log.Action_Type === 'ALLOCATE'
                            ? 'bg-purple-100 text-purple-800'
                            : 'bg-neutral-100 text-neutral-800'
                        }`}
                      >
                        {log.Action_Type}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-semibold text-[#536B4D]">{log.Module_Name}</td>
                    <td className="px-4 py-3 font-mono text-[11px]">{log.Record_ID}</td>
                    <td className="px-4 py-3 text-gray-700 max-w-sm">{log.New_Value}</td>
                    <td className="px-4 py-3 font-medium text-[#29352D]">{log.User_Name || log.UserID}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {activeTab === 'master' && activeRole !== 'Resident' && <MasterDataManager />}
      {activeTab === 'documents' && <DocumentCenter />}
      {activeTab === 'backup' && activeRole === 'Admin' && <BackupManager />}
      {activeTab === 'about' && (
        <div
          data-testid="settings-about-section"
          className="rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#E8E1D4] pb-4">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#536B4D] text-white shadow-xs shrink-0">
                <Info className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-[#29352D]">
                  {tx(language, 'About ABAS SATHI (আবাসসাথী)', 'ABAS SATHI (আবাসসাথী) সম্পর্কে')}
                </h3>
                <p className="text-xs text-[#C97958] font-semibold">
                  {t.tagline}
                </p>
              </div>
            </div>

            <button
              type="button"
              data-testid="check-for-updates-btn"
              onClick={() => void appUpdate.checkForUpdates()}
              disabled={appUpdate.status === 'checking' || appUpdate.status === 'updating'}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#536B4D] px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-[#3F523A] disabled:opacity-60 transition-colors cursor-pointer shrink-0"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${
                  appUpdate.status === 'checking' || appUpdate.status === 'updating' ? 'animate-spin' : ''
                }`}
              />
              <span>
                {appUpdate.status === 'checking'
                  ? tx(language, 'Checking for Updates...', 'আপডেট যাচাই হচ্ছে...')
                  : appUpdate.status === 'updating'
                  ? tx(language, 'Updating...', 'আপডেট হচ্ছে...')
                  : tx(language, 'Check for Updates', 'আপডেট যাচাই করুন')}
              </span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC]/70 p-4 space-y-1">
              <div className="text-[11px] font-semibold text-gray-500">
                {tx(language, 'Current Application Version', 'বর্তমান অ্যাপ্লিকেশন সংস্করণ')}
              </div>
              <div data-testid="about-current-version" className="text-sm font-bold text-[#29352D] font-mono">
                {formatVersionDisplay(appUpdate.currentVersion, appUpdate.currentBuildId)}
              </div>
            </div>

            <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC]/70 p-4 space-y-1">
              <div className="text-[11px] font-semibold text-gray-500">
                {tx(language, 'Latest Available Version', 'সর্বশেষ উপলব্ধ সংস্করণ')}
              </div>
              <div data-testid="about-latest-version" className="text-sm font-bold text-[#536B4D] font-mono">
                {formatVersionDisplay(appUpdate.latestVersion, appUpdate.latestBuildId)}
              </div>
            </div>

            <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC]/70 p-4 space-y-1">
              <div className="text-[11px] font-semibold text-gray-500">
                {tx(language, 'Last Update Date', 'সর্বশেষ আপডেটের তারিখ')}
              </div>
              <div data-testid="about-last-update-date" className="text-sm font-bold text-[#29352D]">
                {formatDateTimeDisplay(appUpdate.lastUpdatedAt || appUpdate.currentBuildDate, '—')}
              </div>
            </div>

            <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC]/70 p-4 space-y-1">
              <div className="text-[11px] font-semibold text-gray-500">
                {tx(language, 'Update Status', 'আপডেট অবস্থা')}
              </div>
              <div data-testid="about-update-status" className="flex items-center gap-1.5 text-sm font-bold">
                {appUpdate.status === 'up_to_date' && (
                  <>
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                    <span className="text-emerald-700">{tx(language, 'Up to date', 'আপ-টু-ডেট')}</span>
                  </>
                )}
                {appUpdate.status === 'checking' && (
                  <>
                    <RefreshCw className="h-4 w-4 animate-spin text-[#536B4D] shrink-0" />
                    <span className="text-[#536B4D]">{tx(language, 'Checking...', 'যাচাই হচ্ছে...')}</span>
                  </>
                )}
                {(appUpdate.status === 'available' || appUpdate.status === 'updating') && (
                  <>
                    <RefreshCw className="h-4 w-4 animate-spin text-[#536B4D] shrink-0" />
                    <span className="text-[#536B4D]">{tx(language, 'Updating...', 'আপডেট হচ্ছে...')}</span>
                  </>
                )}
                {appUpdate.status === 'waiting_safe_window' && (
                  <>
                    <Clock className="h-4 w-4 text-amber-600 shrink-0" />
                    <span className="text-amber-700">{tx(language, 'Waiting for active task', 'চলমান কাজের পর আপডেট হবে')}</span>
                  </>
                )}
                {appUpdate.status === 'error' && (
                  <>
                    <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" />
                    <span className="text-amber-800">{tx(language, 'Check deferred', 'যাচাই স্থগিত')}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          {appUpdate.errorMessage && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              {appUpdate.errorMessage}
            </div>
          )}

          <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC]/40 p-4 text-xs text-gray-600 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span>
              {tx(
                language,
                'Updates are automatically detected and applied safely without clearing your login session or society data.',
                'আপনার লগইন সেশন ও সোসাইটির তথ্য অক্ষুণ্ণ রেখেই নতুন আপডেট স্বয়ংক্রিয়ভাবে যাচাই ও প্রয়োগ করা হয়।'
              )}
            </span>
            <span className="font-mono text-[11px] text-gray-500 shrink-0">
              {tx(language, 'Last checked:', 'সর্বশেষ যাচাই:')}{' '}
              {appUpdate.lastCheckedAt ? formatDateTimeDisplay(appUpdate.lastCheckedAt, '—') : tx(language, 'Just now', 'এইমাত্র')}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
