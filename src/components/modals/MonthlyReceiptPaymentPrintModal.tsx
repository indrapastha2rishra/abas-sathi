/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Download, Printer, X } from 'lucide-react';
import { formatDateDisplay } from '../../utils/dateFormat';
import {
  MonthlyPaymentStatementRow,
  MonthlyReceiptStatementRow,
} from '../../utils/monthlyReceiptPaymentHelpers';
import { generateMonthlyStatementPdfFile } from '../../utils/pdfDocumentGenerator';
import { roundMoney } from '../../utils/invoiceOutstanding';
import { toReportAmount } from '../../utils/reportHelpers';

interface MonthlyReceiptPaymentPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  societyName: string;
  societyAddress?: string;
  societyRegistrationNo?: string;
  periodLabel: string;
  openingBalance: number;
  openingSource: string;
  totalReceipts: number;
  totalPayments: number;
  closingBalance: number;
  receiptRows: MonthlyReceiptStatementRow[];
  paymentRows: MonthlyPaymentStatementRow[];
  printedDate: string;
}

const formatINR = (val: unknown) =>
  `₹${toReportAmount(val).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export const MonthlyReceiptPaymentPrintModal: React.FC<MonthlyReceiptPaymentPrintModalProps> = ({
  isOpen,
  onClose,
  societyName,
  societyAddress,
  societyRegistrationNo,
  periodLabel,
  openingBalance,
  openingSource,
  totalReceipts,
  totalPayments,
  closingBalance,
  receiptRows,
  paymentRows,
  printedDate,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadPdf = () => {
    const pdf = generateMonthlyStatementPdfFile({
      societyName,
      societyAddress,
      societyRegistrationNo,
      periodLabel,
      openingBalance,
      openingSource,
      totalReceipts,
      totalPayments,
      closingBalance,
      receiptRows,
      paymentRows,
      printedDate,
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
      role="dialog"
      aria-modal="true"
      aria-labelledby="monthly-statement-modal-title"
      data-testid="monthly-statement-print-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="invoice-print-overlay monthly-statement-print-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto backdrop-blur-xs print:static print:bg-transparent print:p-0 print:overflow-visible"
    >
      <div className="relative w-full max-w-5xl max-h-[92vh] flex flex-col rounded-2xl bg-[#F7F4EC] shadow-2xl overflow-hidden border border-[#E8E1D4] animate-in fade-in zoom-in-95 duration-200 print:block print:h-auto print:max-h-none print:bg-white print:shadow-none print:border-none print:overflow-visible">
        {/* Controls Header */}
        <div className="invoice-print-controls shrink-0 flex flex-wrap items-center justify-between gap-3 border-b border-[#E8E1D4] bg-[#F7F4EC] px-6 py-3.5">
          <div className="flex items-center gap-2 min-w-0">
            <span className="h-3 w-3 rounded-full bg-[#536B4D] shrink-0"></span>
            <span id="monthly-statement-modal-title" className="font-semibold text-[#29352D] text-sm md:text-base truncate">
              Monthly Receipt &amp; Payment Account — {periodLabel}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="flex items-center gap-1.5 rounded-lg border border-[#536B4D] bg-white px-3.5 py-2 text-xs md:text-sm font-medium text-[#536B4D] shadow-xs hover:bg-[#536B4D]/10 transition-colors cursor-pointer"
            >
              <Download className="h-4 w-4" />
              <span>Download PDF</span>
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="flex items-center gap-2 rounded-lg bg-[#536B4D] px-4 py-2 text-xs md:text-sm font-medium text-white shadow-xs hover:bg-[#3F523A] transition-colors cursor-pointer"
            >
              <Printer className="h-4 w-4" />
              <span>Print Statement</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-2 text-[#29352D]/70 hover:bg-[#E8E1D4] hover:text-[#29352D] transition-colors cursor-pointer"
              aria-label="Close"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Printable Sheet Body */}
        <div className="monthly-statement-print-scroll p-4 md:p-6 overflow-y-auto flex-1 print:block print:p-0 print:overflow-visible">
          <div className="monthly-statement-sheet mx-auto w-full max-w-[820px] bg-white text-[#29352D] rounded-xl border border-[#E8E1D4] p-6 shadow-xs space-y-5 print:rounded-none print:border-0 print:p-0 print:shadow-none">
            {/* Society Letterhead */}
            <div className="flex flex-col sm:flex-row sm:items-start justify-between border-b-2 border-[#536B4D] pb-3 gap-2">
              <div className="min-w-0">
                <h1 className="text-lg md:text-xl font-bold tracking-tight text-[#29352D] leading-tight">
                  {societyName || '[Society Name]'}
                </h1>
                {(societyAddress || societyRegistrationNo) && (
                  <p className="mt-1 text-[11px] text-[#29352D]/80 leading-snug">
                    {societyAddress && <span>{societyAddress}</span>}
                    {societyAddress && societyRegistrationNo && <span> · </span>}
                    {societyRegistrationNo && (
                      <span>
                        <strong>Reg. No.:</strong> {societyRegistrationNo}
                      </span>
                    )}
                  </p>
                )}
              </div>
              <div className="text-left sm:text-right shrink-0">
                <span className="inline-block rounded bg-[#536B4D]/10 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-[#536B4D] uppercase border border-[#536B4D]/30">
                  MONTHLY RECEIPT &amp; PAYMENT ACCOUNT
                </span>
                <p className="mt-1 text-xs font-bold text-[#29352D]">Period: {periodLabel}</p>
                <p className="text-[10px] text-gray-500">
                  Opening Source: {openingSource} · Generated: {formatDateDisplay(printedDate)}
                </p>
              </div>
            </div>

            {/* Summary Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="rounded-lg bg-[#F7F4EC] border border-[#E8E1D4] p-2.5">
                <span className="text-[10px] text-gray-600 block">Opening Fund Balance</span>
                <strong className="text-sm font-bold text-[#29352D]">{formatINR(openingBalance)}</strong>
              </div>
              <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-2.5">
                <span className="text-[10px] text-emerald-800 block">Confirmed Receipts ({receiptRows.length})</span>
                <strong className="text-sm font-bold text-emerald-900">{formatINR(totalReceipts)}</strong>
              </div>
              <div className="rounded-lg bg-red-50 border border-red-200 p-2.5">
                <span className="text-[10px] text-red-800 block">Paid Expenses ({paymentRows.length})</span>
                <strong className="text-sm font-bold text-red-900">{formatINR(totalPayments)}</strong>
              </div>
              <div className="rounded-lg bg-[#536B4D]/10 border border-[#536B4D]/30 p-2.5">
                <span className="text-[10px] text-[#536B4D] font-semibold block">Closing Fund Balance</span>
                <strong className="text-sm font-bold text-[#29352D]">{formatINR(closingBalance)}</strong>
              </div>
            </div>

            {/* A. Receipts Side */}
            <div className="space-y-1.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#536B4D]">
                A. Receipts (Cash / Bank Inflows) / প্রাপ্তি হিসাব
              </h2>
              <div className="overflow-x-auto rounded-lg border border-[#E8E1D4] print:overflow-visible print:rounded-none">
                <table className="monthly-statement-table w-full text-left border-collapse text-[11px]">
                  <thead className="bg-[#536B4D] text-white print:bg-[#EFECE4] print:text-[#29352D] print:border-b-2 print:border-[#536B4D]">
                    <tr>
                      <th className="px-2.5 py-2 font-bold">Owner Name</th>
                      <th className="px-2.5 py-2 font-bold whitespace-nowrap">Flat No</th>
                      <th className="px-2.5 py-2 font-bold whitespace-nowrap">Date of Received</th>
                      <th className="px-2.5 py-2 font-bold">Invoice Period</th>
                      <th className="px-2.5 py-2 font-bold whitespace-nowrap">Received Mode</th>
                      <th className="px-2.5 py-2 font-bold text-right whitespace-nowrap">Received Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E8E1D4]">
                    <tr className="bg-[#F7F4EC]/70 font-bold text-[#536B4D]">
                      <td colSpan={5} className="px-2.5 py-1.5">
                        To Opening Bank &amp; Cash Balance (b/d)
                      </td>
                      <td className="px-2.5 py-1.5 text-right whitespace-nowrap">{formatINR(openingBalance)}</td>
                    </tr>
                    {receiptRows.map((row, idx) => (
                      <tr key={row.transactionId || idx} className="break-inside-avoid">
                        <td className="px-2.5 py-1.5 font-medium text-[#29352D]">{row.ownerName}</td>
                        <td className="px-2.5 py-1.5 font-bold text-[#536B4D] whitespace-nowrap">{row.flatNo}</td>
                        <td className="px-2.5 py-1.5 whitespace-nowrap">{formatDateDisplay(row.dateOfReceived, '—')}</td>
                        <td className="px-2.5 py-1.5 text-gray-700">{row.invoicePeriod}</td>
                        <td className="px-2.5 py-1.5 whitespace-nowrap">{row.receivedMode}</td>
                        <td className="px-2.5 py-1.5 text-right font-semibold whitespace-nowrap">{formatINR(row.receivedAmount)}</td>
                      </tr>
                    ))}
                    {receiptRows.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-2.5 py-3 text-center text-gray-500 italic">
                          No confirmed cash receipts recorded for this period.
                        </td>
                      </tr>
                    )}
                  </tbody>
                  <tfoot className="bg-[#EFECE4] border-t-2 border-[#536B4D] font-bold text-[#29352D]">
                    <tr>
                      <td colSpan={5} className="px-2.5 py-2">
                        Total Receipts (including Opening Balance)
                      </td>
                      <td className="px-2.5 py-2 text-right whitespace-nowrap text-[#536B4D]">
                        {formatINR(roundMoney(openingBalance + totalReceipts))}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {/* B. Payments Side */}
            <div className="space-y-1.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#C97958]">
                B. Payments (Disbursed Expenses) / পরিশোধ হিসাব
              </h2>
              <div className="overflow-x-auto rounded-lg border border-[#E8E1D4] print:overflow-visible print:rounded-none">
                <table className="monthly-statement-table w-full text-left border-collapse text-[11px]">
                  <thead className="bg-[#C97958] text-white print:bg-[#EFECE4] print:text-[#29352D] print:border-b-2 print:border-[#C97958]">
                    <tr>
                      <th className="px-2.5 py-2 font-bold">Expense Category</th>
                      <th className="px-2.5 py-2 font-bold whitespace-nowrap">Payment Date</th>
                      <th className="px-2.5 py-2 font-bold">Payee Name</th>
                      <th className="px-2.5 py-2 font-bold">Particulars</th>
                      <th className="px-2.5 py-2 font-bold whitespace-nowrap">Payment Mode</th>
                      <th className="px-2.5 py-2 font-bold text-right whitespace-nowrap">Payment Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E8E1D4]">
                    {paymentRows.map((row, idx) => (
                      <tr key={row.expenseId || idx} className="break-inside-avoid">
                        <td className="px-2.5 py-1.5 font-semibold text-[#536B4D]">{row.expenseCategory}</td>
                        <td className="px-2.5 py-1.5 whitespace-nowrap">{formatDateDisplay(row.paymentDate, '—')}</td>
                        <td className="px-2.5 py-1.5 font-medium text-[#29352D]">{row.payeeName}</td>
                        <td className="px-2.5 py-1.5 text-gray-700">{row.particulars}</td>
                        <td className="px-2.5 py-1.5 whitespace-nowrap">{row.paymentMode}</td>
                        <td className="px-2.5 py-1.5 text-right font-semibold whitespace-nowrap">{formatINR(row.paymentAmount)}</td>
                      </tr>
                    ))}
                    {paymentRows.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-2.5 py-3 text-center text-gray-500 italic">
                          No paid expenses disbursed for this period.
                        </td>
                      </tr>
                    )}
                    <tr className="bg-[#F7F4EC]/70 font-bold text-emerald-800">
                      <td colSpan={5} className="px-2.5 py-1.5">
                        By Closing Fund Balance (c/d)
                      </td>
                      <td className="px-2.5 py-1.5 text-right whitespace-nowrap">{formatINR(closingBalance)}</td>
                    </tr>
                  </tbody>
                  <tfoot className="bg-[#EFECE4] border-t-2 border-[#C97958] font-bold text-[#29352D]">
                    <tr>
                      <td colSpan={5} className="px-2.5 py-2">
                        Total Outflows + Closing Balance
                      </td>
                      <td className="px-2.5 py-2 text-right whitespace-nowrap text-[#C97958]">
                        {formatINR(roundMoney(totalPayments + closingBalance))}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {/* End-of-Month Manual Verification & Authorisation Signature Blocks */}
            <div data-testid="monthly-statement-signatures" className="pt-4 border-t border-dashed border-[#E8E1D4] break-inside-avoid">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#536B4D] mb-3">
                End-of-Month Verification &amp; Authorisation
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-center text-xs">
                <div className="rounded-lg border border-[#E8E1D4] p-3 pt-10">
                  <div className="border-t border-gray-400 pt-1.5">
                    <p className="font-bold text-[#29352D]">Prepared By</p>
                    <p className="text-[10px] text-gray-500">Accountant / Office Clerk</p>
                    <p className="text-[10px] text-gray-400 mt-1">Date: ______________</p>
                  </div>
                </div>
                <div className="rounded-lg border border-[#E8E1D4] p-3 pt-10">
                  <div className="border-t border-gray-400 pt-1.5">
                    <p className="font-bold text-[#29352D]">Verified By</p>
                    <p className="text-[10px] text-gray-500">Honorary Secretary / Auditor</p>
                    <p className="text-[10px] text-gray-400 mt-1">Date: ______________</p>
                  </div>
                </div>
                <div className="rounded-lg border border-[#E8E1D4] p-3 pt-10">
                  <div className="border-t border-gray-400 pt-1.5">
                    <p className="font-bold text-[#29352D]">Authorised Signatory</p>
                    <p className="text-[10px] text-gray-500">President / Treasurer &amp; Society Seal</p>
                    <p className="text-[10px] text-gray-400 mt-1">Date: ______________</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
