/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { formatDateDisplay } from '../../utils/dateFormat';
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
    residentProperty,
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

  const propertyOwnerships = useMemo(
    () => (ownerships || []).filter((o) => normId(o.PropertyID) === normId(pid)),
    [ownerships, pid]
  );

  const myOwnership = useMemo(
    () =>
      (currentUser.Ownership_ID
        ? propertyOwnerships.find((o) => normId(o.Ownership_ID) === normId(currentUser.Ownership_ID))
        : undefined) ||
      propertyOwnerships.find((o) => normText(o.Ownership_Status) === 'current') ||
      propertyOwnerships[0],
    [propertyOwnerships, currentUser.Ownership_ID]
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
        if (currentUser.Ownership_ID && t.Ownership_ID && normId(t.Ownership_ID) !== normId(currentUser.Ownership_ID)) {
          return false;
        }
        return true;
      }),
    [tenants, pid, currentUser.Ownership_ID]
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
      setDocError(err?.message || 'Unable to download document or access denied.');
    } finally {
      setDownloadingDoc(false);
    }
  };

  const canEditOwnership = Boolean(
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
      setOwnershipSaveSuccess('Ownership Title & Municipal Records updated successfully.');
    } catch (err: any) {
      setOwnershipSaveError(err?.message || 'Unable to update Ownership Title & Municipal Records. Please retry.');
    } finally {
      setSavingOwnership(false);
    }
  };

  if (!residentProperty) {
    if ((isDashboardLoading || isRefreshingData) && !dataLoadError) {
      return (
        <div role="status" className="rounded-2xl border border-[#E8E1D4] bg-white p-8 text-center space-y-3">
          <Loader2 className="h-8 w-8 text-[#536B4D] animate-spin mx-auto" />
          <h2 className="text-base font-bold text-[#29352D]">Loading Flat & Ownership Details…</h2>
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
          {dataLoadError || 'No Flat Linked to Your Account'}
        </h2>
        <p className="text-xs text-gray-500">
          {dataLoadError
            ? 'Please contact your Society Admin to verify your Property ID and Ownership ID in User Master, or retry syncing.'
            : 'Please contact your Society Admin to link your Property ID and Ownership ID in User Master.'}
        </p>
        <button
          type="button"
          onClick={() => void refreshActiveData()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#536B4D] px-4 py-2 text-xs font-bold text-white cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isRefreshingData ? 'animate-spin' : ''}`} />
          <span>{dataLoadError ? 'Retry' : 'Sync Live Sheet'}</span>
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
            My Flat Details / আমার ফ্ল্যাটের বিবরণ
          </h1>
          <p className="text-xs text-gray-500">
            Live Property Master, Ownership History, Utility Meters, and Occupancy records
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refreshActiveData()}
          disabled={isRefreshingData}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#E8E1D4] bg-white px-3.5 py-2 text-xs font-semibold text-[#536B4D] hover:bg-[#F7F4EC] cursor-pointer self-start"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isRefreshingData ? 'animate-spin' : ''}`} />
          <span>{isRefreshingData ? 'Refreshing…' : 'Refresh Live Data'}</span>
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
              Physical Specifications
            </h3>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
              {residentProperty.Occupancy_Status || 'Active'}
            </span>
          </div>

          <div className="space-y-2.5 text-xs">
            <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
              <span className="text-gray-500">Flat Number (Property ID):</span>
              <span className="font-bold text-[#29352D] text-sm">
                {residentProperty.Flat_No} <span className="font-mono text-xs text-gray-500">({residentProperty.PropertyID})</span>
              </span>
            </div>
            <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
              <span className="text-gray-500">Block / Tower:</span>
              <span className="font-semibold text-[#536B4D]">{residentProperty.Block_Tower || '—'}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
              <span className="text-gray-500">Floor:</span>
              <span className="font-medium text-[#29352D]">Floor {residentProperty.Floor_No ?? '—'}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
              <span className="text-gray-500">Flat Configuration:</span>
              <span className="font-bold text-[#29352D]">{residentProperty.Property_Type || '—'}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
              <span className="text-gray-500">Carpet Area:</span>
              <span className="font-medium">{residentProperty.Carpet_Area ?? '—'} Sq.Ft.</span>
            </div>
            <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
              <span className="text-gray-500">Allocated Common Area:</span>
              <span className="font-medium">{residentProperty.Allocated_Common_Area ?? '—'} Sq.Ft.</span>
            </div>
            <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
              <span className="text-gray-500">Structural Area:</span>
              <span className="font-bold text-[#536B4D] text-sm">{residentProperty.Structural_Area ?? '—'} Sq.Ft.</span>
            </div>
            <div className="flex justify-between py-1">
              <span className="text-gray-500 font-bold">Super Built-up Area:</span>
              <span className="font-bold text-[#536B4D]">{residentProperty.Super_Built_up_Area ?? '—'} Sq.Ft.</span>
            </div>
          </div>
        </div>

        {/* Legal Title & Municipal Records */}
        <div className="rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-[#E8E1D4] pb-3">
            <h3 className="font-bold text-sm text-[#29352D] flex items-center gap-2">
              <Shield className="h-4 w-4 text-[#536B4D]" />
              Ownership Title & Municipal Records
            </h3>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#536B4D]/10 text-[#536B4D]">
                {myOwnership?.Ownership_Status || 'Linked'}
              </span>
              {canEditOwnership && !isEditingOwnership && (
                <button
                  type="button"
                  onClick={handleStartEditOwnership}
                  aria-label="Edit Ownership Title & Municipal Records"
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E8E1D4] bg-[#F7F4EC] px-2.5 py-1 text-[11px] font-semibold text-[#536B4D] hover:bg-[#EFE9DC] transition-colors cursor-pointer"
                >
                  <Pencil className="h-3 w-3" />
                  <span>Edit</span>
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
                  <span>Registered Owner:</span>
                  <strong className="text-[#29352D]">{myOwner?.Owner_Name || currentUser.Full_Name || '—'}</strong>
                </div>
                <div className="flex justify-between">
                  <span>Ownership ID & Share:</span>
                  <span className="font-mono text-[#29352D]">
                    {myOwnership?.Ownership_ID || currentUser.Ownership_ID} · {myOwnership?.Ownership_Share ?? 100}%
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="res-ownership-type" className="block font-semibold text-[#29352D] mb-1">
                    Ownership Type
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
                    Registered Deed Number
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
                    Municipality Assessee No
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
                    Municipality Holding No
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
                    Khatian No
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
                    JL Number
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
                  Remarks
                </label>
                <input
                  id="res-ownership-remarks"
                  type="text"
                  value={ownershipDraft.Remarks}
                  onChange={(e) => setOwnershipDraft((prev) => ({ ...prev, Remarks: e.target.value }))}
                  placeholder="Optional mutation or municipal reference notes"
                  maxLength={300}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-xs text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                />
              </div>

              <div>
                <label htmlFor="res-title-deed-file" className="block font-semibold text-[#29352D] mb-1">
                  Title Deed Document (Optional Upload: PDF, JPG, PNG)
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <label
                    htmlFor="res-title-deed-file"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-1.5 text-xs font-semibold text-[#536B4D] hover:bg-[#EFE9DC] cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>{selectedDeedFile ? selectedDeedFile.name : 'Choose Document'}</span>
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
                      <span>Clear</span>
                    </button>
                  )}
                  {!selectedDeedFile && myOwnership?.Owner_Document && (
                    <span className="text-[11px] text-gray-500">Current document linked</span>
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
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingOwnership}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#536B4D] px-4 py-2 text-xs font-bold text-white hover:bg-[#3F523A] cursor-pointer disabled:opacity-50"
                >
                  {savingOwnership && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{savingOwnership ? 'Saving…' : 'Save Changes'}</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-2.5 text-xs">
              <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
                <span className="text-gray-500">Registered Owner:</span>
                <span className="font-bold text-[#29352D]">{myOwner?.Owner_Name || currentUser.Full_Name || '—'}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
                <span className="text-gray-500">Contact (Mobile / Email):</span>
                <span className="font-medium text-[#29352D]">
                  {myOwner?.Mobile_No || currentUser.Mobile_No || '—'} · {myOwner?.Email_ID || currentUser.Email_ID || '—'}
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
                <span className="text-gray-500">Ownership ID & Start:</span>
                <span className="font-mono text-[#29352D]">
                  {myOwnership?.Ownership_ID || currentUser.Ownership_ID || '—'} ({formatDateDisplay(myOwnership?.Ownership_Start_Date, '—')})
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
                <span className="text-gray-500">Ownership Share:</span>
                <span className="font-semibold text-[#29352D]">
                  {myOwnership?.Ownership_Share ?? 100}% ({myOwnership?.Ownership_Type || '—'})
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
                <span className="text-gray-500">Registered Deed Number:</span>
                <span className="font-mono font-bold text-[#C97958]">{myOwnership?.Deed_No || '—'}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
                <span className="text-gray-500">Assessee / Holding No:</span>
                <span className="font-mono">
                  {myOwnership?.Municipality_Assessee_No || '—'} / {myOwnership?.Municipality_Holding_No || '—'}
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60">
                <span className="text-gray-500">Khatian & JL Number:</span>
                <span className="font-mono">
                  {myOwnership?.Khatian || '—'} (JL: {myOwnership?.JL_No || '—'})
                </span>
              </div>
              {myOwnership?.Remarks && (
                <div className="flex justify-between py-1 border-b border-[#E8E1D4]/60 gap-4">
                  <span className="text-gray-500 shrink-0">Remarks:</span>
                  <span className="text-right text-[#29352D]">{myOwnership.Remarks}</span>
                </div>
              )}
              <div className="flex justify-between items-center py-1">
                <span className="text-gray-500">Title Deed Document:</span>
                {myOwnership?.Owner_Document ? (
                  <button
                    type="button"
                    disabled={downloadingDoc}
                    onClick={() => void handleOpenDocument(myOwnership.Owner_Document, `Deed-${residentProperty.Flat_No}`)}
                    className="inline-flex items-center gap-1 font-semibold text-[#536B4D] hover:underline cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{downloadingDoc ? 'Opening…' : 'Download Document'}</span>
                  </button>
                ) : (
                  <span className="text-gray-400">Not uploaded</span>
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
            Utility Meters & Connections (Property Utility Details)
          </h3>
          <span className="text-xs text-gray-500">{myUtilities.length} Record(s)</span>
        </div>

        {myUtilities.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F7F4EC] text-[#29352D]">
                <tr>
                  <th className="px-3 py-2 font-semibold">Utility Type</th>
                  <th className="px-3 py-2 font-semibold">Consumer ID</th>
                  <th className="px-3 py-2 font-semibold">Installation No</th>
                  <th className="px-3 py-2 font-semibold">Meter No</th>
                  <th className="px-3 py-2 font-semibold">Effective From</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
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
                        {u.Status || 'Active'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-gray-500 italic">No utility meter records registered for this flat.</p>
        )}
      </div>

      {/* Tenant Details (if any) */}
      {myTenants.length > 0 && (
        <div className="rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs space-y-4">
          <div className="flex items-center justify-between border-b border-[#E8E1D4] pb-3">
            <h3 className="font-bold text-sm text-[#29352D] flex items-center gap-2">
              <Users className="h-4 w-4 text-[#536B4D]" />
              Registered Tenant Details
            </h3>
            <span className="text-xs text-gray-500">{myTenants.length} Tenant Record(s)</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            {myTenants.map((ten) => (
              <div key={ten.Tenant_ID} className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] p-4 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#29352D] text-sm">{ten.Tenant_Name}</span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white border border-[#E8E1D4] text-[#536B4D]">
                    {ten.Status}
                  </span>
                </div>
                <p className="text-gray-600">Mobile: {ten.Mobile_No || '—'} · Email: {ten.Email_ID || '—'}</p>
                <p className="text-gray-500">
                  Occupancy: {formatDateDisplay(ten.Occupancy_Start_Date, '—')} to {formatDateDisplay(ten.Occupancy_End_Date, 'Present')}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
