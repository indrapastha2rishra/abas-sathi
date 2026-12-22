/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Download, Printer, X } from 'lucide-react';
import { formatDateDisplay } from '../../utils/dateFormat';
import {
  formatMonthlyPaymentDescription,
  formatMonthlyReceiptDescription,
  formatMonthlyReceiptOwnerFlat,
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
  statementTitle?: string;
  badgeLabel?: string;
  verificationLabel?: string;
  fileNamePrefix?: string;
  testIdPrefix?: string;
  emptyReceiptsText?: string;
  emptyPaymentsText?: string;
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
  statementTitle = 'Monthly Receipt and Payment Statement',
  badgeLabel = 'MONTHLY RECEIPT AND PAYMENT STATEMENT',
  verificationLabel = 'End-of-Month Verification & Authorisation',
  fileNamePrefix = 'Monthly_Receipt_Payment_Statement',
  testIdPrefix = 'monthly-statement',
  emptyReceiptsText = 'No confirmed cash receipts recorded for this period.',
  emptyPaymentsText = 'No paid expenses disbursed for this period.',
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
      statementTitle: badgeLabel,
      verificationTitle: verificationLabel.toUpperCase(),
      fileNamePrefix,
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
      aria-labelledby={`${testIdPrefix}-modal-title`}
      data-testid={`${testIdPrefix}-print-modal`}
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
            <span id={`${testIdPrefix}-modal-title`} className="font-semibold text-[#29352D] text-sm md:text-base truncate">
              {statementTitle} — {periodLabel}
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
          <div className="monthly-statement-sheet mx-auto w-full max-w-[920px] bg-white text-[#29352D] rounded-xl border border-[#E8E1D4] p-5 md:p-6 shadow-xs space-y-4 print:rounded-none print:border-0 print:p-0 print:shadow-none">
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
                  {badgeLabel}
                </span>
                <p className="mt-1 text-xs font-bold text-[#29352D]">Period: {periodLabel}</p>
                <p className="text-[10px] text-gray-500">
                  Opening Source: {openingSource} · Generated: {formatDateDisplay(printedDate)}
                </p>
              </div>
            </div>

            {/* Summary Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div className="rounded-lg bg-[#F7F4EC] border border-[#E8E1D4] p-2">
                <span className="text-[10px] text-gray-600 block">Opening Fund Balance</span>
                <strong className="text-sm font-bold text-[#29352D]">{formatINR(openingBalance)}</strong>
              </div>
              <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-2">
                <span className="text-[10px] text-emerald-800 block">Confirmed Receipts ({receiptRows.length})</span>
                <strong className="text-sm font-bold text-emerald-900">{formatINR(totalReceipts)}</strong>
              </div>
              <div className="rounded-lg bg-red-50 border border-red-200 p-2">
                <span className="text-[10px] text-red-800 block">Paid Expenses ({paymentRows.length})</span>
                <strong className="text-sm font-bold text-red-900">{formatINR(totalPayments)}</strong>
              </div>
              <div className="rounded-lg bg-[#536B4D]/10 border border-[#536B4D]/30 p-2">
                <span className="text-[10px] text-[#536B4D] font-semibold block">Closing Fund Balance</span>
                <strong className="text-sm font-bold text-[#29352D]">{formatINR(closingBalance)}</strong>
              </div>
            </div>

            {/* Two-Column Side-by-Side T-Account (Left: Receipts, Right: Payments) */}
            <div
              data-testid={`${testIdPrefix}-taccount`}
              className="monthly-statement-taccount grid grid-cols-1 md:grid-cols-2 gap-4 print:grid-cols-2"
            >
              {/* Left Side: Receipts */}
              <div
                data-testid={`${testIdPrefix}-receipts-col`}
                className="monthly-statement-col rounded-lg border border-[#E8E1D4] overflow-hidden flex flex-col justify-between"
              >
                <div>
                  <div className="bg-[#536B4D] text-white px-3 py-2 flex justify-between items-center text-[11px] font-bold uppercase tracking-wider print:bg-[#EFECE4] print:text-[#29352D] print:border-b-2 print:border-[#536B4D]">
                    <span>Receipts (Inflows)</span>
                    <span>Amount (₹)</span>
                  </div>
                  <table className="monthly-statement-table w-full text-left border-collapse text-[11px]">
                    <thead className="bg-[#F7F4EC] text-[#29352D] border-b border-[#E8E1D4]">
                      <tr>
                        <th className="px-2.5 py-1.5 font-bold">Owner &amp; Flat / Receipt Details</th>
                        <th className="px-2.5 py-1.5 font-bold text-right whitespace-nowrap">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E8E1D4]">
                      <tr className="bg-[#F7F4EC]/70 font-bold text-[#536B4D]">
                        <td className="px-2.5 py-1.5">To Opening Bank &amp; Cash Balance (b/d)</td>
                        <td className="px-2.5 py-1.5 text-right whitespace-nowrap">{formatINR(openingBalance)}</td>
                      </tr>
                      {receiptRows.map((row, idx) => (
                        <tr key={row.transactionId || idx} className="break-inside-avoid">
                          <td className="px-2.5 py-1.5 align-top">
                            <div className="font-semibold text-[#29352D] leading-snug">
                              {formatMonthlyReceiptOwnerFlat(row)}
                            </div>
                            <div className="text-[9.5px] text-gray-600 leading-tight mt-0.5">
                              {formatMonthlyReceiptDescription(row)}
                            </div>
                          </td>
                          <td className="px-2.5 py-1.5 text-right font-semibold whitespace-nowrap align-top">
                            {formatINR(row.receivedAmount)}
                          </td>
                        </tr>
                      ))}
                      {receiptRows.length === 0 && (
                        <tr>
                          <td colSpan={2} className="px-2.5 py-3 text-center text-gray-500 italic">
                            {emptyReceiptsText}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="bg-[#EFECE4] border-t-2 border-[#536B4D] px-2.5 py-2 flex justify-between items-center text-[11px] font-bold text-[#29352D]">
                  <span>Total Receipts (incl. Opening)</span>
                  <span className="text-[#536B4D] whitespace-nowrap">
                    {formatINR(roundMoney(openingBalance + totalReceipts))}
                  </span>
                </div>
              </div>

              {/* Right Side: Payments */}
              <div
                data-testid={`${testIdPrefix}-payments-col`}
                className="monthly-statement-col rounded-lg border border-[#E8E1D4] overflow-hidden flex flex-col justify-between"
              >
                <div>
                  <div className="bg-[#C97958] text-white px-3 py-2 flex justify-between items-center text-[11px] font-bold uppercase tracking-wider print:bg-[#EFECE4] print:text-[#29352D] print:border-b-2 print:border-[#C97958]">
                    <span>Payments (Outflows)</span>
                    <span>Amount (₹)</span>
                  </div>
                  <table className="monthly-statement-table w-full text-left border-collapse text-[11px]">
                    <thead className="bg-[#F7F4EC] text-[#29352D] border-b border-[#E8E1D4]">
                      <tr>
                        <th className="px-2.5 py-1.5 font-bold">Expense Category / Details</th>
                        <th className="px-2.5 py-1.5 font-bold text-right whitespace-nowrap">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E8E1D4]">
                      {paymentRows.map((row, idx) => (
                        <tr key={row.expenseId || idx} className="break-inside-avoid">
                          <td className="px-2.5 py-1.5 align-top">
                            <div className="font-semibold text-[#536B4D] leading-snug">
                              {row.expenseCategory}
                            </div>
                            <div className="text-[9.5px] text-gray-600 leading-tight mt-0.5">
                              {formatMonthlyPaymentDescription(row)}
                            </div>
                          </td>
                          <td className="px-2.5 py-1.5 text-right font-semibold whitespace-nowrap align-top">
                            {formatINR(row.paymentAmount)}
                          </td>
                        </tr>
                      ))}
                      {paymentRows.length === 0 && (
                        <tr>
                          <td colSpan={2} className="px-2.5 py-3 text-center text-gray-500 italic">
                            {emptyPaymentsText}
                          </td>
                        </tr>
                      )}
                      <tr className="bg-[#F7F4EC]/70 font-bold text-emerald-800">
                        <td className="px-2.5 py-1.5">By Closing Fund Balance (c/d)</td>
                        <td className="px-2.5 py-1.5 text-right whitespace-nowrap">{formatINR(closingBalance)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <div className="bg-[#EFECE4] border-t-2 border-[#C97958] px-2.5 py-2 flex justify-between items-center text-[11px] font-bold text-[#29352D]">
                  <span>Total Outflows + Closing Balance</span>
                  <span className="text-[#C97958] whitespace-nowrap">
                    {formatINR(roundMoney(totalPayments + closingBalance))}
                  </span>
                </div>
              </div>
            </div>

            {/* End-of-Month Manual Verification & Authorisation Signature Blocks */}
            <div data-testid={`${testIdPrefix}-signatures`} className="pt-3 border-t border-dashed border-[#E8E1D4] break-inside-avoid">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#536B4D] mb-2">
                {verificationLabel}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-center text-xs">
                <div className="rounded-lg border border-[#E8E1D4] p-2.5 pt-8">
                  <div className="border-t border-gray-400 pt-1">
                    <p className="font-bold text-[#29352D]">Prepared By</p>
                    <p className="text-[10px] text-gray-500">Accountant / Office Clerk</p>
                    <p className="text-[10px] text-gray-400 mt-0.5">Date: ______________</p>
                  </div>
                </div>
                <div className="rounded-lg border border-[#E8E1D4] p-2.5 pt-8">
                  <div className="border-t border-gray-400 pt-1">
                    <p className="font-bold text-[#29352D]">Verified By</p>
                    <p className="text-[10px] text-gray-500">Honorary Secretary / Auditor</p>
                    <p className="text-[10px] text-gray-400 mt-0.5">Date: ______________</p>
                  </div>
                </div>
                <div className="rounded-lg border border-[#E8E1D4] p-2.5 pt-8">
                  <div className="border-t border-gray-400 pt-1">
                    <p className="font-bold text-[#29352D]">Authorised Signatory</p>
                    <p className="text-[10px] text-gray-500">President / Treasurer &amp; Society Seal</p>
                    <p className="text-[10px] text-gray-400 mt-0.5">Date: ______________</p>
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
