/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { useApp } from '../../context/AppContext';
import { formatDateDisplay } from '../../utils/dateFormat';
import {
  isConfirmedReceipt,
  isExcludedAllocationStatus,
  toInvoiceAmount,
} from '../../utils/invoiceOutstanding';
import { Printer, X, CheckCircle2, MessageCircle, Download } from 'lucide-react';
import { WhatsAppShareModal } from './WhatsAppShareModal';
import {
  buildReceiptWhatsAppMessage,
  canUseWhatsAppMessaging,
  resolveOwnerContactForRecord,
} from '../../utils/whatsappHelpers';
import { formatRupeesInFigures, formatRupeesInWords } from '../../utils/numberToWords';
import { generateReceiptPdfFile } from '../../utils/pdfDocumentGenerator';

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
  const { previewReceipt, setPreviewReceipt, billAllocations, owners, ownerships, t, activeRole, residentProperty, societySettings } = useApp();
  const [showWhatsAppModal, setShowWhatsAppModal] = useState(false);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const [printZoomClass, setPrintZoomClass] = useState('');

  const societyName = societySettings.societyName || '[Society Name]';
  const societyAddress = societySettings.societyAddress || '[Society Address]';

  const isVisible = Boolean(previewReceipt && isConfirmedReceipt(previewReceipt as any) && previewReceipt.Receipt_Number);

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
  }, [isVisible, previewReceipt, billAllocations.length, recomputePrintZoom]);

  if (!isVisible || !previewReceipt) return null;

  const allocations = billAllocations.filter(
    (a) =>
      !isExcludedAllocationStatus(a as any) &&
      String(a.Transaction_ID || '').trim().toUpperCase() === String(previewReceipt.Transaction_ID || '').trim().toUpperCase() &&
      (activeRole !== 'Resident' || String(a.PropertyID || '').trim().toUpperCase() === String(residentProperty?.PropertyID || '').trim().toUpperCase())
  );

  const handlePrint = () => {
    flushSync(() => {
      recomputePrintZoom();
    });
    window.print();
  };

  const handleDownloadPdf = () => {
    const pdf = generateReceiptPdfFile({
      receipt: previewReceipt,
      allocations,
      societyName,
      societyAddress,
      societyRegistrationNo: societySettings.societyRegistrationNo,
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
      <div className="relative w-full max-w-3xl max-h-[92vh] flex flex-col rounded-2xl bg-[#F7F4EC] shadow-2xl overflow-hidden border border-[#E8E1D4] animate-in fade-in zoom-in-95 duration-200 print:block print:h-auto print:max-h-none print:bg-white print:shadow-none print:border-none print:overflow-visible">
        {/* Modal Controls Header */}
        <div className="invoice-print-controls shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-[#E8E1D4] bg-[#F7F4EC] px-5 py-3.5">
          <div className="flex items-center gap-2 min-w-0">
            <span className="h-3 w-3 rounded-full bg-emerald-600 shrink-0"></span>
            <span className="font-semibold text-[#29352D] text-sm md:text-base truncate">
              {t.actionPrint} - {previewReceipt.Receipt_Number}
            </span>
            <span className="hidden sm:inline-block rounded-md bg-white px-2 py-0.5 text-[10px] font-semibold text-[#536B4D] border border-[#E8E1D4]">
              A5 / Half-A4 Layout
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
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
              <span>Download PDF</span>
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="flex items-center gap-1.5 rounded-lg bg-[#536B4D] px-3.5 py-2 text-xs md:text-sm font-medium text-white shadow-xs hover:bg-[#3F523A] transition-colors cursor-pointer"
            >
              <Printer className="h-4 w-4" />
              <span>{t.actionPrint}</span>
            </button>
            <button
              type="button"
              onClick={() => setPreviewReceipt(null)}
              className="rounded-lg p-2 text-[#29352D]/70 hover:bg-[#E8E1D4] hover:text-[#29352D] transition-colors cursor-pointer"
              aria-label="Close"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Printable Money Receipt Document Body (A5 / Half-A4 Compact Slip) */}
        <div className="receipt-print-scroll p-4 md:p-5 overflow-y-auto flex-1 print:p-0 print:overflow-visible">
          <div
            ref={sheetRef}
            data-testid="receipt-half-a4-sheet"
            className={`receipt-half-a4-sheet mx-auto w-full max-w-[760px] rounded-xl border border-[#E8E1D4] bg-white p-4 md:p-5 text-[#29352D] shadow-xs ${printZoomClass}`}
          >
            {/* Compact Header */}
            <div className="flex flex-col sm:flex-row sm:items-start justify-between border-b-2 border-emerald-700 pb-2.5 gap-2">
              <div className="min-w-0">
                <h1 className="text-base md:text-lg font-bold tracking-tight text-[#29352D] leading-tight">
                  {societyName}
                </h1>
                <p className="mt-0.5 text-[11px] text-[#29352D]/80 max-w-md leading-snug whitespace-pre-line">
                  {societyAddress}
                </p>
              </div>
              <div className="text-left sm:text-right shrink-0">
                <span className="inline-block rounded bg-emerald-100 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-emerald-800 uppercase">
                  MONEY RECEIPT / মানি রসিদ
                </span>
                <p className="mt-1 text-sm font-bold text-[#29352D] leading-tight">{previewReceipt.Receipt_Number}</p>
                <p className="text-[11px] text-gray-500">
                  Date: {formatDateDisplay(previewReceipt.Date_Of_Received, '—')} ·{' '}
                  <span className="font-semibold text-emerald-700">{previewReceipt.Receipt_Status}</span>
                </p>
              </div>
            </div>

            {/* Compact Acknowledgement Statement */}
            <div className="my-3 p-3 rounded-lg bg-[#F7F4EC] border border-[#E8E1D4] text-xs leading-snug space-y-1.5">
              <p>
                Received with thanks from <strong>{previewReceipt.Owner_Name}</strong> (Flat No:{' '}
                <strong>{previewReceipt.Flat_No}</strong>, Property ID: {previewReceipt.PropertyID}) the sum of{' '}
                <strong data-testid="receipt-rupees-figures" className="text-sm text-emerald-900">
                  {formatRupeesInFigures(previewReceipt.Received_Amount)}
                </strong>{' '}
                (<strong data-testid="receipt-rupees-words" className="text-[#29352D]">{formatRupeesInWords(previewReceipt.Received_Amount)}</strong>) via{' '}
                <strong>{previewReceipt.Received_Mode}</strong> (Ref: {previewReceipt.Received_Reference}).
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1.5 border-t border-[#E8E1D4]/80 text-[11px]">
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
            <div className="my-2.5">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-[#536B4D] mb-1.5">
                Bill-wise Allocation Details / বিল অনুযায়ী সমন্বয়
              </h4>
              {allocations.length > 0 ? (
                <div className="overflow-x-auto border border-[#E8E1D4] rounded-lg">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-[#E8E1D4] text-[#29352D]">
                      <tr>
                        <th className="px-2.5 py-1.5 font-semibold">Invoice No</th>
                        <th className="px-2.5 py-1.5 font-semibold text-right">Invoice Amt</th>
                        <th className="px-2.5 py-1.5 font-semibold text-right">O/S Before</th>
                        <th className="px-2.5 py-1.5 font-semibold text-right">Allocated</th>
                        <th className="px-2.5 py-1.5 font-semibold text-right">Balance Due</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E8E1D4]">
                      {allocations.map((a) => (
                        <tr key={a.Allocation_ID}>
                          <td className="px-2.5 py-1 font-medium">{a.Invoice_Number}</td>
                          <td className="px-2.5 py-1 text-right">₹{toInvoiceAmount(a.Invoice_Amount).toFixed(2)}</td>
                          <td className="px-2.5 py-1 text-right">₹{toInvoiceAmount(a.Outstanding_Before).toFixed(2)}</td>
                          <td className="px-2.5 py-1 text-right font-bold text-emerald-700">₹{toInvoiceAmount(a.Allocated_Amount).toFixed(2)}</td>
                          <td className="px-2.5 py-1 text-right">₹{toInvoiceAmount(a.Outstanding_After).toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-[11px] text-gray-500 italic p-2 bg-gray-50 rounded-lg">
                  No invoices allocated yet. Amount remains as unallocated advance balance.
                </p>
              )}

              {toInvoiceAmount(previewReceipt.Unallocated_Amount) > 0 && (
                <div className="mt-2 flex justify-between items-center text-[11px] px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
                  <span className="font-medium">Unallocated Advance Balance (to be adjusted against future bills):</span>
                  <span className="font-bold text-xs">₹{toInvoiceAmount(previewReceipt.Unallocated_Amount).toFixed(2)}</span>
                </div>
              )}
            </div>

            {/* Compact Footer Signature */}
            <div className="mt-4 flex justify-between items-end border-t border-dashed border-[#E8E1D4] pt-2.5 text-[11px] text-gray-500">
              <div>
                <p className="flex items-center gap-1 text-emerald-700 font-medium">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Valid Electronic Payment Voucher
                </p>
                {activeRole !== 'Resident' && <p className="text-[10px]">Bank: {previewReceipt.Bank_Account || '—'}</p>}
              </div>
              <div className="text-center">
                <div className="w-28 border-b border-gray-400 mb-1 mx-auto"></div>
                <p className="font-semibold text-[#29352D]">Authorized Signatory</p>
                <p className="text-[10px]">{societyName}</p>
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
                receipt: previewReceipt,
                allocations,
                societyName,
                societyAddress,
                societyRegistrationNo: societySettings.societyRegistrationNo,
              })
            }
          />
        );
      })()}
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};

