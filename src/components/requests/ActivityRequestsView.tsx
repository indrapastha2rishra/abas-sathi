/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import {
  Wrench,
  PlusCircle,
  Clock,
  CheckCircle2,
  AlertTriangle,
  User,
  MessageSquare,
  Search,
  Filter,
  Check,
  RefreshCw,
  Download,
  AlertCircle,
} from 'lucide-react';
import { ActivityRequestRegister } from '../../types/database';
import { formatDateDisplay } from '../../utils/dateFormat';
import { filterResidentScopedRecords, sortActivityRequestsNewestFirst } from '../../utils/residentPortalHelpers';
import { tx, translateStatus } from '../../utils/i18n';

export const ActivityRequestsView: React.FC = () => {
  const {
    activityRequests,
    createActivityRequest,
    updateActivityRequest,
    activeRole,
    hasPermission,
    currentUser,
    residentProperty,
    residentOwnershipId,
    isAdminResidentPreview,
    uploadPrivateFile,
    getPrivateFile,
    refreshActiveData,
    isRefreshingData,
    dataLoadError,
    language,
    t,
  } = useApp();

  const [activeFilter, setActiveFilter] = useState<'all' | 'pending' | 'in_progress' | 'completed' | 'rejected'>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [actionError, setActionError] = useState('');
  const [createError, setCreateError] = useState('');
  const [editError, setEditError] = useState('');
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [editingRequest, setEditingRequest] = useState<ActivityRequestRegister | null>(null);

  // New Request Form
  const [category, setCategory] = useState<ActivityRequestRegister['Request_Category']>('Plumbing');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<ActivityRequestRegister['Priority']>('Medium');
  const [attachmentFile, setAttachmentFile] = useState<File|null>(null);
  const [savingRequest, setSavingRequest] = useState(false);

  // Editing Form
  const [statusUpdate, setStatusUpdate] = useState<ActivityRequestRegister['Request_Status']>('In Progress');
  const [assignedTo, setAssignedTo] = useState('');
  const [adminRemarks, setAdminRemarks] = useState('');

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingRequest) return;
    setSavingRequest(true);
    setCreateError('');
    setActionError('');
    try {
      const created = await createActivityRequest({ category, subject, description, priority });
      if (attachmentFile) {
        try {
          await uploadPrivateFile(attachmentFile, 'Activity Request Attachment', residentProperty?.PropertyID, undefined, 'activityRequests', created.Request_ID);
        } catch (uploadError:any) {
          setActionError(
            tx(
              language,
              `Request ${created.Request_Number} was saved, but its attachment upload failed: ${uploadError?.message || 'Unknown error'}. You can retry from Settings → Documents.`,
              `রিকোয়েস্ট ${created.Request_Number} সংরক্ষিত হয়েছে, তবে সংযুক্ত ফাইল আপলোড ব্যর্থ হয়েছে: ${uploadError?.message || 'অজানা ত্রুটি'}। সেটিংস → ডকুমেন্টস থেকে পুনরায় চেষ্টা করুন।`
            )
          );
        }
      }
      setIsNewModalOpen(false);
      setSubject('');
      setDescription('');
      setAttachmentFile(null);
    } catch (error:any) {
      setCreateError(error?.message || tx(language, 'Request could not be saved.', 'রিকোয়েস্ট সংরক্ষণ করা যায়নি।'));
    } finally {
      setSavingRequest(false);
    }
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRequest) return;
    setEditError('');
    try {
      await updateActivityRequest(editingRequest.Request_ID, {
        Request_Status: statusUpdate, Assigned_To: assignedTo, Admin_Remarks: adminRemarks,
        Completion_Date: statusUpdate === 'Completed' ? new Date().toISOString().split('T')[0] : null,
        Completion_Proof: statusUpdate === 'Completed' ? null : null,
      });
      setEditingRequest(null);
    } catch (error:any) {
      setEditError(error?.message || tx(language, 'Request update failed.', 'রিকোয়েস্ট আপডেট ব্যর্থ হয়েছে।'));
    }
  };

  const handleOpenAttachment = async (fileRef: string, propId?: string) => {
    const clean = String(fileRef || '').trim();
    if (!clean) return;
    setActionError('');
    if (/^https?:\/\//i.test(clean)) {
      const a = document.createElement('a');
      a.href = clean;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
      return;
    }
    try {
      const res: any = await getPrivateFile(clean, propId || residentProperty?.PropertyID);
      const bytes = Uint8Array.from(atob(res.data.base64), (c) => c.charCodeAt(0));
      const blob = new Blob([bytes], { type: res.data.mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.data.fileName || 'request-attachment';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setActionError(err?.message || tx(language, 'Unable to download attachment.', 'সংযুক্ত ফাইল ডাউনলোড করা যায়নি।'));
    }
  };

  const effectiveResidentOwnershipId = residentOwnershipId ?? currentUser.Ownership_ID;

  // Scope requests by active role + Ownership_ID and sort newest first
  const roleScopedRequests = React.useMemo(
    () =>
      sortActivityRequestsNewestFirst(
        activeRole === 'Resident'
          ? filterResidentScopedRecords(activityRequests, residentProperty?.PropertyID, effectiveResidentOwnershipId, {
              allowBlankOwnership: true,
              requestedByUserId: currentUser.UserID,
            })
          : activityRequests
      ),
    [activeRole, activityRequests, residentProperty?.PropertyID, effectiveResidentOwnershipId, currentUser.UserID]
  );

  // Filter requests
  const visibleRequests = roleScopedRequests.filter((req) => {
    const q = searchTerm.trim().toLowerCase();
    const matchesSearch =
      !q ||
      String(req.Subject || '').toLowerCase().includes(q) ||
      String(req.Request_Number || '').toLowerCase().includes(q) ||
      String(req.Request_Category || '').toLowerCase().includes(q) ||
      String(req.Description || '').toLowerCase().includes(q);

    const status = String(req.Request_Status || '').trim();
    const matchesFilter =
      activeFilter === 'all'
        ? true
        : activeFilter === 'pending'
        ? status === 'Pending'
        : activeFilter === 'in_progress'
        ? status === 'In Progress'
        : activeFilter === 'completed'
        ? status === 'Completed'
        : status === 'Rejected' || status === 'Cancelled';

    return matchesSearch && matchesFilter;
  });

  return (
    <div className="space-y-6">
      {/* Title & Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#E8E1D4] pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#29352D] flex items-center gap-2">
            <Wrench className="h-5 w-5 text-[#536B4D]" />
            {t.navActivityRequests}
          </h1>
          <p className="text-xs text-gray-500">
            {tx(
              language,
              'Maintenance ticketing, vendor assignments, and resident resolution tracking',
              'রক্ষণাবেক্ষণ টিকিট, টেকনিশিয়ান নিয়োগ এবং বাসিন্দাদের অভিযোগ সমাধানের তালিকা'
            )}
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => void refreshActiveData()}
            disabled={isRefreshingData}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E8E1D4] bg-white px-3 py-2 text-xs font-semibold text-[#536B4D] hover:bg-[#F7F4EC] cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshingData ? 'animate-spin' : ''}`} />
            <span>{isRefreshingData ? tx(language, 'Syncing…', 'সিঙ্ক হচ্ছে…') : tx(language, 'Sync', 'সিঙ্ক')}</span>
          </button>
          {hasPermission('Activity Requests','Can_Create') && (
            <button
              onClick={() => { setCreateError(''); setIsNewModalOpen(true); }}
              disabled={activeRole === 'Resident' && (isAdminResidentPreview || !residentProperty?.PropertyID || !effectiveResidentOwnershipId)}
              title={isAdminResidentPreview ? tx(language, 'Read-only preview — switch back to Admin view to manage requests', 'রিড-অনলি প্রিভিউ — রিকোয়েস্ট পরিচালনা করতে অ্যাডমিন ভিউতে ফিরুন') : undefined}
              className="flex items-center gap-2 rounded-xl bg-[#536B4D] px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-[#3F523A] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <PlusCircle className="h-4 w-4" />
              <span>{tx(language, 'Raise New Request', 'নতুন রিকোয়েস্ট পাঠান')}</span>
            </button>
          )}
        </div>
      </div>

      {activeRole === 'Resident' && dataLoadError && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span className="font-semibold">{dataLoadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void refreshActiveData()}
            disabled={isRefreshingData}
            className="rounded-lg bg-red-700 px-3 py-1 text-xs font-bold text-white hover:bg-red-800 cursor-pointer"
          >
            {tx(language, 'Retry', 'পুনরায় চেষ্টা')}
          </button>
        </div>
      )}

      {actionError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      {/* Filter Tabs */}
      <div className="flex flex-col sm:flex-row gap-3 items-center justify-between bg-white p-4 rounded-2xl border border-[#E8E1D4] shadow-2xs">
        <div className="relative w-full sm:w-80">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
          <input
            type="text"
            placeholder={tx(language, 'Search tickets by subject, category...', 'বিষয় বা বিভাগ দিয়ে টিকিট খুঁজুন...')}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] pl-9 pr-3 py-2 text-xs text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
          />
        </div>

        <div className="flex flex-wrap gap-1 bg-[#F7F4EC] p-1 rounded-xl border border-[#E8E1D4]">
          <button
            onClick={() => setActiveFilter('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              activeFilter === 'all' ? 'bg-white text-[#536B4D] shadow-xs' : 'text-[#29352D]/70'
            }`}
          >
            {tx(language, 'All Tickets', 'সকল টিকিট')} ({roleScopedRequests.length})
          </button>
          <button
            onClick={() => setActiveFilter('pending')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              activeFilter === 'pending' ? 'bg-white text-red-700 shadow-xs' : 'text-[#29352D]/70'
            }`}
          >
            {translateStatus('Pending', language)} ({roleScopedRequests.filter((r) => r.Request_Status === 'Pending').length})
          </button>
          <button
            onClick={() => setActiveFilter('in_progress')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              activeFilter === 'in_progress' ? 'bg-white text-blue-700 shadow-xs' : 'text-[#29352D]/70'
            }`}
          >
            {translateStatus('In Progress', language)} ({roleScopedRequests.filter((r) => r.Request_Status === 'In Progress').length})
          </button>
          <button
            onClick={() => setActiveFilter('completed')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              activeFilter === 'completed' ? 'bg-white text-emerald-700 shadow-xs' : 'text-[#29352D]/70'
            }`}
          >
            {translateStatus('Completed', language)} ({roleScopedRequests.filter((r) => r.Request_Status === 'Completed').length})
          </button>
          <button
            onClick={() => setActiveFilter('rejected')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              activeFilter === 'rejected' ? 'bg-white text-neutral-800 shadow-xs' : 'text-[#29352D]/70'
            }`}
          >
            {translateStatus('Rejected', language)} ({roleScopedRequests.filter((r) => r.Request_Status === 'Rejected' || r.Request_Status === 'Cancelled').length})
          </button>
        </div>
      </div>

      {/* Tickets List */}
      <div className="space-y-4">
        {visibleRequests.map((req) => (
          <div
            key={req.Request_ID}
            className="rounded-2xl border border-[#E8E1D4] bg-white p-5 shadow-2xs hover:border-[#536B4D]/50 transition-all space-y-3"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#E8E1D4] pb-3">
              <div className="flex items-center gap-2.5">
                <span className="font-mono font-bold text-xs text-[#29352D] bg-[#F7F4EC] px-2.5 py-1 rounded-md border border-[#E8E1D4]">
                  {req.Request_Number}
                </span>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#536B4D]/10 text-[#536B4D]">
                  {req.Request_Category}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    req.Priority === 'Emergency'
                      ? 'bg-red-100 text-red-800'
                      : req.Priority === 'High'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-neutral-100 text-neutral-700'
                  }`}
                >
                  {tx(language, 'Priority:', 'অগ্রাধিকার:')} {translateStatus(req.Priority, language)}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                    req.Request_Status === 'Completed'
                      ? 'bg-emerald-100 text-emerald-800'
                      : req.Request_Status === 'In Progress'
                      ? 'bg-blue-100 text-blue-800'
                      : 'bg-red-100 text-red-800'
                  }`}
                >
                  {translateStatus(req.Request_Status, language)}
                </span>
                {activeRole !== 'Resident' && hasPermission('Activity Requests','Can_Approve') && (
                  <button
                    onClick={() => {
                      setEditingRequest(req);
                      setStatusUpdate(req.Request_Status);
                      setAssignedTo(req.Assigned_To);
                      setAdminRemarks(req.Admin_Remarks);
                    }}
                    className="px-3 py-1 rounded-lg bg-[#536B4D] text-white text-xs font-semibold hover:bg-[#3F523A] transition-colors cursor-pointer"
                  >
                    {tx(language, 'Manage', 'পরিচালনা করুন')}
                  </button>
                )}
              </div>
            </div>

            <div>
              <h3 className="text-sm font-bold text-[#29352D]">{req.Subject}</h3>
              <p className="text-xs text-[#29352D]/80 mt-1 leading-relaxed">{req.Description}</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 text-xs text-gray-500 bg-[#F7F4EC] p-3 rounded-xl border border-[#E8E1D4]">
              <div>
                <span>{tx(language, 'Requested By:', 'আবেদনকারী:')}</span>
                <p className="font-semibold text-[#29352D]">{req.Requested_By}</p>
              </div>
              <div>
                <span>{tx(language, 'Assigned Technician:', 'নিয়োজিত টেকনিশিয়ান:')}</span>
                <p className="font-semibold text-[#536B4D]">{req.Assigned_To || tx(language, 'Unassigned', 'অনির্ধারিত')}</p>
              </div>
              <div>
                <span>{tx(language, 'Date Logged:', 'আবেদনের তারিখ:')}</span>
                <p className="font-medium text-[#29352D]">{formatDateDisplay(req.Request_Date, '—')}</p>
              </div>
            </div>

            {req.Admin_Remarks && (
              <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200 text-xs text-blue-900 flex items-start gap-2">
                <MessageSquare className="h-4 w-4 shrink-0 text-blue-700 mt-0.5" />
                <div>
                  <span className="font-bold">{tx(language, 'Committee Action Note:', 'কমিটির মন্তব্য:')} </span>
                  <span>{req.Admin_Remarks}</span>
                </div>
              </div>
            )}

            {(req.Attachment || req.Completion_Proof) && (
              <div className="flex flex-wrap gap-3 text-xs">
                {req.Attachment && (
                  <button
                    type="button"
                    onClick={() => void handleOpenAttachment(req.Attachment, req.PropertyID)}
                    className="inline-flex items-center gap-1 font-semibold text-[#536B4D] hover:underline cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{tx(language, 'View Request Attachment', 'রিকোয়েস্ট সংযুক্তি দেখুন')}</span>
                  </button>
                )}
                {req.Completion_Proof && (
                  <button
                    type="button"
                    onClick={() => void handleOpenAttachment(req.Completion_Proof || '', req.PropertyID || undefined)}
                    className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:underline cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{tx(language, 'View Completion Proof', 'কাজ সম্পন্নের প্রমাণ দেখুন')}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
        {visibleRequests.length === 0 && (
          <div className="p-8 text-center text-xs text-gray-500 bg-white rounded-2xl border border-[#E8E1D4] italic">
            {tx(language, 'No activity requests found for this filter.', 'এই ফিল্টারের জন্য কোনো সার্ভিস রিকোয়েস্ট পাওয়া যায়নি।')}
          </div>
        )}
      </div>

      {/* RAISE NEW REQUEST MODAL */}
      {isNewModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="relative w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl border border-[#E8E1D4] space-y-4 text-xs">
            <h3 className="text-base font-bold text-[#29352D] border-b border-[#E8E1D4] pb-2">
              {tx(language, 'Raise Maintenance Service Request', 'নতুন রক্ষণাবেক্ষণ অভিযোগ বা রিকোয়েস্ট')}
            </h3>
            {createError && (
              <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{createError}</span>
              </div>
            )}
            <form onSubmit={handleCreate} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">{tx(language, 'Category:', 'বিভাগ:')}</label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as any)}
                    className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
                  >
                    <option value="Plumbing">{tx(language, 'Plumbing', 'প্লাম্বিং')}</option>
                    <option value="Electrical">{tx(language, 'Electrical', 'বিদ্যুৎ')}</option>
                    <option value="Lift/Elevator">{tx(language, 'Lift / Elevator', 'লিফট')}</option>
                    <option value="Carpentry">{tx(language, 'Carpentry', 'কাঠের কাজ')}</option>
                    <option value="Cleanliness">{tx(language, 'Cleanliness', 'পরিচ্ছন্নতা')}</option>
                    <option value="Security">{tx(language, 'Security', 'নিরাপত্তা')}</option>
                    <option value="Administrative">{tx(language, 'Administrative', 'সোসাইটি প্রশাসন')}</option>
                    <option value="Other">{tx(language, 'Other', 'অন্যান্য')}</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">{tx(language, 'Priority:', 'অগ্রাধিকার:')}</label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as any)}
                    className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
                  >
                    <option value="Low">{translateStatus('Low', language)}</option>
                    <option value="Medium">{translateStatus('Medium', language)}</option>
                    <option value="High">{translateStatus('High', language)}</option>
                    <option value="Emergency">{translateStatus('Emergency', language)}</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1">{tx(language, 'Subject:', 'বিষয়:')}</label>
                <input
                  type="text"
                  required
                  placeholder={tx(language, 'e.g. Water dripping from bathroom shaft', 'যেমন বাথরুমের পাইপ থেকে জল চুইয়ে পড়া')}
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
                />
              </div>

              <div>
                <label className="block font-semibold mb-1">{tx(language, 'Detailed Description:', 'বিস্তারিত বিবরণ:')}</label>
                <textarea
                  required
                  rows={3}
                  placeholder={tx(language, 'Provide details about the issue...', 'সমস্যা সম্পর্কে বিস্তারিত লিখুন...')}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
                ></textarea>
              </div>

              <div>
                <label className="block font-semibold mb-1">{tx(language, 'Photo Attachment (Optional):', 'ছবি বা ফাইল সংযুক্তি (ঐচ্ছিক):')}</label>
                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                  onChange={(e) => setAttachmentFile(e.target.files?.[0] || null)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
                />
                <p className="text-[10px] text-gray-500 mt-1">
                  {tx(
                    language,
                    'PDF/JPG/PNG up to 5 MB. The file is uploaded privately after the request is saved.',
                    'সর্বোচ্চ ৫ এমবি PDF/JPG/PNG। রিকোয়েস্ট সংরক্ষণের পর ফাইলটি নিরাপদে আপলোড হবে।'
                  )}
                </p>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-[#E8E1D4]">
                <button
                  type="button"
                  onClick={() => setIsNewModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-[#E8E1D4] text-[#29352D] hover:bg-neutral-100 cursor-pointer"
                >
                  {t.actionCancel}
                </button>
                <button
                  type="submit"
                  disabled={savingRequest}
                  className="px-5 py-2 rounded-xl bg-[#536B4D] text-white font-bold hover:bg-[#3F523A] disabled:opacity-50 cursor-pointer"
                >
                  {savingRequest
                    ? tx(language, 'Saving request & attachment…', 'রিকোয়েস্ট ও সংযুক্তি সংরক্ষণ হচ্ছে…')
                    : tx(language, 'Submit Ticket', 'টিকিট জমা দিন')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* EDIT / MANAGE TICKET MODAL */}
      {editingRequest && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="relative w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl border border-[#E8E1D4] space-y-4 text-xs">
            <h3 className="text-base font-bold text-[#29352D] border-b border-[#E8E1D4] pb-2">
              {tx(language, 'Manage Ticket', 'টিকিট পরিচালনা')} {editingRequest.Request_Number}
            </h3>
            {editError && (
              <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{editError}</span>
              </div>
            )}
            <form onSubmit={handleUpdate} className="space-y-4">
              <div>
                <label className="block font-semibold mb-1">{tx(language, 'Update Status:', 'অবস্থা আপডেট করুন:')}</label>
                <select
                  value={statusUpdate}
                  onChange={(e) => setStatusUpdate(e.target.value as any)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
                >
                  <option value="Pending">{translateStatus('Pending', language)}</option>
                  <option value="In Progress">{translateStatus('In Progress', language)}</option>
                  <option value="Completed">{translateStatus('Completed', language)}</option>
                  <option value="Rejected">{translateStatus('Rejected', language)}</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold mb-1">{tx(language, 'Assign Technician / Member:', 'টেকনিশিয়ান / সদস্য নিয়োগ:')}</label>
                <input
                  type="text"
                  placeholder="e.g. Biswas Plumber (9830112233)"
                  value={assignedTo}
                  onChange={(e) => setAssignedTo(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
                />
              </div>

              <div>
                <label className="block font-semibold mb-1">{tx(language, 'Committee Remarks / Action Taken:', 'কমিটির মন্তব্য / গৃহীত ব্যবস্থা:')}</label>
                <textarea
                  rows={3}
                  placeholder={tx(language, 'Enter remarks visible to resident...', 'বাসিন্দার জন্য দৃশ্যমান মন্তব্য লিখুন...')}
                  value={adminRemarks}
                  onChange={(e) => setAdminRemarks(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
                ></textarea>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-[#E8E1D4]">
                <button
                  type="button"
                  onClick={() => setEditingRequest(null)}
                  className="px-4 py-2 rounded-xl border border-[#E8E1D4] text-[#29352D] hover:bg-neutral-100 cursor-pointer"
                >
                  {t.actionCancel}
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#536B4D] text-white font-bold hover:bg-[#3F523A] cursor-pointer"
                >
                  {tx(language, 'Save Updates', 'পরিবর্তন সংরক্ষণ করুন')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
