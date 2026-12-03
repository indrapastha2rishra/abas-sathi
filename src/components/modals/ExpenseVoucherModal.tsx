/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../../context/AppContext';
import { formatDateDisplay } from '../../utils/dateFormat';
import { toInvoiceAmount } from '../../utils/invoiceOutstanding';
import { translations } from '../../utils/i18n';
import { Printer, X } from 'lucide-react';

export const ExpenseVoucherModal: React.FC = () => {
  const { previewVoucher, setPreviewVoucher, societySettings, t } = useApp();

  if (!previewVoucher) return null;

  const societyName = societySettings.societyName || translations.en.appName;
  const societyAddress = societySettings.societyAddress || translations.en.apartmentAddress;
  const societyRegistrationNo = String(societySettings.societyRegistrationNo || '').trim();

  const handlePrint = () => {
    window.print();
  };

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      data-testid="expense-voucher-modal"
      className="invoice-print-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto backdrop-blur-xs print:static print:bg-transparent print:p-0 print:overflow-visible"
    >
      <div className="relative w-full max-w-2xl max-h-[92vh] flex flex-col rounded-2xl bg-white shadow-2xl overflow-hidden border border-[#E8E1D4] my-4 animate-in fade-in zoom-in-95 duration-200 print:block print:h-auto print:max-h-none print:shadow-none print:border-none print:overflow-visible">
        <div className="invoice-print-controls shrink-0 flex items-center justify-between border-b border-[#E8E1D4] bg-[#F7F4EC] px-6 py-4 print:hidden no-print">
          <div className="flex items-center gap-2 min-w-0">
            <span className="h-3 w-3 rounded-full bg-[#C97958] shrink-0"></span>
            <span className="font-semibold text-[#29352D] text-sm md:text-base truncate">
              {t.actionPrint} - {previewVoucher.Voucher_No}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handlePrint}
              className="flex items-center gap-2 rounded-lg bg-[#536B4D] px-4 py-2 text-xs md:text-sm font-medium text-white shadow-xs hover:bg-[#3F523A] transition-colors cursor-pointer"
            >
              <Printer className="h-4 w-4" />
              <span>{t.actionPrint}</span>
            </button>
            <button
              type="button"
              onClick={() => setPreviewVoucher(null)}
              className="rounded-lg p-2 text-[#29352D]/70 hover:bg-[#E8E1D4] hover:text-[#29352D] transition-colors cursor-pointer"
              aria-label="Close"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div data-testid="expense-voucher-sheet" className="p-6 md:p-8 bg-white text-[#29352D] overflow-y-auto flex-1 print:p-0 print:overflow-visible">
          <div className="flex flex-col md:flex-row md:items-start justify-between border-b-2 border-[#C97958] pb-5 gap-4">
            <div>
              <h1 className="text-xl font-bold tracking-tight text-[#29352D]">{societyName}</h1>
              <p className="mt-1 text-xs text-[#29352D]/80 whitespace-pre-line">{societyAddress}</p>
              {societyRegistrationNo && (
                <p className="mt-0.5 text-[11px] text-[#29352D]/75 font-medium">
                  Society Registration No.: {societyRegistrationNo}
                </p>
              )}
            </div>
            <div className="text-left md:text-right shrink-0">
              <span className="inline-block rounded-md bg-[#C97958]/10 px-3 py-1 text-xs font-bold tracking-wider text-[#C97958] uppercase">
                EXPENSE PAYMENT VOUCHER
              </span>
              <p className="mt-2 text-base font-bold text-[#29352D]">{previewVoucher.Voucher_No}</p>
              <p className="text-xs text-gray-500">Date: {formatDateDisplay(previewVoucher.Payment_Date, '—')}</p>
              <span className={`inline-block mt-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
                previewVoucher.Expense_Status === 'Paid'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}>
                {previewVoucher.Expense_Status}
              </span>
            </div>
          </div>

          <div className="my-6 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="p-4 rounded-xl bg-[#F7F4EC] border border-[#E8E1D4]">
              <p className="text-[#536B4D] font-bold uppercase tracking-wider">Paid To</p>
              <p className="text-sm font-bold text-[#29352D] mt-1">{previewVoucher.Payee_Name}</p>
              <p className="text-[#29352D]/70 mt-1">Payment Mode: <strong>{previewVoucher.Payment_Mode}</strong></p>
              <p className="text-[#29352D]/70">Reference / UTR: {previewVoucher.Payment_Reference || '—'}</p>
            </div>
            <div className="p-4 rounded-xl bg-[#F7F4EC] border border-[#E8E1D4]">
              <p className="text-[#536B4D] font-bold uppercase tracking-wider">Category &amp; Account</p>
              <p className="text-sm font-bold text-[#29352D] mt-1">{previewVoucher.Expense_Category}</p>
              <p className="text-[#29352D]/70 mt-1">Subcategory: {previewVoucher.Expense_Subcategory || '—'}</p>
              <p className="text-[#29352D]/70">Bank Account: {previewVoucher.Bank_Account || '—'}</p>
            </div>
          </div>

          <div className="my-6 p-4 rounded-xl border border-[#E8E1D4]">
            <p className="text-xs font-bold uppercase tracking-wider text-[#536B4D] mb-1">Particulars</p>
            <p className="text-sm text-[#29352D]">{previewVoucher.Particulars}</p>
            {previewVoucher.Remarks && (
              <p className="mt-2 text-xs text-gray-500 italic">Notes: {previewVoucher.Remarks}</p>
            )}
          </div>

          <div className="flex justify-between items-center p-4 rounded-xl bg-[#F7F4EC] border border-[#E8E1D4]">
            <span className="text-sm font-semibold">Total Amount Disbursed:</span>
            <span className="text-xl font-bold text-[#29352D]">₹{toInvoiceAmount(previewVoucher.Payment_Amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          </div>

          <div className="mt-12 grid grid-cols-3 gap-6 pt-6 border-t border-dashed border-[#E8E1D4] text-xs text-gray-500 text-center">
            <div>
              <div className="w-24 border-b border-gray-400 mx-auto mb-1"></div>
              <p className="font-semibold text-[#29352D]">Prepared By</p>
              <p className="text-[10px]">{previewVoucher.Created_By}</p>
            </div>
            <div>
              <div className="w-24 border-b border-gray-400 mx-auto mb-1"></div>
              <p className="font-semibold text-[#29352D]">Verified / Approved By</p>
              <p className="text-[10px]">{previewVoucher.Approved_By || 'Managing Committee'}</p>
            </div>
            <div>
              <div className="w-24 border-b border-gray-400 mx-auto mb-1"></div>
              <p className="font-semibold text-[#29352D]">Payee Signature</p>
              <p className="text-[10px]">Acknowledged Receipt</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
