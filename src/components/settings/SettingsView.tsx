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
import { formatDateDisplay, formatDateTimeDisplay } from '../../utils/dateFormat';
import { tx, translateRole, translateStatus } from '../../utils/i18n';
import {
  Settings,
  CloudCog,
  Users,
  Building2,
  ShieldCheck,
  History,
  Copy,
  Check,
  Download,
  ExternalLink,
  Save,
  Key,
} from 'lucide-react';

export const SettingsView: React.FC<{ initialSubTab?: string }> = ({ initialSubTab = 'google' }) => {
  const {
    googleConfig,
    updateGoogleConfig,
    societySettings,
    updateSocietySettings,
    currentUser,
    users,
    auditLogs,
    preventiveMaintenance,
    properties,
    language,
    t,
  } = useApp();

  const [activeTab, setActiveTab] = useState<'google' | 'users' | 'apartment' | 'maintenance' | 'audit' | 'role_permissions' | 'master' | 'documents' | 'backup'>( 
    initialSubTab === 'settings_users'
      ? 'users'
      : initialSubTab === 'settings_apartment'
      ? 'apartment'
      : initialSubTab === 'settings_maintenance'
      ? 'maintenance'
      : initialSubTab === 'settings_audit'
      ? 'audit'
      : initialSubTab === 'settings_role_permissions'
      ? 'role_permissions'
      : initialSubTab === 'settings_master'
      ? 'master'
      : 'google'
  );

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
        <button
          onClick={() => setActiveTab('users')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'users' ? 'bg-white text-[#536B4D] shadow-xs' : 'text-[#29352D]/70'
          }`}
        >
          {tx(language, 'User & Role Management', 'ব্যবহারকারী ও ভূমিকা পরিচালনা')}
        </button>
        <button
          onClick={() => setActiveTab('master')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${activeTab === 'master' ? 'bg-white text-[#536B4D] shadow-xs' : 'text-[#29352D]/70'}`}
        >
          {t.navMasterData}
        </button>
        <button
          onClick={() => setActiveTab('role_permissions')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'role_permissions' ? 'bg-white text-[#536B4D] shadow-xs' : 'text-[#29352D]/70'
          }`}
        >
          {t.navRolePermissions}
        </button>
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
        {currentUser.Role === 'Admin' && <button onClick={() => setActiveTab('backup')} className={`px-3.5 py-2 rounded-xl text-xs font-bold ${activeTab==='backup'?'bg-white text-[#536B4D] shadow-xs':'text-[#29352D]/70'}`}>{tx(language, 'Backup & Restore', 'ব্যাকআপ ও পুনরুদ্ধার')}</button>}
      </div>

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
                disabled={currentUser.Role !== 'Admin'}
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
                disabled={currentUser.Role !== 'Admin'}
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
                disabled={currentUser.Role !== 'Admin'}
                placeholder="e.g. KOL/ACT/2024/0001"
                className="w-full rounded-xl border border-[#E8E1D4] bg-white px-3 py-2 text-[#29352D] disabled:bg-neutral-100"
              />
            </div>

            <div className="flex items-center justify-between pt-2">
              <span className="text-[11px] text-gray-500">
                {currentUser.Role === 'Admin'
                  ? tx(language, 'Changes are saved directly to Society Master.', 'পরিবর্তনগুলো সরাসরি সোসাইটি মাস্টারে সংরক্ষিত হয়।')
                  : tx(language, 'Only Admin can modify Society Profile settings.', 'শুধুমাত্র অ্যাডমিন সোসাইটি প্রোফাইল সেটিংস পরিবর্তন করতে পারেন।')}
              </span>
              {currentUser.Role === 'Admin' && (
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
      {activeTab === 'users' && (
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
      {activeTab === 'role_permissions' && <RolePermissionManager />}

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
      {activeTab === 'master' && currentUser.Role !== 'Resident' && <MasterDataManager />}
      {activeTab === 'documents' && <DocumentCenter />}
      {activeTab === 'backup' && currentUser.Role === 'Admin' && <BackupManager />}
    </div>
  );
};
