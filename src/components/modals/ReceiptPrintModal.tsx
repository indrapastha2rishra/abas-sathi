/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { useApp } from '../../context/AppContext';
import { formatDateDisplay } from '../../utils/dateFormat';
import {
  isConfirmedReceipt,
  isExcludedAllocationStatus,
  toInvoiceAmount,
} from '../../utils/invoiceOutstanding';
import { Printer, X, CheckCircle2, MessageCircle } from 'lucide-react';
import { WhatsAppShareModal } from './WhatsAppShareModal';
import {
  buildReceiptWhatsAppMessage,
  canUseWhatsAppMessaging,
  resolveOwnerContactForRecord,
} from '../../utils/whatsappHelpers';
import { formatRupeesInFigures, formatRupeesInWords } from '../../utils/numberToWords';
import { generateReceiptPdfFile } from '../../utils/pdfDocumentGenerator';

export const ReceiptPrintModal: React.FC = () => {
  const { previewReceipt, setPreviewReceipt, billAllocations, owners, ownerships, t, activeRole, residentProperty, societySettings } = useApp();
  const [showWhatsAppModal, setShowWhatsAppModal] = React.useState(false);

  const societyName = societySettings.societyName || '[Society Name]';
  const societyAddress = societySettings.societyAddress || '[Society Address]';

  if (!previewReceipt || !isConfirmedReceipt(previewReceipt as any) || !previewReceipt.Receipt_Number) return null;

  const allocations = billAllocations.filter(
    (a) =>
      !isExcludedAllocationStatus(a as any) &&
      String(a.Transaction_ID || '').trim().toUpperCase() === String(previewReceipt.Transaction_ID || '').trim().toUpperCase() &&
      (activeRole !== 'Resident' || String(a.PropertyID || '').trim().toUpperCase() === String(residentProperty?.PropertyID || '').trim().toUpperCase())
  );

  const handlePrint = () => {
    window.print();
  };

  return (
    <div data-testid="receipt-print-modal" className="invoice-print-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto backdrop-blur-xs print:static print:bg-transparent print:p-0 print:overflow-visible">
      <div className="relative w-full max-w-2xl max-h-[92vh] flex flex-col rounded-2xl bg-white shadow-2xl overflow-hidden border border-[#E8E1D4] animate-in fade-in zoom-in-95 duration-200 print:max-h-none print:shadow-none print:border-none print:overflow-visible">
        {/* Modal Controls Header */}
        <div className="invoice-print-controls shrink-0 flex items-center justify-between border-b border-[#E8E1D4] bg-[#F7F4EC] px-6 py-4">
          <div className="flex items-center gap-2">
            <span className="h-3 w-3 rounded-full bg-emerald-600"></span>
            <span className="font-semibold text-[#29352D] text-sm md:text-base">
              {t.actionPrint} - {previewReceipt.Receipt_Number}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {canUseWhatsAppMessaging(activeRole) && (
              <button
                type="button"
                onClick={() => setShowWhatsAppModal(true)}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs md:text-sm font-medium text-white shadow-xs hover:bg-emerald-700 transition-colors cursor-pointer"
              >
                <MessageCircle className="h-4 w-4" />
                <span>WhatsApp</span>
              </button>
            )}
            <button
              onClick={handlePrint}
              className="flex items-center gap-2 rounded-lg bg-[#536B4D] px-4 py-2 text-xs md:text-sm font-medium text-white shadow-xs hover:bg-[#3F523A] transition-colors cursor-pointer"
            >
              <Printer className="h-4 w-4" />
              <span>{t.actionPrint}</span>
            </button>
            <button
              onClick={() => setPreviewReceipt(null)}
              className="rounded-lg p-2 text-[#29352D]/70 hover:bg-[#E8E1D4] hover:text-[#29352D] transition-colors cursor-pointer"
              aria-label="Close"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Printable Money Receipt Document Body */}
        <div className="p-6 md:p-8 bg-white text-[#29352D] overflow-y-auto flex-1 print:p-0 print:overflow-visible">
          {/* Header */}
          <div className="flex flex-col md:flex-row md:items-start justify-between border-b-2 border-emerald-700 pb-5 gap-4">
            <div>
              <h1 className="text-xl font-bold tracking-tight text-[#29352D]">
                {societyName}
              </h1>
              <p className="mt-1.5 text-xs text-[#29352D]/80 max-w-sm whitespace-pre-line">
                {societyAddress}
              </p>
            </div>
            <div className="text-left md:text-right">
              <span className="inline-block rounded-md bg-emerald-100 px-3 py-1 text-xs font-bold tracking-wider text-emerald-800 uppercase">
                MONEY RECEIPT / মানি রসিদ
              </span>
              <p className="mt-2 text-base font-bold text-[#29352D]">{previewReceipt.Receipt_Number}</p>
              <p className="text-xs text-gray-500">Date: {formatDateDisplay(previewReceipt.Date_Of_Received, '—')}</p>
              <span className="inline-block mt-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 border border-emerald-200">
                {previewReceipt.Receipt_Status}
              </span>
            </div>
          </div>

          {/* Acknowledgement statement */}
          <div className="my-6 p-5 rounded-xl bg-[#F7F4EC] border border-[#E8E1D4] text-xs md:text-sm leading-relaxed space-y-2">
            <p>
              Received with thanks from <strong>{previewReceipt.Owner_Name}</strong> (Flat No: <strong>{previewReceipt.Flat_No}</strong>, Property ID: {previewReceipt.PropertyID})
              the sum of{' '}
              <strong data-testid="receipt-rupees-figures" className="text-base text-emerald-900">
                {formatRupeesInFigures(previewReceipt.Received_Amount)}
              </strong>{' '}
              (<strong data-testid="receipt-rupees-words" className="text-[#29352D]">{formatRupeesInWords(previewReceipt.Received_Amount)}</strong>) via{' '}
              <strong>{previewReceipt.Received_Mode}</strong> (Ref: {previewReceipt.Received_Reference}).
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-[#E8E1D4]/80 text-xs">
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
              <p className="mt-2 text-xs text-[#29352D]/70 italic">Remarks: {previewReceipt.Remarks}</p>
            )}
          </div>

          {/* Bill-wise Settlement Details */}
          <div className="my-6">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#536B4D] mb-2">
              Bill-wise Allocation Details / বিল অনুযায়ী সমন্বয়
            </h4>
            {allocations.length > 0 ? (
              <div className="overflow-x-auto border border-[#E8E1D4] rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#E8E1D4] text-[#29352D]">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Invoice No</th>
                      <th className="px-3 py-2 font-semibold text-right">Invoice Amt</th>
                      <th className="px-3 py-2 font-semibold text-right">O/S Before</th>
                      <th className="px-3 py-2 font-semibold text-right">Allocated</th>
                      <th className="px-3 py-2 font-semibold text-right">Balance Due</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E8E1D4]">
                    {allocations.map((a) => (
                      <tr key={a.Allocation_ID}>
                        <td className="px-3 py-2 font-medium">{a.Invoice_Number}</td>
                        <td className="px-3 py-2 text-right">₹{toInvoiceAmount(a.Invoice_Amount).toFixed(2)}</td>
                        <td className="px-3 py-2 text-right">₹{toInvoiceAmount(a.Outstanding_Before).toFixed(2)}</td>
                        <td className="px-3 py-2 text-right font-bold text-emerald-700">₹{toInvoiceAmount(a.Allocated_Amount).toFixed(2)}</td>
                        <td className="px-3 py-2 text-right">₹{toInvoiceAmount(a.Outstanding_After).toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs text-gray-500 italic p-3 bg-gray-50 rounded-lg">
                No invoices allocated yet. Amount remains as unallocated advance balance.
              </p>
            )}

            {toInvoiceAmount(previewReceipt.Unallocated_Amount) > 0 && (
              <div className="mt-3 flex justify-between items-center text-xs p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
                <span className="font-medium">Unallocated Advance Balance (to be adjusted against future bills):</span>
                <span className="font-bold text-sm">₹{toInvoiceAmount(previewReceipt.Unallocated_Amount).toFixed(2)}</span>
              </div>
            )}
          </div>

          {/* Footer Signature */}
          <div className="mt-10 flex justify-between items-end border-t border-dashed border-[#E8E1D4] pt-6 text-xs text-gray-500">
            <div>
              <p className="flex items-center gap-1 text-emerald-700 font-medium">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Valid Electronic Payment Voucher
              </p>
              {activeRole !== 'Resident' && <p className="text-[10px]">Bank: {previewReceipt.Bank_Account}</p>}
            </div>
            <div className="text-center">
              <div className="w-32 border-b border-gray-400 mb-1"></div>
              <p className="font-semibold text-[#29352D]">Authorized Signatory</p>
              <p className="text-[10px]">{societyName}</p>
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
};
