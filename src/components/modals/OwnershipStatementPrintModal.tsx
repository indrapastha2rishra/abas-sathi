/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X, Layers, Filter } from 'lucide-react';
import { formatDateDisplay } from '../../utils/dateFormat';
import {
  formatDueMonthsLabel,
  OwnershipFloorGroup,
  OwnershipStatementRow,
  OwnershipStatementSummary,
  toReportAmount,
} from '../../utils/reportHelpers';

export interface OwnershipStatementPrintFilterItem {
  label: string;
  value: string;
}

interface OwnershipStatementPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  floorGroups: OwnershipFloorGroup<OwnershipStatementRow>[];
  summary: OwnershipStatementSummary;
  fyLabel: string;
  asOfDate: string;
  printedDate: string;
  selectedFilters?: OwnershipStatementPrintFilterItem[];
  societyName: string;
  societyAddress?: string;
  societyRegistrationNo?: string;
}

const formatINR = (val: unknown) =>
  `₹${toReportAmount(val).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export const OwnershipStatementPrintModal: React.FC<OwnershipStatementPrintModalProps> = ({
  isOpen,
  onClose,
  floorGroups = [],
  summary,
  fyLabel,
  asOfDate,
  printedDate,
  selectedFilters,
  societyName,
  societyAddress,
  societyRegistrationNo,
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

  const totalVisibleUnits = floorGroups.reduce((s, g) => s + g.rows.length, 0);
  const totalVisualRows = totalVisibleUnits + floorGroups.length * 2;
  const isUltraCompact = totalVisualRows > 38;
  const isCompact = !isUltraCompact && totalVisualRows > 20;

  const cellPad = isUltraCompact
    ? 'px-1 py-0.5'
    : isCompact
      ? 'px-1 py-0.5'
      : 'px-1.5 py-1';
  const tableText = isUltraCompact
    ? 'text-[8px] leading-tight'
    : isCompact
      ? 'text-[8.5px] leading-tight'
      : 'text-[9px] leading-snug';

  const effectiveFilters: OwnershipStatementPrintFilterItem[] =
    selectedFilters && selectedFilters.length > 0
      ? selectedFilters
      : [
          { label: 'Financial Year', value: fyLabel },
          ...(asOfDate ? [{ label: 'As on Date', value: formatDateDisplay(asOfDate) }] : []),
        ];

  const handlePrintClick = () => {
    window.print();
  };

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ownership-statement-print-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="invoice-print-overlay ownership-statement-print-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto backdrop-blur-xs print:static print:bg-transparent print:p-0 print:overflow-visible"
    >
      <div className="relative w-full max-w-5xl max-h-[92vh] flex flex-col rounded-2xl bg-[#F7F4EC] shadow-2xl overflow-hidden border border-[#E8E1D4] animate-in fade-in zoom-in-95 duration-200 print:block print:h-auto print:max-h-none print:bg-white print:shadow-none print:border-none print:overflow-visible">
        {/* Modal Controls Header (Cloned from OwnershipOutstandingPrintModal) */}
        <div className="invoice-print-controls shrink-0 flex items-center justify-between gap-3 border-b border-[#E8E1D4] bg-[#F7F4EC] px-6 py-3.5">
          <div className="flex items-center gap-2 min-w-0">
            <span className="h-3 w-3 rounded-full bg-[#536B4D] shrink-0"></span>
            <span id="ownership-statement-print-modal-title" className="font-semibold text-[#29352D] text-sm md:text-base truncate">
              Ownership-wise Statement (Floor-wise · Print View)
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handlePrintClick}
              className="flex items-center gap-2 rounded-lg bg-[#536B4D] px-4 py-2 text-xs md:text-sm font-medium text-white shadow-xs hover:bg-[#3F523A] transition-colors cursor-pointer"
            >
              <Printer className="h-4 w-4" />
              <span>Print / Download PDF</span>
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

        {/* Printable Sheet Body (Cloned layout/proportions of OwnershipOutstandingPrintModal, supporting multi-page A4 output) */}
        <div className="ownership-statement-print-scroll p-4 md:p-6 overflow-y-auto flex-1 print:block print:p-0 print:overflow-visible">
          <div className="ownership-statement-sheet mx-auto w-full max-w-[760px] bg-white text-[#29352D] rounded-xl border border-[#E8E1D4] p-5 shadow-xs space-y-2.5 print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none print:space-y-2">
            {/* Compact Society Letterhead */}
            <div className="flex flex-col sm:flex-row sm:items-start justify-between border-b-2 border-[#536B4D] pb-2 gap-2">
              <div className="min-w-0">
                <h1 className="text-base md:text-lg font-bold tracking-tight text-[#29352D] leading-tight">
                  {societyName || '[Society Name]'}
                </h1>
                {(societyAddress || societyRegistrationNo) && (
                  <p className="mt-0.5 text-[10px] text-[#29352D]/80 leading-snug">
                    {societyAddress && <span>{societyAddress}</span>}
                    {societyAddress && societyRegistrationNo && <span> · </span>}
                    {societyRegistrationNo && (
                      <span>
                        <strong>Reg. No.:</strong> {societyRegistrationNo}
                      </span>
                    )}
                  </p>
                )}
                <p className="mt-0.5 text-[9.5px] text-gray-500 leading-snug">
                  All Owners &amp; Ownership Records (Outstanding, Zero Balance &amp; Advance Balance) · Grouped by Floor &amp; Ownership_ID
                </p>
              </div>
              <div className="text-left sm:text-right shrink-0">
                <span className="inline-block rounded bg-[#536B4D]/10 px-2 py-0.5 text-[10px] font-bold tracking-wider text-[#536B4D] uppercase border border-[#536B4D]/30">
                  OWNERSHIP-WISE STATEMENT
                </span>
                <p className="mt-0.5 text-[10px] text-gray-500">
                  Report Date: {formatDateDisplay(printedDate)}
                </p>
                <p className="text-[10px] text-gray-600 font-medium">
                  {fyLabel}{asOfDate ? ` · As on ${formatDateDisplay(asOfDate)}` : ''}
                </p>
              </div>
            </div>

            {/* Selected Filters Strip */}
            {effectiveFilters.length > 0 && (
              <div
                data-testid="ownership-statement-print-filters"
                className="rounded-lg border border-[#E8E1D4] bg-[#F7F4EC]/50 px-2.5 py-1 flex flex-wrap items-center gap-1.5 text-[9.5px]"
              >
                <span className="font-bold uppercase tracking-wider text-[#536B4D] inline-flex items-center gap-1 mr-0.5">
                  <Filter className="h-3 w-3" />
                  Selected Filters:
                </span>
                {effectiveFilters.map((f) => (
                  <span
                    key={`${f.label}-${f.value}`}
                    className="inline-flex items-center gap-1 rounded border border-[#E8E1D4] bg-white px-1.5 py-0.5"
                  >
                    <span className="text-gray-500">{f.label}:</span>
                    <span className="font-semibold text-[#29352D]">{f.value}</span>
                  </span>
                ))}
              </div>
            )}

            {/* Compact Summary Strip (All 5 Required Statement Metrics) */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[10px]">
              <div className="rounded-lg bg-[#F7F4EC] border border-[#E8E1D4] px-2.5 py-1.5 flex items-center justify-between gap-1">
                <span className="text-gray-600 leading-tight">Total Ownership Records</span>
                <strong className="text-xs font-bold text-[#29352D] shrink-0">{summary.ownershipCount}</strong>
              </div>
              <div className="rounded-lg bg-red-50 border border-red-200 px-2.5 py-1.5 flex items-center justify-between gap-1">
                <span className="text-red-800 leading-tight">Total Outstanding Amount</span>
                <strong className="text-xs font-bold text-red-700 shrink-0 tabular-nums">{formatINR(summary.totalOutstanding)}</strong>
              </div>
              <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 flex items-center justify-between gap-1">
                <span className="text-emerald-800 leading-tight">Total Zero Balance Owners</span>
                <strong className="text-xs font-bold text-emerald-700 shrink-0">{summary.zeroBalanceOwnersCount}</strong>
              </div>
              <div className="rounded-lg bg-blue-50 border border-blue-200 px-2.5 py-1.5 flex items-center justify-between gap-1">
                <span className="text-blue-800 leading-tight">Total Advance Balance</span>
                <strong className="text-xs font-bold text-blue-700 shrink-0 tabular-nums">{formatINR(summary.totalAdvanceBalance)}</strong>
              </div>
              <div className="rounded-lg bg-blue-50 border border-blue-200 px-2.5 py-1.5 flex items-center justify-between gap-1">
                <span className="text-blue-800 leading-tight">Total Advance Balance Owners</span>
                <strong className="text-xs font-bold text-blue-700 shrink-0">{summary.advanceBalanceOwnersCount}</strong>
              </div>
            </div>

            {summary.unlinkedInvoiceCount > 0 && (
              <div className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10px] text-amber-900">
                Note: {summary.unlinkedInvoiceCount} unlinked legacy invoice(s) have no Ownership_ID assigned.
              </div>
            )}

            {/* Compact Totals Ribbon */}
            <div className="rounded-lg border border-[#E8E1D4] bg-[#F7F4EC]/50 px-2.5 py-1 flex flex-wrap items-center gap-2 text-[9.5px]">
              <span className="font-bold uppercase tracking-wider text-[#536B4D] inline-flex items-center gap-1">
                <Layers className="h-3 w-3" />
                Financial Summary:
              </span>
              <span className="inline-flex items-center gap-1 rounded border border-[#E8E1D4] bg-white px-1.5 py-0.5">
                <span className="text-gray-600">Total Billed:</span>
                <strong className="text-[#29352D] tabular-nums">{formatINR(summary.totalBilled)}</strong>
              </span>
              <span className="inline-flex items-center gap-1 rounded border border-[#E8E1D4] bg-white px-1.5 py-0.5">
                <span className="text-gray-600">Confirmed Received:</span>
                <strong className="text-[#29352D] tabular-nums">{formatINR(summary.totalReceived)}</strong>
              </span>
              <span className="inline-flex items-center gap-1 rounded border border-[#E8E1D4] bg-white px-1.5 py-0.5">
                <span className="text-gray-600">Allocated Paid:</span>
                <strong className="text-emerald-700 tabular-nums">{formatINR(summary.totalAllocatedPaid)}</strong>
              </span>
            </div>

            {/* Compact Floor-wise Summary Ribbon (Matching OwnershipOutstandingPrintModal) */}
            {floorGroups.length > 0 && (
              <div
                data-testid="ownership-print-floor-summary"
                className="rounded-lg border border-[#E8E1D4] bg-[#F7F4EC]/50 px-2.5 py-1.5 flex flex-wrap items-center gap-1.5 text-[10px]"
              >
                <span className="font-bold uppercase tracking-wider text-[#536B4D] inline-flex items-center gap-1 mr-1">
                  <Layers className="h-3 w-3" />
                  Floor-wise Summary:
                </span>
                {floorGroups.map((fs) => (
                  <span
                    key={fs.floorKey}
                    className="inline-flex items-center gap-1 rounded border border-[#E8E1D4] bg-white px-1.5 py-0.5"
                  >
                    <span className="font-bold text-[#29352D]">
                      {fs.floorLabel} ({fs.ownershipCount}):
                    </span>
                    <span className={`font-bold tabular-nums ${fs.totalOutstanding > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                      {formatINR(fs.totalOutstanding)}
                    </span>
                    {toReportAmount(fs.totalAdvance) > 0 && (
                      <span className="font-bold text-blue-700 tabular-nums">· Adv {formatINR(fs.totalAdvance)}</span>
                    )}
                  </span>
                ))}
              </div>
            )}

            {/* Single Unified Floor-Grouped Table (Repeating Title + Headings across all printed pages) */}
            {totalVisibleUnits === 0 ? (
              <div className="rounded-lg border border-[#E8E1D4] p-6 text-center text-xs text-gray-500">
                No ownership records match the selected filters.
              </div>
            ) : (
              <div className="ownership-table-wrap rounded-lg border border-[#E8E1D4] overflow-hidden print:overflow-visible print:rounded-none">
                <table className={`ownership-statement-print-table w-full text-left border-collapse ${tableText}`}>
                  <thead className="bg-[#536B4D] text-white print:bg-[#EFECE4] print:text-[#29352D] print:border-b-2 print:border-[#536B4D]">
                    {/* Repeating Page Header Title for Multi-page Print/PDF */}
                    <tr className="hidden print:table-row bg-white text-[#29352D] border-b border-[#536B4D]">
                      <th colSpan={12} className="px-1.5 py-1 text-left">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#29352D]">
                            OWNERSHIP-WISE STATEMENT — {societyName || '[Society Name]'}
                          </span>
                          <span className="text-[8.5px] font-medium text-gray-600">
                            {fyLabel}{asOfDate ? ` · As on ${formatDateDisplay(asOfDate)}` : ''}
                          </span>
                        </div>
                      </th>
                    </tr>
                    <tr className="bg-[#536B4D] text-white print:bg-[#EFECE4] print:text-[#29352D] print:border-b-2 print:border-[#536B4D]">
                      <th className={`${cellPad} font-bold whitespace-nowrap`}>Ownership ID</th>
                      <th className={`${cellPad} font-bold whitespace-nowrap`}>Flat No.</th>
                      <th className={`${cellPad} font-bold`}>Owner</th>
                      <th className={`${cellPad} font-bold`}>Ownership Period</th>
                      <th className={`${cellPad} font-bold`}>Status</th>
                      <th className={`${cellPad} font-bold text-right whitespace-nowrap`}>Due Mo.</th>
                      <th className={`${cellPad} font-bold text-right whitespace-nowrap`}>Billed</th>
                      <th className={`${cellPad} font-bold text-right whitespace-nowrap`}>Received</th>
                      <th className={`${cellPad} font-bold text-right whitespace-nowrap`}>Allocated</th>
                      <th className={`${cellPad} font-bold text-right whitespace-nowrap`}>Outstanding</th>
                      <th className={`${cellPad} font-bold text-right`}>Advance Balance</th>
                      <th className={`${cellPad} font-bold text-center`}>Balance Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {floorGroups.map((grp) => (
                      <React.Fragment key={grp.floorKey}>
                        {/* Floor Group Header Row */}
                        <tr className="ownership-group-header-row bg-[#F7F4EC] border-t border-b border-[#536B4D]/30">
                          <td colSpan={12} className={`${cellPad} font-bold text-[#29352D]`}>
                            <div className="flex items-center justify-between gap-2">
                              <span>
                                {grp.floorLabel}{' '}
                                <span className="font-normal text-gray-600">
                                  ({grp.ownershipCount} ownership{grp.ownershipCount === 1 ? '' : 's'})
                                </span>
                              </span>
                            </div>
                          </td>
                        </tr>

                        {/* Every Ownership Row in Floor (Outstanding, Zero Balance ₹0.00, and Advance Balance) */}
                        {grp.rows.map((r, idx) => {
                          const out = toReportAmount(r.Outstanding);
                          const adv = toReportAmount(r.Advance_Balance);
                          const statusBadgeClass =
                            r.Balance_Status === 'Outstanding'
                              ? 'bg-red-100 text-red-800 border-red-200'
                              : r.Balance_Status === 'Advance'
                                ? 'bg-blue-100 text-blue-800 border-blue-200'
                                : r.Balance_Status === 'Zero Balance'
                                  ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                                  : 'bg-amber-100 text-amber-900 border-amber-200';
                          const statusLabel =
                            r.Balance_Status === 'Advance'
                              ? `Advance Balance`
                              : r.Balance_Status;
                          return (
                            <tr
                              key={`${r.Ownership_ID}-${r.PropertyID}-${r.OwnerID}-${idx}`}
                              className="border-b border-[#E8E1D4]/80 break-inside-avoid"
                            >
                              <td className={`${cellPad} font-mono text-gray-700 whitespace-nowrap`}>
                                {r.Ownership_ID}
                              </td>
                              <td className={`${cellPad} whitespace-nowrap`}>
                                <span className="font-bold text-[#536B4D] print:text-[#29352D]">
                                  {r.Flat_No || '—'}
                                </span>
                              </td>
                              <td className={`${cellPad} font-medium text-[#29352D]`}>
                                {r.Owner_Name || r.OwnerID || '—'}
                              </td>
                              <td className={`${cellPad} text-gray-600`}>
                                {formatDateDisplay(r.Ownership_Start_Date, '—')} to{' '}
                                {formatDateDisplay(r.Ownership_End_Date, 'Current')}
                              </td>
                              <td className={`${cellPad} text-gray-700`}>
                                {r.Ownership_Status || '—'}
                              </td>
                              <td className={`${cellPad} text-right whitespace-nowrap text-gray-700 font-medium`}>
                                {formatDueMonthsLabel(r.Due_Months, 'en')}
                              </td>
                              <td className={`${cellPad} text-right whitespace-nowrap tabular-nums`}>
                                {formatINR(r.Total_Billed)}
                              </td>
                              <td className={`${cellPad} text-right whitespace-nowrap tabular-nums`}>
                                {formatINR(r.Total_Received)}
                              </td>
                              <td className={`${cellPad} text-right whitespace-nowrap text-emerald-700 tabular-nums`}>
                                {formatINR(r.Total_Paid)}
                              </td>
                              <td
                                className={`${cellPad} text-right whitespace-nowrap font-bold tabular-nums ${
                                  out > 0 ? 'text-red-700' : 'text-emerald-700'
                                }`}
                              >
                                {formatINR(out)}
                              </td>
                              <td
                                className={`${cellPad} text-right whitespace-nowrap font-bold tabular-nums ${
                                  adv > 0 ? 'text-blue-700' : 'text-gray-500 font-normal'
                                }`}
                              >
                                {formatINR(adv)}
                              </td>
                              <td className={`${cellPad} text-center`}>
                                <span className={`inline-block rounded-full border px-1.5 py-0.5 text-[8px] font-bold leading-tight ${statusBadgeClass}`}>
                                  {statusLabel}
                                </span>
                              </td>
                            </tr>
                          );
                        })}

                        {/* Floor Subtotal Row */}
                        <tr className="bg-[#F7F4EC]/70 border-b border-[#536B4D]/40 font-bold text-[#29352D] break-inside-avoid">
                          <td colSpan={6} className={`${cellPad} text-right`}>
                            {grp.floorLabel} Subtotal ({grp.ownershipCount})
                          </td>
                          <td className={`${cellPad} text-right whitespace-nowrap tabular-nums`}>
                            {formatINR(grp.totalBilled)}
                          </td>
                          <td className={`${cellPad} text-right whitespace-nowrap tabular-nums`}>
                            {formatINR(grp.totalReceived)}
                          </td>
                          <td className={`${cellPad} text-right whitespace-nowrap text-emerald-700 tabular-nums`}>
                            {formatINR(grp.totalPaid)}
                          </td>
                          <td
                            className={`${cellPad} text-right whitespace-nowrap tabular-nums ${
                              grp.totalOutstanding > 0 ? 'text-red-700' : 'text-emerald-700'
                            }`}
                          >
                            {formatINR(grp.totalOutstanding)}
                          </td>
                          <td
                            className={`${cellPad} text-right whitespace-nowrap tabular-nums ${
                              toReportAmount(grp.totalAdvance) > 0 ? 'text-blue-700' : 'text-gray-500'
                            }`}
                          >
                            {formatINR(grp.totalAdvance)}
                          </td>
                          <td className={cellPad}></td>
                        </tr>
                      </React.Fragment>
                    ))}
                  </tbody>
                  <tfoot className="bg-[#EFECE4] border-t-2 border-[#536B4D] font-bold text-[#29352D]">
                    <tr>
                      <td colSpan={6} className={`${cellPad} uppercase tracking-wide`}>
                        Grand Total ({summary.ownershipCount} Ownership{summary.ownershipCount === 1 ? '' : 's'})
                      </td>
                      <td className={`${cellPad} text-right whitespace-nowrap tabular-nums`}>
                        {formatINR(summary.totalBilled)}
                      </td>
                      <td className={`${cellPad} text-right whitespace-nowrap tabular-nums`}>
                        {formatINR(summary.totalReceived)}
                      </td>
                      <td className={`${cellPad} text-right whitespace-nowrap text-emerald-800 tabular-nums`}>
                        {formatINR(summary.totalAllocatedPaid)}
                      </td>
                      <td className={`${cellPad} text-right whitespace-nowrap text-red-700 tabular-nums`}>
                        {formatINR(summary.totalOutstanding)}
                      </td>
                      <td className={`${cellPad} text-right whitespace-nowrap text-blue-700 tabular-nums`}>
                        {formatINR(summary.totalAdvanceBalance)}
                      </td>
                      <td className={`${cellPad} text-center text-[8px] whitespace-nowrap`}>
                        Zero: {summary.zeroBalanceOwnersCount} · Adv: {summary.advanceBalanceOwnersCount}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}

            {/* Compact Calculation Footnote */}
            <p className="text-[9.5px] text-gray-500 pt-0.5">
              Calculation Basis: Issued Invoices (excl. Draft/Pending/Cancelled) vs Confirmed Receipts &amp; Valid Bill Wise Details Allocations by Ownership_ID. All owners (Outstanding, Zero Balance ₹0.00, Advance Balance) are included.
            </p>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
