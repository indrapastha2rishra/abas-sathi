/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { useApp } from '../../context/AppContext';
import { formatDateDisplay } from '../../utils/dateFormat';
import {
  isConfirmedReceipt,
  toInvoiceAmount,
} from '../../utils/invoiceOutstanding';
import { filterScopedAllocationsForInvoices } from '../../utils/residentPortalHelpers';
import type { InvoiceRegister } from '../../types/database';
import { Printer, X, CheckCircle2, MessageCircle, Download } from 'lucide-react';
import { WhatsAppShareModal } from './WhatsAppShareModal';
import {
  buildReceiptWhatsAppMessage,
  canUseWhatsAppMessaging,
  resolveOwnerContactForRecord,
} from '../../utils/whatsappHelpers';
import { formatRupeesInFigures, formatRupeesInWords } from '../../utils/numberToWords';
import { generateReceiptPdfFile } from '../../utils/pdfDocumentGenerator';
import {
  enrichReceiptAllocationRows,
  formatPaymentModeWithRef,
  resolveApprovedByName,
  resolveBankNameForReceipt,
  resolveStrictOwnerDetails,
} from '../../utils/receiptPrintHelpers';

const RECEIPT_HALF_A4_HEIGHT_PX = 490;
const RECEIPT_ZOOM_STEPS: Array<{ factor: number; className: string }> = [
  { factor: 0.95, className: 'ownership-print-zoom-95' },
  { factor: 0.9, className: 'ownership-print-zoom-90' },
  { factor: 0.85, className: 'ownership-print-zoom-85' },
  { factor: 0.8, className: 'ownership-print-zoom-80' },
  { factor: 0.75, className: 'ownership-print-zoom-75' },
  { factor: 0.7, className: 'ownership-print-zoom-70' },
  { factor: 0.65, className: 'ownership-print-zoom-65' },
  { factor: 0.6, className: 'ownership-print-zoom-60' },
];

