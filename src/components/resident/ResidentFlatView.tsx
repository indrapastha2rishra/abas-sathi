/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { formatDateDisplay } from '../../utils/dateFormat';
import { translateStatus, tx } from '../../utils/i18n';
import {
  RESIDENT_OWNERSHIP_TYPES,
  buildResidentOwnershipDraft,
  normId,
  normText,
  validateAndNormalizeResidentOwnershipUpdate,
  type ResidentOwnershipEditableFields,
} from '../../utils/residentPortalHelpers';
import {
  Home,
  Shield,
  Building,
  Zap,
  Users,
  RefreshCw,
  Download,
  AlertCircle,
  Loader2,
  Pencil,
  CheckCircle2,
  Upload,
  X,
} from 'lucide-react';

export const ResidentFlatView: React.FC = () => {
  const {
    language,
    residentProperty,
    residentOwnershipId,
    isAdminResidentPreview,
    ownerships,
    owners,
    tenants,
    propertyUtilities,
    currentUser,
    getPrivateFile,
    uploadPrivateFile,
    updateResidentOwnershipRecord,
    refreshActiveData,
    isRefreshingData,
    isDashboardLoading,
    dataLoadError,
  } = useApp();

  const [docError, setDocError] = useState('');
  const [downloadingDoc, setDownloadingDoc] = useState(false);
  const [isEditingOwnership, setIsEditingOwnership] = useState(false);
  const [ownershipDraft, setOwnershipDraft] = useState<ResidentOwnershipEditableFields>(() =>
    buildResidentOwnershipDraft(null)
  );
  const [selectedDeedFile, setSelectedDeedFile] = useState<File | null>(null);
  const [savingOwnership, setSavingOwnership] = useState(false);
  const [ownershipSaveError, setOwnershipSaveError] = useState('');
  const [ownershipSaveSuccess, setOwnershipSaveSuccess] = useState('');

  const pid = residentProperty?.PropertyID || currentUser.PropertyID || '';
  const effectiveOwnershipId = residentOwnershipId ?? currentUser.Ownership_ID;

  const propertyOwnerships = useMemo(
    () => (ownerships || []).filter((o) => normId(o.PropertyID) === normId(pid)),
    [ownerships, pid]
  );

  const myOwnership = useMemo(
    () =>
      (effectiveOwnershipId
        ? propertyOwnerships.find((o) => normId(o.Ownership_ID) === normId(effectiveOwnershipId))
        : undefined) ||
      propertyOwnerships.find((o) => normText(o.Ownership_Status) === 'current') ||
      propertyOwnerships[0],
    [propertyOwnerships, effectiveOwnershipId]
  );

  const myOwner = useMemo(
    () => (owners || []).find((o) => normId(o.OwnerID) === normId(myOwnership?.OwnerID)),
    [owners, myOwnership?.OwnerID]
  );

  const myUtilities = useMemo(
    () => (propertyUtilities || []).filter((u) => normId(u.PropertyID) === normId(pid)),
    [propertyUtilities, pid]
  );

  const myTenants = useMemo(
    () =>
      (tenants || []).filter((t) => {
        if (normId(t.PropertyID) !== normId(pid)) return false;
        if (effectiveOwnershipId && t.Ownership_ID && normId(t.Ownership_ID) !== normId(effectiveOwnershipId)) {
          return false;
        }
        return true;
      }),
    [tenants, pid, effectiveOwnershipId]
  );

  const handleOpenDocument = async (fileRef: string, label: string) => {
    const cleanRef = String(fileRef || '').trim();
    if (!cleanRef) return;
    setDocError('');
    if (/^https?:\/\//i.test(cleanRef)) {
      const a = document.createElement('a');
      a.href = cleanRef;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
      return;
    }
    setDownloadingDoc(true);
    try {
      const r: any = await getPrivateFile(cleanRef, pid);
      const bytes = Uint8Array.from(atob(r.data.base64), (c) => c.charCodeAt(0));
      const blob = new Blob([bytes], { type: r.data.mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = r.data.fileName || `${label}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setDocError(err?.message || tx(language, 'Unable to download document or access denied.', 'নথি ডাউনলোড করা যায়নি বা প্রবেশাধিকার প্রত্যাখ্যাত হয়েছে।'));
    } finally {
      setDownloadingDoc(false);
    }
  };

  const canEditOwnership = Boolean(
    !isAdminResidentPreview &&
      myOwnership?.Ownership_ID &&
      !['transferred', 'historical', 'previous', 'inactive'].includes(normText(myOwnership.Ownership_Status))
  );

  const handleStartEditOwnership = () => {
    if (!myOwnership) return;
    setOwnershipDraft(buildResidentOwnershipDraft(myOwnership));
    setSelectedDeedFile(null);
    setOwnershipSaveError('');
    setOwnershipSaveSuccess('');
    setIsEditingOwnership(true);
  };

  const handleCancelEditOwnership = () => {
    setIsEditingOwnership(false);
    setSelectedDeedFile(null);
    setOwnershipSaveError('');
  };

  const handleSaveOwnership = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!myOwnership?.Ownership_ID) return;
    setOwnershipSaveError('');
    setOwnershipSaveSuccess('');

    const check = validateAndNormalizeResidentOwnershipUpdate(ownershipDraft);
    if (!check.valid) {
      setOwnershipSaveError(check.error);
      return;
    }

    setSavingOwnership(true);
    try {
      await updateResidentOwnershipRecord(myOwnership.Ownership_ID, check.payload);
      if (selectedDeedFile) {
        await uploadPrivateFile(
          selectedDeedFile,
          'Ownership Document',
          pid,
          myOwnership.OwnerID,
          'ownershipHistory',
          myOwnership.Ownership_ID
        );
      }
      setIsEditingOwnership(false);
      setSelectedDeedFile(null);
      setOwnershipSaveSuccess(
        tx(language, 'Ownership Title & Municipal Records updated successfully.', 'মালিকানা স্বত্ব ও পৌরসভা সংক্রান্ত তথ্য সফলভাবে আপডেট হয়েছে।')
      );
    } catch (err: any) {
      setOwnershipSaveError(
        err?.message || tx(language, 'Unable to update Ownership Title & Municipal Records. Please retry.', 'মালিকানা স্বত্ব ও পৌরসভার তথ্য আপডেট করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।')
      );
    } finally {
      setSavingOwnership(false);
    }
  };

  if (!residentProperty) {
    if ((isDashboardLoading || isRefreshingData) && !dataLoadError) {
      return (
        <div role="status" className="rounded-2xl border border-[#E8E1D4] bg-white p-8 text-center space-y-3">
          <Loader2 className="h-8 w-8 text-[#536B4D] animate-spin mx-auto" />
          <h2 className="text-base font-bold text-[#29352D]">{tx(language, 'Loading Flat & Ownership Details…', 'ফ্ল্যাট ও মালিকানার তথ্য লোড হচ্ছে…')}</h2>
        </div>
      );
    }
    return (
      <div className="rounded-2xl border border-[#E8E1D4] bg-white p-8 text-center space-y-3">
        {dataLoadError ? (
          <AlertCircle className="h-8 w-8 text-red-600 mx-auto" />
        ) : (
          <Home className="h-8 w-8 text-[#536B4D]/60 mx-auto" />
        )}
        <h2 className="text-base font-bold text-[#29352D]">
          {dataLoadError || tx(language, 'No Flat Linked to Your Account', 'আপনার অ্যাকাউন্টের সাথে কোনো ফ্ল্যাট যুক্ত নেই')}
        </h2>
        <p className="text-xs text-gray-500">
          {dataLoadError
            ? tx(language, 'Please contact your Society Admin to verify your Property ID and Ownership ID in User Master, or retry syncing.', 'অনুগ্রহ করে ইউজার মাস্টারে আপনার প্রপার্টি আইডি ও ওনারশিপ আইডি যাচাই করতে অ্যাডমিনের সাথে যোগাযোগ করুন অথবা পুনরায় সিঙ্ক করুন।')
            : tx(language, 'Please contact your Society Admin to link your Property ID and Ownership ID in User Master.', 'ইউজার মাস্টারে আপনার প্রপার্টি আইডি ও ওনারশিপ আইডি যুক্ত করতে অনুগ্রহ করে সোসাইটি অ্যাডমিনের সাথে যোগাযোগ করুন।')}
        </p>
        <button
          type="button"
          onClick={() => void refreshActiveData()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#536B4D] px-4 py-2 text-xs font-bold text-white cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isRefreshingData ? 'animate-spin' : ''}`} />
          <span>{dataLoadError ? tx(language, 'Retry', 'পুনরায় চেষ্টা করুন') : tx(language, 'Sync Live Sheet', 'লাইভ শিট সিঙ্ক করুন')}</span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="border-b border-[#E8E1D4] pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#29352D] flex items-center gap-2">
            <Home className="h-5 w-5 text-[#536B4D]" />
            {tx(language, 'My Flat Details', 'আমার ফ্ল্যাটের বিবরণ')}
          </h1>
          <p className="text-xs text-gray-500">
            {tx(language, 'Live Property Master, Ownership History, Utility Meters, and Occupancy records', 'প্রপার্টি মাস্টার, মালিকানার ইতিহাস, ইউটিলিটি মিটার ও বসবাসের লাইভ তথ্য')}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refreshActiveData()}
          disabled={isRefreshingData}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#E8E1D4] bg-white px-3.5 py-2 text-xs font-semibold text-[#536B4D] hover:bg-[#F7F4EC] cursor-pointer self-start"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isRefreshingData ? 'animate-spin' : ''}`} />
          <span>{isRefreshingData ? tx(language, 'Refreshing…', 'রিফ্রেশ হচ্ছে…') : tx(language, 'Refresh Live Data', 'লাইভ ডেটা রিফ্রেশ করুন')}</span>
        </button>
      </div>

      {docError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{docError}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Flat Physical Specs */}
        <div className="rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs space-y-4">
          <div className="flex items-center justify-between border-b border-[#E8E1D4] pb-3">
            <h3 className="font-bold text-sm text-[#29352D] flex items-center gap-2">
              <Building className="h-4 w-4 text-[#536B4D]" />
              {tx(language, 'Physical Specifications', 'ভৌত ও আয়তন বিবরণ')}
            </h3>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
              {translateStatus(residentProperty.Occupancy_Status || 'Active', language)}
            </span>
          </div>

          <div className="space-y-2.5 text-xs">
            <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
              <span className="text-gray-500">{tx(language, 'Flat Number (Property ID):', 'ফ্ল্যাট নম্বর (প্রপার্টি আইডি):')}</span>
              <span className="font-bold text-[#29352D] text-sm">
                {residentProperty.Flat_No} <span className="font-mono text-xs text-gray-500">({residentProperty.PropertyID})</span>
              </span>
            </div>
            <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
              <span className="text-gray-500">{tx(language, 'Block / Tower:', 'ব্লক / টাওয়ার:')}</span>
              <span className="font-semibold text-[#536B4D]">{residentProperty.Block_Tower || '—'}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
              <span className="text-gray-500">{tx(language, 'Floor:', 'তলা:')}</span>
              <span className="font-medium text-[#29352D]">{tx(language, 'Floor', 'তলা')} {residentProperty.Floor_No ?? '—'}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
              <span className="text-gray-500">{tx(language, 'Flat Configuration:', 'ফ্ল্যাটের ধরন:')}</span>
              <span className="font-bold text-[#29352D]">{residentProperty.Property_Type || '—'}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
              <span className="text-gray-500">{tx(language, 'Carpet Area:', 'কার্পেট এলাকা:')}</span>
              <span className="font-medium">{residentProperty.Carpet_Area ?? '—'} Sq.Ft.</span>
            </div>
            <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
              <span className="text-gray-500">{tx(language, 'Allocated Common Area:', 'বরাদ্দকৃত কমন এলাকা:')}</span>
              <span className="font-medium">{residentProperty.Allocated_Common_Area ?? '—'} Sq.Ft.</span>
            </div>
            <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
              <span className="text-gray-500">{tx(language, 'Structural Area:', 'স্ট্রাকচারাল এলাকা:')}</span>
              <span className="font-bold text-[#536B4D] text-sm">{residentProperty.Structural_Area ?? '—'} Sq.Ft.</span>
            </div>
            <div className="flex justify-between py-1">
              <span className="text-gray-500 font-bold">{tx(language, 'Super Built-up Area:', 'সুপার বিল্ট-আপ এলাকা:')}</span>
              <span className="font-bold text-[#536B4D]">{residentProperty.Super_Built_up_Area ?? '—'} Sq.Ft.</span>
            </div>
          </div>
        </div>

        {/* Legal Title & Municipal Records */}
        <div className="rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-[#E8E1D4] pb-3">
            <h3 className="font-bold text-sm text-[#29352D] flex items-center gap-2">
              <Shield className="h-4 w-4 text-[#536B4D]" />
              {tx(language, 'Ownership Title & Municipal Records', 'মালিকানা স্বত্ব ও পৌরসভার রেকর্ড')}
            </h3>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#536B4D]/10 text-[#536B4D]">
                {translateStatus(myOwnership?.Ownership_Status || 'Linked', language)}
              </span>
              {canEditOwnership && !isEditingOwnership && (
                <button
                  type="button"
                  onClick={handleStartEditOwnership}
                  aria-label={tx(language, 'Edit Ownership Title & Municipal Records', 'মালিকানা স্বত্ব ও পৌরসভার রেকর্ড সম্পাদনা করুন')}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E8E1D4] bg-[#F7F4EC] px-2.5 py-1 text-[11px] font-semibold text-[#536B4D] hover:bg-[#EFE9DC] transition-colors cursor-pointer"
                >
                  <Pencil className="h-3 w-3" />
                  <span>{tx(language, 'Edit', 'সম্পাদনা')}</span>
                </button>
              )}
            </div>
          </div>

          {ownershipSaveSuccess && !isEditingOwnership && (
            <div
              role="status"
              className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 flex items-center gap-2"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{ownershipSaveSuccess}</span>
            </div>
          )}

          {isEditingOwnership ? (
            <form onSubmit={handleSaveOwnership} className="space-y-3 text-xs">
              {ownershipSaveError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 flex items-center gap-2"
                >
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{ownershipSaveError}</span>
                </div>
              )}

              <div className="rounded-xl bg-[#F7F4EC] border border-[#E8E1D4] px-3 py-2 space-y-1 text-[11px] text-gray-600">
                <div className="flex justify-between">
                  <span>{tx(language, 'Registered Owner:', 'নিবন্ধিত মালিক:')}</span>
                  <strong className="text-[#29352D]">{myOwner?.Owner_Name || currentUser.Full_Name || '—'}</strong>
                </div>
                <div className="flex justify-between">
                  <span>{tx(language, 'Ownership ID & Share:', 'ওনারশিপ আইডি ও অংশ:')}</span>
                  <span className="font-mono text-[#29352D]">
                    {myOwnership?.Ownership_ID || effectiveOwnershipId} · {myOwnership?.Ownership_Share ?? 100}%
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="res-ownership-type" className="block font-semibold text-[#29352D] mb-1">
                    {tx(language, 'Ownership Type', 'মালিকানার ধরন')}
                  </label>
                  <select
                    id="res-ownership-type"
                    value={ownershipDraft.Ownership_Type}
                    onChange={(e) =>
                      setOwnershipDraft((prev) => ({
                        ...prev,
                        Ownership_Type: e.target.value as ResidentOwnershipEditableFields['Ownership_Type'],
                      }))
                    }
                    className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-xs font-medium text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                  >
                    {RESIDENT_OWNERSHIP_TYPES.map((typeOption) => (
                      <option key={typeOption} value={typeOption}>
                        {typeOption}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="res-deed-no" className="block font-semibold text-[#29352D] mb-1">
                    {tx(language, 'Registered Deed Number', 'নিবন্ধিত দলিল নম্বর')}
                  </label>
                  <input
                    id="res-deed-no"
                    type="text"
                    value={ownershipDraft.Deed_No}
                    onChange={(e) => setOwnershipDraft((prev) => ({ ...prev, Deed_No: e.target.value }))}
                    placeholder="e.g., DEED-2026-104"
                    maxLength={100}
                    className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-xs font-mono text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                  />
                </div>

                <div>
                  <label htmlFor="res-assessee-no" className="block font-semibold text-[#29352D] mb-1">
                    {tx(language, 'Municipality Assessee No', 'পৌরসভা অ্যাসেসি নং')}
                  </label>
                  <input
                    id="res-assessee-no"
                    type="text"
                    value={ownershipDraft.Municipality_Assessee_No}
                    onChange={(e) =>
                      setOwnershipDraft((prev) => ({ ...prev, Municipality_Assessee_No: e.target.value }))
                    }
                    placeholder="e.g., KMC-JAD-1001"
                    maxLength={100}
                    className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-xs font-mono text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                  />
                </div>

                <div>
                  <label htmlFor="res-holding-no" className="block font-semibold text-[#29352D] mb-1">
                    {tx(language, 'Municipality Holding No', 'পৌরসভা হোল্ডিং নং')}
                  </label>
                  <input
                    id="res-holding-no"
                    type="text"
                    value={ownershipDraft.Municipality_Holding_No}
                    onChange={(e) =>
                      setOwnershipDraft((prev) => ({ ...prev, Municipality_Holding_No: e.target.value }))
                    }
                    placeholder="e.g., HLD-301"
                    maxLength={100}
                    className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-xs font-mono text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                  />
                </div>

                <div>
                  <label htmlFor="res-khatian" className="block font-semibold text-[#29352D] mb-1">
                    {tx(language, 'Khatian No', 'খতিয়ান নং')}
                  </label>
                  <input
                    id="res-khatian"
                    type="text"
                    value={ownershipDraft.Khatian}
                    onChange={(e) => setOwnershipDraft((prev) => ({ ...prev, Khatian: e.target.value }))}
                    placeholder="e.g., KH-452"
                    maxLength={100}
                    className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-xs font-mono text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                  />
                </div>

                <div>
                  <label htmlFor="res-jl-no" className="block font-semibold text-[#29352D] mb-1">
                    {tx(language, 'JL Number', 'জে.এল. নম্বর')}
                  </label>
                  <input
                    id="res-jl-no"
                    type="text"
                    value={ownershipDraft.JL_No}
                    onChange={(e) => setOwnershipDraft((prev) => ({ ...prev, JL_No: e.target.value }))}
                    placeholder="e.g., JL-19"
                    maxLength={100}
                    className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-xs font-mono text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="res-ownership-remarks" className="block font-semibold text-[#29352D] mb-1">
                  {tx(language, 'Remarks', 'মন্তব্য')}
                </label>
                <input
                  id="res-ownership-remarks"
                  type="text"
                  value={ownershipDraft.Remarks}
                  onChange={(e) => setOwnershipDraft((prev) => ({ ...prev, Remarks: e.target.value }))}
                  placeholder={tx(language, 'Optional mutation or municipal reference notes', 'ঐচ্ছিক মিউটেশন বা পৌরসভা সংক্রান্ত নোট')}
                  maxLength={300}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-xs text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                />
              </div>

              <div>
                <label htmlFor="res-title-deed-file" className="block font-semibold text-[#29352D] mb-1">
                  {tx(language, 'Title Deed Document (Optional Upload: PDF, JPG, PNG)', 'দলিলের নথি (ঐচ্ছিক আপলোড: PDF, JPG, PNG)')}
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <label
                    htmlFor="res-title-deed-file"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-1.5 text-xs font-semibold text-[#536B4D] hover:bg-[#EFE9DC] cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>{selectedDeedFile ? selectedDeedFile.name : tx(language, 'Choose Document', 'নথি নির্বাচন করুন')}</span>
                  </label>
                  <input
                    id="res-title-deed-file"
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png"
                    className="sr-only"
                    onChange={(e) => setSelectedDeedFile(e.target.files?.[0] || null)}
                  />
                  {selectedDeedFile && (
                    <button
                      type="button"
                      onClick={() => setSelectedDeedFile(null)}
                      className="inline-flex items-center gap-1 text-[11px] text-gray-500 hover:text-red-700 cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                      <span>{tx(language, 'Clear', 'মুছুন')}</span>
                    </button>
                  )}
                  {!selectedDeedFile && myOwnership?.Owner_Document && (
                    <span className="text-[11px] text-gray-500">{tx(language, 'Current document linked', 'বর্তমান নথি যুক্ত আছে')}</span>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E8E1D4]">
                <button
                  type="button"
                  onClick={handleCancelEditOwnership}
                  disabled={savingOwnership}
                  className="rounded-xl border border-[#E8E1D4] px-3.5 py-2 text-xs font-semibold text-[#29352D] hover:bg-neutral-100 cursor-pointer disabled:opacity-50"
                >
                  {tx(language, 'Cancel', 'বাতিল')}
                </button>
                <button
                  type="submit"
                  disabled={savingOwnership}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#536B4D] px-4 py-2 text-xs font-bold text-white hover:bg-[#3F523A] cursor-pointer disabled:opacity-50"
                >
                  {savingOwnership && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{savingOwnership ? tx(language, 'Saving…', 'সংরক্ষণ হচ্ছে…') : tx(language, 'Save Changes', 'পরিবর্তন সংরক্ষণ করুন')}</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-2.5 text-xs">
              <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
                <span className="text-gray-500">{tx(language, 'Registered Owner:', 'নিবন্ধিত মালিক:')}</span>
                <span className="font-bold text-[#29352D]">{myOwner?.Owner_Name || currentUser.Full_Name || '—'}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
                <span className="text-gray-500">{tx(language, 'Contact (Mobile / Email):', 'যোগাযোগ (মোবাইল / ইমেইল):')}</span>
                <span className="font-medium text-[#29352D]">
                  {myOwner?.Mobile_No || currentUser.Mobile_No || '—'} · {myOwner?.Email_ID || currentUser.Email_ID || '—'}
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
                <span className="text-gray-500">{tx(language, 'Ownership ID & Start:', 'ওনারশিপ আইডি ও শুরুর তারিখ:')}</span>
                <span className="font-mono text-[#29352D]">
                  {myOwnership?.Ownership_ID || effectiveOwnershipId || '—'} ({formatDateDisplay(myOwnership?.Ownership_Start_Date, '—')})
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
                <span className="text-gray-500">{tx(language, 'Ownership Share:', 'মালিকানার অংশ:')}</span>
                <span className="font-semibold text-[#29352D]">
                  {myOwnership?.Ownership_Share ?? 100}% ({myOwnership?.Ownership_Type || '—'})
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
                <span className="text-gray-500">{tx(language, 'Registered Deed Number:', 'নিবন্ধিত দলিল নম্বর:')}</span>
                <span className="font-mono font-bold text-[#C97958]">{myOwnership?.Deed_No || '—'}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
                <span className="text-gray-500">{tx(language, 'Assessee / Holding No:', 'অ্যাসেসি / হোল্ডিং নং:')}</span>
                <span className="font-mono">
                  {myOwnership?.Municipality_Assessee_No || '—'} / {myOwnership?.Municipality_Holding_No || '—'}
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
                <span className="text-gray-500">{tx(language, 'Khatian & JL Number:', 'খতিয়ান ও জে.এল. নং:')}</span>
                <span className="font-mono">
                  {myOwnership?.Khatian || '—'} (JL: {myOwnership?.JL_No || '—'})
                </span>
              </div>
              {myOwnership?.Remarks && (
                <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60 gap-4">
                  <span className="text-gray-500 shrink-0">{tx(language, 'Remarks:', 'মন্তব্য:')}</span>
                  <span className="text-right text-[#29352D]">{myOwnership.Remarks}</span>
                </div>
              )}
              <div className="flex justify-between items-center py-1">
                <span className="text-gray-500">{tx(language, 'Title Deed Document:', 'দলিল নথি:')}</span>
                {myOwnership?.Owner_Document ? (
                  <button
                    type="button"
                    disabled={downloadingDoc}
                    onClick={() => void handleOpenDocument(myOwnership.Owner_Document, `Deed-${residentProperty.Flat_No}`)}
                    className="inline-flex items-center gap-1 font-semibold text-[#536B4D] hover:underline cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{downloadingDoc ? tx(language, 'Opening…', 'খোলা হচ্ছে…') : tx(language, 'Download Document', 'নথি ডাউনলোড করুন')}</span>
                  </button>
                ) : (
                  <span className="text-gray-400">{tx(language, 'Not uploaded', 'আপলোড করা হয়নি')}</span>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Property Utility Details */}
      <div className="rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs space-y-4">
        <div className="flex items-center justify-between border-b border-[#E8E1D4] pb-3">
          <h3 className="font-bold text-sm text-[#29352D] flex items-center gap-2">
            <Zap className="h-4 w-4 text-[#536B4D]" />
            {tx(language, 'Utility Meters & Connections (Property Utility Details)', 'ইউটিলিটি মিটার ও সংযোগের বিবরণ')}
          </h3>
          <span className="text-xs text-gray-500">{myUtilities.length} {tx(language, 'Record(s)', 'টি রেকর্ড')}</span>
        </div>

        {myUtilities.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F7F4EC] text-[#29352D]">
                <tr>
                  <th className="px-3 py-2 font-semibold">{tx(language, 'Utility Type', 'ইউটিলিটির ধরন')}</th>
                  <th className="px-3 py-2 font-semibold">{tx(language, 'Consumer ID', 'কনজিউমার আইডি')}</th>
                  <th className="px-3 py-2 font-semibold">{tx(language, 'Installation No', 'ইনস্টলেশন নং')}</th>
                  <th className="px-3 py-2 font-semibold">{tx(language, 'Meter No', 'মিটার নং')}</th>
                  <th className="px-3 py-2 font-semibold">{tx(language, 'Effective From', 'কার্যকর তারিখ')}</th>
                  <th className="px-3 py-2 font-semibold">{tx(language, 'Status', 'স্ট্যাটাস')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8E1D4]">
                {myUtilities.map((u) => (
                  <tr key={u.Utility_ID}>
                    <td className="px-3 py-2.5 font-semibold text-[#29352D]">{u.Utility_Type}</td>
                    <td className="px-3 py-2.5 font-mono">{u.Consumer_ID || '—'}</td>
                    <td className="px-3 py-2.5 font-mono">{u.Installation_No || '—'}</td>
                    <td className="px-3 py-2.5 font-mono font-semibold text-[#536B4D]">{u.Meter_No || '—'}</td>
                    <td className="px-3 py-2.5 text-gray-600">{formatDateDisplay(u.Effective_From, '—')}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          normText(u.Status) === 'disconnected'
                            ? 'bg-red-100 text-red-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {translateStatus(u.Status || 'Active', language)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-gray-500 italic">{tx(language, 'No utility meter records registered for this flat.', 'এই ফ্ল্যাটের জন্য কোনো ইউটিলিটি মিটার রেকর্ড নথিভুক্ত নেই।')}</p>
        )}
      </div>

      {/* Tenant Details (if any) */}
      {myTenants.length > 0 && (
        <div className="rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs space-y-4">
          <div className="flex items-center justify-between border-b border-[#E8E1D4] pb-3">
            <h3 className="font-bold text-sm text-[#29352D] flex items-center gap-2">
              <Users className="h-4 w-4 text-[#536B4D]" />
              {tx(language, 'Registered Tenant Details', 'নিবন্ধিত ভাড়াটিয়ার বিবরণ')}
            </h3>
            <span className="text-xs text-gray-500">{myTenants.length} {tx(language, 'Tenant Record(s)', 'টি ভাড়াটিয়া রেকর্ড')}</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            {myTenants.map((ten) => (
              <div key={ten.Tenant_ID} className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] p-4 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#29352D] text-sm">{ten.Tenant_Name}</span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white border border-[#E8E1D4] text-[#536B4D]">
                    {translateStatus(ten.Status, language)}
                  </span>
                </div>
                <p className="text-gray-600">{tx(language, 'Mobile:', 'মোবাইল:')} {ten.Mobile_No || '—'} · {tx(language, 'Email:', 'ইমেইল:')} {ten.Email_ID || '—'}</p>
                <p className="text-gray-500">
                  {tx(language, 'Occupancy:', 'বসবাসকাল:')} {formatDateDisplay(ten.Occupancy_Start_Date, '—')} {tx(language, 'to', 'থেকে')} {formatDateDisplay(ten.Occupancy_End_Date, tx(language, 'Present', 'বর্তমান'))}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
