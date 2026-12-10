/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatDateDisplay } from '../../utils/dateFormat';
import { summarizeResidentPortalData } from '../../utils/residentPortalHelpers';
import { resolveActiveFinancialYearOption } from '../../utils/registerPeriodFilter';
import { linkPaymentHistoryWithAllocations } from '../../utils/paymentHistoryLinker';
import { useApp } from '../../context/AppContext';
import { tx, translateStatus } from '../../utils/i18n';
import {
  Home,
  Receipt,
  CreditCard,
  Wrench,
  CheckCircle2,
  Calendar,
  Image as ImageIcon,
  RefreshCw,
  Download,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import { NoticeMaster } from '../../types/database';
import { NoticeDetailModal } from '../modals/NoticeDetailModal';

const money = (value: number) => `₹${Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export const ResidentDashboard: React.FC = () => {
  const {
    currentUser,
    residentProperty,
    residentOwnershipId,
    isAdminResidentPreview,
    ownerships,
    owners,
    tenants,
    propertyUtilities,
    invoices,
    receipts,
    billAllocations,
    activityRequests,
    notices,
    gallery,
    galleryPhotos,
    financialYears,
    activeFinancialYear,
    residentFinancialSummary,
    societySettings,
    getPrivateFile,
    refreshActiveData,
    isRefreshingData,
    isDashboardLoading,
    dataLoadError,
    t,
    language,
    setActiveTab,
    hasPermission,
    setPreviewInvoice,
    setPreviewReceipt,
  } = useApp();

  const residentActiveFy = useMemo(
    () => resolveActiveFinancialYearOption(financialYears, undefined, activeFinancialYear),
    [financialYears, activeFinancialYear]
  );

  const effectiveOwnershipId = residentOwnershipId ?? currentUser.Ownership_ID;
  const effectiveOwnerIds = useMemo(() => {
    const pidUpper = String(residentProperty?.PropertyID || '').trim().toUpperCase();
    const oidUpper = String(effectiveOwnershipId || '').trim().toUpperCase();
    const matchingOwnerships = (ownerships || []).filter((o) => {
      if (pidUpper && String(o.PropertyID || '').trim().toUpperCase() !== pidUpper) return false;
      if (oidUpper && String(o.Ownership_ID || '').trim().toUpperCase() !== oidUpper) return false;
      if (!oidUpper && !['current', 'active'].includes(String(o.Ownership_Status || '').trim().toLowerCase())) return false;
      return true;
    });
    const ids = matchingOwnerships.map((o) => String(o.OwnerID || '').trim()).filter(Boolean);
    if (!isAdminResidentPreview && currentUser.OwnerID) {
      ids.push(String(currentUser.OwnerID).trim());
    }
    return Array.from(new Set(ids));
  }, [ownerships, residentProperty?.PropertyID, effectiveOwnershipId, isAdminResidentPreview, currentUser.OwnerID]);

  const summary = useMemo(
    () =>
      summarizeResidentPortalData({
        property: residentProperty,
        ownershipId: effectiveOwnershipId,
        ownerIds: effectiveOwnerIds,
        userId: currentUser.UserID,
        invoices,
        receipts,
        billAllocations,
        activityRequests,
        ownerships,
        owners,
        tenants,
        propertyUtilities,
        notices,
        gallery,
        galleryPhotos,
        activeFy: residentActiveFy,
        residentFinancialSummary,
        unpaidPreviousFyInvoices: residentFinancialSummary?.unpaidPreviousFyInvoices,
      }),
    [
      residentProperty,
      effectiveOwnershipId,
      effectiveOwnerIds,
      currentUser.UserID,
      invoices,
      receipts,
      billAllocations,
      activityRequests,
      ownerships,
      owners,
      tenants,
      propertyUtilities,
      notices,
      gallery,
      galleryPhotos,
      residentActiveFy,
      residentFinancialSummary,
    ]
  );

  const canViewFlat =
    hasPermission('My Flat', 'Can_View') ||
    hasPermission('Properties & Residents', 'Can_View') ||
    hasPermission('Resident Portal', 'Can_View');
  const canViewBills =
    hasPermission('My Bills', 'Can_View') ||
    hasPermission('Maintenance & Invoices', 'Can_View') ||
    hasPermission('Resident Portal', 'Can_View');
  const canPayNow =
    (hasPermission('Pay Now', 'Can_View') && hasPermission('Pay Now', 'Can_Create')) ||
    (hasPermission('Payments', 'Can_View') && hasPermission('Payments', 'Can_Create'));
  const canViewHistory =
    hasPermission('Payment History', 'Can_View') ||
    hasPermission('Payments', 'Can_View') ||
    hasPermission('Fund Inflow', 'Can_View') ||
    hasPermission('Resident Portal', 'Can_View');
  const canViewRequests =
    hasPermission('Activity Requests', 'Can_View') ||
    hasPermission('Resident Portal', 'Can_View');
  const canViewNotices =
    hasPermission('Notices & Gallery', 'Can_View') ||
    hasPermission('Notices', 'Can_View') ||
    hasPermission('Resident Portal', 'Can_View');
  const canViewGallery =
    hasPermission('Notices & Gallery', 'Can_View') ||
    hasPermission('Gallery', 'Can_View') ||
    hasPermission('Resident Portal', 'Can_View');

  const linkedPaymentHistory = useMemo(
    () =>
      linkPaymentHistoryWithAllocations({
        receipts: summary.sortedReceipts,
        billAllocations: summary.myAllocations,
        invoices: [...summary.billMetrics, ...(summary.unpaidPreviousFyInvoices || [])],
        properties: residentProperty ? [residentProperty] : [],
        owners,
        ownerships,
      }),
    [summary.sortedReceipts, summary.myAllocations, summary.billMetrics, summary.unpaidPreviousFyInvoices, residentProperty, owners, ownerships]
  );

  const nextDueDate = summary.nextDueDate
    ? formatDateDisplay(summary.nextDueDate, tx(language, 'None Pending', 'বকেয়া নেই'))
    : tx(language, 'None Pending', 'বকেয়া নেই');
  const recentBills = summary.billMetrics.slice(0, 4);
  const recentReceipts = linkedPaymentHistory.entries.slice(0, 4);
  const recentRequests = summary.sortedRequests.slice(0, 2);
  const myProperty = residentProperty;

  const [galleryPhotoSources, setGalleryPhotoSources] = useState<Record<string, string>>({});
  const [noticeError, setNoticeError] = useState('');
  const [selectedNotice, setSelectedNotice] = useState<NoticeMaster | null>(null);
  const attemptedRefsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    const refsToLoad: string[] = [];
    const directUpdates: Record<string, string> = {};
    summary.activeGalleryEvents.slice(0, 3).forEach(({ photos }) => {
      photos.slice(0, 1).forEach(({ ref }) => {
        if (!ref) return;
        if (/^(https?:\/\/|data:|blob:|\/)/i.test(ref)) {
          if (!galleryPhotoSources[ref]) directUpdates[ref] = ref;
        } else if (!attemptedRefsRef.current.has(ref)) {
          attemptedRefsRef.current.add(ref);
          refsToLoad.push(ref);
        }
      });
    });
    if (Object.keys(directUpdates).length > 0 && !cancelled) {
      setGalleryPhotoSources((prev) => ({ ...prev, ...directUpdates }));
    }
    if (refsToLoad.length === 0) return () => { cancelled = true; };
    const loadPrivate = async () => {
      const resolved: Record<string, string> = {};
      await Promise.all(
        refsToLoad.map(async (ref) => {
          try {
            const res: any = await getPrivateFile(ref);
            if (res?.data?.base64 && res?.data?.mimeType) {
              resolved[ref] = `data:${res.data.mimeType};base64,${res.data.base64}`;
            }
          } catch {
            // Keep placeholder
          }
        })
      );
      if (!cancelled && Object.keys(resolved).length > 0) {
        setGalleryPhotoSources((prev) => ({ ...prev, ...resolved }));
      }
    };
    void loadPrivate();
    return () => { cancelled = true; };
  }, [summary.activeGalleryEvents]);

  const downloadNoticeAttachment = async (fileId: string, fileName: string) => {
    setNoticeError('');
    if (/^https?:\/\//i.test(fileId)) {
      const a = document.createElement('a');
      a.href = fileId;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
      return;
    }
    try {
      const r: any = await getPrivateFile(fileId);
      const bytes = Uint8Array.from(atob(r.data.base64), (c) => c.charCodeAt(0));
      const blob = new Blob([bytes], { type: r.data.mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName || r.data.fileName || 'notice-attachment';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setNoticeError(err?.message || tx(language, 'Unable to download attachment.', 'সংযুক্ত ফাইল ডাউনলোড করা যায়নি।'));
    }
  };

  return (
    <div className="space-y-6">
      {/* 1) Resident Welcome & My Outstanding Dues Banner */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 rounded-2xl bg-gradient-to-r from-[#536B4D] to-[#3F523A] p-6 text-white shadow-sm">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#C97958] text-white">
              {tx(language, 'Resident Portal', 'বাসিন্দা কর্নার')}
            </span>
            <button
              type="button"
              onClick={() => void refreshActiveData()}
              disabled={isRefreshingData}
              className="inline-flex items-center gap-1 rounded-full bg-white/15 hover:bg-white/25 px-2.5 py-0.5 text-[11px] font-semibold text-white transition-colors cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`h-3 w-3 ${isRefreshingData ? 'animate-spin' : ''}`} />
              <span>{isRefreshingData ? tx(language, 'Syncing…', 'সিঙ্ক হচ্ছে…') : tx(language, 'Sync Sheet', 'সিঙ্ক করুন')}</span>
            </button>
          </div>
          <h1 className="mt-2 text-2xl font-bold tracking-tight">
            {tx(language, 'Welcome,', 'স্বাগতম,')} {currentUser.Full_Name || summary.currentOwner?.Owner_Name || t.roleResident}
          </h1>
          <p className="text-xs text-white/80 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            {societySettings.societyName?.trim() && (
              <span>{societySettings.societyName.trim()}</span>
            )}
            {myProperty ? (
              <>
                {societySettings.societyName?.trim() && <span aria-hidden="true">•</span>}
                <span>{tx(language, 'Floor', 'তলা')} {myProperty.Floor_No ?? '—'}</span>
                <span aria-hidden="true">•</span>
                <span className="text-white/90 font-medium">
                  {tx(language, 'Flat', 'ফ্ল্যাট')} {myProperty.Flat_No}
                </span>
              </>
            ) : (
              <>
                {societySettings.societyName?.trim() && <span aria-hidden="true">•</span>}
                <span className="text-amber-200 font-medium">
                  {dataLoadError
                    ? tx(language, 'Action Required', 'পদক্ষেপ প্রয়োজন')
                    : isDashboardLoading
                      ? tx(language, 'Loading flat…', 'ফ্ল্যাটের তথ্য লোড হচ্ছে…')
                      : tx(language, 'Flat linkage pending', 'ফ্ল্যাট সংযোগ বাকি')}
                </span>
              </>
            )}
          </p>
        </div>

        {/* 1) My Outstanding Dues Quick Action Card */}
        <div className="rounded-xl bg-white/10 p-4 backdrop-blur-xs border border-white/20 flex flex-col sm:flex-row sm:items-center justify-between gap-5 min-w-[280px]">
          <div className="space-y-1">
            <span className="text-[11px] uppercase tracking-wider text-white/75 block">{tx(language, 'My Outstanding Dues', 'আমার মোট বকেয়া')}</span>
            <span className="text-2xl font-bold text-white block">
              {dataLoadError && !myProperty ? '—' : money(summary.totalOutstanding)}
            </span>
            {!dataLoadError && summary.previousFyOutstanding > 0 && (
              <span className="block text-[10px] text-white/80">
                {tx(language, 'Prev FY', 'পূর্ববর্তী অর্থবছর')}: {money(summary.previousFyOutstanding)} + {tx(language, 'Current FY', 'চলতি অর্থবছর')}: {money(summary.currentFyOutstanding)}
              </span>
            )}
            <span className="block text-[11px] text-amber-200">
              {tx(language, 'Next Due:', 'পরবর্তী শেষ তারিখ:')} {dataLoadError && !myProperty ? tx(language, 'Unavailable', 'পাওয়া যায়নি') : nextDueDate}
              {!dataLoadError && summary.unpaidOrPartialCount > 0 ? ` (${summary.unpaidOrPartialCount} ${tx(language, summary.unpaidOrPartialCount > 1 ? 'bills' : 'bill', 'টি বিল')})` : ''}
            </span>
            <div className="flex flex-wrap gap-2 pt-0.5 text-[10px]">
              {summary.pendingVerificationCount > 0 && (
                <span className="rounded-full bg-amber-400/20 px-2 py-0.5 text-amber-100 border border-amber-300/30">
                  {t.statusPendingVerification}: {money(summary.pendingVerificationAmount)}
                </span>
              )}
              {summary.advanceCreditTotal > 0 && (
                <span className="rounded-full bg-emerald-400/20 px-2 py-0.5 text-emerald-100 border border-emerald-300/30">
                  {tx(language, 'Advance Credit:', 'অগ্রিম জমা:')} {money(summary.advanceCreditTotal)}
                </span>
              )}
            </div>
          </div>
          {canPayNow && !dataLoadError && (
            <button
              onClick={() => setActiveTab('resident_pay')}
              className="flex items-center justify-center gap-2 rounded-xl bg-[#C97958] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#A95D3E] shadow-sm transition-all cursor-pointer shrink-0"
            >
              <CreditCard className="h-4 w-4" />
              <span>{t.navPayNow}</span>
            </button>
          )}
        </div>
      </div>

      {dataLoadError && (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-red-50 px-5 py-4 text-red-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-bold">{dataLoadError}</p>
              <p className="text-xs text-red-700 mt-0.5">
                {tx(language, 'Please contact your Society Admin if your flat or ownership mapping needs attention, or retry syncing.', 'আপনার ফ্ল্যাট বা মালিকানা সংযোগের প্রয়োজন হলে সোসাইটি অ্যাডমিনের সাথে যোগাযোগ করুন অথবা পুনরায় সিঙ্ক করুন।')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void refreshActiveData()}
            disabled={isRefreshingData}
            className="inline-flex items-center gap-1.5 rounded-xl bg-red-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-red-800 cursor-pointer shrink-0 self-start sm:self-auto"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshingData ? 'animate-spin' : ''}`} />
            <span>{tx(language, 'Retry', 'পুনরায় চেষ্টা')}</span>
          </button>
        </div>
      )}

      {isDashboardLoading && !myProperty && recentBills.length === 0 && recentReceipts.length === 0 && !dataLoadError && (
        <div
          role="status"
          className="rounded-2xl border border-[#E8E1D4] bg-white px-5 py-4 text-xs font-semibold text-[#536B4D] flex items-center gap-2.5"
        >
          <Loader2 className="h-4 w-4 animate-spin shrink-0" />
          <span>{tx(language, 'Loading your flat details, bills, payment records, and notices…', 'আপনার ফ্ল্যাটের বিবরণ, বিল, পেমেন্ট এবং নোটিশ লোড হচ্ছে…')}</span>
        </div>
      )}

      {/* Row 1: 2) Flat Information, 3) Billing Summary, 4) Service Requests */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* 2) Flat Information */}
        {canViewFlat && (
          <div className="rounded-2xl border border-[#E8E1D4] bg-white p-5 shadow-2xs flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between border-b border-[#E8E1D4] pb-3 mb-3">
                <span className="text-xs font-bold uppercase tracking-wider text-[#536B4D] flex items-center gap-1.5">
                  <Home className="h-4 w-4" />
                  {tx(language, 'Flat Information', 'ফ্ল্যাটের তথ্য')}
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                  {myProperty?.Occupancy_Status ? translateStatus(myProperty.Occupancy_Status, language) : tx(language, 'Not Linked', 'সংযুক্ত নয়')}
                </span>
              </div>
              {myProperty ? (
                <div className="space-y-2 text-xs">
                  <div className="flex justify-between py-1 border-b border-[#E8E1D4]/50">
                    <span className="text-[#29352D]/70">{tx(language, 'Flat / Floor:', 'ফ্ল্যাট / তলা:')}</span>
                    <span className="font-bold text-[#29352D]">
                      {myProperty.Flat_No} ({myProperty.Block_Tower}) · {tx(language, 'Floor', 'তলা')} {myProperty.Floor_No}
                    </span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-[#E8E1D4]/50">
                    <span className="text-[#29352D]/70">{tx(language, 'Registered Owner:', 'নিবন্ধিত মালিক:')}</span>
                    <span className="font-semibold text-[#29352D]">{summary.currentOwner?.Owner_Name || currentUser.Full_Name || '—'}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-[#E8E1D4]/50">
                    <span className="text-[#29352D]/70">{tx(language, 'Unit Type:', 'ইউনিটের ধরন:')}</span>
                    <span className="font-semibold text-[#29352D]">{myProperty.Property_Type || '—'}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-[#E8E1D4]/50">
                    <span className="text-[#29352D]/70">{tx(language, 'Structural / Carpet Area:', 'স্ট্রাকচারাল / কার্পেট এরিয়া:')}</span>
                    <span className="font-bold text-[#536B4D]">
                      {myProperty.Structural_Area ?? '—'} / {myProperty.Carpet_Area ?? '—'} Sq.Ft.
                    </span>
                  </div>
                  <div className="flex justify-between py-1">
                    <span className="text-[#29352D]/70">{tx(language, 'Ownership / Property ID:', 'মালিকানা / প্রপার্টি আইডি:')}</span>
                    <span className="font-mono text-[11px] text-[#29352D]/80">
                      {summary.currentOwnership?.Ownership_ID || effectiveOwnershipId || '—'} · {myProperty.PropertyID}
                    </span>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-gray-500 py-4 text-center">{tx(language, 'No flat profile linked to this account.', 'এই অ্যাকাউন্টের সাথে কোনো ফ্ল্যাট যুক্ত নেই।')}</p>
              )}
            </div>
            <button
              onClick={() => setActiveTab('resident_flat')}
              className="w-full mt-3 rounded-lg border border-[#E8E1D4] py-1.5 text-xs font-bold text-[#536B4D] hover:bg-[#F7F4EC] transition-colors cursor-pointer"
            >
              {tx(language, 'View Flat, Utilities & Owner Details', 'ফ্ল্যাট, ইউটিলিটি ও মালিকানার বিস্তারিত দেখুন')}
            </button>
          </div>
        )}

        {/* 3) Billing Summary */}
        {canViewBills && (
          <div className="rounded-2xl border border-[#E8E1D4] bg-white p-5 shadow-2xs flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between border-b border-[#E8E1D4] pb-3 mb-3">
                <span className="text-xs font-bold uppercase tracking-wider text-[#536B4D] flex items-center gap-1.5">
                  <Receipt className="h-4 w-4" />
                  {tx(language, 'Billing Summary', 'বিলের সারসংক্ষেপ')}
                </span>
                <button
                  onClick={() => setActiveTab('resident_bills')}
                  className="text-xs font-bold text-[#536B4D] hover:underline cursor-pointer"
                >
                  {t.navAllBills}
                </button>
              </div>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between py-1 border-b border-[#E8E1D4]/50">
                  <span className="text-[#29352D]/70">{tx(language, `Total Billed (FY ${residentActiveFy.label})`, `মোট বিল (অর্থবছর ${residentActiveFy.label})`)} ({summary.billMetrics.length}):</span>
                  <span className="font-bold text-[#29352D]">{money(summary.totalBilled)}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-[#E8E1D4]/50">
                  <span className="text-[#29352D]/70">{tx(language, 'Paid (Confirmed Allocations):', 'পরিশোধিত (সমন্বিত):')}</span>
                  <span className="font-semibold text-emerald-700">{money(summary.totalPaidAgainstBills)}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-[#E8E1D4]/50">
                  <span className="text-[#29352D]/70">{tx(language, 'Total Outstanding Balance:', 'সর্বমোট বকেয়া পরিমাণ:')}</span>
                  <span className="font-bold text-red-700 text-right">
                    {money(summary.totalOutstanding)}
                    {summary.previousFyOutstanding > 0 && (
                      <span className="block text-[10px] font-normal text-gray-500">
                        {tx(language, 'Prev FY', 'পূর্ববর্তী')}: {money(summary.previousFyOutstanding)} + {tx(language, 'Cur FY', 'চলতি')}: {money(summary.currentFyOutstanding)}
                      </span>
                    )}
                  </span>
                </div>
                <div className="flex justify-between py-1 border-b border-[#E8E1D4]/50">
                  <span className="text-[#29352D]/70">{tx(language, 'Paid / Overdue Bills:', 'পরিশোধিত / মেয়াদোত্তীর্ণ বিল:')}</span>
                  <span className="font-semibold text-[#29352D]">
                    <span className="text-emerald-700">{summary.paidBillCount} {t.statusPaid}</span> ·{' '}
                    <span className={summary.overdueCount > 0 ? 'text-red-700 font-bold' : 'text-gray-500'}>
                      {summary.overdueCount} {t.statusOverdue}
                    </span>
                  </span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-[#29352D]/70">{tx(language, 'Pending Verification Receipts:', 'যাচাইয়ের অপেক্ষায় রসিদ:')}</span>
                  <span className="font-semibold text-amber-700">
                    {summary.pendingVerificationCount} ({money(summary.pendingVerificationAmount)})
                  </span>
                </div>
              </div>
            </div>
            <button
              onClick={() => setActiveTab('resident_reports')}
              className="w-full mt-3 rounded-lg border border-[#E8E1D4] py-1.5 text-xs font-bold text-[#536B4D] hover:bg-[#F7F4EC] transition-colors cursor-pointer"
            >
              {tx(language, 'Open Statement & My Reports', 'হিসাব বিবরণী ও আমার রিপোর্ট দেখুন')}
            </button>
          </div>
        )}

        {/* 4) Service Requests */}
        {canViewRequests && (
          <div className="rounded-2xl border border-[#E8E1D4] bg-white p-5 shadow-2xs flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between border-b border-[#E8E1D4] pb-3 mb-3">
                <span className="text-xs font-bold uppercase tracking-wider text-[#536B4D] flex items-center gap-1.5">
                  <Wrench className="h-4 w-4" />
                  {t.navActivityRequests}
                </span>
                <button
                  onClick={() => setActiveTab('resident_requests')}
                  className="text-xs font-bold text-[#536B4D] hover:underline cursor-pointer"
                >
                  {tx(language, 'View All', 'সব দেখুন')} ({summary.sortedRequests.length})
                </button>
              </div>
              <div className="space-y-2 text-xs">
                <div className="p-2.5 rounded-xl bg-[#F7F4EC] border border-[#E8E1D4]">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-[#29352D]">{tx(language, 'Open Tickets:', 'চলমান টিকিট:')} {summary.openReqCount}</span>
                    <span className="text-[10px] text-gray-500">{tx(language, 'Total:', 'মোট:')} {summary.sortedRequests.length}</span>
                  </div>
                  <p className="text-[10px] text-gray-600 mt-0.5">
                    {summary.pendingReqCount} {t.statusPending} · {summary.inProgressReqCount} {t.statusInProgress} · {summary.completedReqCount} {t.statusCompleted}
                  </p>
                </div>

                {recentRequests.length > 0 ? (
                  <div className="space-y-1.5">
                    {recentRequests.map((req) => (
                      <div key={req.Request_ID} className="p-2 rounded-lg border border-[#E8E1D4]/80 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold text-[#29352D] truncate">{req.Subject || req.Request_Category}</p>
                          <p className="text-[10px] text-gray-500">
                            {req.Request_Number || req.Request_ID} · {formatDateDisplay(req.Request_Date, '—')}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            req.Request_Status === 'Completed'
                              ? 'bg-emerald-100 text-emerald-800'
                              : req.Request_Status === 'In Progress'
                              ? 'bg-blue-100 text-blue-800'
                              : req.Request_Status === 'Rejected' || req.Request_Status === 'Cancelled'
                              ? 'bg-neutral-200 text-neutral-700'
                              : 'bg-red-100 text-red-800'
                          }`}
                        >
                          {translateStatus(req.Request_Status, language)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-gray-500 py-2">{tx(language, 'No service requests logged yet.', 'এখনও কোনো সার্ভিস রিকোয়েস্ট জমা হয়নি।')}</p>
                )}
              </div>
            </div>
            <button
              onClick={() => setActiveTab('resident_requests')}
              className="w-full mt-3 rounded-lg border border-[#536B4D] py-1.5 text-xs font-bold text-[#536B4D] hover:bg-[#536B4D] hover:text-white transition-colors cursor-pointer"
            >
              {tx(language, '+ Raise / Track Service Request', '+ নতুন সার্ভিস রিকোয়েস্ট / ট্র্যাক করুন')}
            </button>
          </div>
        )}
      </div>

      {/* Row 2: 5) Recent Bills, Payment History & Receipts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Recent Bills */}
        {canViewBills && (
          <div className="rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs">
            <div className="flex items-center justify-between border-b border-[#E8E1D4] pb-3 mb-4">
              <h3 className="text-sm font-bold text-[#29352D] flex items-center gap-2">
                <Receipt className="h-4 w-4 text-[#536B4D]" />
                {tx(language, `Recent Bills (FY ${residentActiveFy.label})`, `সাম্প্রতিক বিলসমূহ (অর্থবছর ${residentActiveFy.label})`)}
              </h3>
              <button
                onClick={() => setActiveTab('resident_bills')}
                className="text-xs text-[#536B4D] font-bold hover:underline cursor-pointer"
              >
                {tx(language, 'View All', 'সব দেখুন')} ({summary.billMetrics.length})
              </button>
            </div>

            <div className="space-y-3">
              {recentBills.map((inv, idx) => (
                <div
                  key={`${inv.InvoiceID || inv.Invoice_Number || 'inv'}-${idx}`}
                  className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-[#F7F4EC] border border-[#E8E1D4] text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-[#29352D]">{inv.Invoice_Number || inv.InvoiceID}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          inv.Invoice_Status === 'Paid'
                            ? 'bg-emerald-100 text-emerald-800'
                            : inv.Invoice_Status === 'Overdue'
                            ? 'bg-red-100 text-red-800'
                            : inv.Invoice_Status === 'Partially Paid'
                            ? 'bg-blue-100 text-blue-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {translateStatus(inv.Invoice_Status, language)}
                      </span>
                    </div>
                    <p className="text-[11px] font-medium text-[#29352D]/80 mt-0.5 truncate">{inv.Purpose}</p>
                    <p className="text-[11px] text-gray-500 mt-0.5">
                      {tx(language, 'Period:', 'সময়কাল:')} {formatDateDisplay(inv.Bill_Period_From, '—')} {tx(language, 'to', 'থেকে')} {formatDateDisplay(inv.Bill_Period_To, '—')} · {tx(language, 'Due', 'শেষ তারিখ')} {formatDateDisplay(inv.Due_Date, '—')}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="font-bold text-sm text-[#29352D] block">₹{Number(inv.Net_Charge_Amount || 0).toFixed(2)}</span>
                    <span className="text-[10px] text-gray-500 block">
                      {t.statusPaid} ₹{Number(inv.Paid_Amount || 0).toFixed(0)} · {tx(language, 'Due', 'বকেয়া')}{' '}
                      <strong className={Number(inv.Outstanding_Amount || 0) > 0 ? 'text-red-700' : 'text-emerald-700'}>
                        ₹{Number(inv.Outstanding_Amount || 0).toFixed(0)}
                      </strong>
                    </span>
                    <div className="mt-1">
                      <button
                        onClick={() => setPreviewInvoice(inv as any)}
                        className="text-[11px] font-semibold text-[#536B4D] hover:underline cursor-pointer"
                      >
                        {tx(language, 'Download Bill', 'বিল ডাউনলোড')}
                      </button>
                    </div>
                  </div>
                </div>
              ))}
              {recentBills.length === 0 && (
                <p className="text-xs text-gray-500 italic p-4 text-center">{tx(language, 'No bills found for your flat.', 'আপনার ফ্ল্যাটের জন্য কোনো বিল পাওয়া যায়নি।')}</p>
              )}
            </div>
          </div>
        )}

        {/* Recent Payments & Receipts */}
        {canViewHistory && (
          <div className="rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs">
            <div className="flex items-center justify-between border-b border-[#E8E1D4] pb-3 mb-4">
              <h3 className="text-sm font-bold text-[#29352D] flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                {tx(language, `Payment History & Receipts (FY ${residentActiveFy.label})`, `পেমেন্টের ইতিহাস ও রসিদ (অর্থবছর ${residentActiveFy.label})`)}
              </h3>
              <button
                onClick={() => setActiveTab('resident_history')}
                className="text-xs text-[#536B4D] font-bold hover:underline cursor-pointer"
              >
                {tx(language, 'All Receipts', 'সমস্ত রসিদ')} ({summary.sortedReceipts.length})
              </button>
            </div>

            <div className="space-y-3">
              {recentReceipts.map((entry) => {
                const rec = entry.receipt;
                return (
                  <div
                    key={entry.transactionId || entry.receiptNumber}
                    className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-[#E8E1D4] hover:bg-neutral-50 transition-colors text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        {entry.isConfirmed && entry.receiptNumber ? (
                          <button
                            type="button"
                            onClick={() => setPreviewReceipt(rec)}
                            className="font-bold text-[#536B4D] hover:underline cursor-pointer text-left"
                          >
                            {entry.receiptNumber}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setActiveTab('resident_history')}
                            className="font-bold text-[#29352D] hover:underline cursor-pointer text-left"
                          >
                            {entry.receiptNumber || entry.transactionId}
                          </button>
                        )}
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            entry.isConfirmed
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : entry.isRejected
                              ? 'bg-red-50 text-red-800 border-red-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}
                        >
                          {translateStatus(entry.status, language)}
                        </span>
                      </div>
                      <p className="text-[11px] text-gray-500 mt-0.5">
                        {tx(language, 'Date:', 'তারিখ:')} {formatDateDisplay(entry.dateOfReceived, '—')} • {entry.receivedMode}
                        {entry.receivedReference ? ` • ${entry.receivedReference}` : ''}
                      </p>
                      {entry.isConfirmed && entry.linkedAllocations.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {entry.linkedAllocations.map((a) => (
                            <span
                              key={a.allocationId || `${a.transactionId}-${a.invoiceId}`}
                              className="rounded-md bg-white border border-[#E8E1D4] px-1.5 py-0.5 text-[10px] text-[#536B4D]"
                            >
                              {a.invoiceNumber}: ₹{a.allocatedAmount.toFixed(2)}
                            </span>
                          ))}
                          {entry.unallocatedAmount > 0 && (
                            <span className="rounded-md bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] text-amber-800">
                              {tx(language, 'Advance:', 'অগ্রিম:')} {money(entry.unallocatedAmount)}
                            </span>
                          )}
                        </div>
                      )}
                      {entry.isConfirmed && entry.linkedAllocations.length === 0 && entry.unallocatedAmount > 0 && (
                        <p className="text-[10px] text-amber-700 mt-1">
                          {tx(language, 'Unallocated Advance:', 'অসমন্বিত অগ্রিম:')} {money(entry.unallocatedAmount)}
                        </p>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <span className={`font-bold text-sm ${entry.isRejected ? 'text-red-700' : 'text-emerald-800'}`}>
                        {money(entry.receivedAmount)}
                      </span>
                      <div className="mt-1">
                        {entry.isConfirmed && entry.receiptNumber ? (
                          <button
                            onClick={() => setPreviewReceipt(rec)}
                            className="text-[11px] font-semibold text-[#536B4D] hover:underline cursor-pointer"
                          >
                            {tx(language, 'View Receipt', 'রসিদ দেখুন')}
                          </button>
                        ) : entry.isRejected ? (
                          <span className="text-[11px] text-red-700">{translateStatus(entry.status, language)}</span>
                        ) : (
                          <span className="text-[11px] text-amber-700">{tx(language, 'Awaiting verification', 'যাচাইয়ের অপেক্ষায়')}</span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
              {recentReceipts.length === 0 && (
                <p className="text-xs text-gray-500 italic p-4 text-center">{tx(language, 'No payment records found.', 'কোনো পেমেন্ট রেকর্ড পাওয়া যায়নি।')}</p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Row 3: 6) Active Notices & 7) Active Gallery */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {canViewNotices && (
          <div className={`${canViewGallery ? 'lg:col-span-7' : 'lg:col-span-12'} rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs`}>
            <div className="flex items-center justify-between border-b border-[#E8E1D4] pb-3 mb-4">
              <h3 className="text-sm font-bold text-[#29352D] flex items-center gap-2">
                <Calendar className="h-4 w-4 text-[#536B4D]" />
                {tx(language, 'Active Notices', 'সক্রিয় নোটিশ')}
              </h3>
              <button
                onClick={() => setActiveTab('resident_notices')}
                className="text-xs text-[#536B4D] font-bold hover:underline cursor-pointer"
              >
                {tx(language, 'View All', 'সব দেখুন')} ({summary.activeNotices.length})
              </button>
            </div>

            {noticeError && (
              <div className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{noticeError}</span>
              </div>
            )}

            <div className="space-y-3">
              {summary.activeNotices.length === 0 && (
                <p className="text-xs text-gray-500 py-4 text-center">{tx(language, 'No active notices at present.', 'বর্তমানে কোনো সক্রিয় নোটিশ নেই।')}</p>
              )}
              {summary.activeNotices.slice(0, 3).map((notice) => {
                const attachmentRef = String((notice as any).Attachment_File_ID || notice.Attachment || '').trim();
                return (
                  <div
                    key={notice.Notice_ID}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      setNoticeError('');
                      setSelectedNotice(notice);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setNoticeError('');
                        setSelectedNotice(notice);
                      }
                    }}
                    className="p-3.5 rounded-xl bg-[#F7F4EC] border border-[#E8E1D4] hover:border-[#536B4D] hover:bg-[#F7F4EC]/80 transition-colors cursor-pointer text-xs group"
                  >
                    <div className="flex justify-between items-center text-[10px] text-gray-500">
                      <span className="font-bold text-[#536B4D] uppercase">{notice.Notice_Category}</span>
                      <span>
                        {tx(language, 'Published:', 'প্রকাশিত:')} {formatDateDisplay(notice.Publish_Date, '—')}
                        {notice.Expiry_Date ? ` · ${tx(language, 'Valid till', 'মেয়াদ')} ${formatDateDisplay(notice.Expiry_Date, '—')}` : ''}
                      </span>
                    </div>
                    <h4 className="font-bold text-[#29352D] mt-1 group-hover:text-[#536B4D] transition-colors">
                      {notice.Notice_Title}
                    </h4>
                    <p className="text-[#29352D]/80 mt-1 line-clamp-2">{notice.Notice_Description}</p>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-[#536B4D] group-hover:underline">
                        {tx(language, 'Read full notice →', 'সম্পূর্ণ নোটিশ পড়ুন →')}
                      </span>
                      {attachmentRef && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void downloadNoticeAttachment(attachmentRef, notice.Notice_Title || 'notice-attachment');
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#536B4D] hover:underline cursor-pointer"
                        >
                          <Download className="h-3 w-3" />
                          <span>{tx(language, 'Download Circular', 'বিজ্ঞপ্তি ডাউনলোড')}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {canViewGallery && (
          <div className={`${canViewNotices ? 'lg:col-span-5' : 'lg:col-span-12'} rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs`}>
            <div className="flex items-center justify-between border-b border-[#E8E1D4] pb-3 mb-4">
              <h3 className="text-sm font-bold text-[#29352D] flex items-center gap-2">
                <ImageIcon className="h-4 w-4 text-[#536B4D]" />
                {tx(language, 'Active Gallery', 'সক্রিয় গ্যালারি')}
              </h3>
              <button
                onClick={() => setActiveTab('resident_notices')}
                className="text-xs text-[#536B4D] font-bold hover:underline cursor-pointer"
              >
                {tx(language, 'View Gallery', 'গ্যালারি দেখুন')} ({summary.activeGalleryEvents.length})
              </button>
            </div>
            {summary.activeGalleryEvents.length === 0 ? (
              <p className="text-xs text-gray-500 py-4 text-center">{tx(language, 'No active gallery events at present.', 'বর্তমানে কোনো সক্রিয় গ্যালারি ইভেন্ট নেই।')}</p>
            ) : (
              <div className="space-y-3">
                {summary.activeGalleryEvents.slice(0, 3).map(({ event, photos }, idx) => {
                  const firstPhoto = photos[0];
                  const src = firstPhoto
                    ? galleryPhotoSources[firstPhoto.ref] || (/^(https?:\/\/|data:|blob:|\/)/i.test(firstPhoto.ref) ? firstPhoto.ref : '')
                    : '';
                  return idx === 0 ? (
                    <div
                      key={event.Gallery_ID}
                      onClick={() => setActiveTab('resident_notices')}
                      className="rounded-xl overflow-hidden border border-[#E8E1D4] cursor-pointer hover:border-[#536B4D]/60 transition-colors"
                    >
                      {src ? (
                        <img
                          src={src}
                          alt={firstPhoto?.caption || event.Event_Name}
                          className="h-36 w-full object-cover"
                        />
                      ) : (
                        <div className="h-36 w-full bg-[#F7F4EC] flex items-center justify-center text-gray-400 text-xs">
                          <ImageIcon className="h-5 w-5 text-[#536B4D]/40 mr-1.5" />
                          <span>{photos.length > 0 ? tx(language, 'Loading photo…', 'ছবি লোড হচ্ছে…') : tx(language, 'No photos attached', 'কোনো ছবি সংযুক্ত নেই')}</span>
                        </div>
                      )}
                      <div className="p-3 bg-[#F7F4EC]">
                        <p className="text-xs font-bold text-[#29352D]">{event.Event_Name}</p>
                        <p className="text-[10px] text-gray-500 mt-0.5">
                          {formatDateDisplay(event.Event_Date, '—')}
                          {photos.length > 0 ? ` · ${photos.length} ${tx(language, photos.length > 1 ? 'photos' : 'photo', 'টি ছবি')}` : ''}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <button
                      key={event.Gallery_ID}
                      type="button"
                      onClick={() => setActiveTab('resident_notices')}
                      className="w-full text-left flex items-center gap-3 p-2.5 rounded-xl bg-[#F7F4EC] border border-[#E8E1D4] hover:border-[#536B4D]/50 transition-colors cursor-pointer"
                    >
                      {src ? (
                        <img src={src} alt={event.Event_Name} className="h-11 w-14 rounded-lg object-cover shrink-0" />
                      ) : (
                        <div className="h-11 w-14 rounded-lg bg-white border border-[#E8E1D4] flex items-center justify-center shrink-0">
                          <ImageIcon className="h-4 w-4 text-[#536B4D]/50" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#29352D] truncate">{event.Event_Name}</p>
                        <p className="text-[10px] text-gray-500">
                          {formatDateDisplay(event.Event_Date, '—')} · {photos.length} photo{photos.length === 1 ? '' : 's'}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      <NoticeDetailModal
        notice={selectedNotice}
        onClose={() => setSelectedNotice(null)}
        onDownloadAttachment={downloadNoticeAttachment}
        downloadError={noticeError}
      />
    </div>
  );
};