export const ReceiptPrintModal: React.FC = () => {
  const {
    previewReceipt,
    setPreviewReceipt,
    billAllocations,
    invoices,
    receipts,
    owners,
    ownerships,
    bankAccounts,
    users,
    currentUser,
    auditLogs,
    t,
    activeRole,
    residentProperty,
    residentOwnershipId,
    residentFinancialSummary,
    isAdminResidentPreview,
    societySettings,
    fetchPropertyBillingHistory,
    ensureBankAccountsLoaded,
  } = useApp();
  const [showWhatsAppModal, setShowWhatsAppModal] = useState(false);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const [printZoomClass, setPrintZoomClass] = useState('');
  const [extraInvoices, setExtraInvoices] = useState<InvoiceRegister[]>([]);

  const societyName = societySettings.societyName || '[Society Name]';
  const societyAddress = societySettings.societyAddress || '[Society Address]';
  const societyRegistrationNo = String(societySettings.societyRegistrationNo || '').trim();
  const societyPhone = String(societySettings.societyPhone || '').trim();
  const societyEmail = String(societySettings.societyEmail || '').trim();
  const societyLogo = String(societySettings.societyLogo || '').trim();
  const safeSocietyLogo = /^(https:\/\/|data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,)/i.test(societyLogo)
    ? societyLogo
    : '';

  const isVisible = Boolean(previewReceipt && isConfirmedReceipt(previewReceipt as any) && previewReceipt.Receipt_Number);

  const baseInvoices = useMemo(() => {
    const prevFy = Array.isArray(residentFinancialSummary?.unpaidPreviousFyInvoices)
      ? residentFinancialSummary.unpaidPreviousFyInvoices
      : [];
    if (prevFy.length === 0) return invoices;
    const map = new Map<string, InvoiceRegister>();
    invoices.forEach((inv) => {
      const key = String(inv.InvoiceID || inv.Invoice_Number || '').trim().toUpperCase();
      if (key) map.set(key, inv);
    });
    prevFy.forEach((inv) => {
      const key = String(inv.InvoiceID || inv.Invoice_Number || '').trim().toUpperCase();
      if (key && !map.has(key)) map.set(key, inv);
    });
    return Array.from(map.values());
  }, [invoices, residentFinancialSummary?.unpaidPreviousFyInvoices]);

  const residentOwnerIds = useMemo(() => {
    if (activeRole !== 'Resident') return [];
    const pidUpper = String(residentProperty?.PropertyID || (!isAdminResidentPreview ? currentUser.PropertyID : '') || '').trim().toUpperCase();
    const oidUpper = String(residentOwnershipId ?? currentUser.Ownership_ID ?? '').trim().toUpperCase();
    const ids = (ownerships || [])
      .filter((o) => {
        if (pidUpper && String(o.PropertyID || '').trim().toUpperCase() !== pidUpper) return false;
        if (oidUpper && String(o.Ownership_ID || '').trim().toUpperCase() !== oidUpper) return false;
        return true;
      })
      .map((o) => String(o.OwnerID || '').trim())
      .filter(Boolean);
    if (!isAdminResidentPreview && currentUser.OwnerID) {
      ids.push(String(currentUser.OwnerID).trim());
    }
    return Array.from(new Set(ids));
  }, [activeRole, residentProperty?.PropertyID, residentOwnershipId, isAdminResidentPreview, currentUser.PropertyID, currentUser.Ownership_ID, currentUser.OwnerID, ownerships]);

  const allocations = useMemo(() => {
    if (!previewReceipt) return [];
    const targetTxn = String(previewReceipt.Transaction_ID || '').trim().toUpperCase();
    const residentPid = String(residentProperty?.PropertyID || (!isAdminResidentPreview ? currentUser.PropertyID : '') || '').trim();
    const residentOid = String(residentOwnershipId ?? currentUser.Ownership_ID ?? '').trim();
    const scopedPool =
      activeRole === 'Resident'
        ? filterScopedAllocationsForInvoices(
            billAllocations,
            residentPid,
            residentOid,
            baseInvoices,
            [previewReceipt],
            residentOwnerIds
          )
        : billAllocations;
    return scopedPool.filter(
      (a) => String(a.Transaction_ID || '').trim().toUpperCase() === targetTxn
    );
  }, [previewReceipt, billAllocations, activeRole, residentProperty?.PropertyID, residentOwnershipId, isAdminResidentPreview, currentUser.PropertyID, currentUser.Ownership_ID, baseInvoices, residentOwnerIds]);

  const lookupPropertyId = String(
    previewReceipt?.PropertyID ||
      allocations[0]?.PropertyID ||
      residentProperty?.PropertyID ||
      ''
  ).trim();

  useEffect(() => {
    if (!isVisible || !lookupPropertyId || allocations.length === 0) {
      setExtraInvoices([]);
      return;
    }
    const byId = new Map<string, InvoiceRegister>();
    const byNum = new Map<string, InvoiceRegister>();
    baseInvoices.forEach((inv) => {
      const id = String(inv.InvoiceID || '').trim().toUpperCase();
      const num = String(inv.Invoice_Number || '').trim().toUpperCase();
      if (id && !byId.has(id)) byId.set(id, inv);
      if (num && !byNum.has(num)) byNum.set(num, inv);
    });
    const hasMissing = allocations.some((a) => {
      const allocAny = a as any;
      const hasAllocPeriod = Boolean(
        String(allocAny.Bill_Period_From || allocAny.Billing_Period_From || allocAny.Period_From || '').trim()
      );
      const hasAllocPurpose = Boolean(String(allocAny.Purpose || allocAny.Invoice_Purpose || '').trim());
      if (hasAllocPeriod && hasAllocPurpose) return false;

      const id = String(a.InvoiceID || '').trim().toUpperCase();
      const num = String(a.Invoice_Number || '').trim().toUpperCase();
      const matchedInv = (id ? byId.get(id) : undefined) || (num ? byNum.get(num) : undefined);
      if (!matchedInv) return true;
      const hasInvPeriod = Boolean(String(matchedInv.Bill_Period_From || '').trim());
      const hasInvPurpose = Boolean(String(matchedInv.Purpose || '').trim());
      return !(hasAllocPeriod || hasInvPeriod) || !(hasAllocPurpose || hasInvPurpose);
    });
    if (!hasMissing) return;
    let cancelled = false;
    fetchPropertyBillingHistory(lookupPropertyId)
      .then((res) => {
        if (!cancelled) setExtraInvoices(res.invoices || []);
      })
      .catch(() => {
        if (!cancelled) setExtraInvoices([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isVisible, lookupPropertyId, allocations, baseInvoices, fetchPropertyBillingHistory]);

  const mergedInvoices = useMemo(() => {
    if (extraInvoices.length === 0) return baseInvoices;
    const map = new Map<string, InvoiceRegister>();
    baseInvoices.forEach((inv) => {
      const key = String(inv.InvoiceID || inv.Invoice_Number || '').trim().toUpperCase();
      if (key) map.set(key, inv);
    });
    extraInvoices.forEach((inv) => {
      const key = String(inv.InvoiceID || inv.Invoice_Number || '').trim().toUpperCase();
      if (key && !map.has(key)) map.set(key, inv);
    });
    return Array.from(map.values());
  }, [baseInvoices, extraInvoices]);

  const recomputePrintZoom = useCallback(() => {
    const el = sheetRef.current;
    if (!el) return;
    const h = el.scrollHeight;
    if (!h || h <= RECEIPT_HALF_A4_HEIGHT_PX) {
      setPrintZoomClass('');
      return;
    }
    const ratio = RECEIPT_HALF_A4_HEIGHT_PX / h;
    const matched = RECEIPT_ZOOM_STEPS.find((step) => step.factor <= ratio);
    setPrintZoomClass(matched ? matched.className : 'ownership-print-zoom-60');
  }, []);

  useEffect(() => {
    if (!isVisible) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !showWhatsAppModal) setPreviewReceipt(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('beforeprint', recomputePrintZoom);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('beforeprint', recomputePrintZoom);
    };
  }, [isVisible, showWhatsAppModal, setPreviewReceipt, recomputePrintZoom]);

  useLayoutEffect(() => {
    if (!isVisible) return;
    recomputePrintZoom();
  }, [isVisible, previewReceipt, allocations.length, mergedInvoices.length, recomputePrintZoom]);

  const ownerDetails = useMemo(
    () => resolveStrictOwnerDetails(previewReceipt, owners, ownerships),
    [previewReceipt, owners, ownerships]
  );

  const enrichedAllocations = useMemo(
    () => enrichReceiptAllocationRows(allocations, mergedInvoices),
    [allocations, mergedInvoices]
  );

  const effectivePreviewReceipt = useMemo(() => {
    if (!previewReceipt) return null;
    const txnId = String(previewReceipt.Transaction_ID || '').trim().toUpperCase();
    const recNo = String(previewReceipt.Receipt_Number || '').trim().toUpperCase();
    const matchedInState = receipts.find(
      (r) =>
        (txnId && String(r.Transaction_ID || '').trim().toUpperCase() === txnId) ||
        (recNo && String(r.Receipt_Number || '').trim().toUpperCase() === recNo)
    );
    return matchedInState ? { ...previewReceipt, ...matchedInState } : previewReceipt;
  }, [previewReceipt, receipts]);

  const canViewBankDetails = activeRole === 'Admin' || activeRole === 'Accountant';

  useEffect(() => {
    if (!isVisible || !canViewBankDetails || !effectivePreviewReceipt?.Bank_Account) return;
    if ((effectivePreviewReceipt as any).Bank_Name) return;
    if (bankAccounts.length === 0) {
      void ensureBankAccountsLoaded();
    }
  }, [
    isVisible,
    canViewBankDetails,
    effectivePreviewReceipt,
    bankAccounts.length,
    ensureBankAccountsLoaded,
  ]);

  const approvedByName = useMemo(
    () => resolveApprovedByName(effectivePreviewReceipt, { users, currentUser, auditLogs }),
    [effectivePreviewReceipt, users, currentUser, auditLogs]
  );

  const bankNameDisplay = useMemo(
    () => resolveBankNameForReceipt(effectivePreviewReceipt as any, bankAccounts) || '—',
    [effectivePreviewReceipt, bankAccounts]
  );

  if (!isVisible || !previewReceipt) return null;

  const receiptDateDisplay = formatDateDisplay(previewReceipt.Date_Of_Received, '—');
  const flatNoDisplay = String(previewReceipt.Flat_No || '').trim() || '—';
  const modeWithRef = formatPaymentModeWithRef(previewReceipt.Received_Mode, previewReceipt.Received_Reference);

  const handlePrint = () => {
    flushSync(() => {
      recomputePrintZoom();
    });
    window.print();
  };

  const handleDownloadPdf = () => {
    const pdf = generateReceiptPdfFile({
      receipt: effectivePreviewReceipt || previewReceipt,
      allocations,
      invoices: mergedInvoices,
      owners,
      ownerships,
      bankAccounts,
      includeBankDetails: canViewBankDetails,
      societyName,
      societyAddress,
      societyRegistrationNo,
      societyPhone,
      societyEmail,
      societyLogo: safeSocietyLogo,
      approvedByName,
    });
    const url = URL.createObjectURL(pdf.blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = pdf.fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const modalContent = (
    <div
      data-testid="receipt-print-modal"
      className="receipt-print-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto backdrop-blur-xs print:static print:bg-transparent print:p-0 print:overflow-visible"
    >
      <div className="relative w-full max-w-4xl max-h-[92vh] flex flex-col rounded-2xl bg-[#F7F4EC] shadow-2xl overflow-hidden border border-[#E8E1D4] animate-in fade-in zoom-in-95 duration-200 print:block print:h-auto print:max-h-none print:bg-white print:shadow-none print:border-none print:overflow-visible">
        {/* Pinned Extreme Top-Right Close (X) Button */}
        <button
          type="button"
          onClick={() => setPreviewReceipt(null)}
          data-testid="receipt-modal-close-btn"
          className="print:hidden no-print absolute top-2.5 right-2.5 z-20 flex h-8 w-8 items-center justify-center rounded-lg text-[#29352D]/70 hover:bg-[#E8E1D4] hover:text-[#29352D] transition-colors cursor-pointer"
          aria-label="Close"
          title={t.actionClose || 'Close'}
        >
          <X className="h-5 w-5" />
        </button>

        {/* Modal Controls Header */}
        <div className="invoice-print-controls shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-[#E8E1D4] bg-[#F7F4EC] pl-4 sm:pl-5 pr-12 py-3.5 print:hidden">
          <div className="flex items-center gap-2 min-w-0">
            <span className="h-3 w-3 rounded-full bg-emerald-600 shrink-0"></span>
            <span className="font-semibold text-[#29352D] text-sm md:text-base truncate">
              {t.actionPrint} - {previewReceipt.Receipt_Number}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0 max-w-full">
            {canUseWhatsAppMessaging(activeRole) && (
              <button
                type="button"
                onClick={() => setShowWhatsAppModal(true)}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs md:text-sm font-medium text-white shadow-xs hover:bg-emerald-700 transition-colors cursor-pointer"
              >
                <MessageCircle className="h-4 w-4" />
                <span>WhatsApp</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="flex items-center gap-1.5 rounded-lg border border-[#536B4D] bg-white px-3 py-2 text-xs md:text-sm font-medium text-[#536B4D] shadow-xs hover:bg-[#536B4D]/10 transition-colors cursor-pointer"
            >
              <Download className="h-4 w-4" />
              <span>{t.actionDownload || 'Download PDF'}</span>
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="flex items-center gap-1.5 rounded-lg bg-[#536B4D] px-3.5 py-2 text-xs md:text-sm font-medium text-white shadow-xs hover:bg-[#3F523A] transition-colors cursor-pointer"
            >
              <Printer className="h-4 w-4" />
              <span>{t.actionPrint}</span>
            </button>
          </div>
        </div>

        {/* Printable Money Receipt Document Body (Always English, A5 / Half-A4 Compact Slip) */}
        <div className="receipt-print-scroll p-4 md:p-5 overflow-y-auto flex-1 print:p-0 print:overflow-visible">
          <div
            ref={sheetRef}
            data-testid="receipt-half-a4-sheet"
            className={`receipt-half-a4-sheet mx-auto w-full max-w-[800px] rounded-xl border border-[#E8E1D4] bg-white p-4 md:p-5 text-[#29352D] shadow-xs ${printZoomClass}`}
          >
            {/* Compact Header */}
            <div className="flex flex-col sm:flex-row sm:items-start justify-between border-b-2 border-emerald-700 pb-2.5 gap-2">
              <div className="flex items-start gap-2.5 min-w-0">
                {safeSocietyLogo ? (
                  <img
                    src={safeSocietyLogo}
                    alt={societyName}
                    className="h-9 w-9 shrink-0 rounded-lg object-cover border border-[#E8E1D4] mt-0.5"
                  />
                ) : (
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#536B4D] text-white shadow-2xs mt-0.5">
                    <svg
                      className="h-5 w-5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                      <polyline points="9 22 9 12 15 12 15 22" />
                    </svg>
                  </div>
                )}
                <div className="min-w-0">
                  <h1 className="text-base md:text-lg font-bold tracking-tight text-[#29352D] leading-tight">
                    {societyName}
                  </h1>
                  <p className="mt-0.5 text-[11px] text-[#29352D]/80 max-w-md leading-snug whitespace-pre-line">
                    {societyAddress}
                  </p>
                  {(societyPhone || societyEmail) && (
                    <p className="mt-0.5 text-[10.5px] text-[#29352D]/75">
                      {[societyPhone ? `Tel: ${societyPhone}` : '', societyEmail ? `Email: ${societyEmail}` : ''].filter(Boolean).join(' · ')}
                    </p>
                  )}
                  {societyRegistrationNo && (
                    <p data-testid="receipt-society-reg-no" className="mt-0.5 text-[10.5px] text-[#29352D]/80 font-medium">
                      Society Registration No.: {societyRegistrationNo}
                    </p>
                  )}
                </div>
              </div>
              <div className="text-left sm:text-right shrink-0">
                <span className="inline-block rounded bg-emerald-100 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-emerald-800 uppercase">
                  MONEY RECEIPT
                </span>
                <p className="mt-1 text-sm font-bold text-[#29352D] leading-tight">{previewReceipt.Receipt_Number}</p>
                {previewReceipt.Transaction_ID && (
                  <p className="text-[10px] font-mono text-gray-500">
                    Transaction ID: {previewReceipt.Transaction_ID}
                  </p>
                )}
                <p className="text-[11px] text-gray-500">
                  Date: {receiptDateDisplay} ·{' '}
                  <span className="font-semibold text-emerald-700">{previewReceipt.Receipt_Status}</span>
                </p>
              </div>
            </div>

            {/* Compact Acknowledgement Statement */}
            <div className="my-2.5 p-2.5 rounded-lg bg-[#F7F4EC] border border-[#E8E1D4] text-xs leading-snug space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-[#E8E1D4]/70 text-[11px]">
                <div>
                  <span className="text-gray-500">Receipt Date:</span>{' '}
                  <strong data-testid="receipt-box-date" className="text-[#29352D]">
                    {receiptDateDisplay}
                  </strong>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                  <span>
                    <span className="text-gray-500">Received From:</span>{' '}
                    <strong className="text-[#29352D]">{ownerDetails.ownerName}</strong>
                  </span>
                  <span>
                    <span className="text-gray-500">Owner Email:</span>{' '}
                    <strong className="text-[#29352D]">{ownerDetails.emailId || 'N/A'}</strong>
                  </span>
                  <span>
                    <span className="text-gray-500">Mobile:</span>{' '}
                    <strong className="text-[#29352D]">{ownerDetails.mobileNo || 'N/A'}</strong>
                  </span>
                </div>
              </div>
              <p>
                Received with thanks from <strong>{ownerDetails.ownerName}</strong> (Flat No:{' '}
                <strong>{flatNoDisplay}</strong>) the sum of{' '}
                <strong data-testid="receipt-rupees-figures" className="text-sm text-emerald-900">
                  {formatRupeesInFigures(previewReceipt.Received_Amount)}
                </strong>{' '}
                (<strong data-testid="receipt-rupees-words" className="text-[#29352D]">{formatRupeesInWords(previewReceipt.Received_Amount)}</strong>){' '}
                <span>{modeWithRef}</span>.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1 border-t border-[#E8E1D4]/80 text-[11px]">
                <div>
                  <span className="text-gray-500">Rupees in Figures:</span>{' '}
                  <strong className="text-emerald-900">{formatRupeesInFigures(previewReceipt.Received_Amount)}</strong>
                </div>
                <div>
                  <span className="text-gray-500">Rupees in Words:</span>{' '}
                  <strong className="text-[#29352D]">{formatRupeesInWords(previewReceipt.Received_Amount)}</strong>
                </div>
              </div>
              {previewReceipt.Remarks && (
                <p className="text-[11px] text-[#29352D]/70 italic">Remarks: {previewReceipt.Remarks}</p>
              )}
            </div>

            {/* Compact Bill-wise Settlement Details */}
            <div className="my-2">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-[#536B4D] mb-1">
                Bill-wise Allocation Details
              </h4>
              {enrichedAllocations.length > 0 ? (
                <div className="overflow-x-auto border border-[#E8E1D4] rounded-lg">
                  <table className="w-full text-left text-[10px]">
                    <thead className="bg-[#E8E1D4] text-[#29352D]">
                      <tr>
                        <th className="px-1.5 py-1 font-semibold whitespace-nowrap">Invoice Number</th>
                        <th className="px-1.5 py-1 font-semibold leading-tight">Billing Period</th>
                        <th className="px-1.5 py-1 font-semibold">Purpose</th>
                        <th className="px-1.5 py-1 font-semibold text-right leading-tight">Outstanding Before</th>
                        <th className="px-1.5 py-1 font-semibold text-right leading-tight">Allocated Amount</th>
                        <th className="px-1.5 py-1 font-semibold text-right leading-tight">Outstanding Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E8E1D4]">
                      {enrichedAllocations.map((row) => (
                        <tr key={row.allocationId}>
                          <td className="px-1.5 py-1 font-medium whitespace-nowrap">{row.invoiceNumber}</td>
                          <td className="px-1.5 py-1 whitespace-nowrap">{row.billingPeriod}</td>
                          <td className="px-1.5 py-1">{row.purpose}</td>
                          <td className="px-1.5 py-1 text-right whitespace-nowrap">₹{row.outstandingBefore.toFixed(2)}</td>
                          <td className="px-1.5 py-1 text-right font-bold text-emerald-700 whitespace-nowrap">₹{row.allocatedAmount.toFixed(2)}</td>
                          <td className="px-1.5 py-1 text-right whitespace-nowrap">₹{row.outstandingAmount.toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-[#F7F4EC] border-t border-[#E8E1D4] font-bold text-[#29352D]">
                      <tr>
                        <td colSpan={4} className="px-1.5 py-1 text-right">Total Allocated Amount</td>
                        <td className="px-1.5 py-1 text-right text-emerald-700 whitespace-nowrap">
                          ₹{enrichedAllocations.reduce((s, r) => s + r.allocatedAmount, 0).toFixed(2)}
                        </td>
                        <td className="px-1.5 py-1"></td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              ) : (
                <p className="text-[11px] text-gray-500 italic p-2 bg-gray-50 rounded-lg">
                  No invoices allocated yet. Amount remains as unallocated advance balance.
                </p>
              )}

              <div className={`mt-1.5 flex justify-between items-center text-[11px] px-2.5 py-1 rounded-lg border ${
                toInvoiceAmount(previewReceipt.Unallocated_Amount) > 0
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
              }`}>
                <span className="font-medium">
                  {toInvoiceAmount(previewReceipt.Unallocated_Amount) > 0
                    ? 'Unallocated Advance Balance (to be adjusted against future bills):'
                    : 'Unallocated / Advance Balance:'}
                </span>
                <span className="font-bold text-xs">₹{toInvoiceAmount(previewReceipt.Unallocated_Amount).toFixed(2)}</span>
              </div>
            </div>

            {/* Compact Footer with Honorary Treasurer Authorization */}
            <div className="mt-3 flex justify-between items-end border-t border-dashed border-[#E8E1D4] pt-2 text-[11px] text-gray-500 gap-3">
              <div>
                <p className="flex items-center gap-1 text-emerald-700 font-medium">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  Valid Electronic Payment Voucher
                </p>
                {canViewBankDetails && (
                  <p data-testid="receipt-bank-name" className="text-[10px]">
                    Bank: {bankNameDisplay}
                  </p>
                )}
              </div>

              <div className={`text-right min-w-[150px] shrink-0 ${approvedByName ? 'pt-1' : 'pt-4'}`}>
                {approvedByName && (
                  <p
                    data-testid="receipt-approved-by"
                    className="w-40 ml-auto text-center text-[10px] font-semibold text-[#29352D] mb-0.5 leading-tight"
                  >
                    {approvedByName}
                  </p>
                )}
                <div className="w-40 border-b border-gray-400 mb-1 ml-auto"></div>
                <p data-testid="receipt-treasurer-title" className="font-semibold text-[#29352D]">
                  Honorary Treasurer
                </p>
                <p className="text-[10px] text-gray-600">{societyName}</p>
              </div>
            </div>
          </div>
        </div>
      </div>
      {showWhatsAppModal && (() => {
        const contact = resolveOwnerContactForRecord(previewReceipt, owners, ownerships);
        return (
          <WhatsAppShareModal
            isOpen={showWhatsAppModal}
            onClose={() => setShowWhatsAppModal(false)}
            activeRole={activeRole}
            title={`Send Money Receipt via WhatsApp — ${previewReceipt.Receipt_Number || previewReceipt.Transaction_ID}`}
            recipientName={contact.ownerName}
            flatNo={String(previewReceipt.Flat_No || previewReceipt.PropertyID || '')}
            initialPhone={contact.mobileNo}
            initialMessage={buildReceiptWhatsAppMessage({
              receipt: previewReceipt,
              allocations,
              societyName,
              ownerName: contact.ownerName,
            })}
            createPdf={() =>
              generateReceiptPdfFile({
                receipt: effectivePreviewReceipt || previewReceipt,
                allocations,
                invoices: mergedInvoices,
                owners,
                ownerships,
                bankAccounts,
                includeBankDetails: canViewBankDetails,
                societyName,
                societyAddress,
                societyRegistrationNo,
                societyPhone,
                societyEmail,
                societyLogo: safeSocietyLogo,
                approvedByName,
              })
            }
          />
        );
      })()}
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
